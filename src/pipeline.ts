// One daily run: find rounds -> work out the lead partner -> find your path to them -> draft -> notify.
// Every part is passed in, so a fork can swap sources, network or notifiers without touching this file.
import { daysBefore } from "./config.ts";
import { draftFacts, makeDraft } from "./draft.ts";
import { bestLead, findLeads } from "./leads.ts";
import { findPaths } from "./paths.ts";
import type { Edgar } from "./sec/edgar.ts";
import { findFilingFor } from "./sources/sec-rounds.ts";
import type { State } from "./state.ts";
import type { Alert, Config, Llm, NetworkSource, Notifier, Round, RoundsSource, RunSummary } from "./types.ts";

export interface Deps {
  edgar: Edgar;
  state: State;
  llm: Llm | null;
  network: NetworkSource;
  sources: RoundsSource[];
  notifiers: Notifier[];
  problems: string[];
}

const RANK = { confirmed: 0, likely: 1, unknown: 2 };
const sameCompany = (a: string, b: string) => a === b || a.startsWith(b + " ") || b.startsWith(a + " ");
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400_000;

/** One round per company: a news story and an SEC filing about the same raise become one alert. */
export function mergeRounds(rounds: Round[]): Round[] {
  const out: Round[] = [];
  for (const r of [...rounds].sort((a, b) => (a.sources[0].kind === "sec" ? -1 : 1) - (b.sources[0].kind === "sec" ? -1 : 1))) {
    const m = out.find((x) => sameCompany(x.companyKey, r.companyKey) && daysApart(x.date, r.date) <= 45);
    if (!m) { out.push({ ...r, sources: [...r.sources], why: [...r.why] }); continue; }
    m.sources.push(...r.sources.filter((s) => !m.sources.some((x) => x.url === s.url)));
    m.why.push(...r.why.filter((w) => !m.why.includes(w)));
    for (const f of r.leadFirms) if (!m.leadFirms.includes(f)) m.leadFirms.push(f);
    for (const p of r.namedPartners) if (!m.namedPartners.some((x) => x.name === p.name)) m.namedPartners.push(p);
    if (!m.directors.length) { m.directors = r.directors; m.cik ??= r.cik; m.earlierFilings ??= r.earlierFilings; }
    if (r.watchedPartners) m.watchedPartners = [...(m.watchedPartners ?? []), ...r.watchedPartners];
    if (r.amountNote === "announced" && r.amountUsd) { m.amountUsd = r.amountUsd; m.amountNote = m.amountNote ? `announced; ${m.amountNote}` : "announced"; }
    m.stage ??= r.stage;
    if (r.company.length > m.company.length && r.sources[0].kind === "sec") m.company = r.company;
  }
  return out;
}

export async function run(cfg: Config, deps: Deps): Promise<RunSummary> {
  const { edgar, state, llm, problems } = deps;
  const since = daysBefore(cfg.today, cfg.watch.lookbackDays);
  const found: Round[] = [];
  let secFilings = 0, newsStories = 0;
  for (const src of deps.sources) {
    try {
      const r = await src.find(cfg, since);
      found.push(...r);
      for (const x of r) x.sources[0].kind === "sec" ? secFilings++ : newsStories++;
    } catch (e) {
      problems.push(`${src.name} unavailable today: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  const rounds = mergeRounds(found);
  const contacts = await deps.network.contacts();
  const looked = { secFilings, newsStories, rounds: rounds.length, noLead: 0, seen: 0, filtered: 0, failed: 0 };
  const alerts: Alert[] = [];

  for (const round of rounds) {
   try {
    const companyId = `company:${round.companyKey}`;
    if (state.hasSeen(round.id) || state.hasSeen(companyId + ":" + round.date.slice(0, 7)) || round.sources.some((s) => state.hasSeen(`url:${s.url}`))) {
      looked.seen++;
      continue;
    }
    const watchedEarly = round.why.some((w) => w.includes("you watch"));
    if (!round.directors.length && (round.leadFirms.length || round.namedPartners.length || watchedEarly)) {
      // A round from the news: its SEC filing (if any) shows who joined the board.
      try {
        const sec = await findFilingFor(edgar, round.company, round.date, cfg.today);
        if (sec) {
          round.directors = sec.directors;
          round.cik = sec.cik;
          round.earlierFilings = sec.earlierFilings;
          round.sources.push(...sec.sources);
          round.city ??= sec.city;
          round.state ??= sec.state;
          round.sector ??= sec.sector;
          if (sec.amountNote) round.amountNote = round.amountNote ? `${round.amountNote}; ${sec.amountNote}` : sec.amountNote;
        }
      } catch (e) {
        problems.push(`SEC lookup for ${round.company} failed: ${(e as Error).message.slice(0, 120)}`);
      }
    }
    const leads = await findLeads(round, edgar, state, cfg.today);
    let lead = bestLead(leads);
    const watched = round.why.some((w) => w.includes("you watch"));
    // The partner isn't known but the lead firm is: worth an alert when you know someone at that firm,
    // who can say which partner led it and introduce you.
    let firmOnly: Awaited<ReturnType<typeof findPaths>> | undefined;
    if (!lead && contacts.size) {
      const firmLead = leads.find((l) => !l.person && l.firm);
      if (firmLead) {
        const found = await findPaths(firmLead, contacts, edgar, state, cfg.today);
        if (found.paths.some((p) => p.strength <= 4)) { lead = firmLead; firmOnly = found; }
      }
    }
    if (!lead && !watched) { looked.noLead++; continue; }

    const questions: string[] = [];
    const strong = leads.filter((l) => l.person && l.confidence !== "unknown");
    if (strong.length > 1) questions.push(`More than one person could be the lead (${strong.slice(0, 3).map((l) => l.person).join(", ")}). The draft uses ${strong[0].person}.`);
    if (!lead) questions.push("You watch this company or firm, but no lead partner could be identified yet.");

    if (firmOnly) questions.push(`The news says ${lead!.firm} led, but not which partner. Your contact there can tell you.`);
    const { paths, mutualsUrl } = firmOnly ?? (lead ? await findPaths(lead, contacts, edgar, state, cfg.today) : { paths: [], mutualsUrl: undefined });
    if (lead && !contacts.size) questions.push("No network file yet: add your LinkedIn Connections.csv to network/ to see who you know (see README).");
    const draft = lead ? await makeDraft(draftFacts(cfg.me, round, lead, paths[0]), llm, problems) : undefined;
    alerts.push({ id: round.id, round, leads, paths, draft, mutualsUrl, questions });
   } catch (e) {
    // One failed lookup skips one round, never the whole run. It isn't marked seen, so tomorrow tries again.
    looked.failed++;
    problems.push(`Skipped ${round.company} today (${(e as Error).message.slice(0, 160)})`);
   }
  }

  alerts.sort((a, b) =>
    RANK[bestLead(a.leads)?.confidence ?? "unknown"] - RANK[bestLead(b.leads)?.confidence ?? "unknown"] ||
    (a.paths[0]?.strength ?? 9) - (b.paths[0]?.strength ?? 9));

  const summary: RunSummary = { date: cfg.today, since, alerts, looked, problems };
  for (const n of deps.notifiers) {
    try { await n.send(summary, cfg); } catch (e) { problems.push(`${n.name} failed: ${(e as Error).message.slice(0, 200)}`); }
  }
  if (!cfg.dryRun) {
    for (const a of alerts) {
      state.markSeen({ id: a.id, company: a.round.company, date: a.round.date });
      state.markSeen({ id: `company:${a.round.companyKey}:${a.round.date.slice(0, 7)}`, company: a.round.company, date: a.round.date });
      for (const s of a.round.sources) state.markSeen({ id: `url:${s.url}`, company: a.round.company, date: a.round.date });
    }
  }
  state.save();
  return summary;
}

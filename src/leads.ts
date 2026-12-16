// Who led the round. Never a guess from the firm name alone; every answer carries its evidence.
//
// What we learned testing on real rounds (Dec 2026): the news is the best source for WHO LED; the SEC filing is
// the best source for WHO JOINED THE BOARD; fund filings tie only senior partners to their firms, and a bare name
// match on a fund filing is often a different person with the same name. So:
//   confirmed  two independent signals agree: the news names the partner and the SEC has them on that firm's
//              funds or on this company's filing; or the news names the lead firm and a director on the filing
//              is on that firm's fund filings
//   likely     the news names the lead firm and the round's filing has one new outside director (whose firm
//              isn't in public filings); or the news names the partner with nothing to confirm it; or, with no
//              news at all, a NEW director on the filing is on one firm's fund filings from the same city
//   unknown    anything else. Never shown as a lead. A director who was already on the board is not this
//              round's lead unless the news says their firm led.
import { keyOfFullName, norm, sameFirm } from "./names.ts";
import type { State } from "./state.ts";
import type { Edgar } from "./sec/edgar.ts";
import { fundTies, type FundTie } from "./sec/people.ts";
import type { Confidence, Director, LeadGuess, Round } from "./types.ts";

// Fund families that aren't venture investors leading rounds; a name match there is usually someone else.
const NOT_VC = /\b(employees?|property|properties|real estate|realty|reit|mortgage|income|credit|lending|feeder|offshore|diversified|insurance|pension|retirement|oil|gas|royalty|minerals|multifamily|apartments?|hotel)\b/i;

const RANK: Record<Confidence, number> = { confirmed: 0, likely: 1, unknown: 2 };
const titleCase = (s?: string) => (s ?? "").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const daysBetween = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / 86400_000;

/** Fund ties that plausibly belong to this person: not their own personal vehicle, and filed where they are. */
function tiesFor(d: { name: string; city?: string; state?: string }, ties: FundTie[], company?: { city?: string; state?: string }): { tie: FundTie; sameCity: boolean; sameState: boolean; placeKnown: boolean }[] {
  const last = norm(d.name).split(" ").at(-1) ?? "";
  // Many filings give every person the company's own address; that says nothing about where the person works.
  const placeKnown = !!d.state && !(company?.state && d.state === company.state && (d.city ?? "").toLowerCase() === (company.city ?? "").toLowerCase());
  return ties
    .filter((t) => !(last.length > 2 && norm(t.firm).split(" ").includes(last)))   // "Dayton Craft" for Sky Dayton: their own vehicle
    .filter((t) => !NOT_VC.test(`${t.firm} ${t.latestFund}`))                     // employee, property, credit, fund-of-funds vehicles
    .map((t) => ({ tie: t, placeKnown, sameCity: placeKnown && !!d.city && t.cities.includes(d.city!.toLowerCase()), sameState: placeKnown && t.states.includes(d.state!) }));
}

/** Is this SEC filing about the round in the news? Form Ds are filed within 15 days of the first sale, which can
 *  come weeks before or after the announcement; one filed long before the news is about an earlier round. */
function filingFitsNews(round: Round): boolean {
  const news = round.sources.filter((s) => s.kind === "news" && s.date).map((s) => s.date!);
  const sec = round.sources.filter((s) => s.kind === "sec" && s.date).map((s) => s.date!);
  if (!news.length || !sec.length) return true;
  return sec.some((f) => news.some((n) => daysBetween(f, n) >= -30 && daysBetween(f, n) <= 60));
}

export async function findLeads(round: Round, edgar: Edgar, state: State, today: string): Promise<LeadGuess[]> {
  const leads: LeadGuess[] = [];
  const newsFirms = round.leadFirms;
  const fits = filingFitsNews(round);
  const directors = fits ? round.directors : [];
  const firstFiling = round.earlierFilings === 0;
  const outside = directors.filter((d) => !d.officer);
  // On a company's first filing everyone is "new" to us, so it can't say who joined with this round.
  const joined = (d: Director) => d.isNew;
  const maybeJoined = (d: Director) => d.isNew || firstFiling;

  // 1. Partners the news names.
  for (const np of round.namedPartners) {
    const key = keyOfFullName(np.name);
    const firm = np.firm ?? (newsFirms.length === 1 ? newsFirms[0] : undefined);
    const dir = directors.find((d) => d.key === key);
    const ties = tiesFor({ name: np.name, city: dir?.city, state: dir?.state }, await fundTies(edgar, state, np.name, today));
    const tie = firm ? ties.find((t) => sameFirm(t.tie.firm, firm)) : undefined;
    const evidence = [np.quote ? `News: "${np.quote.trim()}"` : `Named in the news${firm ? ` as partner at ${firm}` : ""}`];
    if (tie) evidence.push(`On ${tie.tie.filings} SEC filings of ${tie.tie.firm} funds (latest: ${tie.tie.latestFund}, ${tie.tie.latest})`);
    if (dir) evidence.push(`Listed as a director on ${round.company}'s SEC filing${dir.isNew ? " (new this round)" : ""}`);
    leads.push({
      person: np.name, personKey: key, firm: firm ?? tie?.tie.firm,
      confidence: tie || dir ? "confirmed" : "likely",
      joinedBoard: Boolean(np.joinsBoard || (dir && joined(dir))),
      evidence,
      states: [...new Set([dir?.state, ...(tie?.tie.states ?? [])].filter(Boolean) as string[])],
    });
  }

  // 2. Outside directors on the filing.
  const inferable: Director[] = [];
  for (const d of outside) {
    if (leads.some((l) => l.personKey === d.key)) continue;
    const ties = tiesFor(d, await fundTies(edgar, state, d.name, today), { city: round.city, state: round.state });
    const watchedTie = round.watchedPartners?.find((w) => w.key === d.key);
    if (watchedTie) {
      leads.push({
        person: d.name, personKey: d.key, firm: watchedTie.firm, confidence: maybeJoined(d) ? "confirmed" : "likely", joinedBoard: joined(d),
        evidence: [`${joined(d) ? "New director on" : firstFiling ? "Director on (the company's first SEC filing, so not clear when they joined)" : "Already a director on"} ${round.company}'s SEC filing`, `Listed on ${watchedTie.firm}'s own fund filings (you watch ${watchedTie.firm})`],
        states: d.state ? [d.state] : [],
      });
      continue;
    }
    const atNewsFirm = ties.find((t) => newsFirms.some((f) => sameFirm(f, t.tie.firm)));
    const located = ties.filter((t) => t.sameCity || (t.sameState && t.tie.filings >= 3));
    const base = [`${joined(d) ? "New director on" : "Director on"} ${round.company}'s SEC filing${d.isNew ? " (not on its earlier filings)" : firstFiling ? " (its first filing, so not clear when they joined)" : ""}`];

    if (atNewsFirm) {
      const t = atNewsFirm.tie;
      leads.push({
        person: d.name, personKey: d.key, firm: newsFirms.find((f) => sameFirm(f, t.firm)), confidence: "confirmed", joinedBoard: maybeJoined(d),
        evidence: [...base, `On ${t.filings} SEC filings of ${t.firm} funds (latest: ${t.latestFund}, ${t.latest})`, `News says ${newsFirms.join(" and ")} led the round`],
        states: [...new Set([d.state, ...t.states].filter(Boolean) as string[])],
      });
      continue;
    }
    if (newsFirms.length) {
      // The news names who led and this director isn't tied to them: an earlier investor, or a partner
      // whose firm doesn't list them on fund filings. Only a new director without ties elsewhere is a candidate.
      if (maybeJoined(d) && !located.length) inferable.push(d);
      continue;
    }
    // No news: trust a fund tie only for a new director with one clear firm, filed from the same place when
    // the filing says where they work. (A bare name match on someone else's fund is the common mistake.)
    if (!d.isNew || !ties.length) continue;
    const pool = ties[0].placeKnown ? located : ties;
    if (!pool.length) continue;
    const [top, second] = pool;
    if (second && second.tie.filings * 3 > top.tie.filings) continue;   // no single clear firm
    if (!top.placeKnown && top.tie.filings < 3) continue;               // too thin without a place to check
    const t = top.tie;
    const evidence = [...base, `On ${t.filings} SEC filings of ${t.firm} funds (latest: ${t.latestFund}, ${t.latest})`];
    if (top.sameCity) evidence.push(`Same city on both filings (${titleCase(d.city)})`);
    else if (top.sameState) evidence.push(`Same state on both filings (${d.state})`);
    if (pool.length > 1) evidence.push(`Also on filings of ${pool.slice(1, 3).map((x) => x.tie.firm).join(", ")}`);
    leads.push({ person: d.name, personKey: d.key, firm: t.firm, confidence: "likely", joinedBoard: true, evidence, states: [...new Set([d.state, ...t.states].filter(Boolean) as string[])] });
  }

  // 3. The news names the lead firm and the round's filing added an outside director: most likely theirs.
  if (newsFirms.length && !leads.some((l) => l.person && newsFirms.some((f) => sameFirm(f, l.firm)))) {
    if (inferable.length >= 1 && inferable.length <= newsFirms.length) {
      for (const d of inferable) {
        const firm = newsFirms.length === 1 ? newsFirms[0] : newsFirms.join(" or ");
        leads.push({
          person: d.name, personKey: d.key, firm, confidence: "likely", joinedBoard: d.isNew,
          evidence: [`${d.isNew ? "New director on" : "Director on"} ${round.company}'s SEC filing for this round`, `News says ${newsFirms.join(" and ")} led`,
            `Their firm isn't named on public filings, so the link is inferred: check before writing`],
          states: d.state ? [d.state] : [],
        });
      }
    }
  }

  for (const f of newsFirms) {
    if (leads.some((l) => l.firm && sameFirm(l.firm, f))) continue;
    leads.push({ firm: f, confidence: "unknown", joinedBoard: false, evidence: [`News says ${f} led the round; no partner identified`] });
  }

  return leads.sort((a, b) =>
    RANK[a.confidence] - RANK[b.confidence] || Number(b.joinedBoard) - Number(a.joinedBoard) || Number(!!b.person) - Number(!!a.person));
}

/** The lead worth acting on: a named person we're at least fairly sure of. */
export const bestLead = (leads: LeadGuess[]): LeadGuess | undefined =>
  leads.find((l) => l.person && l.confidence !== "unknown");

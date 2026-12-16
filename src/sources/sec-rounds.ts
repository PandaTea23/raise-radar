// Rounds from SEC Form D filings, looked up on demand for your watch list only:
//   sectors   -> full-text search on the Form D industry group, then read just those filings
//   companies -> full-text search on the company name
//   firms     -> the firm's partners (from its own fund filings), then filings that list them
import { companyKey, displayName, personKey } from "../names.ts";
import { formDGroups } from "../sectors.ts";
import { usd } from "../format.ts";
import type { State } from "../state.ts";
import type { Config, Director, Round, RoundsSource } from "../types.ts";
import type { Edgar, SearchHit } from "../sec/edgar.ts";
import type { FormD } from "../sec/formd.ts";
import { daysBefore } from "../config.ts";
import { firmPartners } from "../sec/people.ts";

export const filingUrl = (cik: string, accession: string) =>
  `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/xslFormDX01/primary_doc.xml`;


export function secRounds(edgar: Edgar, state: State): RoundsSource {
  return {
    name: "SEC Form D",
    async find(cfg: Config, since: string): Promise<Round[]> {
      const w = cfg.watch;
      const groups = formDGroups(w.sectors);
      const picked = new Map<string, { hit: SearchHit; why: string; bySector: boolean; partners: { key: string; name: string; firm: string }[] }>();
      const add = (hit: SearchHit, why: string, bySector: boolean, partner?: { key: string; name: string; firm: string }) => {
        const cur = picked.get(hit.accession);
        const partners = [...(cur?.partners ?? []), ...(partner ? [partner] : [])];
        if (!cur || (cur.bySector && !bySector)) picked.set(hit.accession, { hit, why, bySector, partners });
        else cur.partners = partners;
      };
      const stateOk = (s?: string) => !w.states.length || (!!s && w.states.includes(s));

      for (const g of groups) {
        for (const h of await edgar.search(`"${g}"`, since, cfg.today, 500)) {
          if (h.form === "D" && !h.isFund && stateOk(h.state)) add(h, `in ${g} (SEC filing)`, true);
        }
      }
      for (const c of w.companies) {
        for (const h of await edgar.search(`"${c}"`, since, cfg.today, 100)) {
          if (h.form === "D" && !h.isFund && companyKey(h.name).includes(companyKey(c))) add(h, `you watch ${c}`, false);
        }
      }
      for (const f of w.firms) {
        const partners = await firmPartners(edgar, state, f, cfg.today);
        for (const p of partners.slice(0, 15)) {
          for (const h of await edgar.search(`"${p.name}"`, since, cfg.today, 50)) {
            if (h.form === "D" && !h.isFund) add(h, `${p.name} of ${f} (you watch ${f}) is on this filing`, false, { key: p.key, name: p.name, firm: f });
          }
        }
      }

      const rounds: Round[] = [];
      for (const { hit, why, bySector, partners } of picked.values()) {
        const fd = await edgar.formD(hit.cik, hit.accession);
        if (!fd || fd.isAmendment || fd.industry === "Pooled Investment Fund") continue;
        if (bySector && !groups.includes(fd.industry ?? "")) continue;   // the phrase matched something else on the filing
        const amount = fd.soldUsd || fd.offeringUsd;
        if (bySector) {
          if (w.minUsd !== undefined && (amount ?? 0) < w.minUsd) continue;
          if (w.maxUsd !== undefined && amount !== undefined && amount > w.maxUsd) continue;
        }
        if (w.ignore.some((x) => fd.name.toLowerCase().includes(x))) continue;

        const r = await roundFromFiling(edgar, fd, hit, why);
        if (partners.length) r.watchedPartners = partners;
        rounds.push(r);
      }
      return rounds;
    },
  };
}

/** One Form D as a round: its directors, and which of them are new since the company's earlier filings. */
export async function roundFromFiling(edgar: Edgar, fd: FormD, hit: SearchHit, why: string): Promise<Round> {
  const amount = fd.soldUsd || fd.offeringUsd;
  const directors: Director[] = [];
  for (const p of fd.people) {
    const key = personKey(p.first, p.middle, p.last);
    if (!key || !p.relationships.includes("Director") || directors.some((d) => d.key === key)) continue;
    directors.push({ name: displayName(p.first, p.last), key, city: p.city, state: p.state, officer: p.relationships.includes("Executive Officer"), isNew: false, clarification: p.clarification });
  }
  // Who joined the board this round: compare with the company's earlier Form Ds.
  let earlier: { accession: string; date: string }[] = [];
  if (directors.some((d) => !d.officer)) {
    earlier = await edgar.earlierFormDs(fd.cik || hit.cik, hit.date, 2);
    const before = new Set<string>();
    for (const e of earlier) {
      const old = await edgar.formD(fd.cik || hit.cik, e.accession);
      for (const p of old?.people ?? []) {
        const k = personKey(p.first, p.middle, p.last);
        if (k) before.add(k);
      }
    }
    if (earlier.length) for (const d of directors) d.isNew = !before.has(d.key);
  }

  const parts = [fd.soldUsd !== undefined ? `${usd(fd.soldUsd)} sold` : undefined, fd.offeringUsd !== undefined ? `of ${usd(fd.offeringUsd)} offered` : undefined, fd.investors !== undefined ? `${fd.investors} investors` : undefined].filter(Boolean);
  return {
    id: `sec:${hit.accession}`,
    company: fd.name || hit.name,
    companyKey: companyKey(fd.name || hit.name),
    cik: fd.cik || hit.cik,
    date: hit.date,
    amountUsd: amount,
    amountNote: parts.length ? `${parts.join(" ")} (SEC Form D)` : undefined,
    sector: fd.industry,
    city: fd.city,
    state: fd.state,
    leadFirms: [],
    namedPartners: [],
    directors,
    earlierFilings: earlier.length,
    sources: [{ kind: "sec", url: filingUrl(hit.cik, hit.accession), title: `SEC Form D filed ${hit.date}`, date: hit.date }],
    why: [why],
  };
}

// Names of investment vehicles that aren't flagged as funds on the filing ("Covenant Land Fund II, LLC").
const FUNDLIKE = /\b(fund|l\.?p\.?|spv|a series of|co-?invest|investors|ventures|capital partners)\b/i;

/** The SEC filing behind a round seen in the news (same company, within 120 days), or null. */
export async function findFilingFor(edgar: Edgar, company: string, date: string, today: string): Promise<Round | null> {
  const key = companyKey(company);
  if (!key || key.length < 3) return null;
  const hits = (await edgar.search(`"${company}"`, daysBefore(date, 120), today, 50))
    .filter((h) => h.form === "D" && !h.isFund && !FUNDLIKE.test(h.name) && companyKey(h.name) === key)
    .sort((a, b) => b.date.localeCompare(a.date));
  for (const h of hits.slice(0, 2)) {
    const fd = await edgar.formD(h.cik, h.accession);
    if (fd && !fd.isAmendment && fd.industry !== "Pooled Investment Fund") return roundFromFiling(edgar, fd, h, "SEC filing for a round in the news");
  }
  return null;
}

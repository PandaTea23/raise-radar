// On-demand lookups about one person or one firm, all from SEC Form D filings:
//   fundTies     which fund families list this person (funds list their partners on their own Form Ds)
//   boardSeats   which companies list this person, and who else is on those filings
//   firmPartners who is listed on a firm's recent fund filings
import { displayName, firmKey, fundStem, keyOfFullName, personKey, sameFirm } from "../names.ts";
import { daysBefore } from "../config.ts";
import type { State } from "../state.ts";
import type { Edgar } from "./edgar.ts";
import type { FormDPerson } from "./formd.ts";

export interface FundTie {
  firm: string;
  firmKey: string;
  filings: number;
  latest: string;
  latestFund: string;
  states: string[];
  cities: string[];
}

export interface BoardSeat {
  company: string;
  cik: string;
  date: string;
  role: "director" | "officer" | "promoter";
  state?: string;         // the person's state on that filing (their office), to tell apart people with the same name
  others: { name: string; key: string; role: "director" | "officer" | "promoter"; title?: string }[];
}

const OFFICE_TITLES = /\b(cfo|chief financial|financial officer|compliance|controller|counsel|secretary|treasurer|operations officer|coo|administrator|accounting)\b/i;
const SPV = /\ba series of\b|\bspv\b|\bco-?invest|\bsyndicate\b|\bvehicle\b/i;

export const roleOf = (p: FormDPerson): "director" | "officer" | "promoter" =>
  p.relationships.includes("Executive Officer") ? "officer" : p.relationships.includes("Director") ? "director" : "promoter";

const YEARS_BACK = 10;

/** Fund families whose Form Ds list this person, most filings first. */
export async function fundTies(edgar: Edgar, state: State, name: string, today: string): Promise<FundTie[]> {
  return state.remember(`fundTies:${keyOfFullName(name) ?? name.toLowerCase()}`, async () => {
    let hits = (await edgar.search(`"${name}"`, daysBefore(today, 365 * YEARS_BACK), today, 300)).filter((h) => h.isFund);
    // Filings often add a middle name ("Eric J. Vishria"), which the exact phrase misses. Search both words, then
    // open each fund's filing and keep it only if the person is really listed (the words can sit apart).
    const words = name.trim().split(/\s+/);
    const key = keyOfFullName(name);
    if (!hits.length && words.length === 2 && key) {
      const loose = (await edgar.search(`${words[0]} ${words[1]}`, daysBefore(today, 365 * YEARS_BACK), today, 100)).filter((h) => h.isFund);
      const byFiler = new Map<string, (typeof loose)[number]>();
      for (const h of loose) if (!byFiler.has(h.cik) || h.date > byFiler.get(h.cik)!.date) byFiler.set(h.cik, h);
      const listed = new Set<string>();
      for (const h of [...byFiler.values()].slice(0, 6)) {
        const fd = await edgar.formD(h.cik, h.accession);
        if (fd?.people.some((p) => personKey(p.first, p.middle, p.last) === key)) listed.add(h.cik);
      }
      hits = loose.filter((h) => listed.has(h.cik));
    }
    const fams = new Map<string, FundTie & { spvOnly: boolean }>();
    for (const h of hits) {
      const stem = fundStem(h.name);
      const k = firmKey(stem);
      const loc = (h.location ?? "").split(",")[0].trim();
      const f = fams.get(k) ?? { firm: stem, firmKey: k, filings: 0, latest: "", latestFund: "", states: [], cities: [], spvOnly: true };
      f.filings++;
      if (h.date > f.latest) { f.latest = h.date; f.latestFund = h.name; }
      if (h.state && !f.states.includes(h.state)) f.states.push(h.state);
      if (loc && !f.cities.includes(loc.toLowerCase())) f.cities.push(loc.toLowerCase());
      if (!SPV.test(h.name)) f.spvOnly = false;
      fams.set(k, f);
    }
    // Merge families whose names nest ("Sequoia Capital" + "Sequoia Capital U S Scout Seed Partners").
    const list = [...fams.values()].sort((a, b) => a.firm.length - b.firm.length);
    const merged: (FundTie & { spvOnly: boolean })[] = [];
    for (const f of list) {
      const into = merged.find((m) => sameFirm(m.firm, f.firm));
      if (into) {
        into.filings += f.filings;
        if (f.latest > into.latest) { into.latest = f.latest; into.latestFund = f.latestFund; }
        for (const s of f.states) if (!into.states.includes(s)) into.states.push(s);
        for (const c of f.cities) if (!into.cities.includes(c)) into.cities.push(c);
        into.spvOnly &&= f.spvOnly;
      } else merged.push({ ...f });
    }
    return merged
      .sort((a, b) => Number(a.spvOnly) - Number(b.spvOnly) || b.filings - a.filings || b.latest.localeCompare(a.latest))
      .map(({ spvOnly, ...f }) => f);
  });
}

/** Companies (not funds) whose recent Form Ds list this person, with everyone else on those filings. */
export async function boardSeats(edgar: Edgar, state: State, name: string, today: string, max = 8): Promise<BoardSeat[]> {
  const key = keyOfFullName(name);
  return state.remember(`boardSeats:${key ?? name.toLowerCase()}`, async () => {
    const hits = (await edgar.search(`"${name}"`, daysBefore(today, 365 * 6), today, 200)).filter((h) => !h.isFund);
    const latestByCik = new Map<string, (typeof hits)[number]>();
    for (const h of hits) if (!latestByCik.has(h.cik) || h.date > latestByCik.get(h.cik)!.date) latestByCik.set(h.cik, h);
    const seats: BoardSeat[] = [];
    for (const h of [...latestByCik.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, max)) {
      const fd = await edgar.formD(h.cik, h.accession);
      if (!fd) continue;
      const me = fd.people.find((p) => personKey(p.first, p.middle, p.last) === key);
      if (!me) continue;   // the name appeared somewhere else on the filing; not a seat
      seats.push({
        company: fd.name || h.name,
        cik: h.cik,
        date: h.date,
        role: roleOf(me),
        state: me.state || undefined,
        others: fd.people
          .filter((p) => p !== me)
          .map((p) => ({ name: displayName(p.first, p.last), key: personKey(p.first, p.middle, p.last) ?? "", role: roleOf(p), title: p.clarification }))
          .filter((p) => p.key),
      });
    }
    return seats;
  });
}

/** People listed on a firm's most recent fund filings (partners, not CFOs or compliance staff). */
export async function firmPartners(edgar: Edgar, state: State, firm: string, today: string): Promise<{ name: string; key: string; city?: string; state?: string }[]> {
  return state.remember(`firmPartners:${firmKey(firm)}`, async () => {
    const hits = (await edgar.search(`"${firm}"`, daysBefore(today, 365 * 6), today, 200))
      .filter((h) => h.isFund && !SPV.test(h.name) && sameFirm(fundStem(h.name), firm))
      .sort((a, b) => b.date.localeCompare(a.date));
    const out = new Map<string, { name: string; key: string; city?: string; state?: string }>();
    for (const h of hits.slice(0, 4)) {
      const fd = await edgar.formD(h.cik, h.accession);
      for (const p of fd?.people ?? []) {
        const k = personKey(p.first, p.middle, p.last);
        if (!k || OFFICE_TITLES.test(p.clarification ?? "") || out.has(k)) continue;
        out.set(k, { name: displayName(p.first, p.last), key: k, city: p.city, state: p.state });
      }
    }
    return [...out.values()];
  });
}

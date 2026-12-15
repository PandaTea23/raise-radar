// Who led the round. Never a guess from the firm name alone; every answer carries its evidence.
//   confirmed  two independent signals agree (the news names the partner AND the SEC lists them on that firm's
//              funds or on this company's board; or a NEW director whose name is on one firm's fund filings
//              from the same city)
//   likely     one signal
//   unknown    the firm is known but not the partner, or the name sits on several firms' filings
import { keyOfFullName, sameFirm } from "./names.ts";
import type { State } from "./state.ts";
import type { Edgar } from "./sec/edgar.ts";
import { fundTies } from "./sec/people.ts";
import type { Confidence, LeadGuess, Round } from "./types.ts";

const RANK: Record<Confidence, number> = { confirmed: 0, likely: 1, unknown: 2 };
const title = (s?: string) => (s ?? "").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

export async function findLeads(round: Round, edgar: Edgar, state: State, today: string): Promise<LeadGuess[]> {
  const leads: LeadGuess[] = [];

  for (const np of round.namedPartners) {
    const key = keyOfFullName(np.name);
    const firm = np.firm ?? round.leadFirms[0];
    const ties = await fundTies(edgar, state, np.name, today);
    const tie = firm ? ties.find((t) => sameFirm(t.firm, firm)) : ties.length === 1 ? ties[0] : undefined;
    const dir = round.directors.find((d) => d.key === key);
    const evidence = [np.quote ? `News: "${np.quote.trim()}"` : `Named in the news${firm ? ` as partner at ${firm}` : ""}`];
    if (tie) evidence.push(`On ${tie.filings} SEC filings of ${tie.firm} funds (latest: ${tie.latestFund}, ${tie.latest})`);
    if (dir) evidence.push(`Listed as a director on ${round.company}'s SEC filing`);
    leads.push({
      person: np.name,
      personKey: key,
      firm: firm ?? tie?.firm,
      confidence: tie || dir ? "confirmed" : "likely",
      joinedBoard: Boolean(np.joinsBoard || dir?.isNew),
      evidence,
    });
  }

  for (const d of round.directors.filter((x) => !x.officer)) {
    if (leads.some((l) => l.personKey === d.key)) continue;
    const ties = await fundTies(edgar, state, d.name, today);
    if (!ties.length) continue;   // a director who isn't on any fund filing: an angel, an operator or an independent
    const [top, second] = ties;
    const tied = second && second.filings === top.filings;
    const newsFirm = round.leadFirms.find((f) => sameFirm(f, top.firm));
    const sameCity = !!d.city && top.cities.includes(d.city.toLowerCase());
    const sameState = !!d.state && top.states.includes(d.state);
    const evidence = [
      `${d.isNew ? "New director" : "Director"} on ${round.company}'s SEC filing${d.isNew ? " (not on its earlier filings)" : ""}`,
      `On ${top.filings} SEC filings of ${top.firm} funds (latest: ${top.latestFund}, ${top.latest})`,
    ];
    if (sameCity) evidence.push(`Same city on both filings (${title(d.city)})`);
    else if (sameState) evidence.push(`Same state on both filings (${d.state})`);
    if (newsFirm) evidence.push(`News says ${newsFirm} led the round`);
    if (ties.length > 1) evidence.push(`Also on filings of ${ties.slice(1, 3).map((t) => t.firm).join(", ")}`);
    const confidence: Confidence = tied ? "unknown"
      : newsFirm || (d.isNew && sameCity) ? "confirmed"
      : sameCity || sameState || ties.length === 1 ? "likely" : "unknown";
    leads.push({ person: d.name, personKey: d.key, firm: top.firm, confidence, joinedBoard: d.isNew, evidence });
  }

  for (const f of round.leadFirms) {
    if (leads.some((l) => sameFirm(l.firm, f))) continue;
    leads.push({ firm: f, confidence: "unknown", joinedBoard: false, evidence: [`News says ${f} led the round; no partner named`] });
  }

  return leads.sort((a, b) =>
    RANK[a.confidence] - RANK[b.confidence] || Number(b.joinedBoard) - Number(a.joinedBoard) || Number(!!b.person) - Number(!!a.person));
}

/** The lead worth acting on: a named person we're at least fairly sure of. */
export const bestLead = (leads: LeadGuess[]): LeadGuess | undefined =>
  leads.find((l) => l.person && l.confidence !== "unknown");

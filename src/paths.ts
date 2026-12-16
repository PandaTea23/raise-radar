// Who can introduce you to the lead partner, strongest first. Every path says why.
//   1 direct              you're connected to the partner
//   2 portfolio-founder   you know a founder or executive at a company where the partner is on the board
//   3 co-director         you know someone who sits on a board with the partner
//   4 colleague           you know someone at the partner's firm
//   6 suggested           (no network file) founders the partner backed: check whether you know them
//   7 cold                no path found: write to the partner directly
import { companyKey, sameFirm } from "./names.ts";
import { shortName } from "./format.ts";
import type { State } from "./state.ts";
import type { Edgar } from "./sec/edgar.ts";
import { boardSeats, firmPartners } from "./sec/people.ts";
import type { Contact, LeadGuess, Path } from "./types.ts";

const first = (name: string) => name.split(/\s+/)[0];

/** Contacts match on name. Say when that's all we have, or when their listed company disagrees. */
function caveat(c: Contact, expected?: string): string | undefined {
  if (!c.company) return "Matched by name only (your LinkedIn export has no company): check it's the same person";
  if (expected && !sameFirm(c.company, expected) && companyKey(c.company) !== companyKey(expected)) return `Your LinkedIn export says they're at ${c.company}: check it's the same person`;
  return undefined;
}

export async function findPaths(lead: LeadGuess, contacts: Map<string, Contact>, edgar: Edgar, state: State, today: string): Promise<{ paths: Path[]; mutualsUrl?: string }> {
  const paths: Path[] = [];
  const person = lead.person;
  const mutualsUrl = person ? `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${person} ${lead.firm ?? ""}`.trim())}` : undefined;
  const add = (p: Path) => {
    if (p.via && paths.some((x) => x.via?.key === p.via!.key)) return;
    paths.push(p);
  };

  if (person && lead.personKey && contacts.has(lead.personKey)) {
    const c = contacts.get(lead.personKey)!;
    add({ kind: "direct", strength: 1, via: { ...c, relation: "you're connected on LinkedIn" }, evidence: ["In your LinkedIn connections"], check: caveat(c, lead.firm) });
  }

  // Board seats under the same name in another state are usually someone else with that name.
  const seats = (person ? await boardSeats(edgar, state, person, today) : [])
    .filter((s) => !lead.states?.length || !s.state || lead.states.includes(s.state));
  for (const seat of seats) {
    for (const o of seat.others) {
      const c = contacts.get(o.key);
      if (!c || o.key === lead.personKey) continue;
      const partnerOnBoard = seat.role === "director";
      if (o.role === "officer") {
        add({
          kind: partnerOnBoard ? "portfolio-founder" : "co-director",
          strength: partnerOnBoard ? 2 : 3,
          via: { ...c, relation: `${o.title ? o.title + " at" : "runs"} ${shortName(seat.company)}${partnerOnBoard ? `, where ${first(person!)} is on the board` : `, with ${first(person!)}`}` },
          evidence: [`Both listed on ${shortName(seat.company)}'s SEC filing (${seat.date})`],
          check: caveat(c, seat.company),
        });
      } else if (o.role === "director") {
        add({ kind: "co-director", strength: 3, via: { ...c, relation: `on ${shortName(seat.company)}'s board with ${first(person!)}` }, evidence: [`Both directors on ${shortName(seat.company)}'s SEC filing (${seat.date})`], check: caveat(c) });
      }
    }
  }

  if (lead.firm) {
    for (const p of await firmPartners(edgar, state, lead.firm, today)) {
      const c = contacts.get(p.key);
      if (c && p.key !== lead.personKey) add({ kind: "colleague", strength: 4, via: { ...c, relation: `works with ${person ? first(person) : "the partners"} at ${lead.firm}` }, evidence: [`Listed on ${lead.firm} fund filings`], check: caveat(c, lead.firm) });
    }
    for (const c of contacts.values()) {
      if (c.company && sameFirm(c.company, lead.firm) && c.key !== lead.personKey) {
        add({ kind: "colleague", strength: 4, via: { ...c, relation: `${c.position ? c.position + " at" : "works at"} ${c.company}` }, evidence: ["Company on your LinkedIn export"] });
      }
    }
  }

  if (!contacts.size && person) {
    for (const seat of seats.filter((s) => s.role === "director")) {
      for (const o of seat.others.filter((x) => x.role === "officer").slice(0, 1)) {
        add({ kind: "suggested", strength: 6, via: { name: o.name, key: o.key, relation: `${o.title ? o.title + " at" : "runs"} ${shortName(seat.company)}, where ${first(person)} is on the board: do you know them?` }, evidence: [`${shortName(seat.company)}'s SEC filing (${seat.date})`] });
      }
      if (paths.length >= 3) break;
    }
  }

  if (!paths.some((p) => p.strength <= 4)) add({ kind: "cold", strength: 7, evidence: ["No warm path found in your network"] });
  return { paths: paths.sort((a, b) => a.strength - b.strength), mutualsUrl };
}

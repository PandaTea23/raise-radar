// The intro ask. You send it yourself; raise-radar never sends anything for you.
import type { Draft, DraftFacts, LeadGuess, Llm, Me, Path, Round } from "./types.ts";
import { shortName, usd } from "./format.ts";

const first = (n?: string) => (n ?? "").split(/\s+/)[0];

export function draftFacts(me: Me, round: Round, lead: LeadGuess, path?: Path): DraftFacts {
  return {
    me,
    company: shortName(round.company),
    amount: round.amountUsd ? `${usd(round.amountUsd)}${round.stage ? " " + round.stage : ""}` : round.stage,
    partner: lead.person,
    firm: lead.firm,
    joinedBoard: lead.joinedBoard,
    via: path?.via && path.strength <= 4 && path.kind !== "direct" ? { name: path.via.name, relation: path.via.relation } : undefined,
  };
}

export function templateDraft(f: DraftFacts): Omit<Draft, "to" | "by"> {
  const what = f.joinedBoard ? `joined ${f.company}'s board` : `backed ${f.company}`;
  const pitch = f.me.pitch ? `I'm working on ${f.me.pitch.replace(/\.$/, "")}.` : "[One line on what you're building.]";
  const sign = f.me.name || "[your name]";
  const blurb = `${sign}: ${f.me.pitch || "[one line on what you're building]"}. ${f.firm ?? "The firm"} just ${f.joinedBoard ? "took a board seat at" : "backed"} ${f.company}, so ${first(f.partner) || "the partner who led it"} looks like the right person to talk to.`;
  if (f.via && !f.partner) {
    return {
      subject: `Who at ${f.firm} led ${f.company}?`,
      body: `Hi ${first(f.via.name)},\n\nI saw ${f.firm} led ${f.company}'s round${f.amount ? ` (${f.amount})` : ""}. ${pitch} Do you know which partner led it, and would you be open to introducing us?\n\nThanks,\n${sign}`,
      blurb,
    };
  }
  if (f.via) {
    return {
      subject: `Intro to ${f.partner} at ${f.firm ?? "their firm"}?`,
      body: `Hi ${first(f.via.name)},\n\nI saw ${f.partner} at ${f.firm ?? "their firm"} ${what}${f.amount ? ` (${f.amount})` : ""}. I think you know ${first(f.partner)} (${f.via.relation}).\n\n${pitch} Would you be open to introducing us? I can send a short note you can forward.\n\nThanks,\n${sign}`,
      blurb,
    };
  }
  return {
    subject: `${f.company}, and what I'm building`,
    body: `Hi ${first(f.partner)},\n\nI saw you ${f.joinedBoard ? `joined ${f.company}'s board` : `backed ${f.company}`}${f.amount ? ` (${f.amount})` : ""}. ${pitch} Would you have 20 minutes in the next few weeks?\n\nThanks,\n${sign}`,
    blurb,
  };
}

export async function makeDraft(f: DraftFacts, llm: Llm | null, problems: string[]): Promise<Draft> {
  const to = f.via?.name ?? f.partner ?? "";
  if (llm) {
    try {
      const d = await llm.draft(f);
      if (d?.body) return { to, ...d, by: "llm" };
    } catch (e) {
      problems.push(`${llm.name} could not write a draft; used the template (${(e as Error).message.slice(0, 120)})`);
    }
  }
  return { to, ...templateDraft(f), by: "template" };
}

// One alert as markdown: used for GitHub issues, the run summary and the daily file.
import { safe, titleCase, usd } from "../format.ts";
import type { Alert, RunSummary } from "../types.ts";

// What the label claims: that this person is at that firm and tied to this company. Only the news says who LED.
const LABEL = { confirmed: "confirmed", likely: "likely", unknown: "unclear" } as const;

export function alertTitle(a: Alert): string {
  const lead = a.leads.find((l) => l.person && l.confidence !== "unknown");
  const amount = a.round.amountUsd ? ` ${usd(a.round.amountUsd)}` : "";
  const via = a.paths[0]?.via && a.paths[0].strength <= 4 ? ` · via ${a.paths[0].via.name}` : "";
  return safe(`${a.round.company} raised${amount}${lead ? ` · ${lead.person} (${lead.firm ?? "?"})` : ""}${via}`).slice(0, 200);
}

export function alertMarkdown(a: Alert, opts: { owner?: string; decide?: boolean } = {}): string {
  const r = a.round;
  const out: string[] = [];
  const where = [titleCase(r.city), r.state].filter(Boolean).join(", ");
  out.push(`### ${safe(r.company)} raised ${r.amountUsd ? usd(r.amountUsd) : "an undisclosed amount"}${r.stage ? ` (${safe(r.stage)})` : ""}`);
  out.push([r.amountNote && safe(r.amountNote), where && safe(where), r.sector && safe(r.sector), r.date].filter(Boolean).join(" · "));
  out.push("");
  for (const l of a.leads.slice(0, 3)) {
    const who = l.person ? `**${safe(l.person)}**${l.firm ? `, ${safe(l.firm)}` : ""}` : `**${safe(l.firm)}** (partner not named)`;
    const led = l.evidence.some((e) => /^News/.test(e)) ? "named in the news" : "on the board (SEC)";
    out.push(`- ${who} · ${LABEL[l.confidence]} · ${l.joinedBoard ? "joined the board this round" : led}`);
    for (const e of l.evidence) out.push(`  - ${safe(e)}`);
  }
  if (!a.leads.length) out.push("- No lead partner identified yet.");
  out.push("");
  const warm = a.paths.filter((p) => p.via);
  if (warm.length) {
    out.push("**Who can introduce you**");
    for (const p of warm.slice(0, 4)) {
      const link = p.via!.url ? ` ([LinkedIn](${p.via!.url}))` : "";
      out.push(`- ${safe(p.via!.name)}: ${safe(p.via!.relation)}${link}`);
      if (p.check) out.push(`  - ⚠ ${safe(p.check)}`);
    }
  } else if (a.paths.some((p) => p.kind === "cold")) {
    out.push("**No warm path found.** The draft goes straight to the partner.");
  }
  if (a.mutualsUrl) out.push(`- [See your mutual connections on LinkedIn](${a.mutualsUrl}) (opens LinkedIn; nothing is automated)`);
  out.push("");
  if (a.draft) {
    out.push(`**Draft** to ${safe(a.draft.to) || "the partner"}${a.draft.by === "template" ? " (template)" : ""}`);
    out.push("```text", `Subject: ${a.draft.subject}`, "", a.draft.body.replace(/```/g, "'''"), "```");
    out.push(`Note to forward: ${safe(a.draft.blurb)}`);
    out.push("");
  }
  for (const q of a.questions) out.push(`> ${safe(q)}`);
  out.push(`Why you're seeing this: ${safe(r.why.join("; "))}`);
  out.push(`Sources: ${r.sources.map((s) => `[${safe(s.title ?? s.kind)}](${s.url})`).join(" · ")}`);
  if (opts.decide) {
    out.push("", `${opts.owner ? `@${opts.owner} ` : ""}Reply **yes** to get the final text (put your edits after "yes" to replace the draft), or **no** to skip. Closing the issue also skips.`);
  }
  return out.join("\n");
}

export function summaryMarkdown(s: RunSummary, dry: boolean): string {
  const out = [`## raise-radar ${s.date}${dry ? " (test run: nothing sent)" : ""}`, ""];
  const l = s.looked;
  out.push(`Looked at ${l.rounds} rounds since ${s.since}: ${s.alerts.length} worth acting on, ${l.noLead} with no identifiable lead partner, ${l.seen} already alerted.`);
  const counts = new Map<string, number>();
  for (const p of s.problems) counts.set(p, (counts.get(p) ?? 0) + 1);
  for (const [p, n] of counts) out.push(`- ⚠ ${safe(p)}${n > 1 ? ` (${n} times)` : ""}`);
  out.push("");
  for (const a of s.alerts) out.push(alertMarkdown(a), "", "---", "");
  if (!s.alerts.length) out.push("Nothing new today.");
  return out.join("\n");
}

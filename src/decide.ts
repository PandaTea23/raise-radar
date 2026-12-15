// Your answer to an alert. Runs from .github/workflows/decide.yml when you comment on (or close) an alert issue.
// "yes" (optionally followed by your edited text) -> posts the final draft with an email link; "no" -> skips.
// Only the repository owner's comments count. Nothing is ever sent to anyone.
import type { State } from "./state.ts";
import { LABEL, decodeData, gh } from "./notify/github.ts";

export async function decide(env: Record<string, string | undefined>, state: State, eventName: string, event: any): Promise<string> {
  const issue = event?.issue;
  if (!issue || !(issue.labels ?? []).some((l: any) => l.name === LABEL)) return "not a raise-radar issue";
  const data = decodeData(issue.body ?? "");
  if (!data) return "no raise-radar data in this issue";
  const repo = env.GITHUB_REPOSITORY!;
  const path = `/repos/${repo}/issues/${issue.number}`;

  if (eventName === "issues") {
    if (event.action === "closed" && !(issue.labels ?? []).some((l: any) => l.name === "approved")) {
      state.decision({ id: data.id, issue: issue.number, answer: "no" });
      return "closed: recorded as skip";
    }
    return "ignored";
  }

  const comment = event.comment;
  if (!comment || comment.user?.login !== env.GITHUB_REPOSITORY_OWNER) return "comment not from the owner: ignored";
  const m = String(comment.body ?? "").trim().match(/^(yes|y|yep|ok|no|n|nope|skip)\b[\s:,.-]*([\s\S]*)$/i);
  if (!m) return "no yes/no found";

  if (/^(no|n|nope|skip)$/i.test(m[1])) {
    state.decision({ id: data.id, issue: issue.number, answer: "no" });
    await gh(env, "POST", `${path}/labels`, { labels: ["skipped"] });
    await gh(env, "PATCH", path, { state: "closed", state_reason: "not_planned" });
    return "skipped";
  }

  const d = data.draft;
  if (!d) return "no draft on this alert";
  const edited = m[2].trim();
  const body = edited || d.body;
  const mailto = `mailto:${encodeURIComponent(data.via?.email ?? "")}?subject=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(body)}`;
  const links = [`[Open in your email](${mailto})`, data.via?.url ? `[${data.via.name} on LinkedIn](${data.via.url})` : ""].filter(Boolean).join(" · ");
  const text = [
    `**Final text** to ${d.to || "the partner"}. Copy it, or use the email link. raise-radar doesn't send anything.`,
    "",
    "```text",
    `Subject: ${d.subject}`,
    "",
    body.replace(/```/g, "'''"),
    "```",
    "",
    links,
    "",
    `Note they can forward: ${d.blurb}`,
  ].join("\n");
  await gh(env, "POST", `${path}/comments`, { body: text });
  await gh(env, "POST", `${path}/labels`, { labels: ["approved"] });
  await gh(env, "PATCH", path, { state: "closed", state_reason: "completed" });
  state.decision({ id: data.id, issue: issue.number, answer: "yes", edited: edited || undefined });
  return "approved";
}

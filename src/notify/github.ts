// Alerts as GitHub issues in your own private copy: GitHub pings your phone and email, and you answer by
// replying "yes" or "no" (from the email too). Also: the public-repo guard.
import type { Alert, Config, Notifier, RunSummary } from "../types.ts";
import type { State } from "../state.ts";
import { alertMarkdown, alertTitle } from "./render.ts";

export const LABEL = "raise-radar";

export async function gh(env: Record<string, string | undefined>, method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok && r.status !== 422) throw new Error(`GitHub ${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

/** In GitHub Actions: true if this repository is private. Alerts name people you know, so a public copy must not run. */
export async function repoIsPrivate(env: Record<string, string | undefined>): Promise<boolean | undefined> {
  if (!env.GITHUB_ACTIONS || !env.GITHUB_REPOSITORY || !env.GITHUB_TOKEN) return undefined;
  const repo = await gh(env, "GET", `/repos/${env.GITHUB_REPOSITORY}`);
  return Boolean(repo?.private);
}

// The draft travels inside the issue (base64 in an HTML comment) so the "yes" step can post the final text.
export const encodeData = (a: Alert) =>
  Buffer.from(JSON.stringify({
    id: a.id,
    draft: a.draft,
    via: a.paths[0]?.via ? { name: a.paths[0].via.name, url: a.paths[0].via.url, email: a.paths[0].via.email } : undefined,
  })).toString("base64");

export function decodeData(body: string): { id: string; draft?: Alert["draft"]; via?: { name: string; url?: string; email?: string } } | null {
  const m = body.match(/<!-- raise-radar-data ([A-Za-z0-9+/=]+) -->/);
  if (!m) return null;
  try { return JSON.parse(Buffer.from(m[1], "base64").toString("utf8")); } catch { return null; }
}

export function githubIssues(state: State): Notifier {
  return {
    name: "GitHub issues",
    async send(summary: RunSummary, cfg: Config) {
      const env = cfg.env;
      const repo = env.GITHUB_REPOSITORY!;
      await gh(env, "POST", `/repos/${repo}/labels`, { name: LABEL, color: "1f6feb", description: "A round worth acting on" });
      for (const a of summary.alerts) {
        const body = `${alertMarkdown(a, { owner: env.GITHUB_REPOSITORY_OWNER, decide: true })}\n\n<!-- raise-radar-data ${encodeData(a)} -->`;
        const issue = await gh(env, "POST", `/repos/${repo}/issues`, { title: alertTitle(a), body, labels: [LABEL] });
        if (issue?.html_url) state.setRef(a.id, issue.html_url);
      }
    },
  };
}

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { decide } from "../src/decide.ts";
import { encodeData } from "../src/notify/github.ts";
import { alertMarkdown } from "../src/notify/render.ts";
import { State } from "../src/state.ts";
import type { Alert } from "../src/types.ts";
import { tmp } from "./helpers.ts";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function recordFetch() {
  const calls: { method: string; url: string; body: any }[] = [];
  globalThis.fetch = (async (url: string, init: any) => {
    calls.push({ method: init.method, url, body: init.body ? JSON.parse(init.body) : undefined });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  return calls;
}

const alert: Alert = {
  id: "sec:A-26",
  round: { id: "sec:A-26", company: "Acme Robotics, Inc.", companyKey: "acme robotics", date: "2026-12-10", leadFirms: [], namedPartners: [], directors: [], sources: [{ kind: "sec", url: "https://sec" }], why: ["x"] },
  leads: [], paths: [{ kind: "portfolio-founder", strength: 2, via: { name: "Sam Rivera", key: "sam|rivera", url: "https://www.linkedin.com/in/sam", relation: "CEO at Beta" }, evidence: [] }],
  draft: { to: "Sam Rivera", subject: "Intro to Jane Park?", body: "Hi Sam, ...", blurb: "Jane Doe builds X.", by: "template" },
  questions: [],
};
const env = { GITHUB_REPOSITORY: "me/radar", GITHUB_REPOSITORY_OWNER: "me", GITHUB_TOKEN: "t" };
const issue = { number: 7, labels: [{ name: "raise-radar" }], body: `${alertMarkdown(alert)}\n<!-- raise-radar-data ${encodeData(alert)} -->` };

test("owner says yes with an edit: final text posted, issue closed, decision saved", async () => {
  const root = tmp();
  const calls = recordFetch();
  const r = await decide(env, new State(root), "issue_comment", { issue, comment: { user: { login: "me" }, body: "yes\nHi Sam, my own words." } });
  assert.equal(r, "approved");
  const comment = calls.find((c) => c.url.endsWith("/issues/7/comments"))!;
  assert.match(comment.body.body, /my own words/);
  assert.match(comment.body.body, /mailto:/);
  assert.ok(calls.some((c) => c.method === "PATCH" && c.body.state === "closed"));
  const saved = readFileSync(path.join(root, "state", "decisions.jsonl"), "utf8");
  assert.match(saved, /"answer":"yes"/);
});

test("someone else's comment does nothing", async () => {
  const calls = recordFetch();
  const r = await decide(env, new State(tmp()), "issue_comment", { issue, comment: { user: { login: "stranger" }, body: "yes" } });
  assert.match(r, /not from the owner/);
  assert.equal(calls.length, 0);
});

test("no skips and closes", async () => {
  const calls = recordFetch();
  assert.equal(await decide(env, new State(tmp()), "issue_comment", { issue, comment: { user: { login: "me" }, body: "no" } }), "skipped");
  assert.ok(calls.some((c) => c.body?.state_reason === "not_planned"));
});

test("text from filings can't ping people or inject HTML into the issue", () => {
  const evil = { ...alert, round: { ...alert.round, company: "@everyone <img src=x> Corp" } };
  const md = alertMarkdown(evil);
  assert.ok(!md.includes("@everyone"));
  assert.ok(!md.includes("<img"));
});

test("a failing AI is switched off after two errors, so one bad key doesn't stall the run", async () => {
  const { withBreaker } = await import("../src/llm/index.ts");
  let calls = 0;
  const bad = withBreaker({ name: "x", extract: async () => { calls++; throw new Error("401"); }, draft: async () => { calls++; throw new Error("401"); } });
  for (let i = 0; i < 5; i++) await bad.extract("t", "t").catch(() => {});
  assert.equal(calls, 2);
});

#!/usr/bin/env node
// raise-radar commands:
//   run [--dry-run] [--days N]   the daily run (a dry run sends nothing and saves nothing)
//   doctor                      checks your setup and says what's missing, in plain words
//   lookup company <name>       recent SEC filings for one company, its board and likely lead partners
//   lookup person <name>        which funds list this person, the boards they sit on, and your paths to them
//   decide                      used by the decide workflow when you answer an alert
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { daysBefore, loadConfig, watchIsEmpty } from "./config.ts";
import { decide } from "./decide.ts";
import { findLeads } from "./leads.ts";
import { pickLlm } from "./llm/index.ts";
import { linkedinCsv } from "./network/linkedin-csv.ts";
import { dailyFile, slackWebhook } from "./notify/basic.ts";
import { githubIssues, repoIsPrivate } from "./notify/github.ts";
import { summaryMarkdown } from "./notify/render.ts";
import { findPaths } from "./paths.ts";
import { run } from "./pipeline.ts";
import { SecClient } from "./sec/edgar.ts";
import { boardSeats, fundTies } from "./sec/people.ts";
import { FEEDS, newsRounds, newsSearch, readFeed } from "./sources/news.ts";
import { secRounds } from "./sources/sec-rounds.ts";
import { State } from "./state.ts";
import { companyKey, keyOfFullName } from "./names.ts";
import type { Notifier } from "./types.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { "dry-run": { type: "boolean" }, days: { type: "string" }, root: { type: "string" } },
});
const root = path.resolve(values.root ?? process.env.RAISE_RADAR_HOME ?? process.cwd());
const [cmd, ...rest] = positionals;

function edgarFor(env: Record<string, string | undefined>) {
  return new SecClient(env.SEC_USER_AGENT, path.join(root, ".cache", "sec"));
}

async function cmdRun() {
  const cfg = loadConfig(root, { dryRun: values["dry-run"] });
  if (values.days) cfg.watch.lookbackDays = Number(values.days);
  if (watchIsEmpty(cfg.watch)) {
    console.log("Nothing to watch yet. Add sectors, keywords, firms or companies to watch.yml.");
    return;
  }
  const isPrivate = await repoIsPrivate(cfg.env);
  if (isPrivate === false) {
    console.error("This copy is public, and alerts name people you know. Make it private (Settings -> General -> Danger zone -> Change visibility) or create a private copy from the template. Nothing was run.");
    process.exitCode = 1;
    return;
  }
  const state = new State(root);
  const problems: string[] = [];
  const edgar = edgarFor(cfg.env);
  const llm = pickLlm(cfg.env);
  const notifiers: Notifier[] = [dailyFile()];
  if (!cfg.dryRun && cfg.env.GITHUB_ACTIONS && cfg.env.GITHUB_TOKEN && cfg.env.GITHUB_REPOSITORY) notifiers.push(githubIssues(state));
  if (!cfg.dryRun && cfg.env.SLACK_WEBHOOK_URL) notifiers.push(slackWebhook());
  const summary = await run(cfg, {
    edgar, state, llm, problems, notifiers,
    network: linkedinCsv(root, cfg.env),
    sources: [secRounds(edgar, state), newsRounds(llm, problems)],
  });
  console.log(summaryMarkdown(summary, cfg.dryRun));
  console.log(`\n(${edgar.requests} SEC requests; reader: ${llm?.name ?? "free rules"}; wrote out/${summary.date}.md)`);
}

async function cmdDoctor() {
  const cfg = loadConfig(root);
  const ok = (m: string) => console.log(`  ok    ${m}`);
  const bad = (m: string) => { console.log(`  todo  ${m}`); process.exitCode = 1; };
  const note = (m: string) => console.log(`  note  ${m}`);
  console.log("raise-radar doctor\n");
  watchIsEmpty(cfg.watch) ? bad("watch.yml has nothing to watch: add sectors, keywords, firms or companies") : ok(`watching ${[...cfg.watch.sectors, ...cfg.watch.keywords, ...cfg.watch.firms, ...cfg.watch.companies].length} things`);
  cfg.me.name ? ok(`drafts sign as ${cfg.me.name}`) : note("add me.name and me.pitch to watch.yml so drafts sound like you");
  if (!cfg.env.SEC_USER_AGENT || !/@/.test(cfg.env.SEC_USER_AGENT)) bad('set SEC_USER_AGENT to your name and email, e.g. "Jane Doe jane@example.com" (the SEC requires it)');
  else {
    try {
      const hits = await edgarFor(cfg.env).search('"Venture Capital Fund"', daysBefore(cfg.today, 7), cfg.today, 100);
      ok(`SEC search answers (${hits.length} fund filings this week)`);
    } catch (e) { bad(`SEC search failed: ${(e as Error).message}`); }
  }
  try { ok(`news search answers (${(await newsSearch('startup raises "led by"')).length} stories)`); } catch { note("news search unavailable right now; the feeds below still work"); }
  for (const f of [...FEEDS, ...cfg.watch.feeds]) {
    try { ok(`news feed ${new URL(f).host}: ${(await readFeed(f)).length} stories`); } catch { note(`news feed unavailable right now: ${f}`); }
  }
  const llm = pickLlm(cfg.env);
  llm ? ok(`reader and drafts: ${llm.name}`) : note("no LLM key: stories are read by rules and drafts use a template ($0). Set ANTHROPIC_API_KEY for better reading and drafts.");
  const net = linkedinCsv(root, cfg.env);
  if (net.present) {
    const c = await net.contacts();
    const withCompany = [...c.values()].filter((x) => x.company).length;
    c.size ? ok(`${c.size} LinkedIn connections${withCompany ? ` (${withCompany} with company)` : " (new export format: names and links only)"}`) : bad(`${net.file} has no connections I can read`);
  } else note(`no network file: put LinkedIn's Connections.csv at ${path.relative(root, net.file)} to see who you know`);
  cfg.env.EXA_API_KEY ? ok("Exa news search on") : note("optional: EXA_API_KEY adds news search beyond the RSS feeds (pay per search)");
  cfg.env.SLACK_WEBHOOK_URL ? ok("Slack webhook set") : note("optional: SLACK_WEBHOOK_URL posts a summary to Slack");
  const priv = await repoIsPrivate(cfg.env).catch(() => undefined);
  if (priv === false) bad("this repository is public: make it private before adding your network or watch list");
  if (priv === true) ok("repository is private");
}

async function cmdLookup() {
  const [kind, ...words] = rest;
  const name = words.join(" ").trim();
  const cfg = loadConfig(root);
  const state = new State(root);
  const edgar = edgarFor(cfg.env);
  if (kind === "person" && name) {
    const ties = await fundTies(edgar, state, name, cfg.today);
    console.log(`# ${name}\n\nFund filings that list them:`);
    for (const t of ties.slice(0, 6)) console.log(`- ${t.firm}: ${t.filings} filings, latest ${t.latestFund} (${t.latest}) ${t.cities.join("/")}`);
    if (!ties.length) console.log("- none");
    const seats = await boardSeats(edgar, state, name, cfg.today);
    console.log("\nCompanies whose SEC filings list them:");
    for (const s of seats) console.log(`- ${s.company} (${s.date}) as ${s.role}; also listed: ${s.others.slice(0, 5).map((o) => `${o.name} (${o.role})`).join(", ")}`);
    if (!seats.length) console.log("- none");
    const contacts = await linkedinCsv(root, cfg.env).contacts();
    const { paths, mutualsUrl } = await findPaths({ person: name, personKey: keyOfFullName(name), firm: ties[0]?.firm, confidence: "likely", joinedBoard: false, evidence: [] }, contacts, edgar, state, cfg.today);
    console.log("\nYour paths:");
    for (const p of paths) console.log(`- [${p.kind}] ${p.via ? `${p.via.name}: ${p.via.relation}` : p.evidence.join("; ")}`);
    if (mutualsUrl) console.log(`- mutuals on LinkedIn: ${mutualsUrl}`);
  } else if (kind === "company" && name) {
    const hits = (await edgar.search(`"${name}"`, daysBefore(cfg.today, 730), cfg.today, 100)).filter((h) => !h.isFund && companyKey(h.name).includes(companyKey(name)));
    if (!hits.length) return console.log(`No SEC Form D filings for "${name}" in the last two years.`);
    const latest = hits.filter((h) => h.form === "D").sort((a, b) => b.date.localeCompare(a.date))[0] ?? hits[0];
    const src = secRounds(edgar, state);
    cfg.watch = { ...cfg.watch, sectors: [], keywords: [], firms: [], companies: [name], minUsd: undefined, maxUsd: undefined, states: [] };
    const rounds = (await src.find(cfg, daysBefore(latest.date, 1))).filter((r) => r.date === latest.date);
    for (const r of rounds) {
      console.log(`# ${r.company} · ${r.date} · ${r.amountNote ?? ""}`);
      for (const d of r.directors) console.log(`- director ${d.name}${d.officer ? " (also an officer)" : ""}${d.isNew ? " · NEW on this filing" : ""}`);
      for (const l of await findLeads(r, edgar, state, cfg.today)) console.log(`- lead? ${l.person ?? ""} ${l.firm ?? ""} [${l.confidence}] ${l.evidence.join("; ")}`);
    }
  } else {
    console.log('Usage: lookup person "Jane Doe"  |  lookup company "Acme"');
  }
  state.save();
}

async function cmdDecide() {
  const env = process.env;
  const eventPath = env.GITHUB_EVENT_PATH;
  if (!eventPath || !existsSync(eventPath)) throw new Error("decide runs inside GitHub Actions (no GITHUB_EVENT_PATH)");
  const state = new State(root);
  // Only decisions.jsonl changes here (append-only), so this never collides with the daily run's files.
  console.log(await decide(env, state, env.GITHUB_EVENT_NAME ?? "", JSON.parse(readFileSync(eventPath, "utf8"))));
}

const commands: Record<string, () => Promise<unknown>> = { run: cmdRun, doctor: cmdDoctor, lookup: cmdLookup, decide: cmdDecide };
const fn = commands[cmd ?? ""];
if (!fn) {
  console.log("raise-radar: run [--dry-run] [--days N] | doctor | lookup person <name> | lookup company <name>");
} else {
  fn().catch((e) => {
    console.error(`raise-radar: ${(e as Error).message}`);
    process.exitCode = 1;
  });
}

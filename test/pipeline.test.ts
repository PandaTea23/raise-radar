import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { findLeads } from "../src/leads.ts";
import { mergeRounds, run } from "../src/pipeline.ts";
import { secRounds } from "../src/sources/sec-rounds.ts";
import { linkedinCsv } from "../src/network/linkedin-csv.ts";
import { dailyFile } from "../src/notify/basic.ts";
import { State } from "../src/state.ts";
import type { Notifier, Round, RunSummary } from "../src/types.ts";
import { FakeEdgar, config, formD, hit, person, tmp } from "./helpers.ts";

// A small SEC world:
//   Acme Robotics raised; Jane Park is a NEW director (not on Acme's 2024 filing).
//   Jane Park is listed on Northzone's fund filings, same city (Menlo Park; the company is in San Francisco).
//   Jane is also on Beta Freight's board, where Sam Rivera is CEO. You know Sam.
function world() {
  const acme = formD({ accession: "A-26", cik: "1", name: "Acme Robotics, Inc.", soldUsd: 12e6, people: [
    person("Ann", "Lee", ["Executive Officer", "Director"]), person("Jane", "Park", ["Director"], { city: "Menlo Park" }),
  ] });
  const acmeOld = formD({ accession: "A-24", cik: "1", name: "Acme Robotics, Inc.", people: [person("Ann", "Lee", ["Executive Officer", "Director"])] });
  const fund = formD({ accession: "F-1", cik: "9", name: "Northzone X, L.P.", industry: "Pooled Investment Fund", people: [person("Jane", "Park", ["Executive Officer"]), person("Lu", "Chen", ["Executive Officer"])] });
  const beta = formD({ accession: "B-25", cik: "2", name: "Beta Freight Inc.", people: [person("Sam", "Rivera", ["Executive Officer", "Director"], { clarification: "CEO" }), person("Jane", "Park", ["Director"], { city: "Menlo Park" })] });
  const edgar = new FakeEdgar(
    [
      { hit: hit({ accession: "A-26", cik: "1", name: "Acme Robotics, Inc.", date: "2026-12-10" }), text: ["Other Technology", "Acme Robotics", "Jane Park", "Ann Lee"] },
      { hit: hit({ accession: "F-1", cik: "9", name: "Northzone X, L.P.", date: "2025-03-01", isFund: true, location: "Menlo Park, CA" }), text: ["Northzone", "Jane Park", "Lu Chen"] },
      { hit: hit({ accession: "B-25", cik: "2", name: "Beta Freight Inc.", date: "2025-06-01" }), text: ["Beta Freight", "Jane Park", "Sam Rivera"] },
    ],
    { "A-26": acme, "A-24": acmeOld, "F-1": fund, "B-25": beta },
    { "1": [{ accession: "A-24", date: "2024-05-01" }] },
  );
  return edgar;
}

const capture = (): Notifier & { got?: RunSummary } => {
  const n: Notifier & { got?: RunSummary } = { name: "capture", async send(s) { n.got = s; } };
  return n;
};

test("a new director on one firm's fund filings, same city, is a likely lead; the news naming that firm confirms it", async () => {
  const root = tmp();
  const edgar = world();
  const state = new State(root);
  const [round] = await secRounds(edgar, state).find(config(root), "2026-12-09");
  assert.equal(round.company, "Acme Robotics, Inc.");
  assert.ok(round.directors.find((d) => d.name === "Jane Park")?.isNew);
  const leads = await findLeads(round, edgar, state, "2026-12-12");
  assert.equal(leads[0].person, "Jane Park");
  assert.equal(leads[0].confidence, "likely");
  assert.match(leads[0].firm!, /Northzone/);
  assert.equal(leads[0].joinedBoard, true);
  const withNews = await findLeads({ ...round, leadFirms: ["Northzone"] }, edgar, state, "2026-12-12");
  assert.equal(withNews[0].person, "Jane Park");
  assert.equal(withNews[0].confidence, "confirmed");
});

test("a director already on the board is not this round's lead when the news names another firm", async () => {
  const root = tmp();
  const edgar = world();
  const state = new State(root);
  const [round] = await secRounds(edgar, state).find(config(root), "2026-12-09");
  round.directors = round.directors.map((d) => ({ ...d, isNew: false }));
  const leads = await findLeads({ ...round, leadFirms: ["Other Fund"] }, edgar, state, "2026-12-12");
  assert.equal(leads.filter((l) => l.person && l.confidence !== "unknown").length, 0);
});

test("news names the lead firm and the filing adds one director with no public fund ties: likely theirs, flagged as inferred", async () => {
  const root = tmp();
  const edgar = world();
  const round: Round = { id: "x", company: "Gamma Inc.", companyKey: "gamma", date: "2026-12-10", leadFirms: ["Benchmark"], namedPartners: [], earlierFilings: 1,
    directors: [{ name: "Chris Doe", key: "chris|doe", officer: false, isNew: true, state: "CA" }, { name: "Ann Lee", key: "ann|lee", officer: true, isNew: false }],
    sources: [{ kind: "news", url: "n", date: "2026-12-08" }, { kind: "sec", url: "s", date: "2026-12-10" }], why: [] };
  const [lead] = await findLeads(round, edgar, new State(root), "2026-12-12");
  assert.equal(lead.person, "Chris Doe");
  assert.equal(lead.firm, "Benchmark");
  assert.equal(lead.confidence, "likely");
  assert.ok(lead.evidence.some((e) => /inferred/.test(e)));
  // The same filing from two months before the news is an earlier round: no inference.
  const old = { ...round, sources: [{ kind: "news" as const, url: "n", date: "2026-12-08" }, { kind: "sec" as const, url: "s", date: "2026-10-01" }] };
  const leads = await findLeads(old, edgar, new State(root), "2026-12-12");
  assert.equal(leads.filter((l) => l.person).length, 0);
});

test("the firm alone is never turned into a guessed partner", async () => {
  const root = tmp();
  const round: Round = { id: "news:1", company: "Zed", companyKey: "zed", date: "2026-12-10", leadFirms: ["Northzone"], namedPartners: [], directors: [], sources: [{ kind: "news", url: "https://x" }], why: [] };
  const leads = await findLeads(round, world(), new State(root), "2026-12-12");
  assert.equal(leads.length, 1);
  assert.equal(leads[0].person, undefined);
  assert.equal(leads[0].confidence, "unknown");
});

test("full run: alert with the warm path through a founder you know, then never again", async () => {
  const root = tmp();
  mkdirSync(path.join(root, "network"));
  writeFileSync(path.join(root, "network", "Connections.csv"), "First Name,Last Name,URL,Connected On\nSam,Rivera,https://www.linkedin.com/in/sam,01 Jan 2025\n");
  const deps = () => {
    const edgar = world(), state = new State(root), n = capture();
    return { n, deps: { edgar, state, llm: null, network: linkedinCsv(root, {}), sources: [secRounds(edgar, state)], notifiers: [n, dailyFile()], problems: [] } };
  };

  const first = deps();
  const s = await run(config(root), first.deps);
  assert.equal(s.alerts.length, 1);
  const a = s.alerts[0];
  assert.equal(a.paths[0].kind, "portfolio-founder");
  assert.equal(a.paths[0].via?.name, "Sam Rivera");
  assert.match(a.paths[0].via!.relation, /Beta Freight, where Jane is on the board/);
  assert.equal(a.draft?.to, "Sam Rivera");
  assert.equal(a.draft?.by, "template");
  assert.match(a.draft!.body, /Jane Park at Northzone/);
  assert.ok(existsSync(path.join(root, "out", "2026-12-12.md")));
  const json = readFileSync(path.join(root, "out", "2026-12-12.json"), "utf8");
  assert.ok(!json.includes('"text"'), "article text is not kept");

  const second = deps();
  const s2 = await run(config(root), second.deps);
  assert.equal(s2.alerts.length, 0);
  assert.equal(s2.looked.seen, 1);
});

test("a dry run saves nothing, so the real run still alerts", async () => {
  const root = tmp();
  const mk = () => { const edgar = world(), state = new State(root); return { edgar, state, llm: null, network: linkedinCsv(root, {}), sources: [secRounds(edgar, state)], notifiers: [], problems: [] as string[] }; };
  const dry = await run({ ...config(root), dryRun: true }, mk());
  assert.equal(dry.alerts.length, 1);
  assert.equal(dry.alerts[0].paths.some((p) => p.kind === "suggested"), true, "with no network file it suggests founders to check");
  const real = await run(config(root), mk());
  assert.equal(real.alerts.length, 1);
});

test("a round in the news and its SEC filing become one alert", () => {
  const sec: Round = { id: "sec:A", company: "Acme Robotics, Inc.", companyKey: "acme robotics", date: "2026-12-10", amountUsd: 11.8e6, amountNote: "$11.8M sold (SEC Form D)", leadFirms: [], namedPartners: [], directors: [], sources: [{ kind: "sec", url: "https://sec" }], why: ["in Other Technology"] };
  const news: Round = { id: "news:B", company: "Acme Robotics", companyKey: "acme robotics", date: "2026-11-20", amountUsd: 12e6, amountNote: "announced", stage: "Series A", leadFirms: ["Northzone"], namedPartners: [{ name: "Jane Park", firm: "Northzone" }], directors: [], sources: [{ kind: "news", url: "https://news" }], why: ['mentions "robotics"'] };
  const m = mergeRounds([news, sec]);
  assert.equal(m.length, 1);
  assert.equal(m[0].amountUsd, 12e6);
  assert.equal(m[0].stage, "Series A");
  assert.equal(m[0].sources.length, 2);
  assert.deepEqual(m[0].leadFirms, ["Northzone"]);
});

test("the shipped watch.yml is blank, so a fresh copy does nothing until you fill it in", async () => {
  const { loadConfig, watchIsEmpty } = await import("../src/config.ts");
  const cfg = loadConfig(path.join(import.meta.dirname, ".."));
  assert.ok(watchIsEmpty(cfg.watch));
  assert.equal(cfg.me.name, "");
});

test("partner unknown but you know someone at the lead firm: alert with an ask to them", async () => {
  const root = tmp();
  mkdirSync(path.join(root, "network"));
  writeFileSync(path.join(root, "network", "Connections.csv"), "First Name,Last Name,URL,Email Address,Company,Position,Connected On\nLu,Chen,https://www.linkedin.com/in/lu,,Northzone,Partner,01 Jan 2025\n");
  const news: Round = { id: "news:zed", company: "Zed Labs", companyKey: "zed", date: "2026-12-11", amountUsd: 8e6, leadFirms: ["Northzone"], namedPartners: [], directors: [], sources: [{ kind: "news", url: "https://n", date: "2026-12-11" }], why: ['mentions "software"'] };
  const edgar = world(), state = new State(root);
  const s = await run(config(root), { edgar, state, llm: null, network: linkedinCsv(root, {}), sources: [{ name: "news", find: async () => [news] }], notifiers: [], problems: [] });
  assert.equal(s.alerts.length, 1);
  assert.equal(s.alerts[0].paths[0].via?.name, "Lu Chen");
  assert.equal(s.alerts[0].paths[0].check, undefined, "company on the export matches the firm");
  assert.match(s.alerts[0].draft!.subject, /Who at Northzone led Zed Labs/);
});

test("a director whose address is just the company's own needs a clear firm with several filings", async () => {
  const root = tmp();
  const edgar = world();
  const state = new State(root);
  const [round] = await secRounds(edgar, state).find(config(root), "2026-12-09");
  // Same person, but the filing gives her the company's address: one fund filing isn't enough to trust.
  round.directors = round.directors.map((d) => (d.key === "jane|park" ? { ...d, city: round.city, state: round.state } : d));
  const leads = await findLeads(round, edgar, state, "2026-12-12");
  assert.equal(leads.filter((l) => l.person && l.confidence !== "unknown").length, 0);
});

test("a partner of a firm you watch, on a new filing, is a confirmed lead", async () => {
  const root = tmp();
  const edgar = world();
  const state = new State(root);
  const rounds = await secRounds(edgar, state).find(config(root, { sectors: [], firms: ["Northzone"] }), "2026-12-09");
  const acme = rounds.find((r) => r.company.startsWith("Acme"))!;
  assert.deepEqual(acme.watchedPartners?.map((w) => w.name), ["Jane Park"]);
  const [lead] = await findLeads(acme, edgar, state, "2026-12-12");
  assert.equal(lead.person, "Jane Park");
  assert.equal(lead.confidence, "confirmed");
  assert.ok(lead.evidence.some((e) => /you watch Northzone/.test(e)));
});

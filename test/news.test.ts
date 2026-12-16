import { test } from "node:test";
import assert from "node:assert/strict";
import { companyFromTitle, parseAmount, readStory, watchMatch } from "../src/sources/news.ts";
import { config } from "./helpers.ts";

test("the free reader pulls company, amount, lead firm and the named partner", () => {
  const x = readStory(
    "Acme Robotics raises $12 million Series A to automate pallet loading",
    "The round was led by Northzone with participation from Root Ventures. Jane Park, a partner at Northzone, will join the company's board. \"We loved the team,\" Park said.",
  )!;
  assert.equal(x.company, "Acme Robotics");
  assert.equal(x.amountUsd, 12e6);
  assert.equal(x.stage, "Series A");
  assert.deepEqual(x.leadFirms, ["Northzone"]);
  assert.equal(x.partners[0].name, "Jane Park");
  assert.equal(x.partners[0].firm, "Northzone");
  assert.equal(x.partners[0].joinsBoard, true);
});

test("a headline that isn't a raise is not read as one", () => {
  assert.equal(readStory("Why seed rounds are getting bigger", ""), null);
});

test("amounts", () => {
  assert.equal(parseAmount("raised $4.5M"), 4.5e6);
  assert.equal(parseAmount("a $1.2 billion round"), 1.2e9);
  assert.equal(parseAmount("no money here"), null);
});

test("watch words match whole words only", () => {
  const cfg = config("/x", { sectors: [], keywords: ["ai"] });
  assert.equal(watchMatch(cfg, "Acme raises $5M, the CEO said", ""), undefined);
  assert.equal(watchMatch(cfg, "Acme raises $5M for AI agents", ""), 'mentions "ai"');
  const ignore = config("/x", { sectors: [], keywords: ["ai"], ignore: ["crypto"] });
  assert.equal(watchMatch(ignore, "Crypto AI startup raises $5M", ""), undefined);
});

test("company names come out of real headlines", () => {
  assert.equal(companyFromTitle("Deeptech startup Aktoria Robotics raises $6 million in seed round led by Accel"), "Aktoria Robotics");
  assert.equal(companyFromTitle("Physical AI Data Startup Aktoria Raises $6M Seed Led by Accel - Wowtale"), "Aktoria");
  assert.equal(companyFromTitle("Exclusive: Lenora Health Raises $7.5M To Run Employer Plans"), "Lenora Health");
  assert.equal(companyFromTitle("AI fintech Rogo hits $3.75B valuation"), undefined);
  assert.equal(companyFromTitle("Ex-Nvidia and Meta researchers raise $12M for AI"), undefined);
  assert.equal(companyFromTitle("Tera AI Raises $16M Series A at $96M Valuation"), "Tera AI");
});

test("lead firms come out clean from messy sentences", () => {
  const firms = (t: string) => readStory("Acme raises $10M", t)!.leadFirms;
  assert.deepEqual(firms("The round was led by Bessemer Venture Partners and General Catalyst, with others."), ["Bessemer Venture Partners", "General Catalyst"]);
  assert.deepEqual(firms("It was led by Menlo Ventures. This brings total funding to $1B."), ["Menlo Ventures"]);
  assert.deepEqual(firms("Co-led by Chicago-based OCA Ventures and BOKA Capital."), ["OCA Ventures", "BOKA Capital"]);
  const x = readStory("Overland AI raises $300M", "The round was led by Benchmark's Chetan Puttagunta, who joins the board.")!;
  assert.equal(x.partners[0].name, "Chetan Puttagunta");
  assert.equal(x.partners[0].firm, "Benchmark");
  assert.equal(x.partners[0].joinsBoard, true);
  assert.equal(readStory("Acme raises $10M", "Benchmark general partner Eric Vishria said...")!.partners[0].firm, "Benchmark");
});

test("debt lenders aren't read as the lead", () => {
  const x = readStory("Overland AI raises $300M", "Benchmark led the round. The startup also secured $60 million in debt financing led by TriplePoint Capital.")!;
  assert.deepEqual(x.leadFirms, ["Benchmark"]);
});

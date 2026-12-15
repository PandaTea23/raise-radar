import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAmount, readStory, watchMatch } from "../src/sources/news.ts";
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

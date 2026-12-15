import { test } from "node:test";
import assert from "node:assert/strict";
import { companyKey, fundStem, keyOfFullName, personKey, sameFirm } from "../src/names.ts";
import { parseUsd } from "../src/config.ts";

test("person keys ignore case, suffixes and initials", () => {
  assert.equal(personKey("Alfred", "", "Lin"), "alfred|lin");
  assert.equal(personKey("ALFRED", undefined, "LIN"), "alfred|lin");
  assert.equal(personKey("J.", "Peter", "Smith Jr."), "peter|smith");
  assert.equal(personKey("N/A", "", "Sequoia Capital LLC"), undefined);
  assert.equal(keyOfFullName("Alfred Lin"), "alfred|lin");
});

test("fund names reduce to the firm", () => {
  assert.equal(fundStem("Sequoia Capital Venture Partners Fund XIX, L.P. (CIK 0002106963)"), "Sequoia Capital Venture Partners");
  assert.equal(fundStem("Founders Fund IX, LP"), "Founders Fund");
  assert.equal(fundStem("BOND III, LP"), "BOND");
  assert.ok(sameFirm(fundStem("Khosla Ventures Seed E, L.P."), "Khosla Ventures"));
  assert.ok(sameFirm("Sequoia Capital", "Sequoia Capital U S Growth"));
  assert.ok(!sameFirm("Accel", "Accelerate Partners"));
});

test("company keys drop the legal suffix", () => {
  assert.equal(companyKey("Parnassus Labs, Inc."), companyKey("Parnassus"));
  assert.equal(companyKey("Kalshi Inc."), "kalshi");
});

test("round sizes read like people write them", () => {
  assert.equal(parseUsd("2M"), 2e6);
  assert.equal(parseUsd("$500k"), 5e5);
  assert.equal(parseUsd("1.5B"), 1.5e9);
  assert.equal(parseUsd(undefined), undefined);
  assert.throws(() => parseUsd("lots"));
});

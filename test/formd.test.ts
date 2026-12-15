import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseFormD } from "../src/sec/formd.ts";
import { personKey } from "../src/names.ts";

const fixture = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8");

test("reads a company's Form D: amounts, industry and its board", () => {
  const fd = parseFormD(fixture("formd-company.xml"), "0001956231-26-000003")!;
  assert.match(fd.name, /Nominal/);
  assert.equal(fd.industry, "Other");   // many startups pick "Other", which is why news and watched firms matter too
  assert.equal(fd.people.length, 6);
  const lin = fd.people.find((p) => personKey(p.first, p.middle, p.last) === "alfred|lin");
  assert.ok(lin?.relationships.includes("Director"));
  assert.equal(fd.soldUsd, 68299814);
  assert.equal(fd.offeringUsd, 68500000);
});

test("reads a fund's Form D", () => {
  const fd = parseFormD(fixture("formd-fund.xml"), "0002106963-26-000001")!;
  assert.match(fd.name, /Sequoia/);
  assert.equal(fd.industry, "Pooled Investment Fund");
  assert.equal(fd.people.length, 1);   // the fund's manager, an entity, so no person key
  assert.equal(personKey(fd.people[0].first, fd.people[0].middle, fd.people[0].last), undefined);
});

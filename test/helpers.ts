import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Edgar, SearchHit } from "../src/sec/edgar.ts";
import type { FormD, FormDPerson } from "../src/sec/formd.ts";
import type { Config } from "../src/types.ts";

export const tmp = () => mkdtempSync(path.join(tmpdir(), "raise-radar-test-"));

export const person = (first: string, last: string, rel: string[], extra: Partial<FormDPerson> = {}): FormDPerson =>
  ({ first, middle: "", last, city: "San Francisco", state: "CA", street: "", relationships: rel, clarification: "", ...extra });

export const formD = (o: Partial<FormD> & { accession: string; cik: string; name: string }): FormD =>
  ({ city: "San Francisco", state: "CA", industry: "Other Technology", fundType: undefined, isAmendment: false, firstSale: undefined, offeringUsd: 10e6, soldUsd: 10e6, investors: 5, yearOfInc: undefined, people: [], ...o } as FormD);

export const hit = (o: Partial<SearchHit> & { accession: string; cik: string; name: string }): SearchHit =>
  ({ date: "2026-12-10", form: "D", isFund: false, state: "CA", location: "San Francisco, CA", ...o });

/** An in-memory SEC: searches match on the quoted phrase against the given hit list's names and people. */
export class FakeEdgar implements Edgar {
  calls: string[] = [];
  private hits: { hit: SearchHit; text: string[] }[];
  private filings: Record<string, FormD>;
  private earlier: Record<string, { accession: string; date: string }[]>;
  constructor(hits: { hit: SearchHit; text: string[] }[], filings: Record<string, FormD>, earlier: Record<string, { accession: string; date: string }[]> = {}) {
    this.hits = hits;
    this.filings = filings;
    this.earlier = earlier;
  }
  async search(q: string, startdt: string, enddt: string) {
    this.calls.push(q);
    const phrase = q.replace(/"/g, "").toLowerCase();
    return this.hits.filter((h) => h.hit.date >= startdt && h.hit.date <= enddt && h.text.some((t) => t.toLowerCase().includes(phrase))).map((h) => h.hit);
  }
  async formD(_cik: string, accession: string) { return this.filings[accession] ?? null; }
  async earlierFormDs(cik: string, before: string) { return (this.earlier[cik] ?? []).filter((e) => e.date < before); }
}

export const config = (root: string, watch: Partial<Config["watch"]> = {}, env: Record<string, string> = {}): Config => ({
  root,
  me: { name: "Jane Doe", pitch: "software that plans warehouse labor" },
  watch: { sectors: ["software"], keywords: [], states: [], firms: [], companies: [], ignore: [], lookbackDays: 3, feeds: [], ...watch },
  dryRun: false,
  env,
  today: "2026-12-12",
});

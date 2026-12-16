// A polite SEC EDGAR client: one queue spaces every request 125 ms apart (8 a second, under the SEC's 10),
// names the user in the User-Agent as the SEC asks, retries 429/5xx, and caches what never changes.
// Nothing is bulk-downloaded: every call is a lookup for one search, one company or one filing.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseFormD, type FormD } from "./formd.ts";

export interface SearchHit {
  accession: string;
  cik: string;
  name: string;           // filer name without the "(CIK ...)" suffix
  date: string;           // filing date
  form: string;           // D or D/A
  location?: string;      // "Menlo Park, CA"
  state?: string;
  isFund: boolean;        // filed under an Investment Company Act exemption: a fund or SPV, not a company
}

export interface Edgar {
  search(q: string, startdt: string, enddt: string, max?: number): Promise<SearchHit[]>;
  formD(cik: string, accession: string): Promise<FormD | null>;
  earlierFormDs(cik: string, before: string, max?: number): Promise<{ accession: string; date: string }[]>;
}

const GAP_MS = 125;          // 8 requests a second for filings, under the SEC's 10
const SEARCH_GAP_MS = 300;   // the full-text search errors more when pushed: about 3 a second
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class SecClient implements Edgar {
  private queue: Promise<unknown> = Promise.resolve();
  private last = 0;
  readonly userAgent: string;
  readonly cacheDir?: string;
  requests = 0;

  constructor(userAgent: string | undefined, cacheDir?: string) {
    if (!userAgent || !/@/.test(userAgent)) {
      throw new Error('Set SEC_USER_AGENT to your name or app and an email, e.g. "Jane Doe jane@example.com". The SEC asks every automated client for one.');
    }
    this.userAgent = userAgent;
    this.cacheDir = cacheDir;
    if (cacheDir) mkdirSync(cacheDir, { recursive: true });
  }

  /** GET with spacing and retries. Returns null on 404. */
  async get(url: string): Promise<string | null> {
    const run = async (): Promise<string | null> => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const wait = this.last + (url.includes("efts.sec.gov") ? SEARCH_GAP_MS : GAP_MS) - Date.now();
        if (wait > 0) await sleep(wait);
        this.last = Date.now();
        this.requests++;
        let res: Response;
        try {
          res = await fetch(url, { headers: { "User-Agent": this.userAgent }, signal: AbortSignal.timeout(30_000) });
        } catch {
          await sleep(1000 * 2 ** attempt);
          continue;
        }
        if (res.status === 404) return null;
        if (res.ok) return await res.text();
        if (res.status === 429 || res.status === 403 || res.status >= 500) {
          await sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new Error(`SEC ${res.status} for ${url}`);
      }
      throw new Error(`SEC did not answer after 5 tries: ${url}`);
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private cached(name: string, maxAgeMs: number): string | null {
    if (!this.cacheDir) return null;
    const f = path.join(this.cacheDir, name);
    if (!existsSync(f)) return null;
    const { at, body } = JSON.parse(readFileSync(f, "utf8"));
    return Date.now() - at < maxAgeMs ? body : null;
  }

  private store(name: string, body: string) {
    if (this.cacheDir) writeFileSync(path.join(this.cacheDir, name), JSON.stringify({ at: Date.now(), body }));
  }

  /**
   * EDGAR full-text search over Form D filings. It indexes the whole filing, so a quoted phrase finds a company,
   * a person listed on the filing, or an industry group. Undocumented by the SEC, so callers treat failure as
   * "unavailable today", never as "no results".
   */
  async search(q: string, startdt: string, enddt: string, max = 300): Promise<SearchHit[]> {
    const out: SearchHit[] = [];
    for (let from = 0; from < max; from += 100) {
      const url = `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(q)}&forms=D&dateRange=custom&startdt=${startdt}&enddt=${enddt}&from=${from}`;
      // The search sometimes answers {"message":"Internal server error"} with a 200, more often when busy:
      // ask again, waiting longer each time (about 30 s in all before giving up on this one search).
      let hits: any[] | undefined;
      let total = 0;
      for (let attempt = 0; attempt < 5 && !hits; attempt++) {
        if (attempt) await sleep(2000 * attempt);
        const body = await this.get(url);
        if (!body) return out;
        try {
          const d = JSON.parse(body);
          if (Array.isArray(d?.hits?.hits)) { hits = d.hits.hits; total = d.hits.total?.value ?? 0; }
        } catch { /* ask again */ }
      }
      if (!hits) throw new Error(`SEC search gave no usable answer for ${q}`);
      for (const h of hits) {
        const s = h._source ?? {};
        const items: string[] = s.items ?? [];
        out.push({
          accession: s.adsh ?? String(h._id).split(":")[0],
          cik: String(s.ciks?.[0] ?? "").replace(/^0+/, ""),
          name: String(s.display_names?.[0] ?? "").replace(/\s*\(CIK \d+\)\s*$/i, "").trim(),
          date: s.file_date,
          form: s.form ?? s.file_type ?? "D",
          location: s.biz_locations?.[0],
          state: s.biz_states?.[0],
          isFund: items.some((i) => /^3C/i.test(i)),
        });
      }
      if (from + 100 >= total) break;
    }
    return out;
  }

  async formD(cik: string, accession: string): Promise<FormD | null> {
    const name = `formd-${accession}.json`;
    const hit = this.cached(name, Infinity);
    if (hit) return JSON.parse(hit);
    const xml = await this.get(`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/primary_doc.xml`);
    if (!xml) return null;
    const fd = parseFormD(xml, accession);
    if (fd) this.store(name, JSON.stringify(fd));
    return fd;
  }

  /** The company's earlier Form D filings (new offerings only, newest first), from its EDGAR submissions record. */
  async earlierFormDs(cik: string, before: string, max = 3): Promise<{ accession: string; date: string }[]> {
    const name = `subs-${cik}.json`;
    let body = this.cached(name, 12 * 3600_000);
    if (!body) {
      body = await this.get(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`);
      if (!body) return [];
      this.store(name, body);
    }
    const r = JSON.parse(body)?.filings?.recent ?? {};
    const out: { accession: string; date: string }[] = [];
    (r.form ?? []).forEach((f: string, i: number) => {
      if (f === "D" && r.filingDate[i] < before) out.push({ accession: r.accessionNumber[i], date: r.filingDate[i] });
    });
    return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, max);
  }
}

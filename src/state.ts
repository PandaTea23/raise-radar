// What persists between runs, as small files in state/ (committed to your private copy by the daily workflow):
//   seen.jsonl       rounds already alerted, so a round never alerts twice
//   decisions.jsonl  your yes/no answers
//   cache.json       lookups (a partner's funds, a firm's partners) kept 30 days to save calls
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const TTL_MS = 30 * 24 * 3600_000;
const KEEP_SEEN_DAYS = 365;

export class State {
  readonly dir: string;
  private seen = new Map<string, { id: string; company: string; date: string; at: string; ref?: string }>();
  private cache: Record<string, { at: number; value: unknown }> = {};

  constructor(root: string) {
    this.dir = path.join(root, "state");
    mkdirSync(this.dir, { recursive: true });
    for (const line of this.lines("seen.jsonl")) {
      try {
        const r = JSON.parse(line);
        this.seen.set(r.id, r);
      } catch { /* skip a damaged line */ }
    }
    const c = path.join(this.dir, "cache.json");
    if (existsSync(c)) {
      try { this.cache = JSON.parse(readFileSync(c, "utf8")); } catch { this.cache = {}; }
    }
  }

  private lines(file: string): string[] {
    const f = path.join(this.dir, file);
    return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean) : [];
  }

  hasSeen(id: string): boolean {
    return this.seen.has(id);
  }

  markSeen(r: { id: string; company: string; date: string; ref?: string }) {
    const row = { ...r, at: new Date().toISOString() };
    this.seen.set(r.id, row);
  }

  setRef(id: string, ref: string) {
    const r = this.seen.get(id);
    if (r) r.ref = ref;
  }

  decision(d: { id: string; issue?: number; answer: "yes" | "no"; edited?: string }) {
    appendFileSync(path.join(this.dir, "decisions.jsonl"), JSON.stringify({ ...d, at: new Date().toISOString() }) + "\n");
  }

  async remember<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const hit = this.cache[key];
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
    const value = await fn();
    this.cache[key] = { at: Date.now(), value };
    return value;
  }

  save() {
    const cutoff = new Date(Date.now() - KEEP_SEEN_DAYS * 86400_000).toISOString();
    const rows = [...this.seen.values()].filter((r) => r.at >= cutoff).sort((a, b) => a.at.localeCompare(b.at));
    writeFileSync(path.join(this.dir, "seen.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
    for (const [k, v] of Object.entries(this.cache)) if (Date.now() - v.at >= TTL_MS) delete this.cache[k];
    writeFileSync(path.join(this.dir, "cache.json"), JSON.stringify(this.cache));
  }
}

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { Config, Watch } from "./types.ts";

/** "2M" -> 2000000, "500k" -> 500000, "1.5B" -> 1500000000, 3000000 -> 3000000. */
export function parseUsd(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  if (typeof v === "number") return v;
  const m = String(v).trim().replace(/[$,\s]/g, "").match(/^(\d+(?:\.\d+)?)([kmb])?$/i);
  if (!m) throw new Error(`watch.yml: can't read the amount "${v}". Write it like 2M, 500k or 1.5B.`);
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? "").toLowerCase() as "k" | "m" | "b"] ?? 1;
  return Number(m[1]) * mult;
}

const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => String(x ?? "").trim()).filter(Boolean) : typeof v === "string" && v.trim() ? [v.trim()] : [];

export function loadConfig(root: string, opts: { dryRun?: boolean; env?: Record<string, string | undefined>; today?: string } = {}): Config {
  const file = path.join(root, "watch.yml");
  const raw = existsSync(file) ? (YAML.parse(readFileSync(file, "utf8")) ?? {}) : {};
  const w = raw.watch ?? {};
  const size = w.round_size ?? {};
  const watch: Watch = {
    sectors: list(w.sectors),
    keywords: list(w.keywords),
    minUsd: parseUsd(size.min),
    maxUsd: parseUsd(size.max),
    states: list(w.states).map((s) => s.toUpperCase()),
    firms: list(w.firms),
    companies: list(w.companies),
    ignore: list(w.ignore).map((s) => s.toLowerCase()),
    lookbackDays: Number(raw.lookback_days ?? 3) || 3,
    feeds: list(raw.news_feeds),
  };
  return {
    root,
    me: { name: String(raw.me?.name ?? "").trim(), pitch: String(raw.me?.pitch ?? "").trim() },
    watch,
    dryRun: Boolean(opts.dryRun),
    env: opts.env ?? process.env,
    today: opts.today ?? new Date().toISOString().slice(0, 10),
  };
}

export const watchIsEmpty = (w: Watch): boolean =>
  !w.sectors.length && !w.keywords.length && !w.firms.length && !w.companies.length;

export function daysBefore(day: string, n: number): string {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

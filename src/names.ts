// Name keys for people, fund-family stems and company keys.
// Ported from the Python prototype (research notes), where these rules were checked on real SEC filings.

const SUFFIX = new Set(["jr", "sr", "ii", "iii", "iv", "md", "phd", "cfa", "cpa", "esq", "mba", "dds", "do", "jd"]);
const ENTITY_FIRST = new Set(["", "llc", "lp", "l.p.", "n/a", "na", "n.a.", "-", "--", "inc", "ltd", "none", "not", "gp", "the", "a", "entity", "."]);
const ENTITY_TOKENS = new Set(["llc", "lp", "inc", "ltd", "gp", "llp", "lllp", "corp", "sarl", "gmbh", "plc"]);

export function norm(s: string | undefined | null): string {
  return (s ?? "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9\s'-]/g, " ").replace(/'/g, "").replace(/\s+/g, " ").trim();
}

export function isEntity(first?: string, last?: string): boolean {
  const f = (first ?? "").trim().toLowerCase();
  if (ENTITY_FIRST.has(f)) return true;
  return norm(`${first ?? ""} ${last ?? ""}`).split(" ").some((t) => ENTITY_TOKENS.has(t));
}

/** "J. Michael Smith Jr." -> "michael|smith". Undefined for entities and blanks. */
export function personKey(first?: string, middle?: string, last?: string): string | undefined {
  if (isEntity(first, last)) return undefined;
  let f = norm(first).replace(/-/g, " ").split(" ").filter(Boolean);
  const m = norm(middle).split(" ").filter(Boolean);
  const l = norm(last).split(" ").filter((t) => t && !SUFFIX.has(t));
  if (f.length && f[0].length === 1) {
    const rest = f.length > 1 ? f.slice(1) : m;
    if (rest.length && rest[0].length > 1) f = rest;
  }
  if (!f.length || !l.length || f[0].length < 2) return undefined;
  return `${f[0]}|${l.join(" ")}`;
}

/** Key for a full name written as one string ("Alfred Lin", "J. Michael Smith"). */
export function keyOfFullName(full: string): string | undefined {
  const parts = full.replace(/\([^)]*\)/g, " ").replace(/,.*$/, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return undefined;
  while (parts.length > 2 && SUFFIX.has(norm(parts[parts.length - 1]))) parts.pop();
  const last = parts[parts.length - 1];
  const first = parts[0];
  const middle = parts.slice(1, -1).join(" ");
  return personKey(first, middle, last);
}

export function displayName(first?: string, last?: string): string {
  const s = `${first ?? ""} ${last ?? ""}`.replace(/\s+/g, " ").trim();
  return s === s.toUpperCase() ? s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : s;
}

const ROMAN = /^(?=[ivxl]+$)l?x{0,3}(ix|iv|v?i{0,3})$/;
const FUND_TAIL = new Set(["lp", "l p", "llc", "ltd", "limited", "inc", "fund", "funds", "co-invest", "coinvest", "co-investment", "coinvestment",
  "parallel", "annex", "feeder", "offshore", "onshore", "cayman", "us", "usa", "international", "intl", "aggregator", "sidecar",
  "opportunities", "opportunity", "select", "affiliates", "affiliated", "entrepreneurs", "founders", "principals", "executive",
  "executives", "investors", "a", "b", "c", "q", "qp", "spv", "series", "the", "of", "and", "vehicle", "holdings", "gp", "plus",
  "overage", "continuation", "strategic", "partnership", "scsp", "sca", "lllp", "llp", "l", "p", "i", "ai", "early", "stage", "core",
  "main", "master", "blocker", "delaware", "de", "tax-exempt", "exempt", "accredited", "institutional", "access", "global", "growth",
  "seed", "leaders", "expansion", "-", "--"]);

function isTail(w: string): boolean {
  const lw = w.toLowerCase().replace(/^[-']+|[-']+$/g, "");
  if (!lw) return true;
  return FUND_TAIL.has(lw) || lw.length === 1 || ROMAN.test(lw) || /^\d{1,4}$/.test(lw) || /^[ivxl]+-[a-z0-9]+$/.test(lw) ||
    /^\d+-[a-z]$/.test(lw) || /^(19|20)\d\d$/.test(lw) || /^spv(-\w+)?$/.test(lw);
}

/** "Canaan Partners XIII, L.P." -> "Canaan Partners"; "Founders Fund Growth III" -> "Founders Fund". */
export function fundStem(name: string): string {
  let s = (name ?? "").replace(/\s*\(CIK \d+\)\s*$/i, "").trim();
  s = s.split(/,?\s+a\s+series\s+of\s+/i)[0];
  s = s.replace(/\([^)]*\)/g, " ");
  let words = s.replace(/[,.]/g, " ").split(/\s+/).filter(Boolean);
  for (let i = 1; i < words.length; i++) {
    const lw = words[i].toLowerCase();
    if (lw === "fund" || lw === "funds" || (ROMAN.test(lw) && lw.length > 1) || /^\d{1,3}$/.test(lw)) {
      const generic = words.slice(0, i).every((x) => FUND_TAIL.has(x.toLowerCase()));
      // "House Fund III" -> "House Fund": a one-word name alone ("House") reads as nothing.
      words = (generic || i === 1) && (lw === "fund" || lw === "funds") ? words.slice(0, i + 1) : words.slice(0, i);
      break;
    }
  }
  while (words.length > 1 && isTail(words[words.length - 1])) {
    if (words.length === 2 && /^funds?$/i.test(words[1])) break;   // "Founders Fund", "House Fund"
    words.pop();
  }
  const out = words.join(" ").replace(/^[\s-]+|[\s-]+$/g, "");
  return out || s.trim();
}

export const firmKey = (stem: string): string => norm(stem);

/** True when two firm names plausibly name the same firm ("Sequoia" vs "Sequoia Capital"). */
export function sameFirm(a: string | undefined, b: string | undefined): boolean {
  const x = firmKey(fundStem(a ?? "")), y = firmKey(fundStem(b ?? ""));
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return long.startsWith(short + " ") && (short.split(" ").length >= 2 || short.length >= 5);
}

const COMPANY_TAIL = /\b(inc|incorporated|corp|corporation|co|company|llc|l\s?l\s?c|ltd|limited|pbc|plc|gmbh|sa|ag|holdings?|technologies|technology|labs?)\b\.?/g;

/** "Clay Labs Inc." -> "clay"; used to match the same company across SEC and news. */
export function companyKey(name: string): string {
  const k = norm(name.replace(/\s*\(CIK \d+\)\s*$/i, "")).replace(COMPANY_TAIL, " ").replace(/\s+/g, " ").trim();
  return k || norm(name);
}

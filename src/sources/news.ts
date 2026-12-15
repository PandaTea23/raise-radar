// Rounds from funding news: public RSS feeds (free), plus Exa search when EXA_API_KEY is set.
// News catches rounds weeks before the SEC filing and usually names who led. Article text is used only to read
// the round; it is never stored.
import { createHash } from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import { companyKey } from "../names.ts";
import { newsWords } from "../sectors.ts";
import type { Config, Extraction, Llm, Round, RoundsSource, Source } from "../types.ts";

export const FEEDS = [
  "https://techcrunch.com/category/venture/feed/",
  "https://news.crunchbase.com/feed/",
  "https://www.prnewswire.com/rss/financial-services-latest-news/venture-capital-list.rss",
];
const UA = "raise-radar/0.1 (+https://github.com/PandaTea23/raise-radar)";
const FUNDING = /\b(raises?|raised|raising|secures?|lands?|closes?|bags|nabs|snags|funding|seed|series [a-h]|round|backed)\b/i;
const rss = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false, isArray: (n) => n === "item" || n === "entry" });

export interface Story { title: string; url: string; date: string; text: string; feed: string }

export const stripHtml = (s: string) =>
  s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&#8217;|&rsquo;/g, "'").replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"').replace(/&#\d+;/g, " ").replace(/&[a-z]+;/g, " ")
    .replace(/\s+/g, " ").trim();

const hasWord = (text: string, word: string) =>
  new RegExp(`(^|[^a-z0-9])${word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`, "i").test(text);

async function get(url: string, timeoutMs = 20_000): Promise<string | null> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "*/*" }, signal: AbortSignal.timeout(timeoutMs) });
    return r.ok ? await r.text() : null;
  } catch {
    return null;
  }
}

export async function readFeed(url: string): Promise<Story[]> {
  const body = await get(url);
  if (!body) throw new Error(`could not read ${url}`);
  const doc = rss.parse(body);
  const items = doc?.rss?.channel?.item ?? doc?.feed?.entry ?? [];
  return items.map((it: any) => ({
    title: stripHtml(String(it.title ?? "")),
    url: String(typeof it.link === "string" ? it.link : it.link?.href ?? it.guid ?? ""),
    date: new Date(it.pubDate ?? it.published ?? it.updated ?? Date.now()).toISOString().slice(0, 10),
    text: stripHtml(String(it.encoded ?? it.description ?? it.summary ?? it.content ?? "")),
    feed: url,
  }));
}

async function exaSearch(key: string, query: string, since: string): Promise<Story[]> {
  try {
    const r = await fetch("https://api.exa.ai/search", {
      method: "POST",
      headers: { "x-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({ query, category: "news", numResults: 10, startPublishedDate: `${since}T00:00:00.000Z`, contents: { text: { maxCharacters: 6000 } } }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) return [];
    const data = await r.json();
    return (data.results ?? []).map((x: any) => ({ title: x.title ?? "", url: x.url, date: String(x.publishedDate ?? "").slice(0, 10), text: x.text ?? "", feed: "exa" }));
  } catch {
    return [];
  }
}

/** Why a story matches your watch list, or undefined. Matches the headline and summary, not the whole article. */
export function watchMatch(cfg: Config, title: string, summary: string): string | undefined {
  const head = `${title} ${summary.slice(0, 600)}`;
  const w = cfg.watch;
  if (w.ignore.some((x) => hasWord(head, x))) return undefined;
  const c = w.companies.find((x) => hasWord(title, x));
  if (c) return `you watch ${c}`;
  const f = w.firms.find((x) => hasWord(head, x));
  if (f) return `you watch ${f}`;
  const word = newsWords(w.sectors, w.keywords).find((x) => hasWord(head, x));
  return word ? `mentions "${word}"` : undefined;
}

// ---- reading a story without an LLM (the $0 path) ----
const NAME = "[A-Z][a-zA-Z'’-]+(?:\\s+[A-Z]\\.)?(?:\\s+[A-Z][a-zA-Z'’-]+){1,2}";
const FIRM = "[A-Z0-9][\\w&.'’-]*(?:\\s+(?:[A-Z0-9][\\w&.'’-]*|&|and|of))*";

export function parseAmount(s: string): number | null {
  const m = s.match(/\$\s?(\d+(?:[.,]\d+)?)\s?(million|billion|thousand|mn|bn|m|b|k)\b/i);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  const u = m[2].toLowerCase();
  return n * (u.startsWith("b") ? 1e9 : u === "k" || u === "thousand" ? 1e3 : 1e6);
}

export function readStory(title: string, text: string): Extraction | null {
  const company = title.match(/^(?:Exclusive:\s*)?(.+?)\s+(?:raises|raised|lands|secures|closes|bags|nabs|snags|gets|announces|scores)\b/i)?.[1]?.replace(/^[^A-Za-z0-9]+/, "").trim();
  if (!company || company.split(/\s+/).length > 6) return null;
  const all = `${title}. ${text}`;
  const stage = all.match(/\b(pre-seed|seed|series [a-h])\b/i)?.[1] ?? null;
  const leadFirms = [...all.matchAll(new RegExp(`\\bled by (${FIRM})`, "g"))]
    .map((m) => m[1].replace(/\s+(and|with|of)$/i, "").trim())
    .filter((f, i, a) => f.length > 1 && a.indexOf(f) === i)
    .slice(0, 3);
  const partners: Extraction["partners"] = [];
  const add = (name: string, firm: string | null, joinsBoard: boolean, quote: string) => {
    if (!partners.some((p) => p.name === name)) partners.push({ name, firm, joinsBoard, quote: quote.slice(0, 300) });
  };
  for (const m of all.matchAll(new RegExp(`(${NAME}),\\s+(?:a\\s+|the\\s+)?(?:co-founder and\\s+)?(?:general |managing |founding |operating )?partner (?:at|of|with) (${FIRM})`, "g"))) {
    add(m[1], m[2].replace(/\s+(and|who|said|will)$/i, ""), false, m[0]);
  }
  for (const m of all.matchAll(new RegExp(`(${NAME})(?:,[^,.]{0,80},)?\\s+(?:will join|joins|has joined|is joining|joined)\\s+(?:(?:the|its)\\s+board|(?:the\\s+)?(?:company|startup|[A-Z][\\w'’]*)['’]s\\s+board)`, "g"))) {
    const known = partners.find((p) => p.name === m[1]);
    if (known) known.joinsBoard = true;
    else add(m[1], null, true, m[0]);
  }
  return { isFundingNews: true, company, amountUsd: parseAmount(all), stage, leadFirms, partners };
}

export function newsRounds(llm: Llm | null, problems: string[]): RoundsSource {
  return {
    name: "funding news",
    async find(cfg: Config, since: string): Promise<Round[]> {
      const stories: Story[] = [];
      for (const url of [...FEEDS, ...cfg.watch.feeds]) {
        try { stories.push(...(await readFeed(url))); } catch (e) { problems.push(`News feed unavailable today: ${url}`); }
      }
      const exa = cfg.env.EXA_API_KEY;
      if (exa) {
        const w = cfg.watch;
        const queries = [
          ...newsWords(w.sectors, w.keywords).slice(0, 5).map((x) => `${x} startup raises seed or Series A round led by`),
          ...w.firms.map((f) => `${f} leads funding round`),
          ...w.companies.map((c) => `${c} raises funding round`),
        ];
        for (const q of queries) stories.push(...(await exaSearch(exa, q, since)));
      }
      const seenUrl = new Set<string>();
      const rounds: Round[] = [];
      for (const s of stories) {
        if (!s.url || seenUrl.has(s.url) || s.date < since || !FUNDING.test(s.title)) continue;
        seenUrl.add(s.url);
        const why = watchMatch(cfg, s.title, s.text);
        if (!why) continue;
        let text = s.text;
        if (text.length < 1500) {
          const page = await get(s.url);
          if (page) text = stripHtml(page).slice(0, 20_000);
        }
        let ext: Extraction | null = null;
        if (llm) {
          try { ext = await llm.extract(text.slice(0, 20_000), s.title); } catch (e) { problems.push(`${llm.name} could not read a story; used the free reader instead (${(e as Error).message.slice(0, 120)})`); }
        }
        ext ??= readStory(s.title, text);
        if (!ext?.isFundingNews || !ext.company) continue;
        const amount = ext.amountUsd ?? undefined;
        const w = cfg.watch;
        if (!why.startsWith("you watch")) {
          if (w.minUsd !== undefined && amount !== undefined && amount < w.minUsd) continue;
          if (w.maxUsd !== undefined && amount !== undefined && amount > w.maxUsd) continue;
        }
        const src: Source = { kind: "news", url: s.url, title: s.title, date: s.date, text };
        rounds.push({
          id: `news:${createHash("sha1").update(s.url).digest("hex").slice(0, 16)}`,
          company: ext.company,
          companyKey: companyKey(ext.company),
          date: s.date,
          amountUsd: amount,
          amountNote: amount ? "announced" : undefined,
          stage: ext.stage ?? undefined,
          leadFirms: ext.leadFirms,
          namedPartners: ext.partners.map((p) => ({ name: p.name, firm: p.firm ?? undefined, joinsBoard: p.joinsBoard, quote: p.quote })),
          directors: [],
          sources: [src],
          why: [why],
        });
      }
      return rounds;
    },
  };
}

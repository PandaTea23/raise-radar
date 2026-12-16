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

/** The article's own paragraphs, without menus and footers. Falls back to the whole page when a site has no <p>. */
export function articleText(html: string): string {
  const paras = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => stripHtml(m[1])).filter((t) => t.length > 40);
  const text = paras.join(" ");
  return text.length > 400 ? text : stripHtml(html.match(/<article[\s\S]*?<\/article>/i)?.[0] ?? html);
}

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

/** Free news search (Bing News RSS): one query per thing you watch. Links point at the publishers' pages. */
export async function newsSearch(query: string): Promise<Story[]> {
  const u = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss`;
  const stories = await readFeed(u);
  return stories.map((s) => {
    try { s.url = new URL(s.url).searchParams.get("url") ?? s.url; } catch { /* keep as is */ }
    s.feed = "news search";
    return s;
  });
}

/** Searches for your watch list: a few sector words, every firm, every company. */
export function searchQueries(cfg: Config): string[] {
  const w = cfg.watch;
  return [
    ...newsWords(w.sectors, w.keywords).slice(0, 6).map((x) => `${x} startup raises "led by"`),
    ...w.firms.map((f) => `"${f}" led round raises`),
    ...w.companies.map((c) => `"${c}" raises`),
  ].slice(0, 25);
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
// A person's name: 2-3 capitalised words (O'Brien yes, "Benchmark's" no), optional middle initial.
const NAME_WORD = "[A-Z][a-zA-Z-]+(?:['’][A-Za-z][a-zA-Z-]+)?";
const NAME = `${NAME_WORD}(?:\\s+[A-Z]\\.)?(?:\\s+${NAME_WORD}){1,2}`;
// A firm name: capitalised words, "&", "of"; "and" and commas are split afterwards ("Lightspeed and Insight Partners").
const FIRM = "[A-Z0-9][\\w&'’-]*(?:\\s+(?:[A-Z0-9][\\w&'’-]*|&|of|and)|,\\s+(?=[A-Z]))*";
// In "X, partner at FIRM" and "FIRM partner X": at most four words, so page clutter can't run on.
const FIRM_SHORT = "[A-Z0-9][\\w&'’-]*(?:\\s+(?:[A-Z0-9][\\w&'’-]*|&|of)){0,3}";
const NOT_FIRM = /\b(officer|chief|ceo|cto|founder|president|city|university|government)\b/i;

/** "Bessemer Venture Partners and General Catalyst" -> two firms; drops "San Francisco-based" and trailing "The". */
export function splitFirms(raw: string): string[] {
  return raw.split(/\s*,\s*|\s+and\s+/)
    .map((f) => f.replace(/['’]s\s.*$/, "").replace(/^(?:[\w.-]+\s)?[\w.-]+-based\s+/i, "").replace(/\s+(The|This|New|Other|In|With|Its|Their)$/, "").replace(/[’']s$/, "").trim())
    .filter((f) => f.length > 1 && !NOT_FIRM.test(f) && /^[A-Z0-9]/.test(f));
}

export function parseAmount(s: string): number | null {
  const m = s.match(/\$\s?(\d+(?:[.,]\d+)?)\s?(million|billion|thousand|mn|bn|m|b|k)\b/i);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  const u = m[2].toLowerCase();
  return n * (u.startsWith("b") ? 1e9 : u === "k" || u === "thousand" ? 1e3 : 1e6);
}

const DESCRIPTOR = /\b(startup|start-up|company|firm|maker|platform|provider|developer|unicorn|lab|spinout|spin-out)\b/i;

/** "Deeptech startup Aktoria Robotics raises $6M" -> "Aktoria Robotics". */
export function companyFromTitle(title: string): string | undefined {
  const t = title.replace(/^(exclusive|scoop|breaking)\s*:\s*/i, "").replace(/\s+[-|–]\s+[^-|–]{2,40}$/, "").trim();
  let subj = t.match(/^(.+?)\s+(?:raises|raised|lands|secures|closes|bags|nabs|snags|gets|scores|announces|completes|picks up|pulls in)\b/i)?.[1]?.trim();
  if (!subj) return undefined;
  subj = subj.replace(/^[^A-Za-z0-9]+/, "").replace(/[’']s$/, "");
  const words = subj.split(/\s+/);
  const d = words.map((w) => DESCRIPTOR.test(w)).lastIndexOf(true);
  let name = d >= 0 ? words.slice(d + 1) : words;
  if (d < 0 && name.some((w) => /^[a-z]/.test(w))) {   // "AI fintech Rogo": keep the capitalised tail
    const tail: string[] = [];
    for (const w of [...name].reverse()) { if (/^[A-Z0-9]/.test(w)) tail.unshift(w); else break; }
    name = tail;
  }
  const out = name.join(" ").replace(/,$/, "").trim();
  return out && name.length <= 5 && !/^(it|this|the|a|an|they|we)$/i.test(out) ? out : undefined;
}

export function readStory(title: string, text: string): Extraction | null {
  const company = companyFromTitle(title);
  if (!company) return null;
  const all = `${title}. ${text}`;
  const stage = all.match(/\b(pre-seed|seed|series [a-h])\b/i)?.[1] ?? null;
  // Debt and credit lines are "led by" lenders too; they aren't who to meet.
  const isDebt = (at: number) => /\b(debt|credit|loan|lender|facility)\b/i.test(all.slice(Math.max(0, at - 120), at + 20));
  const leadFirms = [
    ...[...all.matchAll(new RegExp(`\\b(?:led|co-led) by (?:existing investors? )?(${FIRM})`, "g"))].filter((m) => !isDebt(m.index!)).map((m) => m[1]),
    ...[...all.matchAll(new RegExp(`\\b(${FIRM}) (?:led|co-led) the (?:round|financing|raise|investment|funding|deal)`, "g"))].filter((m) => !isDebt(m.index!)).map((m) => m[1]),
  ]
    .flatMap((m) => splitFirms(m))
    .filter((f, i, a) => a.indexOf(f) === i)
    .slice(0, 3);
  const partners: Extraction["partners"] = [];
  const add = (name: string, firm: string | null, joinsBoard: boolean, quote: string) => {
    if (!partners.some((p) => p.name === name)) partners.push({ name, firm, joinsBoard, quote: quote.slice(0, 300) });
  };
  for (const m of all.matchAll(new RegExp(`(${NAME}),\\s+(?:a\\s+|the\\s+)?(?:co-founder and\\s+)?(?:general |managing |founding |operating )?partner (?:at|of|with) (${FIRM_SHORT})`, "g"))) {
    add(m[1], splitFirms(m[2])[0] ?? m[2], false, m[0]);
  }
  // "Benchmark partner Chetan Puttagunta", "led by Benchmark's Chetan Puttagunta"
  for (const m of all.matchAll(new RegExp(`(?:\\bled by (${FIRM_SHORT})['’]s\\s+|\\b(${FIRM_SHORT})(?:['’]s)?\\s+(?:general |managing |founding )?partner,?\\s+)(${NAME})`, "g"))) {
    const firm = splitFirms(m[1] ?? m[2]).at(-1);
    if (firm && !NOT_FIRM.test(m[3])) add(m[3], firm, false, m[0]);
  }
  for (const m of all.matchAll(new RegExp(`(${NAME})(?:,[^,.]{0,80},|,\\s+who)?\\s+(?:will join|joins|has joined|is joining|joined)\\s+(?:(?:the|its)\\s+board|(?:the\\s+)?(?:company|startup|[A-Z][\\w'’]*)['’]s\\s+board)`, "g"))) {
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
        try { stories.push(...(await readFeed(url))); } catch { problems.push(`News feed unavailable today: ${url}`); }
      }
      let searchFailed = 0;
      for (const q of searchQueries(cfg)) {
        try { stories.push(...(await newsSearch(q))); } catch { searchFailed++; }
      }
      if (searchFailed) problems.push(`News search answered ${searchFailed} searches with an error`);
      const exa = cfg.env.EXA_API_KEY;
      if (exa) for (const q of searchQueries(cfg)) stories.push(...(await exaSearch(exa, q.replace(/"/g, ""), since)));

      // One group per company: the same raise is written up by many outlets.
      const groups = new Map<string, { why: string; stories: Story[] }>();
      const seenUrl = new Set<string>();
      for (const s of stories) {
        if (!s.url || seenUrl.has(s.url) || s.date < since || !FUNDING.test(s.title)) continue;
        seenUrl.add(s.url);
        const why = watchMatch(cfg, s.title, s.text);
        const name = companyFromTitle(s.title);
        if (!why || !name) continue;
        const key = companyKey(name);
        const g = groups.get(key) ?? { why, stories: [] };
        g.stories.push(s);
        groups.set(key, g);
      }

      const rounds: Round[] = [];
      for (const [key, g] of groups) {
        // Read up to two write-ups, longest summary first; publishers' own pages are fetched only for these.
        const picked = [...g.stories].sort((a, b) => b.text.length - a.text.length).slice(0, 2);
        const exts: { ext: Extraction; story: Story; text: string }[] = [];
        for (const s of picked) {
          let text = s.text;
          if (text.length < 1500) {
            const page = await get(s.url);
            if (page) text = articleText(page).slice(0, 20_000);
          }
          let ext: Extraction | null = null;
          if (llm) {
            try { ext = await llm.extract(text.slice(0, 20_000), s.title); } catch (e) { problems.push(`${llm.name} could not read a story; used the free reader instead (${(e as Error).message.slice(0, 120)})`); }
          }
          ext ??= readStory(s.title, text);
          if (ext?.isFundingNews && ext.company) exts.push({ ext, story: s, text });
        }
        if (!exts.length) continue;
        const amount = exts.map((x) => x.ext.amountUsd).find((a) => a) ?? undefined;
        const w = cfg.watch;
        if (!g.why.startsWith("you watch")) {
          if (w.minUsd !== undefined && amount !== undefined && amount < w.minUsd) continue;
          if (w.maxUsd !== undefined && amount !== undefined && amount > w.maxUsd) continue;
        }
        const leadFirms = [...new Set(exts.flatMap((x) => x.ext.leadFirms))].slice(0, 3);
        const partners = new Map<string, Round["namedPartners"][number]>();
        for (const x of exts) for (const p of x.ext.partners) {
          const cur = partners.get(p.name);
          partners.set(p.name, { name: p.name, firm: cur?.firm ?? p.firm ?? undefined, joinsBoard: Boolean(cur?.joinsBoard || p.joinsBoard), quote: cur?.quote ?? p.quote });
        }
        const first = exts[0];
        const date = g.stories.map((s) => s.date).sort()[0];
        rounds.push({
          id: `news:${createHash("sha1").update(key + ":" + date.slice(0, 7)).digest("hex").slice(0, 16)}`,
          company: first.ext.company,
          companyKey: companyKey(first.ext.company),
          date,
          amountUsd: amount,
          amountNote: amount ? "announced" : undefined,
          stage: exts.map((x) => x.ext.stage).find(Boolean) ?? undefined,
          leadFirms,
          namedPartners: [...partners.values()],
          directors: [],
          sources: exts.map((x): Source => ({ kind: "news", url: x.story.url, title: x.story.title, date: x.story.date, text: x.text })),
          why: [g.why],
        });
      }
      return rounds;
    },
  };
}

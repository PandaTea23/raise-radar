// Accuracy check on rounds whose lead firm is known from the news.
//   node scripts/backtest.ts scripts/rounds-2026q4.json
// Each row: {"c": company, "d": announcement week (YYYY-MM-DD), "f": [lead firms]}. For each round it searches the
// news (free), reads the stories with the free rules (or GitHub Models when USE_LLM=1 and GITHUB_TOKEN is set),
// finds the company's SEC filing, works out the lead, and scores the result against the known lead firms.
import { readFileSync } from "node:fs";
import { findLeads, bestLead } from "../src/leads.ts";
import { githubModelsLlm } from "../src/llm/github-models.ts";
import { companyKey, sameFirm } from "../src/names.ts";
import { SecClient } from "../src/sec/edgar.ts";
import { articleText, companyFromTitle, newsSearch, readStory } from "../src/sources/news.ts";
import { findFilingFor } from "../src/sources/sec-rounds.ts";
import { State } from "../src/state.ts";
import type { Extraction, Round } from "../src/types.ts";

const file = process.argv[2] ?? "scripts/rounds-2026q4.json";
const rounds: { c: string; d: string; f: string[] }[] = JSON.parse(readFileSync(file, "utf8"));
const edgar = new SecClient(process.env.SEC_USER_AGENT, ".cache/sec");
const state = new State(".cache/backtest");
const llm = process.env.USE_LLM && process.env.GITHUB_TOKEN ? githubModelsLlm(process.env) : null;
const today = new Date().toISOString().slice(0, 10);

async function page(u: string) {
  try {
    const r = await fetch(u, { headers: { "User-Agent": "raise-radar/0.1" }, signal: AbortSignal.timeout(15000) });
    return r.ok ? articleText(await r.text()).slice(0, 20000) : "";
  } catch { return ""; }
}

let found = 0, firmRight = 0, people = 0, peopleRight = 0, filed = 0;
for (const g of rounds) {
 try {
  const near = (d: string) => { const x = (Date.parse(d) - Date.parse(g.d)) / 864e5; return x >= -14 && x <= 7; };
  const name = g.c.split(" ")[0];
  const stories = (await newsSearch(`"${name}" raises`)).filter((s) => { const n = companyFromTitle(s.title); return n && companyKey(n) === companyKey(name) && near(s.date); });
  const firms = new Set<string>();
  const partners = new Map<string, Round["namedPartners"][number]>();
  for (const s of stories.sort((a, b) => b.text.length - a.text.length).slice(0, 2)) {
    const text = s.text.length < 1500 ? (await page(s.url)) || s.text : s.text;
    let x: Extraction | null = null;
    if (llm) { try { x = await llm.extract(text, s.title); } catch { /* fall back */ } }
    x ??= readStory(s.title, text);
    if (!x) continue;
    x.leadFirms.forEach((f) => firms.add(f));
    x.partners.forEach((p) => partners.set(p.name, { name: p.name, firm: p.firm ?? undefined, joinsBoard: p.joinsBoard, quote: p.quote }));
  }
  if (stories.length) found++;
  const newsDate = stories.map((s) => s.date).sort()[0] ?? g.d;
  const sec = await findFilingFor(edgar, g.c, newsDate, today);
  if (sec) filed++;
  const round: Round = {
    id: g.c, company: g.c, companyKey: companyKey(g.c), date: newsDate, leadFirms: [...firms], namedPartners: [...partners.values()],
    directors: sec?.directors ?? [], earlierFilings: sec?.earlierFilings, city: sec?.city, state: sec?.state,
    sources: [{ kind: "news", url: "-", date: newsDate }, ...(sec?.sources ?? [])], why: [],
  };
  const best = bestLead(await findLeads(round, edgar, state, today));
  const isLead = (f?: string) => !!f && g.f.some((t) => f.split(" or ").some((p) => sameFirm(p, t)));
  if ([...firms].some(isLead)) firmRight++;
  if (best) { people++; if (isLead(best.firm)) peopleRight++; }
  console.log(`${g.c}: stories=${stories.length} firms=[${[...firms].join("; ")}] filing=${sec ? sec.date : "none"} lead=${best ? `${best.person} @ ${best.firm} [${best.confidence}]` : "-"}`);
 } catch (e) {
  console.log(`${g.c}: skipped (${(e as Error).message})`);
 }
}
state.save();
console.log(`\n${rounds.length} rounds: news found ${found}, right lead firm from news ${firmRight}, SEC filing ${filed}, person named ${people} (${peopleRight} at a lead firm)`);

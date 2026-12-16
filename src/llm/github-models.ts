// The $0 path: GitHub Models, free (rate-limited) for every GitHub account. Inside GitHub Actions the built-in
// GITHUB_TOKEN works when the workflow grants `models: read`. GITHUB_MODEL picks the model.
import type { DraftFacts, Llm } from "../types.ts";
import { DRAFT_SYSTEM, DraftSchema, EXTRACT_SYSTEM, ExtractionSchema, draftPrompt, extractPrompt, toExtraction } from "./prompts.ts";

const URL = "https://models.github.ai/inference/chat/completions";

export function githubModelsLlm(env: Record<string, string | undefined>): Llm {
  const token = env.GITHUB_TOKEN!;
  const model = env.GITHUB_MODEL || "openai/gpt-4.1-mini";

  async function ask(system: string, user: string): Promise<unknown | null> {
    const r = await fetch(URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "X-GitHub-Api-Version": "2022-11-28" },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: `${system}\nAnswer with one JSON object only.` }, { role: "user", content: user }],
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (r.status === 429) throw new Error("GitHub Models daily limit reached");
    if (!r.ok) throw new Error(`GitHub Models ${r.status}`);
    if (!(r.headers.get("content-type") ?? "").includes("json")) throw new Error("GitHub Models gave an answer that isn't JSON (blocked network?)");
    const data = await r.json();
    try { return JSON.parse(data.choices?.[0]?.message?.content ?? "null"); } catch { return null; }
  }

  return {
    name: `GitHub Models (${model}, free)`,
    async extract(text, title) {
      const shape = "Keys: is_funding_news, company, amount_usd, stage, lead_firms, partners[{name, firm, joins_board, quote}].";
      const parsed = ExtractionSchema.safeParse(await ask(`${EXTRACT_SYSTEM}\n${shape}`, extractPrompt(title, text.slice(0, 12_000))));
      return parsed.success ? toExtraction(parsed.data) : null;
    },
    async draft(facts: DraftFacts) {
      const parsed = DraftSchema.safeParse(await ask(`${DRAFT_SYSTEM}\nKeys: subject, body, blurb.`, draftPrompt(facts)));
      return parsed.success ? parsed.data : null;
    },
  };
}

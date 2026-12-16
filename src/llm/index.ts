import type { Llm } from "../types.ts";
import { claudeLlm } from "./claude.ts";

/** Claude turns on when its key exists. Without one, a free rule-based reader and plain templates do the work. */
export function pickLlm(env: Record<string, string | undefined>): Llm | null {
  return env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN ? withBreaker(claudeLlm(env)) : null;
}

/** After two failures in a row (a bad key, no credit, an outage) stop calling for the rest of the run:
 *  callers already fall back to the free reader and templates, and one warning is enough. */
export function withBreaker(llm: Llm): Llm {
  let fails = 0;
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (fails >= 2) throw new Error(`${llm.name} switched off for this run after two failures`);
    try { const out = await fn(); fails = 0; return out; } catch (e) { fails++; throw e; }
  };
  return { name: llm.name, extract: (text, title) => guard(() => llm.extract(text, title)), draft: (f) => guard(() => llm.draft(f)) };
}

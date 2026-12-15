import type { Llm } from "../types.ts";
import { claudeLlm } from "./claude.ts";
import { githubModelsLlm } from "./github-models.ts";

/** An LLM turns on when its key exists. With none, a free rule-based reader and plain templates do the work. */
export function pickLlm(env: Record<string, string | undefined>): Llm | null {
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) return claudeLlm(env);
  if (env.GITHUB_TOKEN) return githubModelsLlm(env);
  return null;
}

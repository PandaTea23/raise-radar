// Paid upgrade: Claude reads stories and writes drafts. On when ANTHROPIC_API_KEY is set.
// ANTHROPIC_MODEL picks the model (default claude-opus-5-5; claude-haiku-5-5 costs about 40 times less).
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { DraftFacts, Llm } from "../types.ts";
import { DRAFT_SYSTEM, DraftSchema, EXTRACT_SYSTEM, ExtractionSchema, draftPrompt, extractPrompt, toExtraction } from "./prompts.ts";

// Server-side refusal fallback is offered on these models only (not on Haiku).
const FALLBACK_OK = /^claude-(opus-5|sonnet-5-5|fable-5)/;

export function claudeLlm(env: Record<string, string | undefined>): Llm {
  const client = new Anthropic();
  const model = env.ANTHROPIC_MODEL || "claude-opus-5-5";
  const fallback = FALLBACK_OK.test(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {};

  return {
    name: `Claude (${model})`,
    async extract(text, title) {
      const res = await client.beta.messages.parse({
        model,
        max_tokens: 16000,
        ...fallback,
        output_config: { effort: "low", format: betaZodOutputFormat(ExtractionSchema) },
        system: EXTRACT_SYSTEM,
        messages: [{ role: "user", content: extractPrompt(title, text) }],
      });
      if (res.stop_reason === "refusal" || !res.parsed_output) return null;
      return toExtraction(res.parsed_output);
    },
    async draft(facts: DraftFacts) {
      const res = await client.beta.messages.parse({
        model,
        max_tokens: 16000,
        ...fallback,
        output_config: { effort: "medium", format: betaZodOutputFormat(DraftSchema) },
        system: DRAFT_SYSTEM,
        messages: [{ role: "user", content: draftPrompt(facts) }],
      });
      if (res.stop_reason === "refusal" || !res.parsed_output) return null;
      return res.parsed_output;
    },
  };
}

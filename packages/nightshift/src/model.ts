import type { LanguageModel } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";

export const DEFAULT_MODEL = "anthropic:claude-sonnet-5-5";

/** "anthropic:claude-sonnet-5-5" or "openai:<model>". Any AI SDK provider can be added here. */
export function resolveModel(spec = process.env.NIGHTSHIFT_MODEL || DEFAULT_MODEL): LanguageModel {
  const [provider, ...rest] = spec.split(":");
  const id = rest.join(":");
  if (provider === "anthropic") return anthropic(id);
  if (provider === "openai") return openai(id);
  throw new Error(`unknown model provider "${provider}" in NIGHTSHIFT_MODEL=${spec}`);
}

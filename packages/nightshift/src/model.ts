import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
import { gateway, type LanguageModel } from "ai";
import type { ClaudeCodeEngine } from "./agent/claude-code.js";

export const DEFAULT_MODEL = "anthropic:claude-sonnet-5-5";

/**
 * NIGHTSHIFT_MODEL picks the engine and model:
 *   "anthropic:claude-sonnet-5-5", "openai:<model>", "gateway:<provider>/<model>"
 *     nightshift's own agent loop (AI SDK), with an API key
 *   "claude-code" or "claude-code:<model>" (e.g. claude-code:opus)
 *     the official Claude Code CLI, with your Claude plan (CLAUDE_CODE_OAUTH_TOKEN) or ANTHROPIC_API_KEY
 * Unset: a CLAUDE_CODE_OAUTH_TOKEN alone picks claude-code, an AI_GATEWAY_API_KEY alone picks the gateway.
 */
export function resolveEngine(spec = process.env.NIGHTSHIFT_MODEL || defaultSpec()): LanguageModel | ClaudeCodeEngine {
  const [provider, ...rest] = spec.split(":");
  const id = rest.join(":");
  if (provider === "claude-code") return { engine: "claude-code", model: id || undefined };
  if (provider === "anthropic") return anthropic(id);
  if (provider === "openai") return openai(id);
  if (provider === "gateway") return gateway(id);
  throw new Error(`unknown model provider "${provider}" in NIGHTSHIFT_MODEL=${spec}`);
}

/** AI SDK models only (the benchmark compares setups of nightshift's own loop). */
export function resolveModel(spec?: string): LanguageModel {
  const m = resolveEngine(spec);
  if (typeof m === "object" && "engine" in m)
    throw new Error(
      "the claude-code engine can't be used here; set NIGHTSHIFT_MODEL to an anthropic:, openai: or gateway: model",
    );
  return m;
}

export function defaultSpec(env: NodeJS.ProcessEnv = process.env): string {
  const hasKey = !!(env.ANTHROPIC_API_KEY || env.OPENAI_API_KEY || env.AI_GATEWAY_API_KEY);
  if (!hasKey && env.CLAUDE_CODE_OAUTH_TOKEN) return "claude-code";
  if (!env.ANTHROPIC_API_KEY && env.AI_GATEWAY_API_KEY) return "gateway:anthropic/claude-sonnet-5.5";
  return DEFAULT_MODEL;
}

/**
 * The credential a model spec needs, if it is missing. Checked in GitHub Actions before the
 * investigation starts, so a forgotten secret gives a clear message instead of a provider error.
 */
export function missingKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const spec = env.NIGHTSHIFT_MODEL || defaultSpec(env);
  const provider = spec.split(":")[0];
  const need: Record<string, string[]> = {
    anthropic: ["ANTHROPIC_API_KEY"],
    openai: ["OPENAI_API_KEY"],
    gateway: ["AI_GATEWAY_API_KEY", "VERCEL_OIDC_TOKEN"],
    "claude-code": ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"],
  };
  const names = need[provider];
  if (!names || names.some((n) => env[n])) return undefined;
  const nothing = !["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "AI_GATEWAY_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"].some(
    (n) => env[n],
  );
  return (
    (nothing
      ? "No model key is set, so nothing was investigated."
      : `NIGHTSHIFT_MODEL is "${spec}" but ${names[0]} is not set.`) +
    " Add a repository secret (Settings > Secrets and variables > Actions): ANTHROPIC_API_KEY, OPENAI_API_KEY or AI_GATEWAY_API_KEY," +
    " or use your Claude plan: run `claude setup-token` and save the token as CLAUDE_CODE_OAUTH_TOKEN."
  );
}

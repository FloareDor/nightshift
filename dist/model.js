import { gateway } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
export const DEFAULT_MODEL = "anthropic:claude-sonnet-5-5";
/**
 * "anthropic:claude-sonnet-5-5", "openai:<model>", or "gateway:<provider>/<model>"
 * (Vercel AI Gateway, one AI_GATEWAY_API_KEY for any provider, e.g. gateway:anthropic/claude-sonnet-5.5).
 * Without NIGHTSHIFT_MODEL, an AI_GATEWAY_API_KEY alone picks the gateway.
 */
export function resolveModel(spec = process.env.NIGHTSHIFT_MODEL || defaultSpec()) {
    const [provider, ...rest] = spec.split(":");
    const id = rest.join(":");
    if (provider === "anthropic")
        return anthropic(id);
    if (provider === "openai")
        return openai(id);
    if (provider === "gateway")
        return gateway(id);
    throw new Error(`unknown model provider "${provider}" in NIGHTSHIFT_MODEL=${spec}`);
}
function defaultSpec() {
    if (!process.env.ANTHROPIC_API_KEY && process.env.AI_GATEWAY_API_KEY)
        return "gateway:anthropic/claude-sonnet-5.5";
    return DEFAULT_MODEL;
}

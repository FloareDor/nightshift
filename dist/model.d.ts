import { type LanguageModel } from "ai";
export declare const DEFAULT_MODEL = "anthropic:claude-sonnet-5-5";
/**
 * "anthropic:claude-sonnet-5-5", "openai:<model>", or "gateway:<provider>/<model>"
 * (Vercel AI Gateway, one AI_GATEWAY_API_KEY for any provider, e.g. gateway:anthropic/claude-sonnet-5.5).
 * Without NIGHTSHIFT_MODEL, an AI_GATEWAY_API_KEY alone picks the gateway.
 */
export declare function resolveModel(spec?: string): LanguageModel;

import type { LanguageModel } from "ai";
export declare const DEFAULT_MODEL = "anthropic:claude-sonnet-5-5";
/** "anthropic:claude-sonnet-5-5" or "openai:<model>". Any AI SDK provider can be added here. */
export declare function resolveModel(spec?: string): LanguageModel;

/**
 * Rate-limit-aware retries. The AI SDK retries a couple of times a few seconds apart,
 * which is not enough for per-minute limits (free tiers, new accounts, busy orgs), so a
 * long investigation would die halfway. This waits as long as the provider asks.
 */

import type { LanguageModelV3 } from "@ai-sdk/provider";
import { type LanguageModel, wrapLanguageModel } from "ai";

export interface RetryOptions {
  attempts?: number;
  /** Give up if the provider asks us to wait longer than this. */
  maxWaitMs?: number;
  log?: (msg: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

/** How long to wait before retrying, or undefined if the error is not a rate limit / overload. */
export function retryDelayMs(err: unknown, attempt: number): number | undefined {
  const e = err as { statusCode?: number; responseHeaders?: Record<string, string>; message?: string; cause?: unknown };
  const msg = String(e?.message ?? "");
  const limited =
    e?.statusCode === 429 || e?.statusCode === 529 || /rate limit|too many requests|overloaded/i.test(msg);
  if (!limited) return undefined;
  const header = e?.responseHeaders?.["retry-after"] ?? e?.responseHeaders?.["Retry-After"];
  const fromHeader = header && /^\d+(\.\d+)?$/.test(header) ? Number(header) * 1000 : undefined;
  const fromMsg = msg.match(/retry (?:after|in) (\d+(?:\.\d+)?)\s*s/i);
  const base = fromHeader ?? (fromMsg ? Number(fromMsg[1]) * 1000 : Math.min(60_000, 5_000 * 2 ** attempt));
  return base + 1_000 + Math.floor(Math.random() * 1_000);
}

export function withRetry(model: LanguageModel, o: RetryOptions = {}): LanguageModel {
  if (typeof model === "string") return model;
  const attempts = o.attempts ?? 8;
  const maxWaitMs = o.maxWaitMs ?? 120_000;
  const sleep = o.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const log = o.log ?? ((m: string) => console.log(m));
  return wrapLanguageModel({
    model: model as LanguageModelV3,
    middleware: {
      specificationVersion: "v3",
      wrapGenerate: async ({ doGenerate }) => {
        for (let attempt = 0; ; attempt++) {
          try {
            return await doGenerate();
          } catch (err) {
            // the gateway nests the provider error
            const delay = retryDelayMs(err, attempt) ?? retryDelayMs((err as { cause?: unknown })?.cause, attempt);
            if (delay === undefined || attempt + 1 >= attempts || delay > maxWaitMs) throw err;
            log(`  rate limited, waiting ${Math.round(delay / 1000)}s (retry ${attempt + 1}/${attempts - 1})`);
            await sleep(delay);
          }
        }
      },
    },
  });
}

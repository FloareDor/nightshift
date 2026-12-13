import { describe, expect, it } from "vitest";
import type { Context } from "../src/agent/context.js";
import { userPrompt } from "../src/agent/prompt.js";
import type { ErrorEvent } from "../src/types.js";

const event = {
  v: 1,
  fingerprint: "1a2b3c4d",
  name: "TypeError",
  message: "x",
  stack: "",
  path: "/checkout",
  method: "GET",
  at: "2026-12-01T00:00:00Z",
} as ErrorEvent;
const ctx = { timeline: "", liveDiffStat: "", tests: "", frameLocations: "", notes: [] } as unknown as Context;

describe("regression note", () => {
  it("tells the agent the error came back and where to find the earlier fix", () => {
    const p = userPrompt(event, { ...ctx, regressionOf: 12 }, "");
    expect(p).toContain("# This error came back");
    expect(p).toContain('git log --all --grep "#12"');
    expect(p).toContain("nightshift/fix-1a2b3c4d");
  });

  it("says nothing for a new error", () => {
    expect(userPrompt(event, ctx, "")).not.toContain("came back");
  });
});

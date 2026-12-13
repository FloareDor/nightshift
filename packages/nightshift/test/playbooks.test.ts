import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPlaybooks } from "../src/agent/investigate.js";

describe("loadPlaybooks", () => {
  it("reads playbooks and the repo's agent rule files", () => {
    const cwd = mkdtempSync(join(tmpdir(), "nightshift-pb-"));
    mkdirSync(join(cwd, ".nightshift/playbooks"), { recursive: true });
    writeFileSync(join(cwd, ".nightshift/playbooks/payments.md"), "check Stripe status first");
    writeFileSync(join(cwd, "AGENTS.md"), "use pnpm");
    writeFileSync(join(cwd, "CLAUDE.md"), "never edit db/migrations");
    const all = loadPlaybooks(cwd);
    expect(all).toContain("## payments.md\ncheck Stripe status first");
    expect(all).toContain("## AGENTS.md\nuse pnpm");
    expect(all).toContain("never edit db/migrations");
    expect(loadPlaybooks(cwd, ["CLAUDE.md"])).not.toContain("db/migrations");
  });
});

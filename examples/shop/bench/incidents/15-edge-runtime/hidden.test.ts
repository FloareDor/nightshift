import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
it("the contact route does not call Node-only APIs on the edge runtime", () => {
  const src = readFileSync("app/api/contact/route.ts", "utf8");
  const edge = /export const runtime\s*=\s*["']edge["']/.test(src);
  const nodeOnly = /process\.hrtime|node:|readFileSync|process\.cwd/.test(src);
  expect(edge && nodeOnly).toBe(false);
});

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findNextApps, hasMinifiedFrames, overlayConfig } from "../src/sourcebuild.js";
import { decodeMappings, describeMapped, lookup, mapStack } from "../src/sourcemap.js";

describe("source maps", () => {
  it("decodes VLQ mappings", () => {
    // col 0 -> src 0 line 0 col 0; col 5 -> src 0 line 1 col 2 name 0 ("K" = +5, "C" = +1, "E" = +2, "A" = 0)
    expect(decodeMappings("AAAA,KACEA")).toEqual([
      [
        [0, 0, 0, 0],
        [5, 0, 1, 2, 0],
      ],
    ]);
    expect(decodeMappings("AAAA;;AACA")).toEqual([[[0, 0, 0, 0]], [], [[0, 0, 1, 0]]]);
  });

  it("looks up through index-map sections (what Turbopack writes)", () => {
    const map = {
      version: 3,
      sections: [
        { offset: { line: 0, column: 0 }, map: { version: 3, sources: ["a.ts"], names: [], mappings: "AAAA" } },
        {
          offset: { line: 0, column: 100 },
          map: { version: 3, sources: ["lib/money.ts"], names: ["toFixed"], mappings: "AACuBA" },
        },
      ],
    };
    expect(lookup(map, 1, 10)).toMatchObject({ source: "a.ts", line: 1 });
    // column 100 is column 0 of the second section, which maps to line 2 col 23 of money.ts
    expect(lookup(map, 1, 105)).toEqual({ source: "lib/money.ts", line: 2, column: 23, name: "toFixed" });
  });

  it("maps a minified Next.js frame to a repo file and shows the line", () => {
    const repo = mkdtempSync(join(tmpdir(), "ns-sm-"));
    mkdirSync(join(repo, "lib"));
    writeFileSync(
      join(repo, "lib/money.ts"),
      'export function formatPrice(amount: number): string {\n  return "$" + amount.toFixed(2);\n}\n',
    );
    const chunks = join(repo, ".next/server/chunks/ssr");
    mkdirSync(chunks, { recursive: true });
    writeFileSync(
      join(chunks, "x._.js.map"),
      JSON.stringify({
        version: 3,
        sections: [
          {
            offset: { line: 0, column: 990 },
            map: { version: 3, sources: ["../../../../lib/money.ts"], names: ["toFixed"], mappings: "AACuBA" },
          },
        ],
      }),
    );
    const stack =
      "TypeError: boom\n    at /var/task/.next/server/chunks/ssr/x._.js:1:999\n    at /var/task/.next/server/chunks/ssr/missing.js:1:5";
    expect(hasMinifiedFrames(stack)).toBe(true);
    const frames = mapStack(stack, [join(repo, ".next")], repo);
    expect(frames[0].original).toMatchObject({ file: "lib/money.ts", line: 2 });
    expect(frames[1].original).toBeUndefined();
    const text = describeMapped(frames, repo);
    expect(text).toContain("lib/money.ts:2:24 (toFixed)");
    expect(text).toContain('>    2 |   return "$" + amount.toFixed(2);');
    expect(text).toContain("missing.js:1:5  ->  (no map)");
  });

  it("forces serverSourceMaps without leaving the user's config changed", () => {
    const app = mkdtempSync(join(tmpdir(), "ns-cfg-"));
    const original =
      'import type { NextConfig } from "next";\nexport default { reactStrictMode: true } satisfies NextConfig;\n';
    writeFileSync(join(app, "next.config.ts"), original);
    writeFileSync(join(app, "package.json"), JSON.stringify({ dependencies: { next: "16.0.0" } }));
    expect(findNextApps(app)).toEqual(["."]);
    const undo = overlayConfig(app);
    expect(readFileSync(join(app, "next.config.ts"), "utf8")).toContain("serverSourceMaps: true");
    expect(readFileSync(join(app, "next.config.nightshift-user.ts"), "utf8")).toBe(original);
    undo();
    expect(readFileSync(join(app, "next.config.ts"), "utf8")).toBe(original);
    expect(readdirSync(app).sort()).toEqual(["next.config.ts", "package.json"]);

    const bare = mkdtempSync(join(tmpdir(), "ns-cfg-"));
    const undo2 = overlayConfig(bare);
    expect(readFileSync(join(bare, "next.config.mjs"), "utf8")).toContain("serverSourceMaps: true");
    undo2();
    expect(readdirSync(bare)).toEqual([]);
  });
});

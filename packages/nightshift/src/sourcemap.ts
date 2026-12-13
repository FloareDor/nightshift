/**
 * Maps minified production frames (`.next/server/chunks/ssr/x._.js:1:998`) back to source.
 *
 * In production Next.js stack traces point into minified server chunks, and Vercel does not
 * map them at runtime. Builds are deterministic, though: the investigate job rebuilds the live
 * commit with `experimental.serverSourceMaps` forced on, and if a chunk with the SAME content-hashed
 * filename comes out, its .map tells us the real file and line. No dependencies: a small VLQ
 * decoder that handles the index maps (`sections`) Turbopack writes.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

interface RawMap {
  version: number;
  sources?: string[];
  names?: string[];
  mappings?: string;
  sourceRoot?: string;
  sections?: { offset: { line: number; column: number }; map: RawMap }[];
}

export interface Original {
  source: string;
  line: number; // 1-based
  column: number; // 0-based
  name?: string;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]));

/** Decodes a `mappings` string into lines of [genCol, srcIdx, srcLine, srcCol, nameIdx?] segments. */
export function decodeMappings(mappings: string): number[][][] {
  const lines: number[][][] = [];
  let src = 0,
    srcLine = 0,
    srcCol = 0,
    name = 0;
  for (const lineStr of mappings.split(";")) {
    const segs: number[][] = [];
    let genCol = 0;
    for (const segStr of lineStr.split(",")) {
      if (!segStr) continue;
      const vals: number[] = [];
      let shift = 0,
        value = 0;
      for (const ch of segStr) {
        const d = B64_INDEX.get(ch);
        if (d === undefined) throw new Error(`bad mapping char ${ch}`);
        value += (d & 31) << shift;
        if (d & 32) {
          shift += 5;
        } else {
          vals.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      genCol += vals[0];
      if (vals.length >= 4) {
        src += vals[1];
        srcLine += vals[2];
        srcCol += vals[3];
        if (vals.length >= 5) name += vals[4];
        segs.push(vals.length >= 5 ? [genCol, src, srcLine, srcCol, name] : [genCol, src, srcLine, srcCol]);
      } else {
        segs.push([genCol]);
      }
    }
    lines.push(segs);
  }
  return lines;
}

/** line is 1-based, column 0-based (as in the generated file). */
export function lookup(map: RawMap, line: number, column: number): Original | undefined {
  if (map.sections) {
    // last section starting at or before the position
    let pick: (typeof map.sections)[number] | undefined;
    for (const s of map.sections) {
      const sl = s.offset.line + 1;
      if (sl < line || (sl === line && s.offset.column <= column)) pick = s;
      else break;
    }
    if (!pick) return undefined;
    const sl = pick.offset.line + 1;
    const innerLine = line - sl + 1;
    const innerCol = innerLine === 1 ? column - pick.offset.column : column;
    return lookup(pick.map, innerLine, innerCol);
  }
  if (!map.mappings) return undefined;
  const segs = decodeMappings(map.mappings)[line - 1];
  if (!segs?.length) return undefined;
  let best: number[] | undefined;
  for (const s of segs) {
    if (s[0] <= column) best = s;
    else break;
  }
  if (!best || best.length < 4) return undefined;
  const source = (map.sourceRoot ? map.sourceRoot.replace(/\/?$/, "/") : "") + (map.sources?.[best[1]] ?? "?");
  return { source, line: best[2] + 1, column: best[3], name: best.length >= 5 ? map.names?.[best[4]] : undefined };
}

const FRAME = /(?:\/|^|\s|\()(?:[^\s()]*\/)?\.next\/(server\/[^\s():]+\.js):(\d+):(\d+)/;

/** Every `.next` build dir under cwd (monorepos keep it in the app's folder). */
export function findNextDirs(cwd: string, depth = 3): string[] {
  const out: string[] = [];
  const walk = (dir: string, d: number) => {
    if (existsSync(join(dir, ".next", "server"))) out.push(join(dir, ".next"));
    if (d === 0) return;
    for (const e of safeReaddir(dir)) {
      if (e.startsWith(".") || e === "node_modules" || e === "dist") continue;
      const p = join(dir, e);
      if (isDir(p)) walk(p, d - 1);
    }
  };
  walk(cwd, depth);
  return out;
}

export interface MappedFrame {
  generated: string;
  original?: Original & { file: string };
}

/**
 * Maps the minified `.next/server/...` frames of a stack. `repoRoot` is used to turn the map's
 * relative sources into repo paths. Frames whose chunk is missing from the local build stay unmapped:
 * a different filename means different content, so the positions would be meaningless.
 */
export function mapStack(stack: string, nextDirs: string[], repoRoot: string): MappedFrame[] {
  const cache = new Map<string, RawMap | null>();
  const frames: MappedFrame[] = [];
  for (const line of stack.split("\n")) {
    const m = FRAME.exec(line);
    if (!m) continue;
    const [, rel, l, c] = m;
    const generated = `.next/${rel}:${l}:${c}`;
    let found: MappedFrame["original"];
    for (const nd of nextDirs) {
      const mapPath = join(nd, `${rel}.map`);
      if (!cache.has(mapPath)) cache.set(mapPath, existsSync(mapPath) ? safeJson(mapPath) : null);
      const map = cache.get(mapPath);
      if (!map) continue;
      const o = lookup(map, Number(l), Number(c) - 1);
      if (!o) continue;
      const abs = resolve(dirname(mapPath), o.source.replace(/^[a-z]+:\/\/\/?(\[project\]\/)?/i, ""));
      const file = relative(repoRoot, abs);
      found = { ...o, file: file.startsWith("..") ? o.source : file };
      break;
    }
    frames.push({ generated, original: found });
  }
  return frames;
}

/** "at discounted (lib/pricing.ts:41:12)" lines plus a few lines of source around the top mapped frame. */
export function describeMapped(frames: MappedFrame[], repoRoot: string): string {
  const mapped = frames.filter((f) => f.original && !f.original.file.includes("node_modules"));
  if (!mapped.length) return "";
  const lines = frames.map((f) =>
    f.original
      ? `${f.generated}  ->  ${f.original.file}:${f.original.line}:${f.original.column + 1}${f.original.name ? ` (${f.original.name})` : ""}`
      : `${f.generated}  ->  (no map)`,
  );
  const top = mapped[0].original!;
  const abs = join(repoRoot, top.file);
  if (existsSync(abs)) {
    const src = readFileSync(abs, "utf8").split("\n");
    const from = Math.max(1, top.line - 3),
      to = Math.min(src.length, top.line + 3);
    lines.push("", `${top.file}:`);
    for (let i = from; i <= to; i++)
      lines.push(`${i === top.line ? ">" : " "} ${String(i).padStart(4)} | ${src[i - 1]}`);
  }
  return lines.join("\n");
}

function safeJson(p: string): RawMap | null {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function safeReaddir(d: string): string[] {
  try {
    return readdirSync(d);
  } catch {
    return [];
  }
}
function isDir(p: string) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

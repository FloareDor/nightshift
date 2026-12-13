/**
 * Error grouping. One bug can throw thousands of errors with slightly different
 * messages ("cannot read 'id' of user 123" vs "... of user 456"). We normalize the
 * message and keep only the top frames (function + file, no line numbers, since
 * those move on every deploy) so all of them collapse into one group.
 *
 * Pure JS (no node:crypto) so it runs in the edge runtime too.
 */

const MAX_FRAMES = 5;

export function normalizeMessage(msg: string): string {
  return (
    msg
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<uuid>")
      // quoted values become <str>, but keep short identifiers like 'toFixed' (they tell bugs apart)
      .replace(/(["'`])((?:(?!\1).){0,200})\1/g, (m, _q, inner: string) =>
        /^[A-Za-z_$][\w$]{0,40}$/.test(inner) ? m : "<str>",
      )
      .replace(/https?:\/\/\S+/g, "<url>")
      .replace(/\b0x[0-9a-f]+\b/gi, "<hex>")
      .replace(/\b[0-9a-f]{12,}\b/gi, "<hex>")
      .replace(/\d+(\.\d+)?/g, "<n>")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 300)
  );
}

export interface Frame {
  fn: string;
  file: string;
}

/** Parses V8 stack lines like "at fn (file:1:2)" and "at file:1:2". */
export function parseFrames(stack: string): Frame[] {
  const frames: Frame[] = [];
  for (const line of stack.split("\n")) {
    const m = line.match(/^\s*at\s+(?:(.+?)\s+\()?(.+?):\d+:\d+\)?\s*$/);
    if (!m) continue;
    const fn = (m[1] ?? "<anon>").replace(/^async\s+/, "");
    const file = normalizeFile(m[2]);
    if (file.includes("node_modules") || file.startsWith("node:") || file.includes("next/dist")) continue;
    frames.push({ fn, file });
  }
  return frames;
}

export function normalizeFile(file: string): string {
  return file
    .replace(/^.*?(\.next\/|webpack-internal:\/\/\/|file:\/\/)/, "$1")
    .replace(/\/var\/task\//, "")
    .replace(/[-.][0-9a-f]{6,}(?=\.\w+$)/gi, "") // chunk hashes: page-3f9a2c.js -> page.js
    .replace(/\?.*$/, "");
}

/** FNV-1a 32 bit, hex. Good enough for grouping, not for security. */
export function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function fingerprint(name: string, message: string, stack: string, routePath?: string): string {
  const frames = parseFrames(stack).slice(0, MAX_FRAMES);
  const key = [name, normalizeMessage(message), routePath ?? "", ...frames.map((f) => `${f.fn}@${f.file}`)].join("|");
  return fnv1a(key);
}

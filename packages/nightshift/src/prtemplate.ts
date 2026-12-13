import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A repo can write its own PR text here. Without it, nightshift uses its default. */
export const PR_TEMPLATE = ".nightshift/pr.md";

export function loadPrTemplate(cwd: string): string | undefined {
  const p = join(cwd, PR_TEMPLATE);
  if (!existsSync(p)) return undefined;
  const text = readFileSync(p, "utf8").slice(0, 20_000);
  return text.trim() ? text : undefined;
}

/**
 * Fills `{{name}}` in the template. An optional first line `title: ...` sets the PR title.
 * Unknown names are left as they are, so a typo shows up in the PR instead of vanishing.
 * If the PR is for an issue and the template doesn't close it, `Fixes #N` is added at the end.
 */
export function renderPr(
  template: string,
  vars: Record<string, string>,
  defaultTitle: string,
  issue?: number,
): { title: string; body: string } {
  const fill = (s: string) => s.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k: string) => (k in vars ? vars[k] : m));
  let title = defaultTitle;
  let rest = template;
  const first = template.match(/^title:(.*)(\r?\n|$)/);
  if (first) {
    title = fill(first[1].trim()).replace(/\s+/g, " ").trim().slice(0, 250) || defaultTitle;
    rest = template.slice(first[0].length);
  }
  let body = fill(rest).trim();
  if (issue && !new RegExp(`(fix(es|ed)?|close[sd]?|resolve[sd]?)\\s+#${issue}\\b`, "i").test(body))
    body += `\n\nFixes #${issue}`;
  return { title, body };
}

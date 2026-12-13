/** The text nightshift writes: the issue, the report comment and the fix PR. */

import type { Analysis } from "./agent/investigate.js";
import type { GateResult } from "./gate.js";
import { GitHub } from "./github.js";
import { renderPr } from "./prtemplate.js";
import { shouldSuggestRevert } from "./revert.js";
import type { ErrorEvent, Finding } from "./types.js";

export function issueTitle(e: ErrorEvent) {
  return `[nightshift] ${e.name} on ${e.routePath ?? e.path}: ${e.message.slice(0, 80)}`;
}

export function issueBody(e: ErrorEvent) {
  return `${GitHub.marker(e.fingerprint)}
**${e.name}: ${e.message}**

- route: \`${e.method} ${e.routePath ?? e.path}\`
- first seen: ${e.at}
- live commit: ${e.sha ?? "unknown"}
- environment: ${e.env ?? "unknown"}

\`\`\`
${e.stack}
\`\`\`

nightshift is looking into this. Close the issue once it's fixed. If the error comes back, it will be reopened.`;
}

const VERDICT_LABEL: Record<Finding["verdict"], string> = {
  fix: "✅ Fixed (PR opened)",
  diagnosis: "🔎 Root cause found (no PR)",
  not_code: "⚙️ Not a code bug",
  unsure: "🤷 Not sure",
};

export function reportMarkdown(
  _e: ErrorEvent,
  f: Finding,
  gate: GateResult | undefined,
  prUrl: string | undefined,
  regression: boolean,
  a?: Pick<Analysis, "revert" | "signals">,
) {
  const label = f.verdict === "fix" && !prUrl ? "✅ Fix verified (PR not opened)" : VERDICT_LABEL[f.verdict];
  const parts = [
    `## ${label}: ${f.title}`,
    regression ? "_This is a regression: the same error was seen and closed before._\n" : "",
    f.summary,
    `\n**Root cause:** ${f.rootCause}`,
    f.culpritCommit ? `**Culprit commit:** ${f.culpritCommit}` : "",
    shouldSuggestRevert(a?.revert, f.suggestRevert)
      ? `**Suggestion:** revert ${a!.revert!.sha.slice(0, 7)} first (\`git revert ${a!.revert!.sha.slice(0, 7)}\` applies cleanly${a!.revert!.previousDeploySha ? `, or roll back to deploy ${a!.revert!.previousDeploySha.slice(0, 7)}` : ""}), then fix forward.`
      : "",
    a?.signals?.length ? `\n**Signals outside the code**\n${a.signals.map((x) => `- ${x}`).join("\n")}` : "",
    `**Confidence:** ${Math.round(f.confidence * 100)}%`,
    f.evidence.length ? `\n**Evidence**\n${f.evidence.map((x) => `- ${x}`).join("\n")}` : "",
    prUrl ? `\n**PR:** ${prUrl}` : "",
    gate && !gate.ok && gate.reasons.length ? `\n**Why no PR:** ${gate.reasons.join("; ")}` : "",
    gate && !gate.ok && gate.diff
      ? `\n<details><summary>Suggested patch (not verified)</summary>\n\n\`\`\`diff\n${gate.diff.slice(0, 15000)}\n\`\`\`\n</details>`
      : "",
  ];
  return parts.filter(Boolean).join("\n");
}

/** The PR title and body: the repo's .nightshift/pr.md if it has one, else nightshift's default. */
export function prText(
  template: string | undefined,
  e: ErrorEvent,
  f: Finding,
  gate: GateResult,
  branch: string,
  issue?: number,
) {
  const title = `fix: ${f.title}`;
  if (!template) return { title, body: prBody(e, f, gate, issue) };
  return renderPr(
    template,
    {
      title: f.title,
      summary: f.summary,
      root_cause: f.rootCause,
      culprit: f.culpritCommit ?? "",
      error: `${e.name}: ${e.message}`,
      route: `${e.method} ${e.routePath ?? e.path}`,
      first_seen: e.at,
      confidence: `${Math.round(f.confidence * 100)}%`,
      test_run: gate.proof,
      evidence: f.evidence.map((x) => `- ${x}`).join("\n"),
      issue: issue ? `#${issue}` : "",
      branch,
    },
    title,
    issue,
  );
}

function prBody(e: ErrorEvent, f: Finding, gate: GateResult, issue?: number) {
  return `${f.summary}

**Root cause:** ${f.rootCause}
${f.culpritCommit ? `**Introduced in:** ${f.culpritCommit}\n` : ""}**Error:** \`${e.name}: ${e.message}\` on \`${e.method} ${e.routePath ?? e.path}\`, first seen ${e.at}
**Confidence:** ${Math.round(f.confidence * 100)}%

**Test run** (by nightshift, without and with the fix)
\`\`\`
${gate.proof}
\`\`\`

**Evidence**
${f.evidence.map((x) => `- ${x}`).join("\n")}

${issue ? `Fixes #${issue}` : ""}

_Opened by nightshift. Review before merging: passing tests don't mean the fix is right._`;
}

/**
 * Cheap, deterministic prep work done BEFORE the agent starts, so the model spends
 * its budget reasoning instead of rediscovering basics:
 *   - change timeline: deploys + commits around the error, which commit was live
 *   - what changed in the live deploy vs the one before it
 *   - where the stack frames live in the source (works even when traces are compiled)
 */
import { exec } from "../exec.js";
import { parseFrames } from "../fingerprint.js";
import { detectTestCommand } from "../gate.js";
import type { Deployment } from "../github.js";
import { envKeysInCode, errorSignals, formatSignals, type Signal, vercelSignals } from "../signals.js";
import { mapProductionStack } from "../sourcebuild.js";
import type { ErrorEvent } from "../types.js";
import { asDeployments, type VercelContext } from "../vercel.js";

export interface Context {
  /** Lessons from .nightshift/lessons.md that match this error's route or files (prompt text). */
  lessons?: string;
  /** Set when this error was fixed before and came back: the issue number. */
  regressionOf?: number;
  timeline: string;
  liveDiffStat: string;
  frameLocations: string;
  previousLiveSha?: string;
  /** Minified production frames mapped back to source (empty when not needed or not possible). */
  mappedTrace: string;
  /** Hints that the cause is outside the code (config, outside services, infra). */
  signals: Signal[];
  signalsText: string;
  liveSha?: string;
  /** how tests run here: command, existing test files, runner config */
  tests: string;
  notes: string[];
}

export async function buildContext(
  event: ErrorEvent,
  cwd: string,
  deployments: Deployment[],
  opts: { sourceMaps?: boolean; vercel?: VercelContext } = {},
): Promise<Context> {
  const at = Date.parse(event.at);
  const notes: string[] = [];

  // first, while the tree is still clean: rebuild the live commit to map minified frames
  let mappedTrace = "";
  if (opts.sourceMaps !== false) {
    const m = await mapProductionStack(event.stack, cwd, event.sha);
    mappedTrace = m.text;
    notes.push(`source maps: ${m.note}`);
  }

  // Vercel knows production deploys better than GitHub's deployment API, when we have it
  const vercelDeploys = asDeployments(opts.vercel);
  if (vercelDeploys.length) deployments = vercelDeploys;
  const prod = deployments
    .filter((d) => /prod/i.test(d.environment))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

  const liveSha = event.sha ?? prod.find((d) => Date.parse(d.created_at) <= at)?.sha;
  const liveIdx = prod.findIndex((d) => d.sha === liveSha);
  const previousLiveSha = liveIdx >= 0 ? prod.slice(liveIdx + 1).find((d) => d.sha !== liveSha)?.sha : undefined;

  const log = await exec(`git log -n 20 --date=iso-strict --pretty=format:'%h|%H|%ad|%an|%s'`, { cwd });
  const lines: string[] = [];
  lines.push(`error first seen: ${event.at}`);
  for (const d of prod.slice(0, 6)) {
    const mins = Math.round((at - Date.parse(d.created_at)) / 60000);
    const rel = mins >= 0 ? `${mins} min before the error` : `${-mins} min after the error`;
    lines.push(
      `deploy ${d.sha.slice(0, 7)} to ${d.environment} at ${d.created_at} (${rel})${d.sha === liveSha ? "  <- LIVE when the error happened" : ""}`,
    );
  }
  lines.push("", "recent commits (newest first):");
  for (const l of log.out.split("\n").filter(Boolean)) {
    const [short, full, date, author, subject] = l.split("|");
    const tag =
      liveSha && full?.startsWith(liveSha.slice(0, 7))
        ? "  <- LIVE"
        : previousLiveSha && full?.startsWith(previousLiveSha.slice(0, 7))
          ? "  <- previous deploy"
          : "";
    lines.push(`${short} ${date} ${author}: ${subject}${tag}`);
  }

  let liveDiffStat = "(unknown: no previous deploy found)";
  if (liveSha && previousLiveSha) {
    const r = await exec(`git diff --stat ${previousLiveSha} ${liveSha}`, { cwd, maxOut: 4000 });
    liveDiffStat =
      r.code === 0
        ? `git diff --stat ${previousLiveSha.slice(0, 7)}..${liveSha.slice(0, 7)}\n${r.out}`
        : "(diff unavailable)";
  }

  const fns = [
    ...new Set(
      parseFrames(event.stack)
        .map((f) => f.fn)
        .filter((f) => /^[A-Za-z_$][\w$]{2,}$/.test(f) && !["Object", "Module", "<anon>"].includes(f)),
    ),
  ].slice(0, 5);
  const locs: string[] = [];
  for (const fn of fns) {
    const r = await exec(
      `git grep -n -E -e '(function|const|let|var|async function)[[:space:]]+${fn}\\b' -e '\\b${fn}[[:space:]]*[:=][[:space:]]*(async[[:space:]]*)?\\(' | head -5`,
      { cwd, maxOut: 1500 },
    );
    if (r.out.trim()) locs.push(`${fn}:\n${r.out.trim()}`);
  }

  const signals = errorSignals(event);
  if (opts.vercel) {
    const liveAt = prod.find((d) => d.sha === liveSha)?.created_at;
    signals.push(...vercelSignals(event, opts.vercel, await envKeysInCode(cwd), liveAt));
    if (opts.vercel.problems.length) notes.push(`vercel: ${opts.vercel.problems.join("; ")}`);
  }

  return {
    timeline: lines.join("\n"),
    tests: await describeTests(cwd),
    signals,
    signalsText: formatSignals(signals),
    liveSha,
    liveDiffStat,
    frameLocations: locs.join("\n\n") || "(no frame functions found in source; trace may be minified)",
    previousLiveSha,
    mappedTrace,
    notes,
  };
}

/** So the agent writes its regression test where the runner will pick it up. */
async function describeTests(cwd: string): Promise<string> {
  const cmd = detectTestCommand(cwd);
  const files = (
    await exec(`git ls-files | grep -E '\\.(test|spec)\\.[cm]?[jt]sx?$' | grep -v node_modules | head -12`, { cwd })
  ).out.trim();
  const cfg = (
    await exec(
      `for f in vitest.config.ts vitest.config.mts vitest.config.js vitest.config.mjs jest.config.js jest.config.ts; do [ -f "$f" ] && { echo "$f:"; head -20 "$f"; break; }; done`,
      { cwd },
    )
  ).out.trim();
  return [
    `test command: ${cmd ?? "(none found)"} (the fix gate runs exactly this)`,
    files ? `existing tests:\n${files}` : "no test files yet",
    cfg,
  ]
    .filter(Boolean)
    .join("\n\n");
}

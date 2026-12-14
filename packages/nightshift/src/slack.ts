import { type RevertInfo, shouldSuggestRevert } from "./revert.js";
import type { ErrorEvent, Finding } from "./types.js";

/**
 * The Slack message: what broke, why, which commit, and the PR (or why there isn't one).
 */
export interface SlackInput {
  event: ErrorEvent;
  finding: Finding;
  /** checked revert info: the "revert first" line only appears when it is real */
  revert?: RevertInfo;
  /** outside-the-code hints, strongest first */
  signals?: string[];
  repo?: string;
  prUrl?: string;
  issueUrl?: string;
  regression?: boolean;
  /** Subject line of the culprit commit, looked up by the caller. */
  commitSubject?: string;
}

export interface SlackMessage {
  text: string;
  blocks: unknown[];
  unfurl_links: false;
}

const SHA = /^[0-9a-f]{7,40}$/;

/** Text from the model or the error goes through this: no mentions, no fake links, no formatting tricks. */
export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function code(s: string): string {
  return `\`${esc(s).replace(/`/g, "'")}\``;
}

function oneLine(s: string, max = 280): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ") > max * 0.6 ? cut.lastIndexOf(" ") : cut.length)}…`;
}

const HEAD: Record<Finding["verdict"], (title: string) => string> = {
  fix: (t) => `*Fix ready: ${t}*`,
  diagnosis: (t) => `*Root cause found: ${t}*`,
  not_code: (t) => `*Not a code bug: ${t}*`,
  unsure: (t) => `*Not sure yet: ${t}*`,
};

export function slackMessage(i: SlackInput): SlackMessage {
  const { event: e, finding: f } = i;
  const title = esc(oneLine(f.title, 150));
  const sha = f.culpritCommit && SHA.test(f.culpritCommit) ? f.culpritCommit : undefined;
  const short = sha?.slice(0, 7);
  const commitRef =
    sha && i.repo ? `<https://github.com/${i.repo}/commit/${sha}|${short}>` : short ? code(short) : undefined;
  // Slack shows a date token in each reader's own time zone; the fallback text is UTC
  const atMs = Date.parse(e.at);
  const utc = `${new Date(atMs).toISOString().slice(11, 16)} UTC`;
  const when = Number.isNaN(atMs) ? utc : `<!date^${Math.floor(atMs / 1000)}^{time}|${utc}>`;
  const route = e.routePath ?? e.path;

  const lines: string[] = [];
  // without a checked revert (older saved runs) fall back to the model's word
  const revertFirst = i.revert
    ? shouldSuggestRevert(i.revert, f.suggestRevert) && f.verdict !== "not_code"
    : f.suggestRevert;
  if (revertFirst && commitRef)
    lines.push(
      `↩️ *Revert ${commitRef} first.* ${i.revert ? "It shipped in the live deploy and reverts cleanly." : "It looks like the deploy that started this."}`,
    );
  lines.push(`*Why* ${esc(oneLine(f.why || f.rootCause || f.summary, 200))}`);
  if (commitRef) lines.push(`*Commit* ${commitRef}${i.commitSubject ? ` ${esc(oneLine(i.commitSubject, 100))}` : ""}`);
  if (f.verdict === "fix" && i.prUrl) lines.push("*Proof* The new test fails without the fix and passes with it.");
  else if (f.verdict === "not_code") {
    // a config change on the timeline says what to fix, so it goes before a generic "auth failed"
    const strong = i.signals?.filter((x) => !x.startsWith("(weak)")) ?? [];
    const sig = strong.find((x) => /^Env var \S+ was (changed|added)/.test(x)) ?? strong[0];
    if (sig) lines.push(`*Signal* ${esc(oneLine(sig, 200))}`);
    lines.push("*No PR opened.* The cause is outside the code.");
  } else lines.push(`*No PR opened.* Confidence ${Math.round(f.confidence * 100)}%.`);

  const context = [
    code(e.name),
    code(`${e.method} ${route}`),
    when,
    e.env ? esc(e.env) : "",
    i.regression ? "regression" : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const buttons: unknown[] = [];
  if (i.prUrl)
    buttons.push({
      type: "button",
      text: { type: "plain_text", text: "Review fix PR" },
      url: i.prUrl,
      style: "primary",
    });
  if (i.issueUrl) buttons.push({ type: "button", text: { type: "plain_text", text: "Details" }, url: i.issueUrl });

  const blocks: unknown[] = [
    { type: "section", text: { type: "mrkdwn", text: HEAD[f.verdict](title) } },
    { type: "context", elements: [{ type: "mrkdwn", text: context }] },
    { type: "section", text: { type: "mrkdwn", text: lines.join("\n") } },
  ];
  if (buttons.length) blocks.push({ type: "actions", elements: buttons });

  // Notification / fallback text: plain, no markup.
  const plain =
    f.verdict === "fix" && i.prUrl
      ? `Fix PR ready: ${oneLine(f.title, 150)}`
      : f.verdict === "not_code"
        ? `Not a code bug: ${oneLine(f.title, 150)}`
        : oneLine(f.title, 150);
  return { text: esc(plain), blocks, unfurl_links: false };
}

export async function postSlack(webhook: string | undefined, msg: SlackMessage | string): Promise<void> {
  if (!webhook) return;
  const body = typeof msg === "string" ? { text: msg, unfurl_links: false } : msg;
  try {
    await fetch(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Slack being down should not fail the investigation
  }
}

/**
 * Script (one line of copy per screen):
 *   3:12 AM.  ·  Checkout is down.  ·  You're asleep. nightshift isn't.
 *   It reads the code and the history.  ·  The bug isn't where it crashed.
 *   It proves the fix.  ·  Then it opens a PR.  ·  Not a code bug? It says so.  ·  CTA
 * Everything shown in the product shots comes from examples/shop/demo-run (a real run).
 */
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import analysis from "./data/analysis.json";
import event from "./data/demo-event.json";
import slack from "./data/slack.json";
import { CUT, local, BEAT } from "./beats";
import { Card, Caret, Line, MONO, Note, Owl, Push, SANS, T, typed, useAt, useEyes, useRise, Wordmark } from "./ui";

const center: React.CSSProperties = { alignItems: "center", justifyContent: "center" };
const REAL = `real run · ${analysis.model}`;

/* 1 ─ 3:12 AM */
export function Clock() {
  const f = useCurrentFrame();
  const r = useRise(6, 20);
  return (
    <AbsoluteFill style={center}>
      <div style={{ fontFamily: SANS, fontWeight: 500, fontSize: 220, letterSpacing: -10, color: T.paper, ...r }}>
        3<span style={{ color: T.amber, opacity: Math.floor(f / 15) % 2 ? 0.25 : 1 }}>:</span>12
        <span style={{ fontSize: 80, letterSpacing: -2, color: T.dim, marginLeft: 24 }}>AM</span>
      </div>
    </AbsoluteFill>
  );
}

/* 2 ─ Checkout is down */
export function Down() {
  const f = useCurrentFrame();
  const url = "shop.example.com" + event.path;
  const doneTyping = 18 + url.length / 2.2;
  const shown = f > doneTyping + 6;
  const hit = useAt(doneTyping + 6, 10);
  const card = useRise(4);
  const err = useAt(doneTyping + 22);
  return (
    <AbsoluteFill style={{ alignItems: "center", paddingTop: 150 }}>
      <Line>Checkout is down.</Line>
      <Card style={{ width: 1180, marginTop: 64, ...card }}>
        <div style={{ padding: "18px 22px", borderBottom: `1px solid ${T.line}`, fontFamily: MONO, fontSize: 22, color: T.paper }}>
          <span style={{ color: T.faint }}>https://</span>
          {typed(url, f, 18, 2.2)}
          {!shown ? <Caret /> : null}
        </div>
        <div style={{ height: 300, display: "flex", flexDirection: "column", ...center }}>
          {shown ? (
            <div style={{ textAlign: "center", opacity: hit }}>
              <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 120, letterSpacing: -5, color: T.paper }}>500</div>
              <div style={{ fontFamily: SANS, fontSize: 26, color: T.dim, marginTop: 4 }}>Internal Server Error</div>
            </div>
          ) : null}
        </div>
      </Card>
      <div style={{ marginTop: 34, fontFamily: MONO, fontSize: 24, color: T.red, opacity: err }}>
        {event.name}: {event.message}
      </div>
    </AbsoluteFill>
  );
}

/* 3 ─ You're asleep. nightshift isn't. */
export function Awake() {
  const f = useCurrentFrame();
  const first = interpolate(f, [8, 22, 54, 64], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const open = local(CUT.awake, 18); // eyes open on the first kick
  const eyes = useEyes(open);
  const owlIn = useAt(open - 22, 18);
  const tag = useAt(local(CUT.awake, 19));
  const look = interpolate(f, [local(CUT.awake, 20), local(CUT.awake, 20) + 14], [0, -1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={center}>
      <div style={{ position: "absolute", opacity: first, fontFamily: SANS, fontWeight: 600, fontSize: 84, letterSpacing: -3, color: T.paper }}>You're asleep.</div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 40, opacity: owlIn }}>
        <Owl size={220} open={eyes} look={look} />
        <div style={{ opacity: tag, fontFamily: SANS, fontWeight: 600, fontSize: 84, letterSpacing: -3, color: T.paper }}>nightshift isn't.</div>
      </div>
    </AbsoluteFill>
  );
}

/* 4 ─ It reads the code and the history (the real trace) */
type Row = { tool: string; text: string; out?: string; tone?: string };

function rows(): Row[] {
  const list: Row[] = [];
  for (const t of analysis.trace as Array<{ tool?: string; input?: Record<string, unknown>; output?: string }>) {
    if (!t.tool || t.tool === "finish") continue;
    const inp = t.input ?? {};
    const out = (t.output ?? "").split("\n");
    if (t.tool === "bash") {
      const cmd = String(inp.command);
      // trimmed for length: directory listings, a mistyped test flag, and the check of the unrelated HEAD commit
      if (cmd === "ls -R" || cmd === "ls" || cmd.includes("--runInBand") || cmd.startsWith("git diff 6f42c3a")) continue;
      const code = out[0];
      let o = "";
      if (cmd.startsWith("npm test")) o = out.find((l) => /^\s*Tests\s+\d/.test(l))?.trim().replace(/\s+/g, " ") ?? "";
      if (cmd.startsWith("git log")) o = "3 commits";
      if (cmd.startsWith("git diff 01a3063")) o = `+ { "code": "SAVE10", "type": "percentage", … }`;
      list.push({ tool: "$", text: cmd.replace(/ -- data\/coupons.json.*$/, " -- data/coupons.json"), out: o, tone: code === "exit 0" ? T.dim : T.red });
    } else if (t.tool === "read_file") {
      list.push({ tool: "read", text: String(inp.path) });
    } else if (t.tool === "write_file") {
      list.push({ tool: "write", text: String(inp.path) });
    }
  }
  return list;
}

const ROWS = rows();
const GAP = BEAT; // one trace row per beat
const ROW0 = local(CUT.reads, 24);

export function Reads() {
  const f = useCurrentFrame();
  const shown = Math.min(ROWS.length, Math.max(0, Math.floor((f - ROW0) / GAP + 0.001) + 1));
  const culpritRow = ROWS.findIndex((r) => r.text.startsWith("git diff 01a3063"));
  const culprit = useAt(ROW0 + culpritRow * GAP + 8, 14);
  const H = 54;
  const visible = 10;
  const scroll = Math.max(0, shown - visible) * H;
  const done = useAt(ROW0 + ROWS.length * GAP + 6);
  const a = useRise(6);
  const b = useRise(16);
  return (
    <AbsoluteFill style={{ padding: "110px 120px" }}>
      <Line size={64}>It reads the code and the history.</Line>
      <div style={{ display: "flex", gap: 32, marginTop: 56 }}>
        <Card label="nightshift" style={{ flex: 1.5, ...a }}>
          <div style={{ padding: "18px 26px" }}>
            <div style={{ height: H * visible, overflow: "hidden" }}>
              <div style={{ transform: `translateY(${-scroll}px)` }}>
                {ROWS.slice(0, shown).map((r, i) => {
                  const p = interpolate(f, [ROW0 + i * GAP, ROW0 + 8 + i * GAP], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
                  return (
                    <div key={i} style={{ height: H, display: "flex", flexDirection: "column", justifyContent: "center", opacity: p }}>
                      <div style={{ fontFamily: MONO, fontSize: 21, color: T.paper, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        <span style={{ display: "inline-block", width: 78, color: r.tool === "write" ? T.amber : T.faint }}>{r.tool}</span>
                        {r.text}
                      </div>
                      {r.out ? <div style={{ fontFamily: MONO, fontSize: 16, color: r.tone, paddingLeft: 78, marginTop: 3 }}>{r.out}</div> : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </Card>
        <Card label="git log" style={{ flex: 1, alignSelf: "flex-start", ...b }}>
          <div style={{ padding: "14px 18px" }}>
            {[
              ["6f42c3a", "checkout: friendlier heading", "live"],
              ["01a3063", "marketing: add SAVE10 for the winter sale", "culprit"],
              ["0990efc", "shop: cart, checkout, coupons", ""],
            ].map(([sha, msg, tag]) => {
              const isC = tag === "culprit";
              return (
                <div key={sha} style={{ padding: "14px 12px", borderRadius: 10, background: isC ? `rgba(245,165,36,${0.1 * culprit})` : "transparent", display: "flex", gap: 14, alignItems: "baseline" }}>
                  <span style={{ fontFamily: MONO, fontSize: 19, color: isC && culprit > 0.5 ? T.amber : T.dim }}>{sha}</span>
                  <span style={{ fontFamily: SANS, fontSize: 20, color: T.paper, flex: 1 }}>{msg}</span>
                  {tag === "live" ? <span style={{ fontFamily: MONO, fontSize: 15, color: T.faint }}>live</span> : null}
                  {isC ? <span style={{ fontFamily: MONO, fontSize: 15, color: T.amber, opacity: culprit }}>culprit</span> : null}
                </div>
              );
            })}
          </div>
          <div style={{ borderTop: `1px solid ${T.line}`, padding: "18px 30px", fontFamily: MONO, fontSize: 18, color: T.amber, opacity: done }}>
            verdict: fix · confidence {Math.round(analysis.finding.confidence * 100)}%
          </div>
        </Card>
      </div>
      <Note>{REAL}</Note>
    </AbsoluteFill>
  );
}

/* 5 ─ The bug isn't where it crashed */
export function NotWhere() {
  const a = useRise(local(CUT.notWhere, 43));
  const b = useRise(local(CUT.notWhere, 44));
  return (
    <AbsoluteFill style={{ ...center, gap: 64 }}>
      <Line size={72}>The bug isn't where it crashed.</Line>
      <div style={{ display: "flex", gap: 28, alignItems: "stretch" }}>
        <Card label="crashed in" style={{ width: 520, ...a }}>
          <div style={{ padding: "26px 30px", fontFamily: MONO, fontSize: 26, color: T.dim }}>
            lib/money.ts
            <div style={{ color: T.paper, marginTop: 10 }}>amount.toFixed(2)</div>
          </div>
        </Card>
        <Card label="caused by 01a3063" tone={T.amber} style={{ width: 800, ...b }}>
          <div style={{ padding: "26px 30px", fontFamily: MONO, fontSize: 26, color: T.dim }}>
            data/coupons.json
            <div style={{ color: T.paper, marginTop: 10 }}>
              "type": <span style={{ color: T.amber }}>"percentage"</span>
              <span style={{ color: T.faint }}>{"  // code expects \"percent\""}</span>
            </div>
          </div>
        </Card>
      </div>
    </AbsoluteFill>
  );
}

/* 6 ─ It proves the fix */
function proof(which: "without" | "with") {
  const [a, b] = (analysis.gate.proof as string).split("with the fix: tests PASS");
  return (which === "without" ? a : b)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^(✓|❯)|^Tests\s+\d/.test(l))
    .map((l) => l.replace(/\s+/g, " "));
}

export function Proves() {
  const a = useRise(local(CUT.proves, 51));
  const b = useRise(local(CUT.proves, 53));
  const c = useRise(local(CUT.proves, 55));
  return (
    <AbsoluteFill style={{ ...center, gap: 64 }}>
      <Line size={72}>It proves the fix.</Line>
      <div style={{ display: "flex", gap: 28 }}>
        <Card label="without the fix" tone={T.red} style={{ width: 640, ...a }}>
          <ProofBody lines={proof("without")} head="FAIL" color={T.red} />
        </Card>
        <Card label="with the fix" tone={T.green} style={{ width: 640, ...b }}>
          <ProofBody lines={proof("with")} head="PASS" color={T.green} />
        </Card>
      </div>
      <div style={{ fontFamily: SANS, fontSize: 28, color: T.dim, ...c }}>Checked by nightshift. Not claimed by the model.</div>
      <Note>{REAL}</Note>
    </AbsoluteFill>
  );
}

function ProofBody({ lines, head, color }: { lines: string[]; head: string; color: string }) {
  return (
    <div style={{ padding: "24px 30px" }}>
      <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 56, letterSpacing: -2, color }}>{head}</div>
      {lines.map((l, i) => (
        <div key={i} style={{ fontFamily: MONO, fontSize: 19, color: T.dim, marginTop: 8, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {l}
        </div>
      ))}
    </div>
  );
}

/* 7 ─ Then it opens a PR */
const DIFF = [
  ["file", "data/coupons.json"],
  ["-", `  { "code": "SAVE10", "type": "percentage", "percent": 10 }`],
  ["+", `  { "code": "SAVE10", "type": "percent", "percent": 10 }`],
  ["gap", ""],
  ["file", "tests/coupons.test.ts"],
  ["+", `  it("applies SAVE10 percent coupon", () => {`],
  ["+", `    expect(discount(sub, coupon)).toBe(9);`],
  ["+", `  });`],
] as const;

export function OpensPR() {
  const f = useCurrentFrame();
  const card = useRise(14);
  const sub = useRise(60);
  return (
    <AbsoluteFill style={{ ...center, gap: 56 }}>
      <Line size={72}>Then it opens a PR.</Line>
      <Card style={{ width: 1280, ...card }}>
        <div style={{ padding: "22px 30px", borderBottom: `1px solid ${T.line}`, display: "flex", alignItems: "center", gap: 16 }}>
          <span style={{ width: 14, height: 14, borderRadius: 7, background: T.green }} />
          <span style={{ fontFamily: SANS, fontWeight: 600, fontSize: 28, color: T.paper }}>fix: {analysis.finding.title}</span>
          <span style={{ marginLeft: "auto", fontFamily: MONO, fontSize: 18, color: T.dim }}>nightshift/fix-{event.fingerprint}</span>
        </div>
        <div style={{ padding: "20px 30px 26px" }}>
          {DIFF.map(([k, text], i) => {
            const p = interpolate(f, [24 + i * 4, 34 + i * 4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
            if (k === "gap") return <div key={i} style={{ height: 16 }} />;
            const color = k === "+" ? T.green : k === "-" ? T.red : T.dim;
            return (
              <div key={i} style={{ fontFamily: MONO, fontSize: 21, whiteSpace: "pre", color, padding: "5px 0", opacity: p }}>
                {k === "file" ? text : `${k} ${text}`}
              </div>
            );
          })}
        </div>
      </Card>
      <div style={{ fontFamily: SANS, fontSize: 26, color: T.dim, ...sub }}>Root cause, culprit commit and proof in the description.</div>
    </AbsoluteFill>
  );
}

/* 7b ─ The Slack message, rendered from slack.json (output of nightshift's slackMessage() for the real run) */
function unesc(t: string) {
  return t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
function Mrkdwn({ text }: { text: string }) {
  // enough of Slack mrkdwn for our own messages: *bold*, `code`, <url|label>
  const parts = text.split(/(\*[^*]+\*|`[^`]+`|<[^>|]+\|[^>]+>)/g).filter(Boolean);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("*") ? (
          <b key={i} style={{ fontWeight: 600, color: T.paper }}>{unesc(p.slice(1, -1))}</b>
        ) : p.startsWith("`") ? (
          <span key={i} style={{ fontFamily: MONO, fontSize: "0.86em", color: T.paper, background: T.ink, border: `1px solid ${T.line}`, borderRadius: 6, padding: "1px 7px" }}>{unesc(p.slice(1, -1))}</span>
        ) : p.startsWith("<") ? (
          <span key={i} style={{ fontFamily: MONO, fontSize: "0.9em", color: T.amber }}>{unesc(p.slice(p.indexOf("|") + 1, -1))}</span>
        ) : (
          <span key={i}>{unesc(p)}</span>
        ),
      )}
    </>
  );
}
type Block = { type: string; text?: { text: string }; elements?: Array<{ text: string | { text: string } }> };
export function Slack() {
  const blocks = slack.blocks as Block[];
  const head = blocks.find((b) => b.type === "section")!.text!.text;
  const ctx = blocks.find((b) => b.type === "context")!.elements!.map((e) => e.text as string).join(" ");
  const body = blocks.filter((b) => b.type === "section")[1].text!.text.split("\n");
  const buttons = (blocks.find((b) => b.type === "actions")?.elements ?? []).map((e) => (e.text as { text: string }).text);
  const card = useRise(local(CUT.slack, 67));
  return (
    <AbsoluteFill style={{ ...center, gap: 56 }}>
      <Line size={72}>Then it tells you in Slack.</Line>
      <Card label="#oncall" style={{ width: 1240, ...card }}>
        <div style={{ display: "flex", gap: 22, padding: "26px 30px 30px" }}>
          <div style={{ width: 56, height: 56, borderRadius: 12, background: T.ink, border: `1px solid ${T.line}`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <Owl size={44} />
          </div>
          <div style={{ fontFamily: SANS, fontSize: 25, lineHeight: 1.5, color: T.dim, flex: 1 }}>
            <div style={{ marginBottom: 6 }}>
              <b style={{ fontWeight: 600, color: T.paper }}>nightshift</b>
              <span style={{ fontSize: 19, color: T.faint, marginLeft: 12 }}>3:16 AM</span>
            </div>
            <div style={{ fontSize: 28, color: T.paper }}><Mrkdwn text={head} /></div>
            <div style={{ fontSize: 19, marginTop: 6 }}><Mrkdwn text={ctx} /></div>
            {body.map((l, i) => (
              <div key={i} style={{ marginTop: 12, ...useRise(local(CUT.slack, 68) + i * 6) }}><Mrkdwn text={l} /></div>
            ))}
            <div style={{ display: "flex", gap: 12, marginTop: 22, ...useRise(local(CUT.slack, 70)) }}>
              {buttons.map((b, i) => (
                <div key={b} style={{ fontFamily: SANS, fontWeight: 600, fontSize: 21, padding: "9px 20px", borderRadius: 8, color: i === 0 ? T.ink : T.paper, background: i === 0 ? T.green : "transparent", border: `1px solid ${i === 0 ? T.green : T.line}` }}>{b}</div>
              ))}
            </div>
          </div>
        </div>
      </Card>
    </AbsoluteFill>
  );
}

/* 7c ─ what it's for */
export function Customers() {
  return (
    <AbsoluteFill style={{ ...center, gap: 22 }}>
      <Line size={72}>A tested fix is waiting</Line>
      <Line size={72} delay={local(CUT.customers, 76) - 4} color={T.dim}>
        before your customers notice.
      </Line>
    </AbsoluteFill>
  );
}

/* 8 ─ Not a code bug? */
export function NotCode() {
  return (
    <AbsoluteFill style={{ ...center, gap: 22 }}>
      <Line size={72}>Not a code bug?</Line>
      <Line size={72} delay={22} color={T.dim}>
        It says so instead of guessing.
      </Line>
    </AbsoluteFill>
  );
}

/* 9 ─ Yours to change */
const KNOBS: Array<[string, string, string]> = [
  ["AI_GATEWAY_API_KEY", "your key", "or Anthropic / OpenAI"],
  ["NIGHTSHIFT_MODEL", "gateway:openai/gpt-5.1", "any model you like"],
  ["NIGHTSHIFT_TEST_CMD", "npm test", "how it proves a fix"],
];
export function Yours() {
  const card = useRise(local(CUT.yours, 75));
  return (
    <AbsoluteFill style={{ ...center, gap: 56 }}>
      <Line size={72}>Your key. Your model. Your Actions.</Line>
      <Card label="repo settings · secrets and variables" style={{ width: 1300, ...card }}>
        <div style={{ padding: "18px 30px 24px" }}>
          {KNOBS.map(([k, v, why], i) => (
            <div key={k} style={{ display: "flex", fontFamily: MONO, fontSize: 26, lineHeight: "60px", ...useRise(local(CUT.yours, 76 + i)) }}>
              <span style={{ width: 400, flexShrink: 0, color: T.paper }}>{k}</span>
              <span style={{ width: 430, flexShrink: 0, color: T.amber }}>{v}</span>
              <span style={{ color: T.faint, whiteSpace: "nowrap" }}>{why}</span>
            </div>
          ))}
        </div>
      </Card>
      <div style={{ fontFamily: SANS, fontSize: 30, color: T.dim, ...useRise(local(CUT.yours, 80)) }}>No server, no account. About 1,500 lines of TypeScript you can read.</div>
    </AbsoluteFill>
  );
}

/* 10 ─ CTA */
export function Cta() {
  const f = useCurrentFrame();
  const eyes = useEyes(4);
  const r0 = useRise(0);
  const r1 = useRise(14);
  const r2 = useRise(26);
  const r3 = useRise(70);
  const r4 = useRise(90);
  return (
    <AbsoluteFill style={center}>
      <div style={{ display: "flex", alignItems: "center", gap: 30, ...r0 }}>
        <Owl size={120} open={eyes} />
        <Wordmark size={110} />
      </div>
      <div style={{ fontFamily: SANS, fontSize: 32, color: T.dim, marginTop: 26, ...r1 }}>Open source. Runs in your GitHub Actions.</div>
      <div style={{ marginTop: 60, fontFamily: MONO, fontSize: 34, color: T.paper, border: `1px solid ${T.line}`, background: T.surface, borderRadius: 12, padding: "20px 34px", minWidth: 460, ...r2 }}>
        <span style={{ color: T.faint }}>$ </span>
        {typed("npx nightshift init", f, 36, 1.5)}
        <Caret />
      </div>
      <div style={{ marginTop: 36, fontFamily: MONO, fontSize: 24, color: T.amber, ...r3 }}>github.com/FloareDor/nightshift</div>
      <div style={{ position: "absolute", bottom: 48, fontFamily: MONO, fontSize: 16, color: T.faint, ...r4 }}>
        Demo: a real run on examples/shop · {analysis.model} · {analysis.steps} steps
      </div>
    </AbsoluteFill>
  );
}

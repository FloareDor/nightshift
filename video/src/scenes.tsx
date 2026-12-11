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
import notCode from "./data/slack-notcode.json";
import notCodeRun from "./data/notcode-run.json";
import bench from "./data/bench.json";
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
  const open = local(CUT.awake, 5); // eyes open on the first kick
  const eyes = useEyes(open);
  const owlIn = useAt(open - 22, 18);
  const tag = useAt(local(CUT.awake, 6));
  const look = interpolate(f, [local(CUT.awake, 7), local(CUT.awake, 7) + 14], [0, -1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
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
const GAP = BEAT / 2; // two trace rows per beat
const ROW0 = local(CUT.reads, 1);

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
  const a = useRise(local(CUT.notWhere, 1));
  const b = useRise(local(CUT.notWhere, 2));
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
  const a = useRise(local(CUT.proves, 1));
  const b = useRise(local(CUT.proves, 3));
  const c = useRise(local(CUT.proves, 5));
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

/* 7b ─ The Slack message, rendered from slack.json (output of nightshift's slackMessage() for the real run) */
function unesc(t: string) {
  return t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
function Mrkdwn({ text }: { text: string }) {
  // enough of Slack mrkdwn for our own messages: *bold*, `code`, <url|label>
  // <!date^unix^{time}|fallback>: Slack shows the reader's local time; the demo's reader is on the same clock as the opening (UTC)
  text = text.replace(/<!date\^(\d+)\^\{time\}\|[^>]*>/g, (_, u) => new Date(Number(u) * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }));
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
type Msg = { blocks: unknown[] };

/** A Slack message as Slack would show it, sized by `scale` (1 = 20px body). Lines rise from `start`. */
function SlackCard({ msg, scale, start, width, time }: { msg: Msg; scale: number; start: number; width: number; time: string }) {
  const blocks = msg.blocks as Block[];
  const sections = blocks.filter((b) => b.type === "section");
  const head = sections[0].text!.text;
  const ctx = blocks.find((b) => b.type === "context")!.elements!.map((e) => e.text as string).join(" ");
  const body = sections[1].text!.text.split("\n");
  const buttons = (blocks.find((b) => b.type === "actions")?.elements ?? []).map((e) => (e.text as { text: string }).text);
  const card = useRise(start);
  const px = (n: number) => n * scale;
  return (
    <Card label="#oncall" style={{ width, ...card }}>
      <div style={{ display: "flex", gap: px(18), padding: `${px(20)}px ${px(24)}px ${px(26)}px` }}>
        <div style={{ width: px(48), height: px(48), borderRadius: px(10), background: T.ink, border: `1px solid ${T.line}`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <Owl size={px(38)} />
        </div>
        <div style={{ fontFamily: SANS, fontSize: px(20), lineHeight: 1.45, color: T.dim, flex: 1, minWidth: 0 }}>
          <div style={{ marginBottom: px(4) }}>
            <b style={{ fontWeight: 600, color: T.paper }}>nightshift</b>
            <span style={{ fontSize: px(16), color: T.faint, marginLeft: px(10) }}>{time}</span>
          </div>
          <div style={{ fontSize: px(25), fontWeight: 500, color: T.paper }}><Mrkdwn text={head} /></div>
          <div style={{ fontSize: px(16), marginTop: px(4) }}><Mrkdwn text={ctx} /></div>
          {body.map((l, i) => (
            <div key={i} style={{ marginTop: px(10), ...useRise(start + 10 + i * 6) }}><Mrkdwn text={l} /></div>
          ))}
          {buttons.length ? (
            <div style={{ display: "flex", gap: px(10), marginTop: px(18), ...useRise(start + 12 + body.length * 6) }}>
              {buttons.map((b, i) => (
                <div key={b} style={{ fontFamily: SANS, fontWeight: 600, fontSize: px(18), padding: `${px(8)}px ${px(18)}px`, borderRadius: px(8), color: i === 0 ? T.ink : T.paper, background: i === 0 ? T.green : "transparent", border: `1px solid ${i === 0 ? T.green : T.line}` }}>{b}</div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

export function Ships() {
  const f = useCurrentFrame();
  const prIn = local(CUT.ships, 1);
  const prRows = prIn + 8;
  const slackIn = local(CUT.ships, 6);
  // the PR steps back as the Slack message lands on top of it, like a notification
  const back = useAt(slackIn - 4, 14);
  const pr = useRise(prIn);
  const slackRise = useAt(slackIn, 16);
  return (
    <AbsoluteFill style={{ ...center, gap: 36, paddingBottom: 60 }}>
      <Line size={64}>Opens a PR. Tells you in Slack.</Line>
      <div style={{ position: "relative", width: 1640, height: 760 }}>
        <div style={{ position: "absolute", top: 0, left: 0, right: 0, display: "flex", justifyContent: "center", ...pr }}>
          <Card style={{ width: 1280, opacity: 1 - back * 0.6, transform: `scale(${1 - back * 0.12})`, transformOrigin: "top center" }}>
            <div style={{ padding: "24px 32px", borderBottom: `1px solid ${T.line}`, display: "flex", alignItems: "center", gap: 16 }}>
              <span style={{ width: 16, height: 16, borderRadius: 8, background: T.green, flexShrink: 0 }} />
              <span style={{ fontFamily: SANS, fontWeight: 600, fontSize: 34, color: T.paper, whiteSpace: "nowrap" }}>fix: {analysis.finding.title}</span>
            </div>
            <div style={{ padding: "12px 32px 0", fontFamily: MONO, fontSize: 20, color: T.faint }}>nightshift/fix-{event.fingerprint}</div>
            <div style={{ padding: "14px 32px 28px" }}>
              {DIFF.map(([k, text], i) => {
                const p = interpolate(f, [prRows + i * 3, prRows + 8 + i * 3], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
                if (k === "gap") return <div key={i} style={{ height: 14 }} />;
                const color = k === "+" ? T.green : k === "-" ? T.red : T.dim;
                return (
                  <div key={i} style={{ fontFamily: MONO, fontSize: 25, whiteSpace: "pre", color, padding: "5px 0", opacity: p }}>
                    {k === "file" ? text : `${k} ${text}`}
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
        <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, opacity: slackRise, transform: `translateY(${(1 - slackRise) * 60}px)`, boxShadow: "0 -24px 60px rgba(0,0,0,0.55)", borderRadius: 16 }}>
          <SlackCard msg={slack} scale={1.5} start={slackIn} width={1640} time="3:16 AM" />
        </div>
      </div>
      <Note>{REAL}</Note>
    </AbsoluteFill>
  );
}

/* 8 ─ Not a code bug? slack-notcode.json is slackMessage() for a real run on bench incident 16 (Stripe key rotated in Vercel) */
export function NotCode() {
  return (
    <AbsoluteFill style={{ ...center, gap: 44 }}>
      <div style={{ display: "flex", gap: 22, alignItems: "baseline" }}>
        <Line size={68}>Not a code bug?</Line>
        <Line size={68} delay={10} color={T.dim}>It says so.</Line>
      </div>
      <SlackCard msg={notCode} scale={1.6} start={local(CUT.notCode, 1)} width={1640} time="3:14 AM" />
      <Note>{`real run · ${notCodeRun.model} · bench incident 16`}</Note>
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
  const card = useRise(local(CUT.yours, 1));
  return (
    <AbsoluteFill style={{ ...center, gap: 56 }}>
      <Line size={72}>Your key. Your model. Your Actions.</Line>
      <Card label="repo settings · secrets and variables" style={{ width: 1300, ...card }}>
        <div style={{ padding: "18px 30px 24px" }}>
          {KNOBS.map(([k, v, why], i) => (
            <div key={k} style={{ display: "flex", fontFamily: MONO, fontSize: 26, lineHeight: "60px", ...useRise(local(CUT.yours, 2 + i)) }}>
              <span style={{ width: 400, flexShrink: 0, color: T.paper }}>{k}</span>
              <span style={{ width: 430, flexShrink: 0, color: T.amber }}>{v}</span>
              <span style={{ color: T.faint, whiteSpace: "nowrap" }}>{why}</span>
            </div>
          ))}
        </div>
      </Card>
      <div style={{ fontFamily: SANS, fontSize: 30, color: T.dim, ...useRise(local(CUT.yours, 5)) }}>No server, no account. About 2,500 lines of TypeScript you can read.</div>
    </AbsoluteFill>
  );
}

/* 10 ─ CTA (short: the logo holds about 3.5s) */
export function Cta() {
  const f = useCurrentFrame();
  const eyes = useEyes(2);
  const r0 = useRise(0);
  const r1 = useRise(6);
  const r2 = useRise(10);
  const r3 = useRise(30);
  return (
    <AbsoluteFill style={center}>
      <div style={{ display: "flex", alignItems: "center", gap: 30, ...r0 }}>
        <Owl size={120} open={eyes} />
        <Wordmark size={110} />
      </div>
      <div style={{ fontFamily: SANS, fontSize: 34, color: T.dim, marginTop: 26, ...r1 }}>Open source on-call for Next.js. Runs in your GitHub Actions.</div>
      <div style={{ marginTop: 52, fontFamily: MONO, fontSize: 38, color: T.paper, border: `1px solid ${T.line}`, background: T.surface, borderRadius: 12, padding: "20px 34px", minWidth: 500, ...r2 }}>
        <span style={{ color: T.faint }}>$ </span>
        {typed("npx nightshift init", f, 14, 1)}
        <Caret />
      </div>
      {bench.line ? <div style={{ marginTop: 40, fontFamily: SANS, fontSize: 32, color: T.amber, ...r3 }}>{bench.line}</div> : null}
      <div style={{ position: "absolute", bottom: 48, fontFamily: MONO, fontSize: 24, color: T.faint, ...r3 }}>github.com/FloareDor/nightshift</div>
    </AbsoluteFill>
  );
}

/**
 * Script (one line of copy per screen):
 *   3:12 AM.  ·  Checkout is down.  ·  You're asleep. nightshift isn't.
 *   It reads the code and the history.  ·  The bug isn't where it crashed.
 *   It proves the fix.  ·  Then it opens a PR.  ·  Not a code bug? It says so.  ·  It learns from your reviews.  ·  CTA
 * Everything shown in the product shots comes from examples/shop/demo-run (a real run).
 */
import type React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { BEAT, CUT, FADE, local } from "./beats";
import analysis from "./data/analysis.json";
import bench from "./data/bench.json";
import event from "./data/demo-event.json";
import slack from "./data/slack.json";
import notCode from "./data/slack-notcode.json";
import { Arrow, Burst, CHALK, Moon, OwlSketch, Sketch, Star, Tick, useDraw, Zzz } from "./sketch";
import { hand } from "./style";
import { Card, Caret, Line, MONO, Note, Owl, SANS, T, typed, useAt, useEyes, useRise, Wordmark } from "./ui";

const center: React.CSSProperties = { alignItems: "center", justifyContent: "center" };
const REAL = "real run"; // model and run details stay in src/data for anyone who checks

/* 1 ─ 3:12 AM: the owl asleep on the clock, a moon, a few stars */
const STARS: Array<[number, number, number]> = [
  [180, 160, 30],
  [420, 90, 22],
  [1500, 260, 26],
  [1700, 120, 20],
  [300, 820, 18],
  [1620, 860, 24],
  [980, 70, 18],
];
function Sky() {
  const f = useCurrentFrame();
  return (
    <>
      <div style={{ position: "absolute", right: 170, top: 90 }}>
        <Moon size={120} />
      </div>
      {STARS.map(([x, y, sz], i) => (
        <div key={i} style={{ position: "absolute", left: x, top: y }}>
          <Star size={sz} seed={9 + i} twinkle={(Math.sin(f / 9 + i * 1.7) + 1) / 2} />
        </div>
      ))}
    </>
  );
}

export function Clock() {
  const f = useCurrentFrame();
  const r = useRise(4, 18);
  const owl = useRise(12, 16);
  return (
    <AbsoluteFill style={center}>
      <Sky />
      <div style={{ position: "relative", ...r }}>
        <div style={{ ...hand(300), color: CHALK, lineHeight: 1 }}>
          3<span style={{ color: T.amber, opacity: Math.floor(f / 15) % 2 ? 0.25 : 1 }}>:</span>12
          <span style={{ fontSize: 110, color: T.dim, marginLeft: 26 }}>AM</span>
        </div>
        <div style={{ position: "absolute", left: 250, top: -96, ...owl }}>
          <OwlSketch size={120} open={0} />
          <div style={{ position: "absolute", left: 100, top: -86 }}>
            <Zzz size={30} />
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
}

/* 2 ─ Checkout is down */
export function Down() {
  const f = useCurrentFrame();
  const url = `shop.example.com${event.path}`;
  const doneTyping = 18 + url.length / 2.2;
  const shown = f > doneTyping + 6;
  const hit = useAt(doneTyping + 6, 10);
  const card = useRise(4);
  const err = useAt(doneTyping + 22);
  const hitAt = doneTyping + 6;
  const k = Math.max(0, f - hitAt);
  const shake = f >= hitAt ? Math.sin(k * 2.1) * 3 * Math.exp(-k / 6) : 0;
  const twitch = f >= hitAt + 4 ? Math.sin((f - hitAt - 4) * 1.6) * 7 * Math.exp(-(f - hitAt - 4) / 5) : 0;
  return (
    <AbsoluteFill style={{ alignItems: "center", paddingTop: 150 }}>
      <Line>Checkout is down.</Line>
      <div style={{ position: "absolute", left: 110, bottom: -40, transform: `rotate(${-8 + twitch}deg)` }}>
        <OwlSketch size={150} open={0} seed={23} />
        <div style={{ position: "absolute", left: 120, top: -70 }}>
          <Zzz size={24} />
        </div>
      </div>
      <Card
        style={{ width: 1180, marginTop: 64, ...card, transform: `${card.transform ?? ""} translateX(${shake * 4}px)` }}
      >
        <div
          style={{
            padding: "18px 22px",
            borderBottom: `1px solid ${T.line}`,
            fontFamily: MONO,
            fontSize: 22,
            color: T.paper,
          }}
        >
          <span style={{ color: T.faint }}>https://</span>
          {typed(url, f, 18, 2.2)}
          {!shown ? <Caret /> : null}
        </div>
        <div style={{ height: 300, display: "flex", flexDirection: "column", ...center }}>
          {shown ? (
            <div style={{ textAlign: "center", opacity: hit }}>
              <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 120, letterSpacing: -5, color: T.paper }}>
                500
              </div>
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
  const open = local(CUT.awake, 5); // eyes open on a beat
  const eyes = useEyes(open);
  const owlIn = useAt(open - 22, 18);
  const tag = useAt(local(CUT.awake, 6));
  const look = interpolate(f, [local(CUT.awake, 7), local(CUT.awake, 7) + 14], [0, -1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const word: React.CSSProperties = { ...hand(110), color: CHALK };
  return (
    <AbsoluteFill style={center}>
      <Sky />
      <div style={{ position: "absolute", opacity: first, ...word }}>You're asleep.</div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 30, opacity: owlIn }}>
        <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Burst size={330} at={open} />
          <OwlSketch size={230} open={eyes} look={look} seed={25} />
        </div>
        <div style={{ opacity: tag, ...word }}>nightshift takes a look.</div>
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
      if (cmd === "ls -R" || cmd === "ls" || cmd.includes("--runInBand") || cmd.startsWith("git diff 6f42c3a"))
        continue;
      const code = out[0];
      let o = "";
      if (cmd.startsWith("npm test"))
        o =
          out
            .find((l) => /^\s*Tests\s+\d/.test(l))
            ?.trim()
            .replace(/\s+/g, " ") ?? "";
      if (cmd.startsWith("git log")) o = "3 commits";
      if (cmd.startsWith("git diff 01a3063")) o = `+ { "code": "SAVE10", "type": "percentage", … }`;
      list.push({
        tool: "$",
        text: cmd.replace(/ -- data\/coupons.json.*$/, " -- data/coupons.json"),
        out: o,
        tone: code === "exit 0" ? T.dim : T.red,
      });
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
  const peek = useAt(local(CUT.reads, 3), 14);
  return (
    <AbsoluteFill style={{ padding: "110px 120px" }}>
      <Line size={64}>It reads the trace, the code and recent commits.</Line>
      <div style={{ display: "flex", gap: 32, marginTop: 100 }}>
        <div style={{ position: "relative", flex: 1.5, display: "flex", ...a }}>
          <div
            style={{
              position: "absolute",
              right: 70,
              top: -82,
              zIndex: 0,
              transform: `translateY(${(1 - peek) * 70}px)`,
              opacity: peek,
            }}
          >
            <OwlSketch size={120} look={Math.sin(f / 7) * 0.9} lookY={0.8} seed={27} />
          </div>
          <Card label="nightshift" style={{ flex: 1, zIndex: 1 }}>
            <div style={{ padding: "18px 26px" }}>
              <div style={{ height: H * visible, overflow: "hidden" }}>
                <div style={{ transform: `translateY(${-scroll}px)` }}>
                  {ROWS.slice(0, shown).map((r, i) => {
                    const p = interpolate(f, [ROW0 + i * GAP, ROW0 + 8 + i * GAP], [0, 1], {
                      extrapolateLeft: "clamp",
                      extrapolateRight: "clamp",
                    });
                    return (
                      <div
                        key={i}
                        style={{
                          height: H,
                          display: "flex",
                          flexDirection: "column",
                          justifyContent: "center",
                          opacity: p,
                        }}
                      >
                        <div
                          style={{
                            fontFamily: MONO,
                            fontSize: 21,
                            color: T.paper,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          <span
                            style={{
                              display: "inline-block",
                              width: 78,
                              color: r.tool === "write" ? T.amber : T.faint,
                            }}
                          >
                            {r.tool}
                          </span>
                          {r.text}
                        </div>
                        {r.out ? (
                          <div style={{ fontFamily: MONO, fontSize: 16, color: r.tone, paddingLeft: 78, marginTop: 3 }}>
                            {r.out}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </Card>
        </div>
        <Card label="git log" style={{ flex: 1, alignSelf: "flex-start", ...b }}>
          <div style={{ padding: "14px 18px" }}>
            {[
              ["6f42c3a", "checkout: friendlier heading", "live"],
              ["01a3063", "marketing: add SAVE10 for the winter sale", "culprit"],
              ["0990efc", "shop: cart, checkout, coupons", ""],
            ].map(([sha, msg, tag]) => {
              const isC = tag === "culprit";
              return (
                <div
                  key={sha}
                  style={{
                    padding: "14px 12px",
                    borderRadius: 10,
                    background: isC ? `rgba(245,165,36,${0.1 * culprit})` : "transparent",
                    display: "flex",
                    gap: 14,
                    alignItems: "baseline",
                  }}
                >
                  {isC ? (
                    <span style={{ fontFamily: MONO, fontSize: 19, color: culprit > 0.5 ? T.amber : T.dim }}>
                      {sha}
                    </span>
                  ) : (
                    <span style={{ fontFamily: MONO, fontSize: 19, color: T.dim }}>{sha}</span>
                  )}
                  <span style={{ fontFamily: SANS, fontSize: 20, color: T.paper, flex: 1 }}>{msg}</span>
                  {tag === "live" ? <span style={{ fontFamily: MONO, fontSize: 15, color: T.faint }}>live</span> : null}
                  {isC ? (
                    <span style={{ fontFamily: MONO, fontSize: 15, color: T.amber, opacity: culprit }}>culprit</span>
                  ) : null}
                </div>
              );
            })}
          </div>
          <div
            style={{
              borderTop: `1px solid ${T.line}`,
              padding: "18px 30px",
              fontFamily: MONO,
              fontSize: 18,
              color: T.amber,
              opacity: done,
            }}
          >
            verdict: fix · confidence {Math.round(analysis.finding.confidence * 100)}%
          </div>
        </Card>
      </div>
      <Note>{REAL}</Note>
    </AbsoluteFill>
  );
}

/* 5 ─ The bug isn't where it crashed: an arrow from the crash to the real cause */
export function NotWhere() {
  const a = useRise(local(CUT.notWhere, 1));
  const b = useRise(local(CUT.notWhere, 2));
  return (
    <AbsoluteFill style={{ ...center, gap: 90, paddingBottom: 140 }}>
      <Line size={64}>It traces the crash back to the commit that caused it.</Line>
      <div style={{ position: "relative", display: "flex", gap: 60, alignItems: "stretch" }}>
        <Sketch w={1380} h={10} style={{ position: "absolute", left: 0, top: "100%" }}>
          <Arrow
            pts={[
              [250, 18],
              [470, 130],
              [800, 128],
              [1010, 24],
            ]}
            at={local(CUT.notWhere, 3)}
            dur={12}
          />
        </Sketch>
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
              <span style={{ color: T.faint }}>{'  // code expects "percent"'}</span>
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
  const f = useCurrentFrame();
  const owl = useAt(local(CUT.proves, 3), 10);
  const n0 = local(CUT.proves, 4) + 6;
  const nod = f > n0 ? Math.sin((f - n0) / 3) * 9 * Math.exp(-(f - n0) / 14) : 0;
  return (
    <AbsoluteFill style={{ ...center, gap: 64 }}>
      <Line size={60}>It reproduces the bug in a failing test, then writes the fix.</Line>
      <div style={{ display: "flex", gap: 28 }}>
        <Card label="without the fix" tone={T.red} style={{ width: 640, ...a }}>
          <ProofBody
            lines={proof("without")}
            head="FAIL"
            color={T.red}
            mark={<Tick cross color={T.red} size={64} at={local(CUT.proves, 2)} />}
          />
        </Card>
        <Card label="with the fix" tone={T.green} style={{ width: 640, ...b }}>
          <ProofBody
            lines={proof("with")}
            head="PASS"
            color={T.green}
            mark={<Tick color={T.green} size={70} at={local(CUT.proves, 4)} />}
          />
        </Card>
      </div>
      <div style={{ ...hand(46, 600), color: CHALK, ...c }}>
        nightshift runs the test both ways before opening a PR.
      </div>
      <div
        style={{
          position: "absolute",
          left: 110,
          bottom: 40,
          transform: `rotate(${nod}deg)`,
          transformOrigin: "50% 90%",
          opacity: owl,
        }}
      >
        <OwlSketch size={120} look={0.6} seed={29} />
      </div>
      <Note>{REAL}</Note>
    </AbsoluteFill>
  );
}

function ProofBody({
  lines,
  head,
  color,
  mark,
}: {
  lines: string[];
  head: string;
  color: string;
  mark?: React.ReactNode;
}) {
  return (
    <div style={{ padding: "24px 30px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 18, height: 72 }}>
        <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 56, letterSpacing: -2, color }}>{head}</div>
        {mark}
      </div>
      {lines.map((l, i) => (
        <div
          key={i}
          style={{
            fontFamily: MONO,
            fontSize: 19,
            color: T.dim,
            marginTop: 8,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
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
type Hi = { text: string; at: number };
function Mrkdwn({ text, hi }: { text: string; hi?: Hi }) {
  // enough of Slack mrkdwn for our own messages: *bold*, `code`, <url|label>
  // <!date^unix^{time}|fallback>: Slack shows the reader's local time; the demo's reader is on the same clock as the opening (UTC)
  text = text.replace(/<!date\^(\d+)\^\{time\}\|[^>]*>/g, (_, u) =>
    new Date(Number(u) * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }),
  );
  const parts = text.split(/(\*[^*]+\*|`[^`]+`|<[^>|]+\|[^>]+>)/g).filter(Boolean);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("*") ? (
          <b key={i} style={{ fontWeight: 600, color: T.paper }}>
            {unesc(p.slice(1, -1))}
          </b>
        ) : p.startsWith("`") ? (
          <span
            key={i}
            style={{
              fontFamily: MONO,
              fontSize: "0.86em",
              color: T.paper,
              background: T.ink,
              border: `1px solid ${T.line}`,
              borderRadius: 6,
              padding: "1px 7px",
            }}
          >
            {unesc(p.slice(1, -1))}
          </span>
        ) : p.startsWith("<") ? (
          <span key={i} style={{ fontFamily: MONO, fontSize: "0.9em", color: T.amber }}>
            {unesc(p.slice(p.indexOf("|") + 1, -1))}
          </span>
        ) : hi && p.includes(hi.text) ? (
          <span key={i}>
            {unesc(p.slice(0, p.indexOf(hi.text)))}
            <span style={{ color: T.paper }}>{hi.text}</span>
            {unesc(p.slice(p.indexOf(hi.text) + hi.text.length))}
          </span>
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
function SlackCard({
  msg,
  scale,
  start,
  width,
  time,
  hi,
}: {
  msg: Msg;
  scale: number;
  start: number;
  width: number;
  time: string;
  hi?: Hi;
}) {
  const blocks = msg.blocks as Block[];
  const sections = blocks.filter((b) => b.type === "section");
  const head = sections[0].text!.text;
  const ctx = blocks
    .find((b) => b.type === "context")!
    .elements!.map((e) => e.text as string)
    .join(" ");
  const body = sections[1].text!.text.split("\n");
  const buttons = (blocks.find((b) => b.type === "actions")?.elements ?? []).map(
    (e) => (e.text as { text: string }).text,
  );
  const card = useRise(start);
  const px = (n: number) => n * scale;
  return (
    <Card label="#oncall" style={{ width, ...card }}>
      <div style={{ display: "flex", gap: px(18), padding: `${px(20)}px ${px(24)}px ${px(26)}px` }}>
        <div
          style={{
            width: px(48),
            height: px(48),
            borderRadius: px(10),
            background: T.ink,
            border: `1px solid ${T.line}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <Owl size={px(38)} />
        </div>
        <div style={{ fontFamily: SANS, fontSize: px(20), lineHeight: 1.45, color: T.dim, flex: 1, minWidth: 0 }}>
          <div style={{ marginBottom: px(4) }}>
            <b style={{ fontWeight: 600, color: T.paper }}>nightshift</b>
            <span style={{ fontSize: px(16), color: T.faint, marginLeft: px(10) }}>{time}</span>
          </div>
          <div style={{ fontSize: px(25), fontWeight: 500, color: T.paper }}>
            <Mrkdwn text={head} />
          </div>
          <div style={{ fontSize: px(16), marginTop: px(4) }}>
            <Mrkdwn text={ctx} />
          </div>
          {body.map((l, i) => (
            <div key={i} style={{ marginTop: px(10), ...useRise(start + 10 + i * 6) }}>
              <Mrkdwn text={l} hi={hi} />
            </div>
          ))}
          {buttons.length ? (
            <div style={{ display: "flex", gap: px(10), marginTop: px(18), ...useRise(start + 12 + body.length * 6) }}>
              {buttons.map((b, i) => (
                <div
                  key={b}
                  style={{
                    fontFamily: SANS,
                    fontWeight: 600,
                    fontSize: px(18),
                    padding: `${px(8)}px ${px(18)}px`,
                    borderRadius: px(8),
                    color: i === 0 ? T.ink : T.paper,
                    background: i === 0 ? T.green : "transparent",
                    border: `1px solid ${i === 0 ? T.green : T.line}`,
                  }}
                >
                  {b}
                </div>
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
  const peek = useAt(slackIn + 18, 12);
  const b1 = slackIn + 46;
  const blink = f > b1 && f < b1 + 5 ? 0.1 : f > b1 + 30 && f < b1 + 35 ? 0.1 : 1;
  return (
    <AbsoluteFill style={{ ...center, gap: 36, paddingBottom: 60 }}>
      <Line size={64}>Then it opens a PR and posts in Slack.</Line>
      <div style={{ position: "relative", width: 1640, height: 760 }}>
        <div
          style={{ position: "absolute", top: 0, left: 0, right: 0, display: "flex", justifyContent: "center", ...pr }}
        >
          <Card
            style={{
              width: 1280,
              opacity: 1 - back * 0.6,
              transform: `scale(${1 - back * 0.12})`,
              transformOrigin: "top center",
            }}
          >
            <div
              style={{
                padding: "24px 32px",
                borderBottom: `1px solid ${T.line}`,
                display: "flex",
                alignItems: "center",
                gap: 16,
              }}
            >
              <span style={{ width: 16, height: 16, borderRadius: 8, background: T.green, flexShrink: 0 }} />
              <span style={{ fontFamily: SANS, fontWeight: 600, fontSize: 34, color: T.paper, whiteSpace: "nowrap" }}>
                fix: {analysis.finding.title}
              </span>
            </div>
            <div style={{ padding: "12px 32px 0", fontFamily: MONO, fontSize: 20, color: T.faint }}>
              nightshift/fix-{event.fingerprint}
            </div>
            <div style={{ padding: "14px 32px 28px" }}>
              {DIFF.map(([k, text], i) => {
                const p = interpolate(f, [prRows + i * 3, prRows + 8 + i * 3], [0, 1], {
                  extrapolateLeft: "clamp",
                  extrapolateRight: "clamp",
                });
                if (k === "gap") return <div key={i} style={{ height: 14 }} />;
                const color = k === "+" ? T.green : k === "-" ? T.red : T.dim;
                return (
                  <div
                    key={i}
                    style={{ fontFamily: MONO, fontSize: 25, whiteSpace: "pre", color, padding: "5px 0", opacity: p }}
                  >
                    {k === "file" ? text : `${k} ${text}`}
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
        <div
          style={{
            position: "absolute",
            bottom: 0,
            left: 0,
            right: 0,
            opacity: slackRise,
            transform: `translateY(${(1 - slackRise) * 60}px)`,
          }}
        >
          <div
            style={{
              position: "absolute",
              right: 150,
              top: -84,
              zIndex: -1,
              transform: `translateY(${(1 - peek) * 80}px)`,
            }}
          >
            <OwlSketch size={120} open={blink} look={-0.5} lookY={0.6} seed={33} />
          </div>
          <SlackCard msg={slack} scale={1.5} start={slackIn} width={1640} time="3:16 AM" />
        </div>
      </div>
      <Note>{REAL}</Note>
    </AbsoluteFill>
  );
}

/* 8 ─ Not a code bug? slack-notcode.json is slackMessage() for a real run on bench incident 16 (Stripe key rotated in Vercel).
   The owl shrugs; the env-var timeline gets a hand-drawn circle. */
export function NotCode() {
  const f = useCurrentFrame();
  const arms = useDraw(local(CUT.notCode, 2), 8);
  const bob =
    f > local(CUT.notCode, 2)
      ? -Math.abs(Math.sin((f - local(CUT.notCode, 2)) / 6)) * 8 * Math.exp(-(f - local(CUT.notCode, 2)) / 30)
      : 0;
  return (
    <AbsoluteFill style={{ ...center, gap: 40 }}>
      <div style={{ display: "flex", gap: 22, alignItems: "center" }}>
        <div style={{ transform: `translateY(${bob}px)`, marginRight: 18 }}>
          <OwlSketch size={110} arms={arms} look={0.4} seed={35} />
        </div>
        <Line size={56}>If it isn't a code bug,</Line>
        <Line size={56} delay={10} color={T.dim}>
          it says so and doesn't open a PR.
        </Line>
      </div>
      <SlackCard
        msg={notCode}
        scale={1.6}
        start={local(CUT.notCode, 1)}
        width={1640}
        time="3:14 AM"
        hi={{ text: "50 min before the error", at: local(CUT.notCode, 4) }}
      />
      <Note>{REAL}</Note>
    </AbsoluteFill>
  );
}

/* 9 ─ It learns from the team's reviews (learn.ts). The lesson is a short paraphrase of a real draft for the coupon bug. */
export function Learns() {
  const card = useRise(local(CUT.learns, 2));
  const owl = useAt(local(CUT.learns, 3), 12);
  return (
    <AbsoluteFill style={{ ...center, gap: 100 }}>
      <Line size={64}>It learns from the fixes you reject or edit.</Line>
      <div style={{ position: "relative", ...card }}>
        <Card label=".nightshift/lessons.md" style={{ width: 1000 }}>
          <div style={{ padding: "22px 34px 28px", fontFamily: MONO, fontSize: 28, lineHeight: "48px" }}>
            <div style={{ color: T.amber }}>## TypeError on /checkout</div>
            <div style={{ color: T.paper }}>Fix the coupon data, not the price formatter.</div>
          </div>
        </Card>
        <div
          style={{
            position: "absolute",
            right: -50,
            top: -78,
            opacity: owl,
            transform: `translateY(${(1 - owl) * 40}px)`,
          }}
        >
          <OwlSketch size={110} look={-0.6} lookY={0.6} seed={36} />
        </div>
      </div>
    </AbsoluteFill>
  );
}

/* 10 ─ A simple agent you can build on: the real five tools */
const TOOLS: Array<[string, string]> = [
  ["bash", "run git, tests, anything (no credentials)"],
  ["read_file", "read the code"],
  ["write_file", "write the test and the fix"],
  ["logs", "search production logs"],
  ["finish", "report: fix, diagnosis, or not a code bug"],
];
export function Yours() {
  const card = useRise(local(CUT.yours, 1));
  const tuck = useAt(local(CUT.yours, 4), 12);
  return (
    <AbsoluteFill style={{ ...center, gap: 100 }}>
      <Line size={68}>A small, extendable agent: one loop and five tools.</Line>
      <div style={{ position: "relative", ...card }}>
        <div
          style={{
            position: "absolute",
            right: -56,
            top: -78,
            zIndex: 0,
            transform: `rotate(16deg) translateY(${(1 - tuck) * 70}px)`,
          }}
        >
          <OwlSketch size={120} look={-0.7} lookY={0.5} seed={37} />
        </div>
        <Card label="nightshift/src/agent/tools.ts" style={{ width: 1200, zIndex: 1 }}>
          <div style={{ padding: "14px 30px 20px" }}>
            {TOOLS.map(([name, what], i) => (
              <div
                key={name}
                style={{
                  display: "flex",
                  fontFamily: MONO,
                  fontSize: 26,
                  lineHeight: "52px",
                  ...useRise(local(CUT.yours, 1.5 + i * 0.6)),
                }}
              >
                <span style={{ width: 240, flexShrink: 0, color: T.amber }}>{name}</span>
                <span style={{ color: T.paper, whiteSpace: "nowrap" }}>{what}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </AbsoluteFill>
  );
}

/* 11 ─ CTA (the logo holds about 4s) */
export function Cta() {
  const f = useCurrentFrame();
  const outline = useDraw(0, 16);
  const fill = useAt(12, 8);
  const eyes = useEyes(20);
  const blinkAt = 62;
  // job done: as the music fades, the owl slowly closes its eyes again (it started the video asleep)
  const sleepy = interpolate(f, [local(CUT.cta, FADE - CUT.cta + 2), local(CUT.cta, CUT.end - CUT.cta) + 8], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const open = f > blinkAt && f < blinkAt + 5 ? 0.1 : Math.min(eyes, sleepy);
  const r0 = useRise(0);
  const r1 = useRise(6);
  const r2 = useRise(10);
  const r3 = useRise(30);
  return (
    <AbsoluteFill style={center}>
      <div style={{ display: "flex", alignItems: "center", gap: 30, ...r0 }}>
        <OwlSketch size={130} draw={outline} fill={fill} open={open} seed={39} />
        <Wordmark size={110} />
      </div>
      <div style={{ ...hand(48, 600), color: T.dim, marginTop: 22, ...r1 }}>
        An open-source on-call agent for Next.js.
      </div>
      <div
        style={{
          marginTop: 52,
          fontFamily: MONO,
          fontSize: 38,
          color: T.paper,
          border: `1px solid ${T.line}`,
          background: T.surface,
          borderRadius: 12,
          padding: "20px 34px",
          minWidth: 500,
          ...r2,
        }}
      >
        <span style={{ color: T.faint }}>$ </span>
        {typed("npx nightshift-oncall init", f, 14, 1)}
        <Caret />
      </div>
      {bench.line ? (
        <div style={{ marginTop: 40, fontFamily: SANS, fontSize: 32, color: T.amber, ...r3 }}>{bench.line}</div>
      ) : null}
      <div style={{ position: "absolute", bottom: 48, fontFamily: MONO, fontSize: 24, color: T.faint, ...r3 }}>
        github.com/FloareDor/nightshift
      </div>
    </AbsoluteFill>
  );
}

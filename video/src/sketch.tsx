/**
 * The hand-drawn layer: a night sketchbook around the real product shots.
 * Drawn things (lines, arrows, circles, the owl) wobble a little: the seed changes every few frames,
 * like animation drawn on twos. Real output (Slack, PR, tests) stays crisp and is "taped in".
 */
import type React from "react";
import { interpolate, useCurrentFrame } from "remotion";
import rough from "roughjs";
import { CLEAN, hand } from "./style";
import { T } from "./theme";

/** Chalk on charcoal paper. */
export const CHALK = "#ece6d8";

const gen = rough.generator();
type Opts = { stroke?: string; strokeWidth?: number; roughness?: number; bowing?: number; seed?: number };
type Drawable = ReturnType<typeof gen.path>;

/** Seed that changes every `every` frames: the "boil" that makes a drawing feel alive. */
export function useBoil(base: number, every = 4) {
  const f = useCurrentFrame();
  return CLEAN ? base * 7 + 1 : base * 7 + (Math.floor(f / every) % 3) + 1;
}

function opts(o: Opts, seed: number) {
  if (CLEAN)
    return {
      stroke: o.stroke ?? CHALK,
      strokeWidth: o.strokeWidth ?? 3,
      roughness: 0,
      bowing: 0,
      seed,
      disableMultiStroke: true,
      preserveVertices: true,
    };
  return {
    stroke: o.stroke ?? CHALK,
    strokeWidth: o.strokeWidth ?? 3,
    roughness: o.roughness ?? 1.4,
    bowing: o.bowing ?? 1.2,
    seed,
    disableMultiStroke: false,
  };
}

/** Render rough drawables as SVG paths. `draw` 0..1 draws the strokes on. */
function Paths({ ds, draw = 1, scaleFree = false }: { ds: Drawable[]; draw?: number; scaleFree?: boolean }) {
  return (
    <>
      {ds.flatMap((d, j) =>
        gen
          .toPaths(d)
          .map((p, i) => (
            <path
              key={`${j}-${i}`}
              d={p.d}
              stroke={p.stroke}
              strokeWidth={p.strokeWidth}
              fill={p.fill ?? "none"}
              strokeLinecap="round"
              strokeLinejoin="round"
              pathLength={1}
              strokeDasharray={draw < 1 ? "1 1" : undefined}
              strokeDashoffset={draw < 1 ? 1 - Math.max(0, draw) : undefined}
              vectorEffect={scaleFree ? "non-scaling-stroke" : undefined}
            />
          )),
      )}
    </>
  );
}

/** Draw-on progress for a mark that starts at `at` and takes `dur` frames. */
export function useDraw(at: number, dur = 10) {
  const f = useCurrentFrame();
  return interpolate(f, [at, at + dur], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
}

/**
 * An annotation stretched over its parent (which must be position: relative):
 * a circle round a word, an underline, a box. Works without measuring the text.
 */
export function Mark({
  kind,
  at,
  dur = 10,
  color = T.amber,
  width = 3,
  pad = 10,
  seed = 1,
  style,
}: {
  kind: "circle" | "underline" | "box" | "strike";
  at: number;
  dur?: number;
  color?: string;
  width?: number;
  pad?: number;
  seed?: number;
  style?: React.CSSProperties;
}) {
  const draw = useDraw(at, dur);
  const s = useBoil(seed);
  if (draw <= 0) return null;
  const o = opts({ stroke: color, strokeWidth: width, roughness: 1.1 }, s);
  const ds =
    kind === "circle"
      ? [gen.ellipse(50, 50, 112, 124, { ...o, roughness: 1.6 })]
      : kind === "underline"
        ? [
            gen.curve(
              [
                [1, 88],
                [35, 95],
                [70, 90],
                [99, 93],
              ],
              o,
            ),
          ]
        : kind === "strike"
          ? [gen.line(0, 55, 100, 48, o)]
          : [gen.rectangle(1, 2, 98, 96, o)];
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={{
        position: "absolute",
        left: -pad,
        right: -pad,
        top: kind === "circle" || kind === "box" ? -pad : 0,
        bottom: kind === "circle" || kind === "box" ? -pad : -pad,
        width: `calc(100% + ${pad * 2}px)`,
        height: kind === "circle" || kind === "box" ? `calc(100% + ${pad * 2}px)` : `calc(100% + ${pad}px)`,
        overflow: "visible",
        pointerEvents: "none",
        ...style,
      }}
    >
      <Paths ds={ds} draw={draw} scaleFree />
    </svg>
  );
}

/** A word with a mark on it, drawn on at `at`. */
export function Marked({
  children,
  kind = "underline",
  at,
  color,
  dur,
  seed,
}: {
  children: React.ReactNode;
  kind?: "circle" | "underline" | "box" | "strike";
  at: number;
  color?: string;
  dur?: number;
  seed?: number;
}) {
  return (
    <span style={{ position: "relative", display: "inline-block" }}>
      {children}
      <Mark kind={kind} at={at} color={color} dur={dur} seed={seed} pad={kind === "circle" ? 14 : 10} />
    </span>
  );
}

/** A free-standing sketch in its own SVG box (px coordinates). */
export function Sketch({
  w,
  h,
  children,
  style,
}: {
  w: number;
  h: number;
  children: React.ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ overflow: "visible", ...style }}>
      {children}
    </svg>
  );
}

/** Hand-drawn arrow along a curve through `pts`, with a head at the end. */
export function Arrow({
  pts,
  at,
  dur = 12,
  color = T.amber,
  width = 4,
  seed = 3,
}: {
  pts: Array<[number, number]>;
  at: number;
  dur?: number;
  color?: string;
  width?: number;
  seed?: number;
}) {
  const draw = useDraw(at, dur);
  const head = useDraw(at + dur - 2, 5);
  const s = useBoil(seed);
  if (draw <= 0) return null;
  const o = opts({ stroke: color, strokeWidth: width, roughness: 1 }, s);
  const [x2, y2] = pts[pts.length - 1];
  const [x1, y1] = pts[pts.length - 2];
  const a = Math.atan2(y2 - y1, x2 - x1);
  const L = 26;
  const h1: [number, number] = [x2 - L * Math.cos(a - 0.45), y2 - L * Math.sin(a - 0.45)];
  const h2: [number, number] = [x2 - L * Math.cos(a + 0.45), y2 - L * Math.sin(a + 0.45)];
  return (
    <>
      <Paths ds={[gen.curve(pts, o)]} draw={draw} />
      {head > 0 ? (
        <Paths ds={[gen.line(h1[0], h1[1], x2, y2, o), gen.line(h2[0], h2[1], x2, y2, o)]} draw={head} />
      ) : null}
    </>
  );
}

/** Chalk tick or cross, drawn on. */
export function Tick({
  size = 90,
  at,
  color = T.green,
  cross = false,
  seed = 5,
}: {
  size?: number;
  at: number;
  color?: string;
  cross?: boolean;
  seed?: number;
}) {
  const draw = useDraw(at, 8);
  const s = useBoil(seed);
  if (draw <= 0) return null;
  const o = opts({ stroke: color, strokeWidth: 7, roughness: 1.2 }, s);
  const ds = cross
    ? [gen.line(10, 10, 90, 90, o), gen.line(90, 12, 12, 88, o)]
    : [
        gen.linearPath(
          [
            [8, 52],
            [38, 84],
            [94, 12],
          ],
          o,
        ),
      ];
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" style={{ overflow: "visible" }}>
      <Paths ds={ds} draw={draw} />
    </svg>
  );
}

/* ── doodles ─────────────────────────────────────────────── */

export function Moon({ size = 90, seed = 8 }: { size?: number; seed?: number }) {
  const s = useBoil(seed, 6);
  const o = opts({ stroke: CHALK, strokeWidth: 3, roughness: 1.1 }, s);
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" style={{ overflow: "visible" }}>
      <Paths ds={[gen.path("M62 8 A44 44 0 1 0 92 70 A36 36 0 1 1 62 8 Z", o)]} />
    </svg>
  );
}

export function Star({ size = 28, seed = 9, twinkle = 0 }: { size?: number; seed?: number; twinkle?: number }) {
  const s = useBoil(seed, 5);
  const o = opts({ stroke: CHALK, strokeWidth: 2.5, roughness: 0.8 }, s);
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" style={{ overflow: "visible", opacity: 0.55 + 0.45 * twinkle }}>
      <Paths ds={[gen.path("M20 2 Q22 18 38 20 Q22 22 20 38 Q18 22 2 20 Q18 18 20 2 Z", o)]} />
    </svg>
  );
}

export function Padlock({ size = 80, seed = 12, at = 0 }: { size?: number; seed?: number; at?: number }) {
  const draw = useDraw(at, 12);
  const s = useBoil(seed);
  const o = opts({ stroke: T.amber, strokeWidth: 3.5, roughness: 1 }, s);
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" style={{ overflow: "visible" }}>
      <Paths
        ds={[
          gen.path("M30 46 V32 A20 20 0 0 1 70 32 V46", o),
          gen.rectangle(20, 46, 60, 44, o),
          gen.circle(50, 64, 9, o),
        ]}
        draw={draw}
      />
    </svg>
  );
}

/** "z z z" drifting up from a sleeper. */
export function Zzz({ size = 40 }: { size?: number }) {
  const f = useCurrentFrame();
  return (
    <div
      style={{
        position: "relative",
        width: size * 3,
        height: size * 3,
        ...hand(size, 600),
        fontSize: undefined,
        color: CHALK,
      }}
    >
      {[0, 1, 2].map((i) => {
        const t = ((f + i * 18) % 54) / 54;
        return (
          <span
            key={i}
            style={{
              position: "absolute",
              left: i * size * 0.8 + t * 10,
              bottom: t * size * 2.2,
              fontSize: size * (0.7 + i * 0.25),
              opacity: Math.sin(t * Math.PI),
            }}
          >
            z
          </span>
        );
      })}
    </div>
  );
}

/* ── the owl, drawn by hand ─────────────────────────────── */

const HEAD = "M14 12 L50 32 L86 12 V58 A36 36 0 0 1 14 58 Z";

/**
 * The owl from the logo, redrawn in chalk. open: 0 asleep … 1 awake. look/lookY: pupils, -1..1.
 * draw: 0..1 draws the outline on (for the end card). arms: a shrug.
 */
export function OwlSketch({
  size = 160,
  open = 1,
  look = 0,
  lookY = 0,
  draw = 1,
  fill = 1,
  arms = 0,
  seed = 21,
}: {
  size?: number;
  open?: number;
  look?: number;
  lookY?: number;
  draw?: number;
  fill?: number;
  arms?: number;
  seed?: number;
}) {
  const s = useBoil(seed, 4);
  const o = opts({ stroke: CHALK, strokeWidth: 2.6, roughness: 1.1, bowing: 0.8 }, s);
  const lid = Math.max(0.06, open);
  const head = [gen.path(HEAD, o)];
  const eyes = [33, 67].map((cx) => gen.ellipse(cx, 54, 28, 28 * lid, { ...o, strokeWidth: 2.2 }));
  const beak = gen.path("M45 71 L55 71 L50 79 Z", { ...o, stroke: T.amber, strokeWidth: 2 });
  const armL = gen.curve(
    [
      [16, 66],
      [2, 62],
      [-8, 46],
    ],
    { ...o, strokeWidth: 2.4 },
  );
  const armR = gen.curve(
    [
      [84, 66],
      [98, 62],
      [108, 46],
    ],
    { ...o, strokeWidth: 2.4 },
  );
  return (
    <svg width={size} height={size} viewBox="-12 0 124 100" style={{ overflow: "visible" }}>
      <path d={HEAD} fill={T.paper} opacity={0.94 * fill} />
      {[33, 67].map((cx) => (
        <g key={cx} opacity={fill}>
          <ellipse cx={cx} cy={54} rx={14} ry={14 * lid} fill={T.ink} />
          {open > 0.25 ? (
            <circle cx={cx + look * 4.5} cy={54 + lookY * 3 * lid} r={5.5 * Math.min(1, lid * 1.4)} fill={T.amber} />
          ) : null}
          {open <= 0.25 ? (
            <path d={`M${cx - 11} 54 Q${cx} 60 ${cx + 11} 54`} stroke={T.ink} strokeWidth={2.5} fill="none" />
          ) : null}
        </g>
      ))}
      <path d="M45 71 L55 71 L50 79 Z" fill={T.amber} opacity={fill} />
      <Paths ds={head} draw={draw} />
      {fill > 0.5 ? <Paths ds={[...eyes, beak]} /> : null}
      {arms > 0 ? <Paths ds={[armL, armR]} draw={arms} /> : null}
    </svg>
  );
}

/** Charcoal paper with a little grain and a soft vignette. Static, so it compresses well. */
export function Paper() {
  return (
    <>
      <svg width="100%" height="100%" style={{ position: "absolute", inset: 0, opacity: 0.09, mixBlendMode: "screen" }}>
        <filter id="grain">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} seed={4} stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#grain)" />
      </svg>
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.45) 100%)",
        }}
      />
    </>
  );
}

/** A strip of masking tape, for taping real output into the sketchbook. */
export function Tape({ w = 120, rot = -8, style }: { w?: number; rot?: number; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        position: "absolute",
        width: w,
        height: 34,
        background: "rgba(222, 210, 176, 0.38)",
        transform: `rotate(${rot}deg)`,
        clipPath:
          "polygon(2% 8%, 7% 0, 14% 7%, 22% 1%, 31% 6%, 40% 0, 50% 6%, 60% 1%, 70% 7%, 80% 0, 89% 6%, 96% 0, 100% 10%, 98% 92%, 92% 100%, 84% 93%, 75% 100%, 65% 94%, 55% 100%, 45% 94%, 35% 100%, 25% 93%, 15% 100%, 6% 93%, 0 100%)",
        boxShadow: "0 1px 0 rgba(255,255,255,0.08) inset",
        zIndex: 3,
        ...style,
      }}
    />
  );
}

/** Little surprise lines bursting round something (the owl waking up). */
export function Burst({
  size = 300,
  at,
  color = T.amber,
  seed = 31,
}: {
  size?: number;
  at: number;
  color?: string;
  seed?: number;
}) {
  const f = useCurrentFrame();
  const draw = useDraw(at, 6);
  const fade = interpolate(f, [at + 14, at + 24], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const s = useBoil(seed, 3);
  if (draw <= 0 || fade <= 0) return null;
  const o = opts({ stroke: color, strokeWidth: 4, roughness: 0.9 }, s);
  const ds = [-150, -115, -65, -30].map((deg) => {
    const a = (deg * Math.PI) / 180;
    return gen.line(50 + Math.cos(a) * 38, 50 + Math.sin(a) * 38, 50 + Math.cos(a) * 50, 50 + Math.sin(a) * 50, o);
  });
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      style={{ position: "absolute", overflow: "visible", opacity: fade, pointerEvents: "none" }}
    >
      <Paths ds={ds} draw={draw} />
    </svg>
  );
}

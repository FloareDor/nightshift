/**
 * One theme: night ink, warm paper text, owl-eye amber as the only accent.
 * Red and green appear only where a test fails or passes.
 */
import React from "react";
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont as loadInter } from "@remotion/google-fonts/Inter";
import { loadFont as loadMono } from "@remotion/google-fonts/JetBrainsMono";

export const { fontFamily: SANS } = loadInter("normal", { weights: ["400", "500", "600"], subsets: ["latin"] });
export const { fontFamily: MONO } = loadMono("normal", { weights: ["400", "500"], subsets: ["latin"] });

export const T = {
  ink: "#0c0c0e",
  surface: "#141417",
  line: "#25252a",
  paper: "#f3efe7",
  dim: "#8c8a86",
  faint: "#55545a",
  amber: "#f5a524",
  red: "#f2555a",
  green: "#4cc38a",
};

const out = Easing.bezier(0.16, 1, 0.3, 1);

export function useRise(delay = 0, dur = 16) {
  const f = useCurrentFrame();
  const p = interpolate(f, [delay, delay + dur], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: out });
  return { opacity: p, transform: `translateY(${(1 - p) * 14}px)` } as React.CSSProperties;
}

export function useAt(delay: number, dur = 16) {
  const f = useCurrentFrame();
  return interpolate(f, [delay, delay + dur], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: out });
}

/** Slow push-in, so product shots never sit dead still. */
export function Push({ children, from = 1, to = 1.025 }: { children: React.ReactNode; from?: number; to?: number }) {
  const f = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const s = interpolate(f, [0, durationInFrames], [from, to]);
  return <AbsoluteFill style={{ transform: `scale(${s})` }}>{children}</AbsoluteFill>;
}

export function Stage({ children }: { children: React.ReactNode }) {
  return <AbsoluteFill style={{ background: T.ink, color: T.paper, fontFamily: SANS }}>{children}</AbsoluteFill>;
}

/** The one line of copy on a screen. */
export function Line({ children, delay = 0, size = 76, color = T.paper, style }: { children: React.ReactNode; delay?: number; size?: number; color?: string; style?: React.CSSProperties }) {
  const r = useRise(delay);
  return (
    <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: size, letterSpacing: -size * 0.035, lineHeight: 1.1, color, ...r, ...style }}>
      {children}
    </div>
  );
}

/**
 * The mark: a geometric owl. Paper face, ink eyes, amber irises.
 * `open` 0 = asleep (lids shut), 1 = awake.
 */
export function Owl({ size = 160, open = 1, look = 0 }: { size?: number; open?: number; look?: number }) {
  const lid = Math.max(0.06, open);
  return (
    <svg width={size} height={size} viewBox="0 0 100 100">
      <path d="M18 34 L24 10 L40 24 Q50 21 60 24 L76 10 L82 34 Q90 52 85 70 Q78 92 50 93 Q22 92 15 70 Q10 52 18 34 Z" fill={T.paper} />
      {[36, 64].map((cx) => (
        <g key={cx} transform={`translate(${cx} 50) scale(1 ${lid}) translate(${-cx} -50)`}>
          <circle cx={cx} cy={50} r={13} fill={T.ink} />
          <circle cx={cx + look * 3} cy={50} r={7.5} fill={T.amber} opacity={open > 0.15 ? 1 : 0} />
          <circle cx={cx + look * 3.6} cy={50} r={3.2} fill={T.ink} opacity={open > 0.15 ? 1 : 0} />
        </g>
      ))}
      <path d="M46 63 L54 63 L50 70 Z" fill={T.amber} />
    </svg>
  );
}

export function Wordmark({ size = 96 }: { size?: number }) {
  return <span style={{ fontFamily: SANS, fontWeight: 600, fontSize: size, letterSpacing: -size * 0.045, color: T.paper }}>nightshift</span>;
}

/** A plain product surface. No traffic lights, no glow. */
export function Card({ label, children, style, tone }: { label?: string; children: React.ReactNode; style?: React.CSSProperties; tone?: string }) {
  return (
    <div style={{ background: T.surface, border: `1px solid ${tone ?? T.line}`, borderRadius: 14, overflow: "hidden", ...style }}>
      {label ? (
        <div style={{ padding: "14px 22px", borderBottom: `1px solid ${T.line}`, fontFamily: MONO, fontSize: 18, color: tone ?? T.dim }}>{label}</div>
      ) : null}
      {children}
    </div>
  );
}

export function typed(text: string, frame: number, start: number, cps = 1.8) {
  return text.slice(0, Math.max(0, Math.floor((frame - start) * cps)));
}

export function Caret() {
  const f = useCurrentFrame();
  return <span style={{ display: "inline-block", width: "0.55em", height: "1.05em", background: T.amber, marginLeft: 3, verticalAlign: "text-bottom", opacity: Math.floor(f / 15) % 2 ? 0 : 1 }} />;
}

export function Note({ children }: { children: React.ReactNode }) {
  return <div style={{ position: "absolute", right: 80, bottom: 48, fontFamily: MONO, fontSize: 17, color: T.faint }}>{children}</div>;
}

export function useEyes(openAt: number) {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: f - openAt, fps, config: { damping: 11, mass: 0.6 } });
}

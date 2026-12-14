/**
 * One theme: night ink, warm paper text, owl-eye amber as the only accent.
 * Red and green appear only where a test fails or passes.
 */

import { loadFont as loadInter } from "@remotion/google-fonts/Inter";
import { loadFont as loadMono } from "@remotion/google-fonts/JetBrainsMono";
import type React from "react";
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

export const { fontFamily: SANS } = loadInter("normal", { weights: ["400", "500", "600"], subsets: ["latin"] });
export const { fontFamily: MONO } = loadMono("normal", { weights: ["400", "500"], subsets: ["latin"] });

import { T } from "./theme";

export { T };

import { CHALK, Paper } from "./sketch";
import { hand } from "./style";

const out = Easing.bezier(0.16, 1, 0.3, 1);

export function useRise(delay = 0, dur = 16) {
  const f = useCurrentFrame();
  const p = interpolate(f, [delay, delay + dur], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: out,
  });
  return { opacity: p, transform: `translateY(${(1 - p) * 14}px)` } as React.CSSProperties;
}

export function useAt(delay: number, dur = 16) {
  const f = useCurrentFrame();
  return interpolate(f, [delay, delay + dur], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: out,
  });
}

/** Slow push-in, so product shots never sit dead still. */
export function Push({ children, from = 1, to = 1.025 }: { children: React.ReactNode; from?: number; to?: number }) {
  const f = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const s = interpolate(f, [0, durationInFrames], [from, to]);
  return <AbsoluteFill style={{ transform: `scale(${s})` }}>{children}</AbsoluteFill>;
}

export function Stage({ children }: { children: React.ReactNode }) {
  return (
    <AbsoluteFill
      style={{
        background: "radial-gradient(ellipse at 50% 40%, #17213a 0%, #0d1322 70%)",
        color: T.paper,
        fontFamily: SANS,
      }}
    >
      <Paper />
      {children}
    </AbsoluteFill>
  );
}

/** The one line of copy on a screen. */
export function Line({
  children,
  delay = 0,
  size = 76,
  color = T.paper,
  style,
}: {
  children: React.ReactNode;
  delay?: number;
  size?: number;
  color?: string;
  style?: React.CSSProperties;
}) {
  const r = useRise(delay);
  return (
    <div style={{ ...hand(size * 1.3), lineHeight: 1.1, color: color === T.paper ? CHALK : color, ...r, ...style }}>
      {children}
    </div>
  );
}

/**
 * The mark: a geometric owl. Paper face, ink eyes, amber irises.
 * `open` 0 = asleep (lids shut), 1 = awake.
 */
/** The mark: V-browed head, two eyes, a beak. Nothing else. Same geometry as assets/mark.svg. */
export const OWL_HEAD = "M14 12 L50 32 L86 12 V58 A36 36 0 0 1 14 58 Z";
export function Owl({ size = 160, open = 1, look = 0 }: { size?: number; open?: number; look?: number }) {
  const lid = Math.max(0.08, open);
  return (
    <svg width={size} height={size} viewBox="0 0 100 100">
      <path d={OWL_HEAD} fill={T.paper} />
      {[33, 67].map((cx) => (
        <g key={cx} transform={`translate(${cx} 54) scale(1 ${lid}) translate(${-cx} -54)`}>
          <circle cx={cx} cy={54} r={14} fill={T.ink} />
          <circle cx={cx + look * 4.5} cy={54} r={5.5} fill={T.amber} opacity={open > 0.2 ? 1 : 0} />
        </g>
      ))}
      <path d="M45 71 L55 71 L50 79 Z" fill={T.amber} />
    </svg>
  );
}

export function Wordmark({ size = 96 }: { size?: number }) {
  return (
    <span style={{ fontFamily: SANS, fontWeight: 600, fontSize: size, letterSpacing: -size * 0.045, color: T.paper }}>
      nightshift
    </span>
  );
}

/** A plain product surface. No traffic lights, no glow. */
export function Card({
  label,
  children,
  style,
  tone,
}: {
  label?: string;
  children: React.ReactNode;
  style?: React.CSSProperties;
  tone?: string;
}) {
  // real output, shown straight and crisp
  const { transform, ...rest } = style ?? {};
  return (
    <div style={{ position: "relative", transform: transform ?? undefined, ...rest }}>
      <Inner label={label} tone={tone}>
        {children}
      </Inner>
    </div>
  );
}

function Inner({ label, children, tone }: { label?: string; children: React.ReactNode; tone?: string }) {
  return (
    <div
      style={{
        background: T.surface,
        border: `1px solid ${tone ?? T.line}`,
        borderRadius: 14,
        overflow: "hidden",
        boxShadow: "0 22px 50px rgba(0,0,0,0.55)",
        height: "100%",
      }}
    >
      {label ? (
        <div
          style={{
            padding: "14px 22px",
            borderBottom: `1px solid ${T.line}`,
            fontFamily: MONO,
            fontSize: 18,
            color: tone ?? T.dim,
          }}
        >
          {label}
        </div>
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
  return (
    <span
      style={{
        display: "inline-block",
        width: "0.55em",
        height: "1.05em",
        background: T.amber,
        marginLeft: 3,
        verticalAlign: "text-bottom",
        opacity: Math.floor(f / 15) % 2 ? 0 : 1,
      }}
    />
  );
}

export function Note({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        position: "absolute",
        right: 64,
        bottom: 44,
        display: "flex",
        alignItems: "center",
        gap: 12,
        fontFamily: MONO,
        fontSize: 26,
        color: T.paper,
        background: T.surface,
        border: `1px solid ${T.line}`,
        borderRadius: 999,
        padding: "10px 24px",
      }}
    >
      <span style={{ width: 12, height: 12, borderRadius: 6, background: T.red }} />
      {children}
    </div>
  );
}

export function useEyes(openAt: number) {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: f - openAt, fps, config: { damping: 11, mass: 0.6 } });
}

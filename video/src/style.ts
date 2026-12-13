/**
 * The look of the video. "clean": sans headlines and smooth lines. "sketch": handwriting and chalk lines
 * that wobble (redrawn every few frames). Layout, timing and product shots are the same in both.
 */
import { loadFont as loadCaveat } from "@remotion/google-fonts/Caveat";
import { loadFont as loadInter } from "@remotion/google-fonts/Inter";
import type React from "react";

export const STYLE = "sketch" as "clean" | "sketch";
export const CLEAN = STYLE === "clean";

const { fontFamily: CAVEAT } = loadCaveat("normal", { weights: ["500", "600", "700"], subsets: ["latin"] });
const { fontFamily: INTER } = loadInter("normal", { weights: ["400", "500", "600", "700"], subsets: ["latin"] });

export const HAND = CLEAN ? INTER : CAVEAT;

/** Headline type. Sizes are given for the handwriting font, which runs small; Inter is scaled to match. */
export function hand(px: number, weight: 600 | 700 = 700): React.CSSProperties {
  return CLEAN
    ? {
        fontFamily: INTER,
        fontWeight: weight === 700 ? 600 : 500,
        fontSize: Math.round(px * 0.72),
        letterSpacing: "-0.025em",
      }
    : { fontFamily: CAVEAT, fontWeight: weight, fontSize: px };
}

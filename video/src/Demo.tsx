import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import type React from "react";
import { AbsoluteFill, Audio, Easing, interpolate, staticFile, useCurrentFrame } from "remotion";
import { at, CUT, FADE, HOLD, MUSIC_TRIM, sceneStart } from "./beats";
import { Awake, Clock, Cta, Down, Learns, NotCode, NotWhere, Proves, Reads, Ships, Yours } from "./scenes";
import { Stage } from "./ui";

const XFADE = 10;
// [scene, beat its cut lands on]
const SCENES: Array<[React.FC, number]> = [
  [Clock, 0],
  [Down, CUT.down],
  [Awake, CUT.awake],
  [Reads, CUT.reads],
  [NotWhere, CUT.notWhere],
  [Proves, CUT.proves],
  [Ships, CUT.ships],
  [NotCode, CUT.notCode],
  [Learns, CUT.learns],
  [Yours, CUT.yours],
  [Cta, CUT.cta],
];
export const TOTAL = at(CUT.end) + HOLD;

// TransitionSeries overlaps each transition, so a scene's duration is the gap to the next start plus the fade.
const durations = SCENES.map(([, b], i) => {
  const next = i + 1 < SCENES.length ? sceneStart(SCENES[i + 1][1]) : TOTAL;
  return next - sceneStart(b) + (i + 1 < SCENES.length ? XFADE : 0);
});

export function Demo() {
  return (
    <Stage>
      <Audio
        src={staticFile("abstract-lofi.mp3")}
        trimBefore={MUSIC_TRIM}
        volume={(f) => {
          // full under the story, a dip under "Not a code bug?", then an eased fade over the track's last bar so it ends with its phrase
          const v = interpolate(
            f,
            [0, 20, at(CUT.notCode) - 8, at(CUT.notCode) + 4, at(CUT.learns) - 8, at(CUT.learns) + 4],
            [0, 0.85, 0.85, 0.6, 0.6, 0.85],
            { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
          );
          const fade = interpolate(f, [at(FADE), at(CUT.end)], [1, 0], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
            easing: Easing.out(Easing.quad),
          }); // volume follows (1 - t)^2: a soft tail
          return v * fade;
        }}
      />
      <TransitionSeries>
        {SCENES.flatMap(([Scene], i) => {
          const seq = (
            <TransitionSeries.Sequence key={`s${i}`} durationInFrames={durations[i]}>
              <Scene />
            </TransitionSeries.Sequence>
          );
          return i === 0
            ? [seq]
            : [
                <TransitionSeries.Transition
                  key={`t${i}`}
                  presentation={fade()}
                  timing={linearTiming({ durationInFrames: XFADE })}
                />,
                seq,
              ];
        })}
      </TransitionSeries>
      <EndDim />
    </Stage>
  );
}

/** The last moment: the frame dims a little as the music finishes, then holds in the quiet. */
function EndDim() {
  const f = useCurrentFrame();
  const o = interpolate(f, [at(CUT.end) - 10, TOTAL], [0, 0.55], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return <AbsoluteFill style={{ background: "#000", opacity: o, pointerEvents: "none" }} />;
}

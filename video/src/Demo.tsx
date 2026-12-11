import React from "react";
import { Audio, interpolate, staticFile } from "remotion";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { Stage } from "./ui";
import { at, CUT, HOLD, MUSIC_OFFSET, sceneStart } from "./beats";
import { Awake, Clock, Cta, Down, NotCode, NotWhere, Proves, Reads, Yours, Ships, SlackZoom } from "./scenes";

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
  [SlackZoom, CUT.slack],
  [NotCode, CUT.notCode],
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
        src={staticFile("nightshift-freepd.mp3")}
        trimBefore={at(MUSIC_OFFSET)}
        volume={(f) => interpolate(f, [0, 20, TOTAL - 50, TOTAL], [0, 0.85, 0.85, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })}
      />
      <TransitionSeries>
        {SCENES.flatMap(([Scene], i) => {
          const seq = (
            <TransitionSeries.Sequence key={`s${i}`} durationInFrames={durations[i]}>
              <Scene />
            </TransitionSeries.Sequence>
          );
          return i === 0 ? [seq] : [<TransitionSeries.Transition key={`t${i}`} presentation={fade()} timing={linearTiming({ durationInFrames: XFADE })} />, seq];
        })}
      </TransitionSeries>
    </Stage>
  );
}

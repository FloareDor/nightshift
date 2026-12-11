import React from "react";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { Stage } from "./ui";
import { Awake, Clock, Cta, Down, NotCode, NotWhere, OpensPR, Proves, Reads, READ_FRAMES } from "./scenes";

const SCENES: Array<[React.FC, number]> = [
  [Clock, 75],
  [Down, 165],
  [Awake, 150],
  [Reads, READ_FRAMES],
  [NotWhere, 135],
  [Proves, 165],
  [OpensPR, 150],
  [NotCode, 95],
  [Cta, 170],
];

const XFADE = 10;
export const TOTAL = SCENES.reduce((n, [, d]) => n + d, 0) - XFADE * (SCENES.length - 1);

export function Demo() {
  return (
    <Stage>
      <TransitionSeries>
        {SCENES.flatMap(([Scene, d], i) => {
          const seq = (
            <TransitionSeries.Sequence key={`s${i}`} durationInFrames={d}>
              <Scene />
            </TransitionSeries.Sequence>
          );
          return i === 0 ? [seq] : [<TransitionSeries.Transition key={`t${i}`} presentation={fade()} timing={linearTiming({ durationInFrames: XFADE })} />, seq];
        })}
      </TransitionSeries>
    </Stage>
  );
}

/**
 * A still for the launch post: what nightshift does with one production error, in the video's sketch style.
 * Render: npx remotion still out/bundle Flow out/flow.png --frame=0
 */
import type React from "react";
import { AbsoluteFill } from "remotion";
import { Arrow, CHALK, Mark, Marked, OwlSketch, Sketch } from "./sketch";
import { hand } from "./style";
import { MONO, Stage, T, Wordmark } from "./ui";

const DONE = -40; // draw everything fully on frame 0

function Step({
  n,
  title,
  detail,
  color = CHALK,
  mark,
}: {
  n: number;
  title: string;
  detail?: React.ReactNode;
  color?: string;
  mark?: React.ReactNode;
}) {
  return (
    <div
      style={{ position: "relative", width: 640, padding: "22px 30px", display: "flex", alignItems: "center", gap: 22 }}
    >
      <Mark kind="box" at={DONE} color={color} seed={n * 5} pad={0} width={2.6} />
      <div style={{ ...hand(46), color: T.amber, width: 34 }}>{n}</div>
      <div style={{ flex: 1 }}>
        <div style={{ ...hand(52), color }}>{title}</div>
        {detail ? <div style={{ fontFamily: MONO, fontSize: 21, color: T.dim, marginTop: 6 }}>{detail}</div> : null}
      </div>
      {mark}
    </div>
  );
}

function Down({ seed }: { seed: number }) {
  return (
    <Sketch w={40} h={62} style={{ margin: "6px 0" }}>
      <Arrow
        pts={[
          [20, 4],
          [17, 30],
          [20, 56],
        ]}
        at={DONE}
        seed={seed}
        width={3.5}
      />
    </Sketch>
  );
}

export function Flow() {
  return (
    <Stage>
      <AbsoluteFill style={{ alignItems: "center", paddingTop: 70 }}>
        <div style={{ ...hand(78), color: CHALK }}>what nightshift does with a prod error</div>

        <div
          style={{
            position: "relative",
            marginTop: 50,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            marginLeft: -440,
          }}
        >
          <Step n={1} title="your app throws in prod" detail="TypeError on /checkout" color={T.red} />
          <Down seed={3} />
          <Step n={2} title="it finds the commit behind it" detail="01a3063 marketing: add SAVE10" />
          <Down seed={4} />
          <Step
            n={3}
            title="writes a test for the bug"
            detail={
              <Marked at={DONE} color={T.red}>
                without the fix: test fails
              </Marked>
            }
          />
          <Down seed={5} />
          <Step
            n={4}
            title="writes the fix"
            detail={
              <Marked at={DONE} color={T.green}>
                with the fix: test passes
              </Marked>
            }
          />
          <Down seed={6} />
          <Step n={5} title="opens a PR" detail="only if the test failed, then passed" color={T.green} />

          {/* the other way out, from step 2 */}
          <div style={{ position: "absolute", left: 650, top: 250 }}>
            <Sketch w={180} h={90}>
              <Arrow
                pts={[
                  [0, 22],
                  [90, 14],
                  [150, 40],
                  [160, 76],
                ]}
                at={DONE}
                seed={9}
                width={3.5}
              />
            </Sketch>
          </div>
          <div style={{ position: "absolute", left: 700, top: 340, width: 400, padding: "22px 28px" }}>
            <Mark kind="box" at={DONE} color={T.dim} seed={41} pad={0} width={2.4} />
            <div style={{ ...hand(48), color: CHALK }}>not a code bug?</div>
            <div style={{ fontFamily: MONO, fontSize: 21, color: T.dim, marginTop: 8, lineHeight: 1.5 }}>
              an expired api key,
              <br />a changed env var...
            </div>
            <div style={{ ...hand(40, 600), color: T.amber, marginTop: 12 }}>it says so. no PR.</div>
          </div>
        </div>

        <div style={{ position: "absolute", bottom: 56, display: "flex", alignItems: "center", gap: 18 }}>
          <OwlSketch size={64} seed={39} />
          <Wordmark size={48} />
        </div>
      </AbsoluteFill>
    </Stage>
  );
}

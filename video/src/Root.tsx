import { Composition, Still } from "remotion";
import { Demo, TOTAL } from "./Demo";
import { Flow } from "./Flow";

export function Root() {
  return (
    <>
      <Composition id="Demo" component={Demo} durationInFrames={TOTAL} fps={30} width={1920} height={1080} />
      <Still id="Flow" component={Flow} width={1200} height={1500} />
    </>
  );
}

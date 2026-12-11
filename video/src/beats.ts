/**
 * Music sync. Track: "Nightshift" by Kevin MacLeod, via FreePD (public domain, CC0).
 * public/nightshift-freepd.mp3 is that track trimmed to start 12.853s in, so video frame 0 sits on a beat.
 * Measured from the file: 110 BPM (one beat = 0.54538s), bass drop at 35.759s, drop-out 32 beats later.
 */
export const FPS = 30;
export const BEAT = 0.54538 * FPS; // ≈ 16.36 frames
export const at = (beat: number) => Math.round(beat * BEAT);

/** Beat each scene's cut lands on. The drop (42) hits "The bug isn't where it crashed", "Not a code bug?" sits in the calmer drop-out. */
export const CUT = { down: 4, awake: 13, reads: 22, notWhere: 42, proves: 50, ships: 60, notCode: 70, yours: 76, cta: 84, end: 96 };
/** Extra frames to hold the end card after the last beat. */
export const HOLD = 6;
/** Cross-fades start this many frames before the beat so the new scene is mostly in on the beat. */
export const LEAD = 4;
export const sceneStart = (beat: number) => Math.max(0, at(beat) - LEAD);
/** Frame within a scene (whose cut is on `sceneBeat`) where the beat `n` beats after the cut lands. Relative, so moving a scene keeps its animation. */
export const local = (sceneBeat: number, n: number) => at(sceneBeat + n) - sceneStart(sceneBeat);

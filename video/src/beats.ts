/**
 * Music sync. Track: "Nightshift" by Kevin MacLeod, via FreePD (public domain, CC0).
 * public/nightshift-freepd.mp3 is that track trimmed to start 12.853s in, so video frame 0 sits on a beat.
 * Measured from the file: 110 BPM (one beat = 0.54538s), bass drop at 35.759s, drop-out 32 beats later.
 */
export const FPS = 30;
export const BEAT = 0.54538 * FPS; // ≈ 16.36 frames
export const at = (beat: number) => Math.round(beat * BEAT);

/** Beat each scene's cut lands on. The drop (42) hits "The bug isn't where it crashed", the drop-out (74) the "before your customers notice" line. */
export const CUT = { down: 4, awake: 13, reads: 22, notWhere: 42, proves: 50, opensPR: 60, slack: 66, customers: 74, notCode: 80, yours: 86, cta: 94, end: 106 };
/** Extra frames to hold the end card after the last beat. */
export const HOLD = 6;
/** Cross-fades start this many frames before the beat so the new scene is mostly in on the beat. */
export const LEAD = 4;
export const sceneStart = (beat: number) => Math.max(0, at(beat) - LEAD);
/** Frame within a scene that starts on `sceneBeat` where beat `b` lands. */
export const local = (sceneBeat: number, b: number) => at(b) - sceneStart(sceneBeat);

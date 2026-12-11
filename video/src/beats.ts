/**
 * Music sync. Track: "Connection" from FreePD (public domain, CC0): public/connection-freepd.mp3.
 * Measured from the file: exactly 120 BPM (one beat = 0.5 s = 15 frames), first grid beat at 0.065 s,
 * bass drop on grid beat 32 (16.06 s). After the drop it stays at full energy (no drop-out).
 */
export const FPS = 30;
export const BEAT = 0.5 * FPS; // 15 frames
export const at = (beat: number) => Math.round(beat * BEAT);

/** Frames trimmed off the track's start so its beat grid sits on ours: the drop (track beat 32) lands on the cut to "The bug isn't where it crashed" (CUT.notWhere = 32). */
export const MUSIC_TRIM = 2;
/** Beat each scene's cut lands on. The drop (32) hits "The bug isn't where it crashed"; the music dips under "Not a code bug?" (64). */
export const CUT = { down: 4, awake: 13, reads: 22, notWhere: 32, proves: 40, ships: 50, notCode: 64, yours: 74, cta: 82, end: 89 };
/** Extra frames to hold the end card after the last beat. */
export const HOLD = 6;
/** Cross-fades start this many frames before the beat so the new scene is mostly in on the beat. */
export const LEAD = 4;
export const sceneStart = (beat: number) => Math.max(0, at(beat) - LEAD);
/** Frame within a scene (whose cut is on `sceneBeat`) where the beat `n` beats after the cut lands. Relative, so moving a scene keeps its animation. */
export const local = (sceneBeat: number, n: number) => at(sceneBeat + n) - sceneStart(sceneBeat);

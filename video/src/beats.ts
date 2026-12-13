/**
 * Music sync. Track: "Abstract Lofi" by zephiramusic (public/abstract-lofi.mp3).
 * Measured from the file by fitting a beat grid to the kick drum: 72.49 BPM (a beat is 0.8277 s),
 * first beat at 0.61 s, a calm intro, and the bass comes in on beat 32 (27.10 s).
 *
 * The edit counts in half-beats (0.414 s), and every cut sits on a whole beat (an even number here).
 */
export const FPS = 30;
export const BEAT = (60 / 72.49 / 2) * FPS; // one half-beat ≈ 12.42 frames
export const at = (beat: number) => Math.round(beat * BEAT);

/** The track starts at its beat 12 (10.54 s in). Its bass comes in on the half-beat before its beat 32 (a pickup), which lands on CUT.notWhere = 39. */
export const MUSIC_TRIM = Math.round((0.61 + 12 * 0.8277) * FPS) - 1; // -1 frame (plays the track ~33 ms later): kicks measured ~40 ms early against the fitted grid
/** Half-beat each scene's cut lands on. Bass entry on "The bug isn't where it crashed" (39, the pickup); the music dips under "Not a code bug?". */
export const CUT = {
  down: 6,
  awake: 16,
  reads: 26,
  notWhere: 39,
  proves: 49,
  ships: 58,
  notCode: 72,
  learns: 80,
  yours: 88,
  cta: 96,
  end: 104,
};
/** The end lands on the track's beat 64, where its 32-beat section ends; the music fades over the last bar (from FADE). */
export const FADE = 96;
/** A quiet second on the end card after the music has faded. */
export const HOLD = 30;
/** Cross-fades start this many frames before the beat so the new scene is mostly in on the beat. */
export const LEAD = 4;
export const sceneStart = (beat: number) => Math.max(0, at(beat) - LEAD);
/** Frame within a scene (whose cut is on `sceneBeat`) where the half-beat `n` after the cut lands. */
export const local = (sceneBeat: number, n: number) => at(sceneBeat + n) - sceneStart(sceneBeat);

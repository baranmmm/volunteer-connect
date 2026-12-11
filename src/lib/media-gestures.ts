// Gestures on a photo in the Media viewer (pure, Vitest-covered): a single tap toggles the immersive view, a swipe
// moves between photos (down closes), and anything else (two or more fingers = pinch, a long press, a small drag) does
// nothing. Two taps within DOUBLE_TAP_MS are a double tap: neither counts as a single tap.

/** A swipe moves at least this far (px). */
export const SWIPE_MIN_PX = 50;
/** A tap moves at most this far (px). */
export const TAP_MAX_MOVE_PX = 10;
/** A tap is shorter than this (ms); longer is a long press. */
export const TAP_MAX_MS = 500;
/** A single tap waits this long (ms) for a second one; two taps within it are a double tap. */
export const DOUBLE_TAP_MS = 300;

export type PhotoGesture = "tap" | "left" | "right" | "up" | "down" | null;

/** What a finished pointer gesture was, from its movement, duration and the most pointers down at once. */
export function classifyGesture(g: {
  dx: number;
  dy: number;
  ms: number;
  pointers: number;
}): PhotoGesture {
  if (g.pointers > 1) return null;
  const dist = Math.max(Math.abs(g.dx), Math.abs(g.dy));
  if (dist >= SWIPE_MIN_PX) {
    if (Math.abs(g.dx) > Math.abs(g.dy)) return g.dx < 0 ? "left" : "right";
    return g.dy > 0 ? "down" : "up";
  }
  if (dist <= TAP_MAX_MOVE_PX && g.ms < TAP_MAX_MS) return "tap";
  return null;
}

/** Phones held sideways (not tablets): a single tap there also asks for real full screen. */
export const LANDSCAPE_PHONE_QUERY =
  "(orientation: landscape) and (pointer: coarse) and (max-height: 600px)";

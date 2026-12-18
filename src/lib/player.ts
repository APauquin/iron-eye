import type { MotionResult } from "../types.ts";

/**
 * Frame-by-frame player logic: which captured frame belongs to a video time,
 * stepping between frames, and which part of the rep a moment falls in.
 * Pure functions, no React, so they're easy to test.
 */

/** Index of the captured frame closest to `time` (timestamps sorted ascending). Binary search: runs every video frame. */
export function frameIndexAt(timestamps: number[], time: number): number {
  const n = timestamps.length;
  if (n === 0) return 0;
  if (time <= timestamps[0]) return 0;
  if (time >= timestamps[n - 1]) return n - 1;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (timestamps[mid] <= time) lo = mid;
    else hi = mid;
  }
  return time - timestamps[lo] <= timestamps[hi] - time ? lo : hi;
}

/** Move `delta` frames from `index`, staying inside the clip. */
export function stepFrame(index: number, delta: number, count: number): number {
  return Math.min(Math.max(index + delta, 0), Math.max(count - 1, 0));
}

export type RepPhase = "setup" | "down" | "bottom" | "up" | "lockout";

export const PHASE_LABELS: Record<RepPhase, string> = {
  setup: "Setup",
  down: "Going down",
  bottom: "Bottom",
  up: "Driving up",
  lockout: "Lockout",
};

/**
 * Where in the rep the time `t` falls, from the phases the server measured.
 * Without a descent (a deadlift starts at the bottom), everything before the drive is setup.
 */
export function phaseAt(phases: MotionResult["phases"], t: number): RepPhase {
  const { descentStart, bottom, concentricStart, concentricEnd } = phases;
  if (t > concentricEnd) return "lockout";
  if (t >= concentricStart) return "up";
  if (descentStart !== null && t >= descentStart) {
    return bottom !== null && t >= bottom ? "bottom" : "down";
  }
  return "setup";
}

export interface FrameReadout {
  /** Seconds since the start of the trimmed clip. */
  elapsed: number;
  phase: RepPhase | null;
  /** Vertical bar speed, m/s when calibrated. Positive = up. */
  speed: number | null;
  /** Bar height above its lowest point, in cm (only when calibrated). */
  heightCm: number | null;
}

/** What to show under the video for one captured frame. */
export function readoutAt(index: number, timestamps: number[], motion: MotionResult | null): FrameReadout {
  const t = timestamps[index] ?? 0;
  const elapsed = t - (timestamps[0] ?? 0);
  if (!motion || index >= motion.series.t.length) return { elapsed, phase: null, speed: null, heightCm: null };
  return {
    elapsed,
    phase: phaseAt(motion.phases, motion.series.t[index]),
    speed: motion.series.v[index],
    heightCm: motion.calibrated ? motion.series.y[index] * 100 : null,
  };
}

export const PLAYBACK_RATES = [0.25, 0.5, 1] as const;

import { nearestIndex } from "./chart.ts";
import type { CoachContext, LiftId, MotionResult, RawPose } from "../types.ts";

/**
 * What the coach gets to see. Instead of frames evenly spaced in time, it gets the moments
 * where faults show up (the bar breaking the floor, the bottom of a squat…), cropped to the
 * lifter so the back fills the picture, plus the numbers measured at each one.
 */

export interface CoachMoment {
  /** Index into the captured frames (and the motion series, which lines up with them). */
  index: number;
  label: string;
}

/** First index in [from, to] where the bar has covered `fraction` of its height change between them. */
function indexAtFraction(y: number[], from: number, to: number, fraction: number): number {
  const change = y[to] - y[from];
  for (let i = from; i <= to; i++) {
    if ((y[i] - y[from]) / (change || 1) >= fraction) return i;
  }
  return to;
}

export function pickCoachMoments(motion: MotionResult, lift: LiftId): CoachMoment[] {
  const { t, y } = motion.series;
  const { phases, metrics } = motion;
  const at = (time: number) => nearestIndex(t, time);
  const start = at(phases.concentricStart);
  const end = at(phases.concentricEnd);
  if (end <= start) return [];

  let moments: CoachMoment[];
  if (lift === "squat") {
    const top = phases.descentStart === null ? 0 : at(phases.descentStart);
    const bottom = phases.bottom === null ? start : at(phases.bottom);
    const stuck = metrics.stickingPointT === null ? null : at(metrics.stickingPointT);
    moments = [
      { index: top, label: "Standing with the bar, before going down" },
      { index: indexAtFraction(y, top, bottom, 0.5), label: "Halfway down" },
      { index: bottom, label: "The bottom of the squat" },
      stuck !== null && stuck > start && stuck < end
        ? { index: stuck, label: "On the way up, where the bar slowed the most" }
        : { index: indexAtFraction(y, start, end, 0.5), label: "Halfway up" },
      { index: end, label: "Lockout at the top" },
    ];
  } else {
    moments = [
      { index: start, label: "Setup, as the bar leaves the floor" },
      { index: indexAtFraction(y, start, end, 0.12), label: "Bar just off the floor" },
      { index: indexAtFraction(y, start, end, 0.4), label: "Bar around knee height" },
      { index: indexAtFraction(y, start, end, 0.7), label: "Bar above the knees" },
      { index: end, label: "Lockout at the top" },
    ];
  }
  const seen = new Set<number>();
  const unique = moments.filter((m) => !seen.has(m.index) && seen.add(m.index));
  return unique.length >= 2 ? unique : [];
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];

/**
 * One crop for every coach frame (in capture pixels): where the lifter was across the whole clip,
 * with room for the plates either side and a little headroom. Outlier landmarks are ignored.
 */
export function lifterBox(poses: RawPose[], width: number, height: number): Box {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const pose of poses) {
    for (const [x, y, visibility] of pose ?? []) {
      if (visibility < 0.5) continue;
      xs.push(x * width);
      ys.push(y * height);
    }
  }
  const full = { x: 0, y: 0, width, height };
  if (xs.length < 10) return full;
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  const [left, right, top, bottom] = [percentile(xs, 0.01), percentile(xs, 0.99), percentile(ys, 0.01), percentile(ys, 0.99)];
  const bodyHeight = bottom - top;
  if (bodyHeight < height * 0.1) return full;
  // Plates reach about 13% of body height past the hands; keep a margin beyond that.
  const padX = bodyHeight * 0.22;
  const padY = bodyHeight * 0.1;
  const x0 = Math.max(0, left - padX);
  const y0 = Math.max(0, top - padY);
  const x1 = Math.min(width, right + padX);
  const y1 = Math.min(height, bottom + padY);
  return { x: Math.round(x0), y: Math.round(y0), width: Math.round(x1 - x0), height: Math.round(y1 - y0) };
}

const round = (value: number | null | undefined, digits = 0) => (value === null || value === undefined ? null : Number(value.toFixed(digits)));

/** The whole-rep numbers and the angles at each coach moment. */
export function coachContext(motion: MotionResult, moments: CoachMoment[]): CoachContext {
  const { series, metrics, calibrated } = motion;
  return {
    calibrated,
    romCm: metrics.romCm,
    concentricS: metrics.concentricS,
    meanVelocity: metrics.meanVelocity,
    peakVelocity: metrics.peakVelocity,
    stickingPointHeightCm: metrics.stickingPointHeightCm,
    maxDriftCm: metrics.maxDriftCm,
    descentS: metrics.descentS,
    frames: moments.map(({ index }) => ({
      torsoDeg: round(series.torso?.[index]),
      hipDeg: round(series.hip?.[index]),
      kneeDeg: round(series.knee?.[index]),
      barHeightCm: calibrated ? round(series.y[index] * 100) : null,
      barSpeed: calibrated ? round(series.v[index], 2) : null,
    })),
  };
}

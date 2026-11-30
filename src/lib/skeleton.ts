import type { BodyPart, RawPose } from "../types.ts";

/**
 * Skeleton geometry: smoothing joints over time, working out the camera view,
 * and which body segments to draw. Pure functions, no React, so they're easy to test.
 */

// MediaPipe Pose landmark indices
export const L = {
  ear: 7,
  shoulder: 11,
  elbow: 13,
  wrist: 15,
  hip: 23,
  knee: 25,
  ankle: 27,
  heel: 29,
  toe: 31,
} as const;
const RIGHT_OFFSET = 1; // every right-side landmark is the left one + 1
export const NOSE = 0;

export type Side = 0 | 1; // 0 = left, 1 = right
export type View = "side" | "angled" | "front";

export const at = (joint: number, side: Side) => joint + side * RIGHT_OFFSET;

/** Below this the joint is hidden; between this and SURE it's drawn faded and dashed. */
export const MIN_VISIBILITY = 0.3;
export const SURE_VISIBILITY = 0.6;

// ─── Smoothing ───────────────────────────────────────────────────────────────

/**
 * Smooth every joint across neighbouring frames (Gaussian, centred, so no lag).
 * Each neighbour counts in proportion to how confident the model was about it,
 * so one bad frame can't yank the skeleton around. Frames with nobody detected stay null.
 */
export function smoothPoses(poses: RawPose[], sigmaFrames = 1.5): RawPose[] {
  const radius = Math.max(1, Math.round(3 * sigmaFrames));
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, k) => Math.exp(-0.5 * ((k - radius) / sigmaFrames) ** 2));
  const jointCount = poses.find((p) => p !== null)?.length ?? 0;

  return poses.map((pose, i) => {
    if (pose === null) return null;
    const smoothed: number[][] = [];
    for (let j = 0; j < jointCount; j++) {
      let sx = 0;
      let sy = 0;
      let sw = 0;
      let sv = 0;
      let sk = 0;
      for (let k = -radius; k <= radius; k++) {
        const neighbour = poses[i + k];
        if (!neighbour) continue;
        const [x, y, vis] = neighbour[j];
        const weight = kernel[k + radius] * Math.max(vis, 0.01);
        sx += x * weight;
        sy += y * weight;
        sw += weight;
        sv += vis * kernel[k + radius];
        sk += kernel[k + radius];
      }
      smoothed.push([sx / sw, sy / sw, sv / sk]);
    }
    return smoothed;
  });
}

// ─── Camera view ─────────────────────────────────────────────────────────────

function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface ViewInfo {
  view: View;
  /** The side of the body nearest the camera (used for side and angled views). */
  nearSide: Side;
  /** Shoulder width divided by torso length, on screen. Side-on ≈ 0, facing the camera ≈ 0.7+. */
  ratio: number;
}

/**
 * From the side, one shoulder hides the other, so the shoulders look narrow next to
 * the torso. Facing (or backing onto) the camera, they look wide.
 */
export function detectView(poses: RawPose[], width: number, height: number): ViewInfo {
  const ratios: number[] = [];
  let leftVis = 0;
  let rightVis = 0;
  const sideJoints = [L.shoulder, L.elbow, L.wrist, L.hip, L.knee, L.ankle];

  for (const pose of poses) {
    if (!pose) continue;
    for (const joint of sideJoints) {
      leftVis += pose[at(joint, 0)][2];
      rightVis += pose[at(joint, 1)][2];
    }
    const [ls, rs, lh, rh] = [pose[at(L.shoulder, 0)], pose[at(L.shoulder, 1)], pose[at(L.hip, 0)], pose[at(L.hip, 1)]];
    const shoulderWidth = Math.hypot((ls[0] - rs[0]) * width, (ls[1] - rs[1]) * height);
    const torso = Math.hypot(((ls[0] + rs[0] - lh[0] - rh[0]) / 2) * width, ((ls[1] + rs[1] - lh[1] - rh[1]) / 2) * height);
    if (torso > 1) ratios.push(shoulderWidth / torso);
  }

  const ratio = median(ratios);
  const view: View = !(ratio >= 0.3) ? "side" : ratio < 0.55 ? "angled" : "front";
  return { view, nearSide: leftVis >= rightVis ? 0 : 1, ratio: Number.isFinite(ratio) ? ratio : 0 };
}

// ─── What to draw ────────────────────────────────────────────────────────────

export interface Segment {
  from: number;
  to: number;
  part: BodyPart;
  /** Far-side segments are drawn fainter in an angled view and hidden from the side. */
  far: boolean;
}

function limbSegments(side: Side, far: boolean): Segment[] {
  const s = (a: number, b: number, part: BodyPart): Segment => ({ from: at(a, side), to: at(b, side), part, far });
  return [
    s(L.shoulder, L.elbow, "arms"),
    s(L.elbow, L.wrist, "arms"),
    s(L.shoulder, L.hip, "torso"),
    s(L.hip, L.knee, "femur"),
    s(L.knee, L.ankle, "shin"),
    s(L.ankle, L.heel, "feet"),
    s(L.heel, L.toe, "feet"),
    s(L.ankle, L.toe, "feet"),
  ];
}

/** Segments to draw for a view, far side first so the near side sits on top. */
export function segmentsFor(info: ViewInfo): Segment[] {
  if (info.view === "front") {
    return [
      ...limbSegments(0, false),
      ...limbSegments(1, false),
      { from: at(L.shoulder, 0), to: at(L.shoulder, 1), part: "torso", far: false },
      { from: at(L.hip, 0), to: at(L.hip, 1), part: "torso", far: false },
    ];
  }
  const far = (info.nearSide === 0 ? 1 : 0) as Side;
  const farSegments = info.view === "angled" ? limbSegments(far, true) : [];
  return [...farSegments, ...limbSegments(info.nearSide, false)];
}

/** Where the bar is taken to be in one frame: the near hand from the side, between the hands from the front. */
export function barPoint(pose: RawPose, info: ViewInfo): [number, number] | null {
  if (!pose) return null;
  if (info.view === "front") {
    const [l, r] = [pose[at(L.wrist, 0)], pose[at(L.wrist, 1)]];
    if (l[2] < MIN_VISIBILITY || r[2] < MIN_VISIBILITY) return null;
    return [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2];
  }
  const wrist = pose[at(L.wrist, info.nearSide)];
  return wrist[2] < MIN_VISIBILITY ? null : [wrist[0], wrist[1]];
}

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

// ─── Planted feet ────────────────────────────────────────────────────────────

const FOOT_JOINTS = [L.ankle, L.heel, L.toe] as const;
/** Share of the bar's vertical range, from the top, counted as "bar well clear of the feet". */
const CLEAR_BAND = 0.3;
const MIN_CLEAR_FRAMES = 3;
/** If an ankle wanders more than this share of the torso length across clear frames, the feet moved: leave them alone. */
const MAX_FOOT_SPREAD = 0.25;

/** In a squat or deadlift the feet are always well below the hips: at least this share of the torso length. */
const MIN_FOOT_DROP_TORSO = 0.6;

/**
 * Feet stay planted through a squat or deadlift, but plates often hide them and the pose model
 * then guesses, often confidently and wrongly (on the plate, or up at knee height).
 *
 * A foot position only counts if it's plausible: well below the hip in that same frame. Each foot
 * joint is then held at the median of its plausible positions, preferring frames where the bar is
 * high (usually the clearest view), and otherwise any plausible frame. If the feet clearly moved,
 * they're left alone. A foot joint with no plausible position at all is hidden rather than drawn wrong.
 */
export function anchorFeet(poses: RawPose[], info: ViewInfo, width: number, height: number): RawPose[] {
  const present = poses.filter((p): p is number[][] => p !== null);
  if (present.length < MIN_CLEAR_FRAMES) return poses;

  const torsoPx = median(
    present.map((pose) => {
      const [s, h] = [pose[at(L.shoulder, info.nearSide)], pose[at(L.hip, info.nearSide)]];
      return Math.hypot((s[0] - h[0]) * width, (s[1] - h[1]) * height);
    }),
  );
  if (!(torsoPx > 0)) return poses;
  const minDrop = MIN_FOOT_DROP_TORSO * torsoPx;
  const plausible = (pose: number[][], joint: number, side: Side) =>
    pose[joint][2] >= MIN_VISIBILITY && (pose[joint][1] - pose[at(L.hip, side)][1]) * height >= minDrop;

  const bars = poses.map((pose) => barPoint(pose, info)?.[1] ?? null);
  const known = bars.filter((y): y is number => y !== null);
  const top = known.length ? Math.min(...known) : 0;
  const cutoff = top + ((known.length ? Math.max(...known) : 0) - top) * CLEAR_BAND;
  const barHigh = poses.map((_, i) => bars[i] !== null && bars[i] <= cutoff);

  const anchors = new Map<number, number[]>();
  const hidden = new Set<number>();
  for (const side of [0, 1] as const) {
    for (const foot of FOOT_JOINTS) {
      const joint = at(foot, side);
      const good = poses.flatMap((pose, i) => (pose && plausible(pose, joint, side) ? [{ p: pose[joint], high: barHigh[i] }] : []));
      const preferred = good.filter((g) => g.high);
      const seen = (preferred.length >= MIN_CLEAR_FRAMES ? preferred : good).map((g) => g.p);
      if (seen.length < MIN_CLEAR_FRAMES) {
        hidden.add(joint);
        continue;
      }
      const anchor = [median(seen.map((p) => p[0])), median(seen.map((p) => p[1])), median(seen.map((p) => p[2]))];
      if (foot === L.ankle) {
        const spread = Math.max(...seen.map((p) => Math.hypot((p[0] - anchor[0]) * width, (p[1] - anchor[1]) * height)));
        if (spread > MAX_FOOT_SPREAD * torsoPx) return hideImplausibleFeet(poses, plausible);
      }
      anchors.set(joint, anchor);
    }
  }

  return poses.map((pose) => {
    if (!pose) return pose;
    const held = pose.map((p) => [...p]);
    for (const [joint, anchor] of anchors) held[joint] = [...anchor];
    for (const joint of hidden) held[joint] = [held[joint][0], held[joint][1], 0];
    return held;
  });
}

/** Feet that moved can't be held in one place; just stop drawing the positions that can't be right. */
function hideImplausibleFeet(poses: RawPose[], plausible: (pose: number[][], joint: number, side: Side) => boolean): RawPose[] {
  return poses.map((pose) => {
    if (!pose) return pose;
    const out = pose.map((p) => [...p]);
    for (const side of [0, 1] as const) {
      for (const foot of FOOT_JOINTS) {
        const joint = at(foot, side);
        if (!plausible(pose, joint, side)) out[joint] = [out[joint][0], out[joint][1], 0];
      }
    }
    return out;
  });
}

// ─── Cleaning raw tracking ───────────────────────────────────────────────────

const JUMP_WINDOW = 3; // frames either side used to judge a joint's position
/** A joint further than this (× torso length) from where its neighbouring frames put it is a glitch, not movement. */
const MAX_JUMP_TORSO = 0.35;
/** Bones longer or shorter than this share of their usual length mean a joint is in the wrong place. */
const BONE_TOLERANCE = 0.15;
/** Repaired joints are kept but marked unsure, so they're drawn dashed. */
const REPAIRED_VISIBILITY = 0.5;
const MIN_BONE_FRAMES = 5;

function torsoLengthPx(poses: RawPose[], width: number, height: number): number {
  const lengths: number[] = [];
  for (const pose of poses) {
    if (!pose) continue;
    const [ls, rs, lh, rh] = [pose[at(L.shoulder, 0)], pose[at(L.shoulder, 1)], pose[at(L.hip, 0)], pose[at(L.hip, 1)]];
    lengths.push(Math.hypot(((ls[0] + rs[0] - lh[0] - rh[0]) / 2) * width, ((ls[1] + rs[1] - lh[1] - rh[1]) / 2) * height));
  }
  return median(lengths);
}

/**
 * Replace one-off glitches: a joint that lands far from where the frames around it put it
 * (no body moves that fast between two frames 1/30 s apart) is moved back to their median.
 * Real movement, even a fast lockout, stays well under the threshold.
 */
export function rejectJumps(poses: RawPose[], width: number, height: number): RawPose[] {
  const torso = torsoLengthPx(poses, width, height);
  if (!(torso > 0)) return poses;
  const limit = MAX_JUMP_TORSO * torso;
  const jointCount = poses.find((p) => p !== null)?.length ?? 0;
  const out = poses.map((pose) => pose && pose.map((p) => [...p]));

  for (let j = 0; j < jointCount; j++) {
    for (let i = 0; i < poses.length; i++) {
      const pose = poses[i];
      if (!pose) continue;
      const xs: number[] = [];
      const ys: number[] = [];
      for (let k = i - JUMP_WINDOW; k <= i + JUMP_WINDOW; k++) {
        const p = poses[k]?.[j];
        if (p && p[2] >= MIN_VISIBILITY) {
          xs.push(p[0]);
          ys.push(p[1]);
        }
      }
      if (xs.length < 3) continue;
      const [mx, my] = [median(xs), median(ys)];
      const [x, y, vis] = pose[j];
      if (Math.hypot((x - mx) * width, (y - my) * height) > limit) out[i]![j] = [mx, my, Math.min(vis, REPAIRED_VISIBILITY)];
    }
  }
  return out;
}

type Point = [number, number];

/** Where a middle joint (knee, elbow) can be, given both ends and the two bone lengths. Pixels. */
function placeMiddle(a: Point, c: Point, upper: number, lower: number, prefer: (candidate: Point) => number): Point | null {
  const dx = c[0] - a[0];
  const dy = c[1] - a[1];
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return null;
  if (d >= upper + lower) return [a[0] + (dx * upper) / (upper + lower), a[1] + (dy * upper) / (upper + lower)]; // limb straight
  if (d <= Math.abs(upper - lower)) return null;
  const along = (upper * upper - lower * lower + d * d) / (2 * d);
  const across = Math.sqrt(Math.max(upper * upper - along * along, 0));
  const [ux, uy] = [dx / d, dy / d];
  const base: Point = [a[0] + ux * along, a[1] + uy * along];
  const options: Point[] = [
    [base[0] - uy * across, base[1] + ux * across],
    [base[0] + uy * across, base[1] - ux * across],
  ];
  return prefer(options[0]) <= prefer(options[1]) ? options[0] : options[1];
}

/**
 * From the side, bones don't change length on screen. Learn each thigh, shin, upper arm and forearm
 * length from frames where the limb is clearly visible; where a knee or elbow then breaks those
 * lengths (typically hidden behind a plate), rebuild it where both bones fit. Knees bend towards the
 * toes, which decides between the two possible spots. Other views are left alone, since a limb
 * pointing at the camera legitimately looks shorter.
 */
export function constrainBones(poses: RawPose[], info: ViewInfo, width: number, height: number): RawPose[] {
  if (info.view !== "side") return poses;
  const px = (p: number[]): Point => [p[0] * width, p[1] * height];
  const out = poses.map((pose) => pose && pose.map((p) => [...p]));

  const toeDirection = Math.sign(
    median(poses.filter((p): p is number[][] => p !== null).map((p) => p[at(L.toe, info.nearSide)][0] - p[at(L.heel, info.nearSide)][0])),
  );

  for (const side of [0, 1] as const) {
    for (const [top, mid, end, isLeg] of [
      [L.hip, L.knee, L.ankle, true],
      [L.shoulder, L.elbow, L.wrist, false],
    ] as const) {
      const [a, b, c] = [at(top, side), at(mid, side), at(end, side)];
      const clear = out.filter((p): p is number[][] => p !== null && Math.min(p[a][2], p[b][2], p[c][2]) >= SURE_VISIBILITY);
      if (clear.length < MIN_BONE_FRAMES) continue;
      const upper = median(clear.map((p) => Math.hypot(...sub(px(p[a]), px(p[b])))));
      const lower = median(clear.map((p) => Math.hypot(...sub(px(p[b]), px(p[c])))));
      if (!(upper > 0 && lower > 0)) continue;

      for (const pose of out) {
        if (!pose) continue;
        const [pa, pb, pc] = [px(pose[a]), px(pose[b]), px(pose[c])];
        const upperOk = Math.abs(Math.hypot(...sub(pa, pb)) / upper - 1) <= BONE_TOLERANCE;
        const lowerOk = Math.abs(Math.hypot(...sub(pb, pc)) / lower - 1) <= BONE_TOLERANCE;
        if (upperOk && lowerOk && pose[b][2] >= MIN_VISIBILITY) continue;
        const prefer = (candidate: Point) =>
          isLeg && toeDirection !== 0
            ? -toeDirection * (candidate[0] - (pa[0] + pc[0]) / 2) // knee on the toe side of the hip-ankle line
            : Math.hypot(...sub(candidate, pb)); // otherwise closest to where the model put it
        const fixed = placeMiddle(pa, pc, upper, lower, prefer);
        if (fixed) pose[b] = [fixed[0] / width, fixed[1] / height, Math.min(pose[b][2], REPAIRED_VISIBILITY)];
      }
    }
  }
  return out;
}

const sub = (p: Point, q: Point): Point => [p[0] - q[0], p[1] - q[1]];

/**
 * Raw tracking → something a body could actually do: glitches removed, feet held where they
 * were seen, hidden knees and elbows rebuilt from bone lengths. Run once on the captured clip,
 * so the overlay, the bar measurements and the coach's angles all use the same cleaned poses.
 */
export function cleanPoses(poses: RawPose[], width: number, height: number): RawPose[] {
  const steady = rejectJumps(poses, width, height);
  const info = detectView(steady, width, height);
  return constrainBones(anchorFeet(steady, info, width, height), info, width, height);
}

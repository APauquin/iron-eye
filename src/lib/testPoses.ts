/** Synthetic MediaPipe poses for tests. Not used by the app itself. */
import { at, L } from "./skeleton.ts";

/** A pose with every joint at the centre, then the given joints moved. */
export function pose(joints: Record<number, [number, number, number?]> = {}, visibility = 0.9): number[][] {
  const p = Array.from({ length: 33 }, () => [0.5, 0.5, visibility]);
  for (const [index, [x, y, v]] of Object.entries(joints)) p[Number(index)] = [x, y, v ?? visibility];
  return p;
}

/** Side-on lifter filling most of a portrait frame: shoulders and hips stacked on top of each other. */
export function sideOn(nearVisibility: [number, number] = [0.95, 0.4], overrides: Record<number, [number, number, number?]> = {}): number[][] {
  const [left, right] = nearVisibility;
  const joints: Record<number, [number, number, number?]> = { 0: [0.53, 0.14, 0.9] };
  for (const [joint, y] of [
    [L.ear, 0.15],
    [L.shoulder, 0.3],
    [L.elbow, 0.4],
    [L.wrist, 0.3],
    [L.hip, 0.55],
    [L.knee, 0.7],
    [L.ankle, 0.85],
    [L.heel, 0.87],
    [L.toe, 0.88],
  ] as const) {
    joints[at(joint, 0)] = [0.5, y, left];
    joints[at(joint, 1)] = [0.51, y, right];
  }
  return pose({ ...joints, ...overrides });
}

/** Lifter facing the camera: shoulders wide apart. */
export function facing(): number[][] {
  return sideOn([0.9, 0.9], {
    [at(L.shoulder, 0)]: [0.65, 0.3],
    [at(L.shoulder, 1)]: [0.35, 0.3],
    [at(L.hip, 0)]: [0.6, 0.55],
    [at(L.hip, 1)]: [0.4, 0.55],
    [at(L.wrist, 0)]: [0.7, 0.3],
    [at(L.wrist, 1)]: [0.3, 0.32],
  });
}

/** Lifter turned about 45°: shoulders about half a torso-length apart on screen (portrait 720×1280). */
export function angled(): number[][] {
  return sideOn([0.9, 0.7], {
    [at(L.shoulder, 0)]: [0.62, 0.3],
    [at(L.shoulder, 1)]: [0.4, 0.3],
    [at(L.hip, 0)]: [0.6, 0.55],
    [at(L.hip, 1)]: [0.42, 0.55],
  });
}

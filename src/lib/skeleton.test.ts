import { describe, expect, it } from "vitest";
import type { RawPose } from "../types.ts";
import { anchorFeet, at, barPoint, cleanPoses, constrainBones, detectView, L, rejectJumps, segmentsFor, smoothPoses } from "./skeleton.ts";
import { facing, pose, sideOn } from "./testPoses.ts";

const W = 720;
const H = 1280;

const wristX = (p: RawPose) => p![at(L.wrist, 0)][0];

describe("smoothPoses", () => {
  it("pulls a one-frame glitch back toward its neighbours", () => {
    const poses: RawPose[] = Array.from({ length: 21 }, (_, i) => pose({ [at(L.wrist, 0)]: [i === 10 ? 0.9 : 0.5, 0.5] }));
    expect(wristX(smoothPoses(poses)[10])).toBeLessThan(0.65);
  });

  it("barely listens to a frame the model wasn't sure about", () => {
    const poses: RawPose[] = Array.from({ length: 21 }, (_, i) => pose({ [at(L.wrist, 0)]: i === 10 ? [0.9, 0.5, 0.05] : [0.5, 0.5] }));
    expect(wristX(smoothPoses(poses)[10])).toBeLessThan(0.53);
  });

  it("keeps steady motion where it is, with no lag", () => {
    const poses: RawPose[] = Array.from({ length: 30 }, (_, i) => pose({ [at(L.wrist, 0)]: [0.2 + i * 0.01, 0.5] }));
    const smoothed = smoothPoses(poses);
    for (let i = 5; i < 25; i++) expect(wristX(smoothed[i])).toBeCloseTo(0.2 + i * 0.01, 6);
  });

  it("leaves frames with nobody detected empty", () => {
    const poses: RawPose[] = [pose(), null, pose()];
    expect(smoothPoses(poses)[1]).toBeNull();
  });
});

describe("detectView", () => {
  it("recognises a side view and which side faces the camera", () => {
    expect(detectView([sideOn([0.95, 0.4])], W, H)).toMatchObject({ view: "side", nearSide: 0 });
    expect(detectView([sideOn([0.4, 0.95])], W, H)).toMatchObject({ view: "side", nearSide: 1 });
  });

  it("recognises a front view", () => {
    expect(detectView([facing(), facing()], W, H).view).toBe("front");
  });

  it("falls back to a side view when nobody was detected", () => {
    expect(detectView([null, null], W, H).view).toBe("side");
  });
});

describe("segmentsFor", () => {
  it("draws only the near side from the side, never mixing sides, and includes the elbow", () => {
    const segments = segmentsFor({ view: "side", nearSide: 1, ratio: 0.1 });
    expect(segments.every((s) => !s.far && s.from % 2 === 0 && s.to % 2 === 0)).toBe(true); // right-side indices are even
    expect(segments).toContainEqual(expect.objectContaining({ from: at(L.shoulder, 1), to: at(L.elbow, 1) }));
    expect(segments).toContainEqual(expect.objectContaining({ from: at(L.elbow, 1), to: at(L.wrist, 1) }));
  });

  it("adds the far side, faded and drawn first, at an angle", () => {
    const segments = segmentsFor({ view: "angled", nearSide: 0, ratio: 0.4 });
    const firstNear = segments.findIndex((s) => !s.far);
    expect(segments.slice(0, firstNear).every((s) => s.far)).toBe(true);
    expect(segments.some((s) => s.far)).toBe(true);
  });

  it("draws both sides and the shoulder and hip lines from the front", () => {
    const segments = segmentsFor({ view: "front", nearSide: 0, ratio: 0.8 });
    expect(segments).toContainEqual(expect.objectContaining({ from: at(L.shoulder, 0), to: at(L.shoulder, 1) }));
    expect(segments.some((s) => s.far)).toBe(false);
  });
});

describe("barPoint", () => {
  it("uses the near hand from the side", () => {
    expect(barPoint(sideOn(), { view: "side", nearSide: 0, ratio: 0.1 })).toEqual([0.5, 0.3]);
  });

  it("uses the point between the hands from the front", () => {
    const [x, y] = barPoint(facing(), { view: "front", nearSide: 0, ratio: 0.8 })!;
    expect(x).toBeCloseTo(0.5);
    expect(y).toBeCloseTo(0.31);
  });

  it("gives nothing when the hand can't be seen", () => {
    const hidden = pose({ [at(L.wrist, 0)]: [0.5, 0.3, 0.1] });
    expect(barPoint(hidden, { view: "side", nearSide: 0, ratio: 0.1 })).toBeNull();
  });
});

describe("anchorFeet", () => {
  const info = { view: "side" as const, nearSide: 0 as const, ratio: 0 };
  const ankle = at(L.ankle, 0);
  const toe = at(L.toe, 0);

  /** A deadlift: bar (wrist) starts low by the plates and rises; when it's low, the model puts the ankle on the plate. `feetMove`: the lifter steps forward near the top. */
  function deadlift(feetMove = false): RawPose[] {
    return Array.from({ length: 30 }, (_, i) => {
      const lift = i / 29; // 0 = bar on the floor, 1 = lockout
      const barLow = lift < 0.5;
      return sideOn([0.95, 0.4], {
        [at(L.wrist, 0)]: [0.5, 0.8 - 0.3 * lift],
        [ankle]: barLow ? [0.6, 0.78] : [feetMove && lift > 0.85 ? 0.75 : 0.5, 0.85],
        [toe]: barLow ? [0.62, 0.8] : [0.56, 0.88],
      });
    });
  }

  it("holds hidden feet where they were seen with the bar out of the way", () => {
    const fixed = anchorFeet(deadlift(), info, W, H);
    expect(fixed[0]![ankle].slice(0, 2)).toEqual([0.5, 0.85]);
    expect(fixed[0]![toe].slice(0, 2)).toEqual([0.56, 0.88]);
    expect(fixed[29]![ankle].slice(0, 2)).toEqual([0.5, 0.85]);
  });

  it("leaves everything else alone", () => {
    const poses = deadlift();
    const fixed = anchorFeet(poses, info, W, H);
    expect(fixed[0]![at(L.knee, 0)]).toEqual(poses[0]![at(L.knee, 0)]);
    expect(fixed[0]![at(L.wrist, 0)]).toEqual(poses[0]![at(L.wrist, 0)]);
  });

  it("doesn't pin the feet when they actually moved", () => {
    const poses = deadlift(true);
    expect(anchorFeet(poses, info, W, H)).toEqual(poses);
  });

  it("ignores frames that put the feet up by the knees, even when the bar is high", () => {
    // Close, high camera: at lockout the plates sit low in the picture and the model puts the feet
    // at knee height, just below the hips. In the setup frames the shoes are visible and placed right.
    const poses: RawPose[] = Array.from({ length: 30 }, (_, i) => {
      const lift = i / 29;
      const lockout = lift > 0.6;
      return sideOn([0.95, 0.4], {
        [at(L.wrist, 0)]: [0.5, 0.8 - 0.3 * lift],
        [ankle]: lockout ? [0.45, 0.6] : [0.52, 0.86],
        [toe]: lockout ? [0.4, 0.6] : [0.47, 0.88],
      });
    });
    const fixed = anchorFeet(poses, info, W, H);
    expect(fixed[29]![ankle].slice(0, 2)).toEqual([0.52, 0.86]);
    expect(fixed[29]![toe].slice(0, 2)).toEqual([0.47, 0.88]);
  });

  it("hides a foot it can't place anywhere believable instead of drawing it wrong", () => {
    const poses: RawPose[] = Array.from({ length: 10 }, () => sideOn([0.95, 0.4], { [toe]: [0.4, 0.58] }));
    expect(anchorFeet(poses, info, W, H)[5]![toe][2]).toBe(0);
  });

  it("keeps frames with nobody detected empty", () => {
    const poses = deadlift();
    poses[3] = null;
    expect(anchorFeet(poses, info, W, H)[3]).toBeNull();
  });
});

describe("rejectJumps", () => {
  const knee = at(L.knee, 0);
  const clip = () => Array.from({ length: 15 }, (_, i) => sideOn([0.95, 0.4], { [knee]: [0.55 + i * 0.002, 0.7] }));

  it("puts a joint that teleports for one frame back with its neighbours, marked unsure", () => {
    const poses = clip();
    poses[7]![knee] = [0.9, 0.95, 0.9]; // the model grabbed the plate
    const fixed = rejectJumps(poses, W, H)[7]![knee];
    expect(fixed[0]).toBeCloseTo(0.564, 2);
    expect(fixed[1]).toBeCloseTo(0.7, 3);
    expect(fixed[2]).toBeLessThan(0.6);
  });

  it("leaves real movement alone", () => {
    const poses = clip();
    expect(rejectJumps(poses, W, H)).toEqual(poses);
  });
});

describe("constrainBones", () => {
  const [hip, knee, ankle, heel, toe] = [at(L.hip, 0), at(L.knee, 0), at(L.ankle, 0), at(L.heel, 0), at(L.toe, 0)];
  const side = { view: "side" as const, nearSide: 0 as const, ratio: 0 };
  // Side-on, facing right (toes to the right of the heel); the knee bends forward over the toes.
  const leg = (kneeAt: [number, number, number?]) =>
    sideOn([0.95, 0.4], { [hip]: [0.45, 0.55], [knee]: kneeAt, [ankle]: [0.5, 0.85], [heel]: [0.48, 0.87], [toe]: [0.58, 0.88] });
  const lengthsPx = (pose: number[][]) => [
    Math.hypot((pose[hip][0] - pose[knee][0]) * W, (pose[hip][1] - pose[knee][1]) * H),
    Math.hypot((pose[knee][0] - pose[ankle][0]) * W, (pose[knee][1] - pose[ankle][1]) * H),
  ];

  it("rebuilds a knee hidden behind the plate so thigh and shin keep their length, bent towards the toes", () => {
    const poses = [...Array.from({ length: 8 }, () => leg([0.56, 0.7])), leg([0.62, 0.84, 0.9])]; // last: knee slid onto the plate
    const reference = lengthsPx(poses[0]!);
    const fixed = constrainBones(poses, side, W, H)[8]!;
    const [thigh, shin] = lengthsPx(fixed);
    expect(thigh).toBeCloseTo(reference[0], 0);
    expect(shin).toBeCloseTo(reference[1], 0);
    expect(fixed[knee][0]).toBeGreaterThan(0.5); // in front of the hip-ankle line, over the toes
    expect(fixed[knee][2]).toBeLessThan(0.6); // drawn as unsure
  });

  it("doesn't touch a knee that already fits", () => {
    const poses = Array.from({ length: 8 }, () => leg([0.56, 0.7]));
    expect(constrainBones(poses, side, W, H)[3]![knee]).toEqual(poses[3]![knee]);
  });

  it("leaves front views alone, where a thigh pointing at the camera really does look short", () => {
    const poses = [...Array.from({ length: 8 }, () => leg([0.56, 0.7])), leg([0.62, 0.84])];
    expect(constrainBones(poses, { ...side, view: "front" }, W, H)).toBe(poses);
  });
});

describe("cleanPoses", () => {
  it("keeps frames with nobody detected empty and the clip length unchanged", () => {
    const poses: RawPose[] = Array.from({ length: 12 }, () => sideOn());
    poses[4] = null;
    const cleaned = cleanPoses(poses, W, H);
    expect(cleaned).toHaveLength(12);
    expect(cleaned[4]).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import type { MotionResult } from "../types.ts";
import { frameIndexAt, phaseAt, readoutAt, stepFrame } from "./player.ts";

const TIMES = [2.0, 2.0333, 2.0667, 2.1, 2.1333];

describe("frameIndexAt", () => {
  it("picks the nearest captured frame", () => {
    expect(frameIndexAt(TIMES, 2.05)).toBe(1);
    expect(frameIndexAt(TIMES, 2.06)).toBe(2);
    expect(frameIndexAt(TIMES, 2.1)).toBe(3);
  });

  it("clamps times outside the clip to its first and last frame", () => {
    expect(frameIndexAt(TIMES, 0)).toBe(0);
    expect(frameIndexAt(TIMES, 9)).toBe(4);
  });

  it("copes with an empty clip", () => {
    expect(frameIndexAt([], 1)).toBe(0);
  });
});

describe("stepFrame", () => {
  it("moves one frame at a time and stops at both ends", () => {
    expect(stepFrame(2, 1, 5)).toBe(3);
    expect(stepFrame(4, 1, 5)).toBe(4);
    expect(stepFrame(0, -1, 5)).toBe(0);
  });
});

const squatPhases: MotionResult["phases"] = { descentStart: 1, bottom: 2, concentricStart: 2.3, concentricEnd: 3 };

describe("phaseAt", () => {
  it("walks through a squat in order", () => {
    expect(phaseAt(squatPhases, 0.5)).toBe("setup");
    expect(phaseAt(squatPhases, 1.5)).toBe("down");
    expect(phaseAt(squatPhases, 2.1)).toBe("bottom");
    expect(phaseAt(squatPhases, 2.5)).toBe("up");
    expect(phaseAt(squatPhases, 3.5)).toBe("lockout");
  });

  it("treats everything before the drive as setup when there is no descent", () => {
    const deadlift = { descentStart: null, bottom: null, concentricStart: 1, concentricEnd: 2 };
    expect(phaseAt(deadlift, 0.5)).toBe("setup");
    expect(phaseAt(deadlift, 1.5)).toBe("up");
  });
});

describe("readoutAt", () => {
  const motion = {
    calibrated: true,
    phases: squatPhases,
    series: { t: [1, 2, 3], x: [0, 0, 0], y: [0.4, 0, 0.42], v: [-0.5, 0, 0.6] },
  } as MotionResult;

  it("reports time from the clip start, phase, speed and bar height", () => {
    expect(readoutAt(2, [1, 2, 3], motion)).toEqual({ elapsed: 2, phase: "up", speed: 0.6, heightCm: 42 });
  });

  it("leaves height out when the measurements aren't calibrated", () => {
    expect(readoutAt(0, [1, 2, 3], { ...motion, calibrated: false }).heightCm).toBeNull();
  });

  it("still gives the time when the measurements failed", () => {
    expect(readoutAt(1, [1, 2, 3], null)).toEqual({ elapsed: 1, phase: null, speed: null, heightCm: null });
  });
});

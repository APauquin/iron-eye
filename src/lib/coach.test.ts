import { describe, expect, it } from "vitest";
import type { MotionResult, RawPose } from "../types.ts";
import { coachContext, lifterBox, pickCoachMoments } from "./coach.ts";

const FPS = 30;

/** A motion result from a bar height curve (metres, y up), with phases set by hand. */
function motionFrom(y: number[], phases: MotionResult["phases"], stickingPointT: number | null = null): MotionResult {
  const t = y.map((_, i) => i / FPS);
  const v = y.map((_, i) => (i === 0 ? 0 : (y[i] - y[i - 1]) * FPS));
  const blank = y.map(() => 30);
  return {
    calibrated: true,
    side: "left",
    detectionRate: 1,
    fps: FPS,
    warnings: [],
    series: { t, x: y.map(() => 0), y, v, torso: blank, hip: blank, knee: blank },
    phases,
    metrics: {
      romCm: 50,
      concentricS: 1,
      meanVelocity: 0.5,
      peakVelocity: 0.8,
      peakVelocityT: 0.5,
      stickingPointT,
      stickingPointHeightCm: null,
      maxDriftCm: 3,
      descentS: null,
      descentVelocity: null,
    },
  };
}

// Deadlift: 10 frames on the floor, 30 frames rising 0 → 0.6 m, 10 frames held.
const deadliftY = [...Array(10).fill(0), ...Array.from({ length: 30 }, (_, i) => (0.6 * (i + 1)) / 30), ...Array(10).fill(0.6)];
const deadlift = motionFrom(deadliftY, { concentricStart: 9 / FPS, concentricEnd: 39 / FPS, descentStart: null, bottom: null });

describe("pickCoachMoments", () => {
  it("picks the moments a deadlift goes wrong, in order", () => {
    const moments = pickCoachMoments(deadlift, "deadlift");
    expect(moments.map((m) => m.label)).toEqual([
      "Setup, as the bar leaves the floor",
      "Bar just off the floor",
      "Bar around knee height",
      "Bar above the knees",
      "Lockout at the top",
    ]);
    expect(moments[0].index).toBe(9);
    expect(moments[2].index).toBeGreaterThan(moments[1].index);
    expect(deadliftY[moments[2].index]).toBeCloseTo(0.24, 1);
    expect(moments[4].index).toBe(39);
  });

  it("covers the bottom of a squat and uses the sticking point when there is one", () => {
    // Stand 5 frames, down 20, up 20, stand 5.
    const y = [...Array(5).fill(0.5), ...Array.from({ length: 20 }, (_, i) => 0.5 - (0.5 * (i + 1)) / 20), ...Array.from({ length: 20 }, (_, i) => (0.5 * (i + 1)) / 20), ...Array(5).fill(0.5)];
    const phases = { descentStart: 4 / FPS, bottom: 24 / FPS, concentricStart: 24 / FPS, concentricEnd: 44 / FPS };
    const moments = pickCoachMoments(motionFrom(y, phases, 32 / FPS), "squat");
    expect(moments.map((m) => m.label)).toContain("The bottom of the squat");
    expect(moments.find((m) => m.label.includes("slowed"))?.index).toBe(32);
    expect(moments.map((m) => m.index)).toEqual([...moments.map((m) => m.index)].sort((a, b) => a - b));
  });

  it("gives nothing when no rep was found", () => {
    const flat = motionFrom(Array(20).fill(0), { concentricStart: 0.3, concentricEnd: 0.3, descentStart: null, bottom: null });
    expect(pickCoachMoments(flat, "deadlift")).toEqual([]);
  });
});

describe("lifterBox", () => {
  const W = 1000;
  const H = 1000;
  const body = (): RawPose => Array.from({ length: 33 }, (_, i) => [0.45 + (i % 3) * 0.05, 0.3 + (i / 33) * 0.6, 0.9]);

  it("crops to the lifter with room for the plates", () => {
    const box = lifterBox([body(), body()], W, H);
    expect(box.x).toBeGreaterThan(200);
    expect(box.x + box.width).toBeLessThan(800);
    expect(box.y).toBeLessThan(300);
    expect(box.y + box.height).toBeGreaterThan(880);
  });

  it("stays inside the frame", () => {
    const edge: RawPose = Array.from({ length: 33 }, (_, i) => [0.02, 0.05 + (i / 33) * 0.9, 0.9]);
    const box = lifterBox([edge], W, H);
    expect(box.x).toBe(0);
    expect(box.y).toBe(0);
    expect(box.y + box.height).toBeLessThanOrEqual(H);
  });

  it("falls back to the whole frame when nobody was seen", () => {
    expect(lifterBox([null, null], W, H)).toEqual({ x: 0, y: 0, width: W, height: H });
  });
});

describe("coachContext", () => {
  it("sends the angles and bar numbers for each chosen moment", () => {
    const moments = pickCoachMoments(deadlift, "deadlift");
    const context = coachContext(deadlift, moments);
    expect(context.frames).toHaveLength(moments.length);
    expect(context.frames[0]).toEqual({ torsoDeg: 30, hipDeg: 30, kneeDeg: 30, barHeightCm: 0, barSpeed: 0 });
    expect(context.frames[4].barHeightCm).toBe(60);
    expect(context.maxDriftCm).toBe(3);
  });

  it("leaves bar numbers out when not calibrated", () => {
    const context = coachContext({ ...deadlift, calibrated: false }, [{ index: 20, label: "x" }]);
    expect(context.frames[0].barHeightCm).toBeNull();
    expect(context.frames[0].barSpeed).toBeNull();
  });
});

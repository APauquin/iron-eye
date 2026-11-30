import { describe, expect, it } from "vitest";
import { LIFTS } from "../config/lifts.ts";
import type { RawPose } from "../types.ts";
import { checkFormat } from "./formatCheck.ts";
import { at, L } from "./skeleton.ts";
import { angled, facing, sideOn } from "./testPoses.ts";

const SQUAT = LIFTS.find((l) => l.id === "squat")!;
const W = 720;
const H = 1280;
const ids = (samples: RawPose[]) => checkFormat(samples, W, H, SQUAT).issues.map((i) => i.id);
const times = (n: number, make: () => number[][]): RawPose[] => Array.from({ length: n }, make);

describe("checkFormat", () => {
  it("passes a clean side-on clip", () => {
    expect(ids(times(8, () => sideOn()))).toEqual([]);
  });

  it("warns about a front view for a squat", () => {
    expect(ids(times(8, facing))).toContain("front-view");
  });

  it("warns about an angled view", () => {
    expect(ids(times(8, angled))).toEqual(["angled-view"]);
  });

  it("stops early when no lifter is found", () => {
    const samples: RawPose[] = [sideOn(), null, null, null, null, null];
    expect(ids(samples)).toEqual(["no-person"]);
  });

  it("notices feet out of frame", () => {
    const cropped = () =>
      sideOn(undefined, {
        [at(L.ankle, 0)]: [0.5, 0.995, 0.3],
        [at(L.heel, 0)]: [0.5, 1.02, 0.2],
      });
    expect(ids(times(8, cropped))).toContain("feet-cut-off");
  });

  it("notices the head out of frame", () => {
    const cropped = () => sideOn(undefined, { 0: [0.53, -0.02, 0.2], [at(L.ear, 0)]: [0.5, 0.01, 0.3] });
    expect(ids(times(8, cropped))).toContain("head-cut-off");
  });

  it("notices hidden hands", () => {
    const hidden = () => sideOn(undefined, { [at(L.wrist, 0)]: [0.5, 0.3, 0.1] });
    expect(ids(times(8, hidden))).toContain("hands-hidden");
  });

  it("notices a lifter who is too small in the frame", () => {
    const small = () =>
      sideOn(undefined, {
        [at(L.ear, 0)]: [0.5, 0.6, 0.9],
        [at(L.heel, 0)]: [0.5, 0.8, 0.9],
      });
    expect(ids(times(8, small))).toContain("too-far");
  });

  it("explains every issue with an impact and a fix", () => {
    const { issues } = checkFormat(times(8, facing), W, H, SQUAT);
    for (const issue of issues) {
      expect(issue.impact.length).toBeGreaterThan(20);
      expect(issue.fix.length).toBeGreaterThan(20);
    }
  });
});

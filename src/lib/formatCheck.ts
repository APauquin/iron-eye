import { at, detectView, L, NOSE } from "./skeleton.ts";
import type { ViewInfo } from "./skeleton.ts";
import type { Lift, RawPose } from "../types.ts";

/**
 * A quick look at a few frames before the full analysis, to catch videos that
 * would give poor results: wrong camera angle, lifter cut off, too far away,
 * hands hidden. Pure functions, so they're easy to test.
 */

export type IssueId = "no-person" | "front-view" | "angled-view" | "feet-cut-off" | "head-cut-off" | "too-far" | "hands-hidden";

export interface FormatIssue {
  id: IssueId;
  title: string;
  /** What goes wrong in the analysis if it isn't fixed. */
  impact: string;
  /** How to film it instead. */
  fix: string;
}

export interface FormatReport {
  issues: FormatIssue[];
  view: ViewInfo | null;
}

const SEEN = 0.5; // visibility at which a joint counts as clearly seen
const EDGE = 0.02; // joints closer than this to the frame edge count as cut off
const MIN_DETECTION = 0.6; // share of sampled frames that must contain a person
const MIN_SHARE = 0.7; // share of frames in which feet / head / hands must be visible
const MIN_BODY_FRACTION = 0.35; // standing eye-to-heel height as a share of the frame height

const share = (poses: number[][][], test: (pose: number[][]) => boolean) => poses.filter(test).length / poses.length;

function inFrame(point: number[]): boolean {
  return point[2] >= SEEN && point[0] >= EDGE && point[0] <= 1 - EDGE && point[1] >= EDGE && point[1] <= 1 - EDGE;
}

export function checkFormat(samples: RawPose[], width: number, height: number, lift: Lift): FormatReport {
  const poses = samples.filter((p): p is number[][] => p !== null);
  const issues: FormatIssue[] = [];

  if (samples.length === 0 || poses.length / samples.length < MIN_DETECTION) {
    issues.push({
      id: "no-person",
      title: "Lifter not found",
      impact: "We couldn't find a person in most of the clip, so nothing can be measured.",
      fix: "Keep your whole body in frame, in good light, with the camera still.",
    });
    return { issues, view: null };
  }

  const view = detectView(poses, width, height);
  const liftName = lift.name.toLowerCase();
  if (lift.idealView === "side" && view.view === "front") {
    issues.push({
      id: "front-view",
      title: "Filmed from the front or back",
      impact: `A ${liftName} is analysed from the side. From the front, bar path, depth and back angle can't be measured properly.`,
      fix: "Film side-on: camera at hip height, pointing straight at your side.",
    });
  } else if (lift.idealView === "side" && view.view === "angled") {
    issues.push({
      id: "angled-view",
      title: "Filmed at an angle",
      impact: "Bar speed still works, but the bar path and joint positions will be less accurate.",
      fix: "Turn the camera so it faces your side straight on, at hip height.",
    });
  }

  const near = view.view === "front" ? null : view.nearSide;
  const sidesToCheck = near === null ? ([0, 1] as const) : ([near] as const);

  const feetSeen = share(poses, (p) => sidesToCheck.every((side) => inFrame(p[at(L.ankle, side)]) || inFrame(p[at(L.heel, side)])));
  if (feetSeen < MIN_SHARE) {
    issues.push({
      id: "feet-cut-off",
      title: "Feet out of frame",
      impact: "Without your feet, depth, knee position and the height-based speed measurement are unreliable.",
      fix: "Tilt or move the camera back so your feet are in shot for the whole rep.",
    });
  }

  const headJoint = near === null ? NOSE : at(L.ear, near);
  const headSeen = share(poses, (p) => inFrame(p[headJoint]) || inFrame(p[NOSE]));
  if (headSeen < MIN_SHARE) {
    issues.push({
      id: "head-cut-off",
      title: "Head out of frame",
      impact: "Speed in m/s is calibrated from your height, which needs your head in shot.",
      fix: "Leave some space above your head, even at the top of the lift.",
    });
  }

  const handsSeen = share(poses, (p) => sidesToCheck.every((side) => p[at(L.wrist, side)][2] >= SEEN));
  if (handsSeen < MIN_SHARE) {
    issues.push({
      id: "hands-hidden",
      title: "Hands hidden",
      impact: "Your hands are used to track the bar, so bar speed and path will have gaps.",
      fix: "Film from the side your hands face, with nothing blocking them (plates, racks, people).",
    });
  }

  const bodyHeights = poses
    .map((p) => {
      const side = near ?? 0;
      const eye = p[at(L.ear, side)];
      const heel = p[at(L.heel, side)];
      return eye[2] >= SEEN && heel[2] >= SEEN ? Math.abs(heel[1] - eye[1]) : null;
    })
    .filter((h): h is number => h !== null);
  if (bodyHeights.length > 0 && Math.max(...bodyHeights) < MIN_BODY_FRACTION) {
    issues.push({
      id: "too-far",
      title: "Lifter too far away",
      impact: "You take up a small part of the frame, so joints are harder to track precisely.",
      fix: "Move the camera closer, keeping your whole body and the bar in shot.",
    });
  }

  return { issues, view };
}

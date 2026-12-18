export type LiftId = "deadlift" | "squat" | "bench" | "overhead";
export type BodyPart = "head" | "torso" | "arms" | "femur" | "shin" | "feet";
export type Priority = "high" | "medium" | "low";
export type Step = "select" | "upload" | "analysing" | "results";

export interface Lift {
  id: LiftId;
  name: string;
  icon: string;
  desc: string;
  tip: string;
  colour: string;
  available: boolean;
  /** The camera angle that gives the most reliable analysis for this lift. */
  idealView: "side" | "front";
  guidelines: string[];
  trimHint: string;
}

export interface Correction {
  issue: string;
  fix: string;
  priority: Priority;
  bodyParts: BodyPart[];
}

/** Shape returned by the backend's POST /api/analyze. */
export interface AnalysisResult {
  summary: string;
  strengths: string[];
  corrections: Correction[];
  cues: string[];
}

export interface TrimWindow {
  start: number;
  end: number;
  duration: number;
}

/** 33 MediaPipe landmarks as [x, y, visibility] (x and y from 0 to 1), or null when nobody was detected. */
export type RawPose = number[][] | null;

/** An uploaded video plus the object URL used to preview it. */
export interface VideoFile {
  file: File;
  url: string;
}

/** Per-frame pose data captured from the whole trimmed clip. */
export interface ClipCapture {
  timestamps: number[];
  poses: RawPose[];
  width: number;
  height: number;
  /** Evenly spaced JPEG frames (base64) for the results strip and the AI coach. */
  keyFrames: string[];
  /** Which entry of `poses` each key frame was taken from. */
  keyIndices: number[];
}

/** Bar path and speed, computed locally by the backend from the pose data. */
export interface MotionResult {
  calibrated: boolean;
  side: "left" | "right";
  detectionRate: number;
  fps: number;
  warnings: string[];
  series: {
    t: number[];
    x: number[];
    y: number[];
    v: number[];
    /** Joint angles in degrees per frame, side facing the camera; null where not visible. */
    torso: (number | null)[];
    hip: (number | null)[];
    knee: (number | null)[];
  };
  phases: { concentricStart: number; concentricEnd: number; descentStart: number | null; bottom: number | null };
  metrics: {
    romCm: number | null;
    concentricS: number;
    meanVelocity: number | null;
    peakVelocity: number | null;
    peakVelocityT: number;
    stickingPointT: number | null;
    stickingPointHeightCm: number | null;
    maxDriftCm: number | null;
    descentS: number | null;
    descentVelocity: number | null;
  };
}

/** Measurements sent with the coach frames, so the coach works from numbers instead of guessing. */
export interface CoachContext {
  calibrated: boolean;
  romCm: number | null;
  concentricS: number | null;
  meanVelocity: number | null;
  peakVelocity: number | null;
  stickingPointHeightCm: number | null;
  maxDriftCm: number | null;
  descentS: number | null;
  frames: { torsoDeg: number | null; hipDeg: number | null; kneeDeg: number | null; barHeightCm: number | null; barSpeed: number | null }[];
}

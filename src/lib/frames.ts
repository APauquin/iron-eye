import { getPoseLandmarker, reserveTimeline, resetPoseLandmarker } from "./pose.ts";
import type { ClipCapture } from "../types.ts";
import type { Box } from "./coach.ts";

const SAMPLE_RATE = 30; // frames analysed per second of clip
const MAX_FRAME_WIDTH = 720;
const JPEG_QUALITY = 0.78;

function loadVideo(file: File): Promise<{ video: HTMLVideoElement; url: string }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.onloadeddata = () => resolve({ video, url });
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Couldn't read this video. Try an MP4 or MOV file."));
    };
    video.src = url;
    video.load();
  });
}

function seek(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve) => {
    video.onseeked = () => resolve();
    video.currentTime = time;
  });
}

/**
 * Track the lifter on every frame of the [start, end] window (30 per second),
 * and keep `keyFrameCount` evenly spaced JPEG frames for display and the AI coach.
 */
export async function captureClip(
  file: File,
  start: number,
  end: number,
  keyFrameCount: number,
  onProgress: (done: number, total: number) => void,
): Promise<ClipCapture> {
  const landmarker = await getPoseLandmarker();
  const { video, url } = await loadVideo(file);

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser can't read video frames.");
  const width = Math.min(video.videoWidth, MAX_FRAME_WIDTH);
  canvas.width = width;
  canvas.height = Math.round((width * video.videoHeight) / video.videoWidth);

  const from = Math.max(0, start);
  const to = Math.min(end, video.duration - 0.001);
  const total = Math.max(2, Math.floor((to - from) * SAMPLE_RATE) + 1);
  const keyIndices = new Set(Array.from({ length: keyFrameCount }, (_, i) => Math.round((i * (total - 1)) / (keyFrameCount - 1))));

  const capture: ClipCapture = { timestamps: [], poses: [], width: canvas.width, height: canvas.height, keyFrames: [], keyIndices: [] };
  const timelineStart = reserveTimeline(((total - 1) / SAMPLE_RATE) * 1000);
  try {
    for (let i = 0; i < total; i++) {
      const time = from + i / SAMPLE_RATE;
      await seek(video, time);
      const modelTimestamp = timelineStart + Math.round((i * 1000) / SAMPLE_RATE);
      const landmarks = landmarker.detectForVideo(video, modelTimestamp).landmarks[0] ?? null;

      capture.timestamps.push(Number(time.toFixed(4)));
      capture.poses.push(landmarks ? landmarks.map((p) => [p.x, p.y, p.visibility ?? 0]) : null);

      if (keyIndices.has(i)) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        capture.keyFrames.push(canvas.toDataURL("image/jpeg", JPEG_QUALITY).split(",")[1]);
        capture.keyIndices.push(i);
      }
      onProgress(i + 1, total);
    }
  } catch (err) {
    resetPoseLandmarker();
    const detail = err instanceof Error ? err.message.split("\n")[0].slice(0, 120) : "unknown error";
    throw new Error(`Pose tracking failed. Please try again. (${detail})`, { cause: err });
  } finally {
    URL.revokeObjectURL(url);
  }
  return capture;
}

/**
 * Quick format check: track the lifter in a handful of evenly spaced frames.
 * Takes a second or two, versus the full capture's 30 frames per second.
 */
export async function sampleClip(file: File, start: number, end: number, count: number): Promise<Pick<ClipCapture, "poses" | "width" | "height">> {
  const landmarker = await getPoseLandmarker();
  const { video, url } = await loadVideo(file);
  const from = Math.max(0, start);
  const to = Math.min(end, video.duration - 0.001);
  const stepMs = ((to - from) / (count - 1)) * 1000;
  const timelineStart = reserveTimeline(stepMs * (count - 1));
  const poses: ClipCapture["poses"] = [];
  try {
    for (let i = 0; i < count; i++) {
      await seek(video, from + (i * stepMs) / 1000);
      const landmarks = landmarker.detectForVideo(video, timelineStart + Math.round(i * stepMs)).landmarks[0] ?? null;
      poses.push(landmarks ? landmarks.map((p) => [p.x, p.y, p.visibility ?? 0]) : null);
    }
  } catch (err) {
    resetPoseLandmarker();
    throw new Error("Couldn't check this video. Please try again.", { cause: err });
  } finally {
    URL.revokeObjectURL(url);
  }
  return { poses, width: video.videoWidth, height: video.videoHeight };
}

/** Longest side of a coach frame. The lifter fills it, so it stays sharp while costing far fewer tokens. */
const COACH_MAX_EDGE = 800;

/**
 * JPEG frames for the coach at exact times, cropped to `box` (given in capture pixels,
 * where the capture was `captureWidth` wide).
 */
export async function grabFrames(file: File, times: number[], box: Box, captureWidth: number): Promise<string[]> {
  const { video, url } = await loadVideo(file);
  try {
    const scale = video.videoWidth / captureWidth;
    const sx = box.x * scale;
    const sy = box.y * scale;
    const sw = box.width * scale;
    const sh = box.height * scale;
    const shrink = Math.min(1, COACH_MAX_EDGE / Math.max(sw, sh));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(sw * shrink);
    canvas.height = Math.round(sh * shrink);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Your browser can't read video frames.");

    const frames: string[] = [];
    for (const time of times) {
      await seek(video, time);
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      frames.push(canvas.toDataURL("image/jpeg", JPEG_QUALITY).split(",")[1]);
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
  }
}

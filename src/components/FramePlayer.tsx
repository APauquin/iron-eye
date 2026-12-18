import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { frameIndexAt, PHASE_LABELS, PLAYBACK_RATES, readoutAt, stepFrame } from "../lib/player.ts";
import type { Segment, ViewInfo } from "../lib/skeleton.ts";
import { COLOURS, FONT_DISPLAY } from "../theme.ts";
import type { BodyPart, ClipCapture, MotionResult, RawPose } from "../types.ts";
import SkeletonOverlay from "./SkeletonOverlay.tsx";

interface FramePlayerProps {
  videoUrl: string;
  capture: ClipCapture;
  motion: MotionResult | null;
  /** Smoothed poses, one per captured frame. */
  poses: RawPose[];
  barTrack: ([number, number] | null)[];
  info: ViewInfo;
  segments: Segment[];
  problemParts: Set<BodyPart>;
  colour: string;
  /** The frame on screen. Shared with the charts so they can mark the same moment. */
  index: number;
  onIndexChange: (index: number) => void;
}

/**
 * The trimmed clip with the skeleton and bar path drawn over it. Plays at full or slow speed,
 * or steps one captured frame (1/30 s) at a time, with that frame's phase, bar speed and height underneath.
 */
export default function FramePlayer({ videoUrl, capture, motion, poses, barTrack, info, segments, problemParts, colour, index, onIndexChange }: FramePlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState<number>(0.5);
  const { timestamps, width, height } = capture;
  const count = timestamps.length;
  const first = timestamps[0] ?? 0;
  const last = timestamps[count - 1] ?? 0;

  // Paused: show exactly the frame that was analysed.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || playing) return;
    const target = timestamps[index];
    if (target !== undefined && Math.abs(video.currentTime - target) > 0.001) video.currentTime = target;
  }, [index, playing, timestamps]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = rate;
  }, [rate]);

  // Playing: follow the video, and loop the trimmed window.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playing) return;
    let handle = 0;
    let stopped = false;
    const onFrame = () => {
      if (stopped) return;
      if (video.currentTime >= last) video.currentTime = first;
      onIndexChange(frameIndexAt(timestamps, video.currentTime));
      schedule();
    };
    const schedule = () => {
      if ("requestVideoFrameCallback" in video) handle = video.requestVideoFrameCallback(onFrame);
      else handle = requestAnimationFrame(onFrame);
    };
    schedule();
    return () => {
      stopped = true;
      if ("cancelVideoFrameCallback" in video) video.cancelVideoFrameCallback(handle);
      cancelAnimationFrame(handle);
    };
  }, [playing, first, last, timestamps, onIndexChange]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (playing) {
      video.pause();
      setPlaying(false);
      onIndexChange(frameIndexAt(timestamps, video.currentTime));
      return;
    }
    if (index >= count - 1) video.currentTime = first;
    video.playbackRate = rate;
    video
      .play()
      .then(() => setPlaying(true))
      .catch(() => setPlaying(false));
  };

  const goTo = (next: number) => {
    if (playing) {
      videoRef.current?.pause();
      setPlaying(false);
    }
    onIndexChange(stepFrame(next, 0, count));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      goTo(index + (e.key === "ArrowRight" ? 1 : -1));
    } else if (e.key === " ") {
      e.preventDefault();
      togglePlay();
    }
  };

  const trail = barTrack.slice(0, index + 1).filter((p): p is [number, number] => p !== null);
  const readout = readoutAt(index, timestamps, motion);
  const portrait = height >= width;

  return (
    <div tabIndex={0} onKeyDown={onKeyDown} aria-label="Frame-by-frame player. Left and right arrows step one frame, space plays or pauses." style={{ outline: "none" }}>
      <div
        style={{
          position: "relative",
          aspectRatio: `${width} / ${height}`,
          width: "100%",
          maxWidth: portrait ? 280 : "100%",
          margin: "0 auto",
          background: "#000",
          borderRadius: 12,
          overflow: "hidden",
          border: `1px solid ${COLOURS.border}`,
        }}
      >
        <video
          ref={videoRef}
          src={videoUrl}
          muted
          playsInline
          preload="auto"
          onLoadedMetadata={(e) => {
            e.currentTarget.currentTime = timestamps[index] ?? first;
          }}
          onClick={togglePlay}
          style={{ width: "100%", height: "100%", objectFit: "fill", display: "block", cursor: "pointer" }}
        />
        <SkeletonOverlay
          pose={poses[index] ?? null}
          width={width}
          height={height}
          info={info}
          segments={segments}
          problemParts={problemParts}
          colour={colour}
          trail={trail}
        />
        {readout.phase && (
          <div
            style={{
              position: "absolute",
              top: 8,
              left: 8,
              background: "#000000B0",
              color: "#fff",
              padding: "3px 8px",
              borderRadius: 4,
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
            }}
          >
            {PHASE_LABELS[readout.phase]}
          </div>
        )}
      </div>

      <Readout index={index} count={count} readout={readout} calibrated={motion?.calibrated ?? false} />

      <input
        type="range"
        min={0}
        max={Math.max(count - 1, 0)}
        step={1}
        value={index}
        onChange={(e) => goTo(Number(e.target.value))}
        aria-label="Frame"
        style={{ width: "100%", accentColor: colour, margin: "10px 0 6px" }}
      />

      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <ControlButton icon="ti-chevron-left" label="Previous frame" onClick={() => goTo(index - 1)} disabled={index === 0} />
        <ControlButton icon={playing ? "ti-player-pause" : "ti-player-play"} label={playing ? "Pause" : "Play"} onClick={togglePlay} accent={colour} />
        <ControlButton icon="ti-chevron-right" label="Next frame" onClick={() => goTo(index + 1)} disabled={index === count - 1} />
        <div role="group" aria-label="Playback speed" style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
          {PLAYBACK_RATES.map((option) => (
            <button
              key={option}
              onClick={() => setRate(option)}
              aria-pressed={rate === option}
              style={{
                background: rate === option ? `${colour}22` : "none",
                color: rate === option ? COLOURS.text : "#777",
                border: `1px solid ${rate === option ? `${colour}66` : COLOURS.border}`,
                borderRadius: 8,
                padding: "6px 9px",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {option}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Readout({ index, count, readout, calibrated }: { index: number; count: number; readout: ReturnType<typeof readoutAt>; calibrated: boolean }) {
  const speed = readout.speed;
  const direction = speed === null || Math.abs(speed) < 0.02 ? "" : speed > 0 ? " ↑" : " ↓";
  const cells: [label: string, value: string, unit: string][] = [
    ["Frame", `${index + 1}`, `/ ${count}`],
    ["Time", readout.elapsed.toFixed(2), "s"],
  ];
  if (speed !== null && calibrated) cells.push(["Bar speed", Math.abs(speed).toFixed(2), `m/s${direction}`]);
  if (readout.heightCm !== null) cells.push(["Bar height", readout.heightCm.toFixed(0), "cm"]);

  return (
    <div aria-live="off" style={{ display: "grid", gridTemplateColumns: `repeat(${cells.length}, 1fr)`, gap: 6, marginTop: 10 }}>
      {cells.map(([label, value, unit]) => (
        <div key={label} style={{ background: COLOURS.surface, border: "1px solid #1a1a1a", borderRadius: 10, padding: "7px 9px" }}>
          <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "#777" }}>{label}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 3, marginTop: 2, whiteSpace: "nowrap" }}>
            <span style={{ fontFamily: FONT_DISPLAY, fontSize: 22, lineHeight: 1, color: COLOURS.text, fontVariantNumeric: "tabular-nums" }}>{value}</span>
            <span style={{ fontSize: 10, color: "#888" }}>{unit}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function ControlButton({ icon, label, onClick, disabled = false, accent }: { icon: string; label: string; onClick: () => void; disabled?: boolean; accent?: string }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      style={{
        width: accent ? 48 : 40,
        height: 40,
        borderRadius: 10,
        border: accent ? "none" : `1px solid ${COLOURS.border}`,
        background: accent ?? "none",
        color: disabled ? "#333" : "#fff",
        fontSize: 20,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: disabled ? "default" : "pointer",
      }}
    >
      <i className={`ti ${icon}`} aria-hidden="true" />
    </button>
  );
}

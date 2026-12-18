import BarPathChart from "../components/BarPathChart.tsx";
import FramePlayer from "../components/FramePlayer.tsx";
import MotionMetrics from "../components/MotionMetrics.tsx";
import SectionLabel from "../components/SectionLabel.tsx";
import Shell from "../components/Shell.tsx";
import SkeletonOverlay from "../components/SkeletonOverlay.tsx";
import TopBar from "../components/TopBar.tsx";
import VelocityChart from "../components/VelocityChart.tsx";
import { BODY_PARTS, PRIORITY_STYLES } from "../config/lifts.ts";
import { COLOURS, FONT_DISPLAY } from "../theme.ts";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { anchorFeet, barPoint, detectView, segmentsFor, smoothPoses } from "../lib/skeleton.ts";
import type { FormatIssue } from "../lib/formatCheck.ts";
import type { Segment, ViewInfo } from "../lib/skeleton.ts";
import type { AnalysisResult, BodyPart, ClipCapture, Correction, Lift, MotionResult } from "../types.ts";

interface ResultsScreenProps {
  lift: Lift;
  capture: ClipCapture;
  /** The uploaded video, played back frame by frame with the overlay. */
  videoUrl: string | null;
  motion: MotionResult | null;
  motionError: string | null;
  coach: AnalysisResult | null;
  coachError: string | null;
  /** Coach notes were switched off for this analysis. */
  coachSkipped: boolean;
  /** Format problems the user chose to ignore; repeated here so the numbers are read with care. */
  formatIssues: FormatIssue[];
  onAnalyseAnother: () => void;
  onChangeLift: () => void;
}

const divider = <div style={{ width: "100%", height: 1, background: "#161616", margin: "4px 0 22px" }} />;

export default function ResultsScreen({ lift, capture, videoUrl, motion, motionError, coach, coachError, coachSkipped, formatIssues, onAnalyseAnother, onChangeLift }: ResultsScreenProps) {
  const problemParts = new Set<BodyPart>(
    (coach?.corrections ?? []).flatMap((c) => c.bodyParts).filter((part) => BODY_PARTS.includes(part)),
  );
  const corrections = [...(coach?.corrections ?? [])].sort((a, b) => PRIORITY_STYLES[a.priority].order - PRIORITY_STYLES[b.priority].order);
  // Smoothed over neighbouring frames, so a single bad detection doesn't distort the figure.
  const smoothed = useMemo(() => smoothPoses(capture.poses), [capture.poses]);
  const info = useMemo(() => detectView(smoothed, capture.width, capture.height), [smoothed, capture.width, capture.height]);
  // Feet held where they were seen clearly, so plates hiding them don't throw the figure off.
  const poses = useMemo(() => anchorFeet(smoothed, info, capture.width, capture.height), [smoothed, info, capture.width, capture.height]);
  const segments = useMemo(() => segmentsFor(info), [info]);
  const barTrack = useMemo(() => poses.map((pose) => barPoint(pose, info)), [poses, info]);
  const [frameIndex, setFrameIndex] = useState(0);
  const overlay = { poses, info, segments, barTrack, problemParts, colour: lift.colour };

  const notices = [
    ...formatIssues.map((issue) => `${issue.title}: ${issue.impact}`),
    ...(motion?.warnings ?? []),
    ...(motionError ? [motionError] : []),
  ];

  return (
    <Shell accent={lift.colour}>
      <TopBar lift={lift} onBack={onAnalyseAnother} />

      <div className="scroll" style={{ flex: 1, padding: "20px 18px 40px" }}>
        {notices.length > 0 && <Notices messages={notices} />}

        {videoUrl && (
          <Section colour={lift.colour} icon="ti-movie" title="Frame by frame">
            <Legend colour={lift.colour} view={info.view} />
            <FramePlayer videoUrl={videoUrl} capture={capture} motion={motion} {...overlay} index={frameIndex} onIndexChange={setFrameIndex} />
          </Section>
        )}

        {motion && (
          <>
            <Section colour={lift.colour} icon="ti-gauge" title="Bar speed">
              <MotionMetrics motion={motion} isSquat={lift.id === "squat"} />
            </Section>
            <Section colour={lift.colour} icon="ti-chart-line" title="Speed over time">
              <VelocityChart motion={motion} colour={lift.colour} cursorIndex={videoUrl ? frameIndex : null} />
            </Section>
            <Section colour={lift.colour} icon="ti-route" title="Bar path">
              <BarPathChart motion={motion} colour={lift.colour} cursorIndex={videoUrl ? frameIndex : null} />
            </Section>
            <p style={{ fontSize: 11, color: "#555", lineHeight: 1.5, marginBottom: 22 }}>
              Measured locally from {motion.series.t.length} frames, tracking your {motion.side} hand as the bar. Most accurate when filmed from the
              side with a still camera.
            </p>
            {divider}
          </>
        )}

        {capture.keyFrames.length > 0 && (
          <Section colour={lift.colour} icon="ti-camera" title="Key frames">
            <FrameStrip capture={capture} {...overlay} showLegend={!videoUrl} />
          </Section>
        )}

        {divider}

        {coachSkipped && (
          <p style={{ fontSize: 12, color: "#666", lineHeight: 1.5, marginBottom: 22 }}>
            <i className="ti ti-message-off" style={{ marginRight: 6 }} aria-hidden="true" />
            Coach notes were off for this rep. Switch them on before analysing to get a summary, corrections and cues.
          </p>
        )}

        {coachError && (
          <div style={{ marginBottom: 22 }}>
            <SectionLabel colour="#888" icon="ti-message-off">
              Coach notes unavailable
            </SectionLabel>
            <p style={{ fontSize: 13, color: "#777", lineHeight: 1.5 }}>{coachError} The measurements above are still complete.</p>
          </div>
        )}

        {coach && (
          <>
            <Section colour={lift.colour} icon="ti-message-circle" title="Coach summary">
              <p style={{ fontSize: 14, color: "#B8B8B8", lineHeight: 1.65 }}>{coach.summary}</p>
            </Section>

            {coach.strengths.length > 0 && (
              <Section colour={COLOURS.good} icon="ti-circle-check" title="Strengths">
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {coach.strengths.map((strength) => (
                    <div
                      key={strength}
                      style={{ background: "#22C55E0e", border: "1px solid #22C55E1a", borderRadius: 10, padding: "10px 13px", fontSize: 13, color: "#E0E0E0", lineHeight: 1.5 }}
                    >
                      {strength}
                    </div>
                  ))}
                </div>
              </Section>
            )}

            {corrections.length > 0 && (
              <Section colour={COLOURS.badText} icon="ti-alert-triangle" title="Fix these">
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {corrections.map((correction) => (
                    <CorrectionCard key={correction.issue} correction={correction} />
                  ))}
                </div>
              </Section>
            )}

            {coach.cues.length > 0 && (
              <Section colour={lift.colour} icon="ti-target" title="Coaching cues">
                <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
                  {coach.cues.map((cue, i) => (
                    <div key={cue} style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                      <span style={{ fontFamily: FONT_DISPLAY, fontSize: 20, color: lift.colour, lineHeight: 1.2, flexShrink: 0, width: 20, textAlign: "center" }}>{i + 1}</span>
                      <span style={{ fontSize: 13, color: "#D0D0D0", lineHeight: 1.6 }}>{cue}</span>
                    </div>
                  ))}
                </div>
              </Section>
            )}
          </>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 6 }}>
          <button
            onClick={onAnalyseAnother}
            style={{ background: lift.colour, color: "#fff", border: "none", borderRadius: 14, padding: 17, fontFamily: FONT_DISPLAY, fontSize: 21, letterSpacing: "0.08em", cursor: "pointer" }}
          >
            ANALYSE ANOTHER REP
          </button>
          <button
            className="btn-sec"
            onClick={onChangeLift}
            style={{ background: "none", color: "#555", border: `1px solid ${COLOURS.border}`, borderRadius: 14, padding: 15, fontFamily: FONT_DISPLAY, fontSize: 18, letterSpacing: "0.08em", cursor: "pointer" }}
          >
            CHANGE LIFT
          </button>
        </div>
      </div>
    </Shell>
  );
}

function Section({ colour, icon, title, children }: { colour: string; icon: string; title: string; children: ReactNode }) {
  return (
    <div style={{ marginBottom: 24 }}>
      <SectionLabel colour={colour} icon={icon}>
        {title}
      </SectionLabel>
      {children}
    </div>
  );
}

function Notices({ messages }: { messages: string[] }) {
  return (
    <div
      role="status"
      style={{ background: "#F59E0B12", border: "1px solid #F59E0B35", borderRadius: 12, padding: "11px 14px", marginBottom: 22, display: "flex", flexDirection: "column", gap: 6 }}
    >
      {messages.map((message) => (
        <div key={message} style={{ display: "flex", gap: 8, fontSize: 12, color: "#E8C27A", lineHeight: 1.45 }}>
          <i className="ti ti-alert-circle" style={{ fontSize: 15, flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
          <span>{message}</span>
        </div>
      ))}
    </div>
  );
}

const VIEW_LABELS: Record<ViewInfo["view"], string> = { side: "Side view", angled: "Angled view", front: "Front / back view" };

function Legend({ colour, view }: { colour: string; view: ViewInfo["view"] }) {
  const swatch = (swatchColour: string, label: string, dashed = false) => (
    <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
      <span
        style={{
          width: 14,
          height: 0,
          borderTop: `3px ${dashed ? "dashed" : "solid"} ${swatchColour}`,
          opacity: dashed ? 0.65 : 1,
        }}
      />
      {label}
    </span>
  );
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", marginBottom: 12, fontSize: 11, color: "#777", alignItems: "center" }}>
      {swatch(COLOURS.good, "Good")}
      {swatch(COLOURS.bad, "Issue area")}
      {swatch("#9a9a9a", "Unsure", true)}
      {swatch(colour, "Bar path")}
      <span style={{ marginLeft: "auto", color: "#999", border: "1px solid #2a2a2a", borderRadius: 4, padding: "2px 7px", fontSize: 10, letterSpacing: "0.06em" }}>
        {VIEW_LABELS[view]}
      </span>
    </div>
  );
}

interface FrameStripProps {
  capture: ClipCapture;
  poses: ClipCapture["poses"];
  info: ViewInfo;
  segments: Segment[];
  barTrack: ([number, number] | null)[];
  problemParts: Set<BodyPart>;
  colour: string;
  showLegend: boolean;
}

function FrameStrip({ capture, poses, info, segments, barTrack, problemParts, colour, showLegend }: FrameStripProps) {
  const { keyFrames, keyIndices, width, height } = capture;

  const total = String(keyFrames.length).padStart(2, "0");
  // Show each frame at its real shape so the skeleton overlay lines up with the body.
  const cardWidth = height >= width ? 200 : 300;
  return (
    <>
      {showLegend && <Legend colour={colour} view={info.view} />}
      <div
        className="frame-strip"
        style={{ display: "flex", gap: 10, overflowX: "auto", scrollSnapType: "x mandatory", margin: "0 -18px", padding: "0 18px", scrollbarWidth: "none" }}
      >
        {keyFrames.map((frame, i) => {
          const index = keyIndices[i];
          const trail = barTrack.slice(0, index + 1).filter((p): p is [number, number] => p !== null);
          return (
            <div key={i} className="frame-card" style={{ width: cardWidth, borderRadius: 12, overflow: "hidden", border: `1px solid ${COLOURS.border}`, background: COLOURS.surface }}>
              <div style={{ position: "relative", aspectRatio: `${width} / ${height}`, background: "#000" }}>
                <img src={`data:image/jpeg;base64,${frame}`} alt={`Frame ${i + 1}`} style={{ width: "100%", height: "100%", objectFit: "fill", display: "block" }} />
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
                  }}
                >
                  {String(i + 1).padStart(2, "0")} / {total} · {(capture.timestamps[index] - capture.timestamps[0]).toFixed(1)}s
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function CorrectionCard({ correction }: { correction: Correction }) {
  const style = PRIORITY_STYLES[correction.priority];
  return (
    <div style={{ background: style.bg, border: `1px solid ${style.border}`, borderRadius: 12, padding: "13px 15px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 6 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: "#E0E0E0", flex: 1, lineHeight: 1.4 }}>{correction.issue}</span>
        <span
          style={{
            fontSize: 9,
            fontWeight: 700,
            letterSpacing: "0.1em",
            color: style.text,
            background: `${style.text}20`,
            padding: "2px 8px",
            borderRadius: 4,
            flexShrink: 0,
          }}
        >
          {style.label}
        </span>
      </div>
      <div style={{ fontSize: 12, color: "#666", lineHeight: 1.55, marginBottom: correction.bodyParts.length ? 8 : 0 }}>
        <i className="ti ti-arrow-right" style={{ fontSize: 11, marginRight: 4 }} aria-hidden="true" />
        {correction.fix}
      </div>
      {correction.bodyParts.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {correction.bodyParts.map((part) => (
            <span
              key={part}
              style={{ fontSize: 9, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: "#888", background: "#ffffff08", padding: "2px 7px", borderRadius: 3 }}
            >
              {part}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

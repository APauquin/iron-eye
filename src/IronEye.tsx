import { useState } from "react";
import { CHECK_FRAMES, FRAME_COUNT, MAX_CLIP_SECONDS, MIN_CLIP_SECONDS } from "./config/lifts.ts";
import { analyseFrames, analyseMotion, coachEnabled } from "./lib/api.ts";
import { checkFormat } from "./lib/formatCheck.ts";
import type { FormatIssue } from "./lib/formatCheck.ts";
import { coachContext, lifterBox, pickCoachMoments } from "./lib/coach.ts";
import { captureClip, grabFrames, sampleClip } from "./lib/frames.ts";
import { getPoseLandmarker } from "./lib/pose.ts";
import { cleanPoses } from "./lib/skeleton.ts";
import { loadCoachOn, loadHeightCm, saveCoachOn, saveHeightCm } from "./lib/storage.ts";
import AnalysingScreen from "./screens/AnalysingScreen.tsx";
import ResultsScreen from "./screens/ResultsScreen.tsx";
import SelectScreen from "./screens/SelectScreen.tsx";
import UploadScreen from "./screens/UploadScreen.tsx";
import type { AnalysisResult, ClipCapture, Lift, MotionResult, Step, TrimWindow, VideoFile } from "./types.ts";

const EMPTY_TRIM: TrimWindow = { start: 0, end: 0, duration: 0 };

const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : "Something went wrong — please try again.");

/** Top-level flow: select lift → upload & trim → analyse → results. */
export default function IronEye() {
  const [step, setStep] = useState<Step>("select");
  const [lift, setLift] = useState<Lift | null>(null);
  const [video, setVideo] = useState<VideoFile | null>(null);
  const [trim, setTrim] = useState<TrimWindow>(EMPTY_TRIM);
  const [heightCm, setHeightCm] = useState<number | null>(loadHeightCm);
  const [coachOn, setCoachOn] = useState<boolean>(loadCoachOn);
  const [coachSkipped, setCoachSkipped] = useState(false);
  const [capture, setCapture] = useState<ClipCapture | null>(null);
  const [motion, setMotion] = useState<MotionResult | null>(null);
  const [motionError, setMotionError] = useState<string | null>(null);
  const [coach, setCoach] = useState<AnalysisResult | null>(null);
  const [coachError, setCoachError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [formatIssues, setFormatIssues] = useState<FormatIssue[] | null>(null);
  const [acceptedIssues, setAcceptedIssues] = useState<FormatIssue[]>([]);

  const selectLift = (selected: Lift) => {
    if (!selected.available) return;
    setLift(selected);
    setStep("upload");
    getPoseLandmarker().catch(() => {}); // warm up the pose model while the user picks a video
  };

  const changeFile = (next: File | null) => {
    if (video) URL.revokeObjectURL(video.url);
    setVideo(next ? { file: next, url: URL.createObjectURL(next) } : null);
    setTrim(EMPTY_TRIM);
    setFormatIssues(null);
  };

  const changeHeight = (value: number | null) => {
    setHeightCm(value);
    saveHeightCm(value);
  };

  const changeCoach = (on: boolean) => {
    setCoachOn(on);
    saveCoachOn(on);
  };

  /** Quick format check first (unless the user chose to go ahead anyway), then the full analysis. */
  const analyse = async (skipCheck = false) => {
    if (!video || !lift) return;
    const accepted = skipCheck ? (formatIssues ?? []) : [];
    const clipLength = trim.end - trim.start;
    if (clipLength < MIN_CLIP_SECONDS) return setError(`Clip must be at least ${MIN_CLIP_SECONDS}s long.`);
    if (clipLength > MAX_CLIP_SECONDS + 0.1) return setError(`Clip can't exceed ${MAX_CLIP_SECONDS}s.`);

    setError(null);
    setFormatIssues(null);
    setStep("analysing");
    try {
      if (!skipCheck) {
        setStatus("Checking your video…");
        const sample = await sampleClip(video.file, trim.start, trim.end, CHECK_FRAMES);
        const report = checkFormat(sample.poses, sample.width, sample.height, lift);
        if (report.issues.length > 0) {
          setFormatIssues(report.issues);
          setStep("upload");
          return;
        }
      }
      setAcceptedIssues(accepted);
      setStatus("Loading the pose model…");
      const tracked = await captureClip(video.file, trim.start, trim.end, FRAME_COUNT, (done, total) =>
        setStatus(`Tracking your lift · frame ${done} of ${total}`),
      );
      // Fix tracking glitches and joints hidden by the plates before anything measures them.
      const captured = { ...tracked, poses: cleanPoses(tracked.poses, tracked.width, tracked.height) };

      setStatus("Measuring bar speed & bar path…");
      const [motionOutcome] = await Promise.allSettled([analyseMotion(captured, lift.id, heightCm)]);

      // The coach sees the key moments of the rep, cropped to the lifter, with the measurements.
      // If the rep couldn't be measured, it falls back to the evenly spaced key frames.
      // With coach notes switched off, nothing is sent at all.
      if (coachOn) setStatus("Getting coach notes…");
      const coachRequest = async (): Promise<AnalysisResult | null> => {
        if (!coachOn) return null;
        if (!(await coachEnabled())) throw new Error("Coach notes are switched off.");
        if (motionOutcome.status === "fulfilled") {
          const moments = pickCoachMoments(motionOutcome.value, lift.id);
          if (moments.length > 0) {
            const times = moments.map((m) => captured.timestamps[m.index]);
            const box = lifterBox(captured.poses, captured.width, captured.height);
            const frames = await grabFrames(video.file, times, box, captured.width).catch(() => null);
            if (frames) {
              return analyseFrames(frames, lift.id, { labels: moments.map((m) => m.label), context: coachContext(motionOutcome.value, moments) });
            }
          }
        }
        return analyseFrames(captured.keyFrames, lift.id);
      };
      const [coachOutcome] = await Promise.allSettled([coachRequest()]);

      if (motionOutcome.status === "rejected" && (coachOutcome.status === "rejected" || !coachOn)) {
        throw motionOutcome.reason;
      }
      setCapture(captured);
      setMotion(motionOutcome.status === "fulfilled" ? motionOutcome.value : null);
      setMotionError(motionOutcome.status === "rejected" ? messageOf(motionOutcome.reason) : null);
      setCoach(coachOutcome.status === "fulfilled" ? coachOutcome.value : null);
      setCoachSkipped(!coachOn);
      setCoachError(coachOutcome.status === "rejected" ? messageOf(coachOutcome.reason) : null);
      setStep("results");
    } catch (err) {
      setError(messageOf(err));
      setStep("upload");
    }
  };

  const analyseAnother = () => {
    changeFile(null);
    setCapture(null);
    setMotion(null);
    setMotionError(null);
    setCoach(null);
    setCoachError(null);
    setStep("upload");
  };

  const reset = () => {
    analyseAnother();
    setError(null);
    setLift(null);
    setStep("select");
  };

  if (!lift || step === "select") return <SelectScreen onSelect={selectLift} />;

  if (step === "analysing") return <AnalysingScreen lift={lift} status={status} />;

  if (step === "results" && capture) {
    return (
      <ResultsScreen
        lift={lift}
        capture={capture}
        videoUrl={video?.url ?? null}
        motion={motion}
        motionError={motionError}
        coach={coach}
        coachError={coachError}
        coachSkipped={coachSkipped}
        formatIssues={acceptedIssues}
        onAnalyseAnother={analyseAnother}
        onChangeLift={reset}
      />
    );
  }

  return (
    <UploadScreen
      lift={lift}
      video={video}
      trim={trim}
      heightCm={heightCm}
      coachOn={coachOn}
      error={error}
      formatIssues={formatIssues}
      onFileChange={changeFile}
      onTrimChange={setTrim}
      onHeightChange={changeHeight}
      onCoachChange={changeCoach}
      onError={setError}
      onAnalyse={() => analyse()}
      onAnalyseAnyway={() => analyse(true)}
      onDismissIssues={() => setFormatIssues(null)}
      onBack={reset}
    />
  );
}

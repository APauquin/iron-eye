import { at, L, MIN_VISIBILITY, NOSE, SURE_VISIBILITY } from "../lib/skeleton.ts";
import type { Segment, ViewInfo } from "../lib/skeleton.ts";
import { COLOURS } from "../theme.ts";
import type { BodyPart, RawPose } from "../types.ts";

interface SkeletonOverlayProps {
  pose: RawPose;
  /** Frame size in pixels: the overlay uses the same coordinates, so circles stay round. */
  width: number;
  height: number;
  info: ViewInfo;
  segments: Segment[];
  problemParts: Set<BodyPart>;
  colour: string;
  /** Bar positions (normalised) from the start of the clip up to this frame. */
  trail: [number, number][];
}

/** Stick figure drawn over a frame: flagged body parts turn red, unsure joints are faded and dashed. */
export default function SkeletonOverlay({ pose, width, height, info, segments, problemParts, colour, trail }: SkeletonOverlayProps) {
  if (!pose) return null;

  const px = (joint: number) => [pose[joint][0] * width, pose[joint][1] * height] as const;
  const visible = (joint: number) => pose[joint][2] >= MIN_VISIBILITY;
  const jointRadius = Math.max(width, height) * 0.007;

  const drawn = segments.filter((s) => visible(s.from) && visible(s.to));
  const joints = new Set(drawn.filter((s) => !s.far).flatMap((s) => [s.from, s.to]));

  const [shoulderX, shoulderY] = px(at(L.shoulder, info.nearSide));
  const [hipX, hipY] = px(at(L.hip, info.nearSide));
  const torsoLength = Math.hypot(shoulderX - hipX, shoulderY - hipY);
  const headJoint = info.view === "front" ? NOSE : at(L.ear, info.nearSide);
  const headColour = problemParts.has("head") ? COLOURS.bad : COLOURS.good;

  const bar = trail[trail.length - 1];
  const trailPoints = trail.map(([x, y]) => `${(x * width).toFixed(1)},${(y * height).toFixed(1)}`).join(" ");

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
    >
      {trail.length > 1 && (
        <polyline points={trailPoints} fill="none" stroke={colour} strokeOpacity={0.7} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      )}

      {drawn.map((s) => {
        const [x1, y1] = px(s.from);
        const [x2, y2] = px(s.to);
        const sure = Math.min(pose[s.from][2], pose[s.to][2]) >= SURE_VISIBILITY;
        const stroke = problemParts.has(s.part) ? COLOURS.bad : COLOURS.good;
        const opacity = (s.far ? 0.4 : 1) * (sure ? 1 : 0.65);
        return (
          <g key={`${s.from}-${s.to}`} opacity={opacity}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#000" strokeOpacity={0.55} strokeWidth={6} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            <line
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={stroke}
              strokeWidth={3}
              strokeLinecap="round"
              strokeDasharray={sure ? undefined : "5 4"}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        );
      })}

      {visible(headJoint) && torsoLength > 0 && (
        <circle
          cx={px(headJoint)[0]}
          cy={px(headJoint)[1]}
          r={torsoLength * 0.2}
          fill={headColour}
          fillOpacity={0.12}
          stroke={headColour}
          strokeWidth={2.5}
          vectorEffect="non-scaling-stroke"
        />
      )}

      {[...joints].map((joint) => (
        <circle key={joint} cx={px(joint)[0]} cy={px(joint)[1]} r={jointRadius} fill="#fff" stroke="#000" strokeOpacity={0.6} strokeWidth={1} vectorEffect="non-scaling-stroke" />
      ))}

      {bar && (
        <g>
          <circle cx={bar[0] * width} cy={bar[1] * height} r={jointRadius * 2.6} fill="none" stroke={colour} strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
          <circle cx={bar[0] * width} cy={bar[1] * height} r={jointRadius * 0.9} fill={colour} />
        </g>
      )}
    </svg>
  );
}

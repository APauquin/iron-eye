"""What the coach is told: a lift-specific checklist, plus the measured numbers for this rep.

Generic advice is the failure mode to design against. The coach gets frames picked at key
moments of the rep (not evenly spaced), each labelled with what's happening and the angles
measured there, and is made to describe every frame before it's allowed to judge anything.
"""

import json

from .models import CoachContext, FrameMeasurements

LIFT_NAMES = {"deadlift": "conventional deadlift", "squat": "back squat"}

# Faults to check, in roughly the order they matter. Each says where to look.
CHECKLISTS = {
    "deadlift": [
        "Back rounding: lower back (lumbar) or upper back (thoracic) flexing, most often as the bar breaks the floor "
        "and passes the knees. Compare the back's shape in every frame with the setup frame. Any visible rounding, "
        "even mild, is a high-priority correction.",
        "Hips shooting up: the knees straighten off the floor while the torso stays bent over, so the legs stop "
        "helping and the back does the work. Look for the hips rising faster than the shoulders between the first "
        "frames, or the knee angle opening a lot while the torso lean barely changes.",
        "Bar away from the legs: the bar should stay over mid-foot and close to the shins and thighs. Use the "
        "measured horizontal drift.",
        "Setup: shoulders slightly in front of the bar, bar over mid-foot, hips neither squatted low nor nearly "
        "straight-legged.",
        "Lockout: hips and knees fully extended, standing tall, without leaning back or shrugging.",
        "Head and neck in line with the spine, not cranked up or tucked.",
    ],
    "squat": [
        "Back rounding: lower back tucking under at the bottom ('butt wink') or upper back rounding forward under "
        "the bar. Any visible rounding is a high-priority correction.",
        "Depth: at the bottom, is the hip crease below the top of the knee? Judge from the bottom frame.",
        "Chest dropping out of the hole: the torso leaning further forward between the bottom and halfway up "
        "(the hips rise before the chest). Use the measured torso lean.",
        "Bar path over mid-foot: forward drift means the weight moved onto the toes. Use the measured drift.",
        "Heels: staying down through the whole rep.",
        "Knees: tracking over the toes. Only judge knees caving in if the camera shows the front or a 45° angle.",
        "Lockout: standing fully upright at the top.",
    ],
}

RESPONSE_SHAPE = {
    "frameNotes": ["<one line per frame, in order: back shape, hip and shoulder position, bar position>"],
    "summary": "<two sentences: the most important thing about this rep, then the next most important>",
    "strengths": ["<something done well that is visible in the frames or the numbers>"],
    "corrections": [
        {
            "issue": "<what goes wrong and when in the rep>",
            "fix": "<what to do differently, specific to this issue>",
            "priority": "high | medium | low",
            "bodyParts": ["torso"],
        }
    ],
    "cues": ["<short cue to think about during the next rep, tied to a correction>"],
}


def system_prompt(lift: str) -> str:
    name = LIFT_NAMES.get(lift, lift)
    checklist = "\n".join(f"- {item}" for item in CHECKLISTS.get(lift, []))
    return f"""You are an experienced strength coach reviewing one rep of a {name} filmed by the lifter.
You receive several still frames taken at key moments of the rep, each labelled with the moment it shows and the
joint angles measured there, plus measurements of the whole rep (bar speed, range of motion, bar drift).

How to work:
1. In "frameNotes", describe each frame in one line, in order: the shape of the back (neutral, slightly
   rounded, clearly rounded; lower or upper back), where the hips are relative to the shoulders, and where the
   bar is. Describe what you see, not what you expect to see.
2. Then go through this checklist using the frames and the numbers:
{checklist}
3. Report only what the frames or the numbers show. Say when in the rep it happens ("as the bar leaves the
   floor", "at the bottom"), never frame numbers. If something can't be judged from this camera angle, leave it out.

Rules:
- No generic advice. Never write things like "keep your core tight", "stay focused", "warm up properly" or
  "maintain good form" unless it fixes a specific fault you saw, and then say exactly what to change.
- Spinal rounding can only be seen in the pictures, not in the numbers, so look for it in every frame.
- A good rep gets few or no corrections. Don't invent problems to fill the list; an empty list is fine.
- Strengths must be specific too. If nothing stands out, leave the list empty.
- Order corrections by importance. "priority" is "high" (injury risk or a big loss of strength), "medium" or "low".
- "bodyParts" uses 1-3 of: "head", "torso" (back, spine, hips, core), "arms" (shoulders, elbows, grip),
  "femur" (thighs), "shin" (knee to ankle), "feet".
- Write to the lifter directly ("your lower back"). Don't mention frames, measurements, images or AI.
- Do not give an overall score or rating.

Reply with raw JSON only, no markdown, in exactly this shape:
{json.dumps(RESPONSE_SHAPE)}"""


def _fmt(value: float | None, unit: str, digits: int = 0) -> str | None:
    return None if value is None else f"{value:.{digits}f}{unit}"


def describe_frame(index: int, label: str | None, measured: FrameMeasurements | None, calibrated: bool) -> str:
    """Text placed right before a frame's image."""
    parts = [f"Frame {index + 1}" + (f": {label}" if label else "")]
    if measured is not None:
        numbers = [
            _fmt(measured.torso_deg, "° torso lean from vertical"),
            _fmt(measured.hip_deg, "° hip angle"),
            _fmt(measured.knee_deg, "° knee angle"),
        ]
        if calibrated:
            numbers += [
                _fmt(measured.bar_height_cm, " cm bar height above its lowest point"),
                _fmt(measured.bar_speed, " m/s bar speed (up is positive)", 2),
            ]
        shown = [n for n in numbers if n]
        if shown:
            parts.append("Measured: " + ", ".join(shown) + ".")
    return " ".join(parts)


def describe_rep(context: CoachContext | None) -> str:
    """Whole-rep measurements, placed after the frames."""
    if context is None:
        return "No measurements are available for this rep; judge from the frames only."
    lines = []
    if context.calibrated:
        lines += [
            _fmt(context.rom_cm, " cm range of motion"),
            _fmt(context.mean_velocity, " m/s average bar speed on the way up", 2),
            _fmt(context.peak_velocity, " m/s peak bar speed", 2),
            _fmt(context.max_drift_cm, " cm maximum forward/back bar drift from a straight vertical line", 1),
        ]
        if context.sticking_point_height_cm is not None:
            lines.append(f"the bar slowed most {context.sticking_point_height_cm:.0f} cm above its lowest point")
    lines += [
        _fmt(context.concentric_s, " s on the way up", 2),
        _fmt(context.descent_s, " s on the way down", 2),
    ]
    shown = [line for line in lines if line]
    if not shown:
        return "No whole-rep measurements are available; judge from the frames."
    return "Whole rep, measured from every frame: " + "; ".join(shown) + "."

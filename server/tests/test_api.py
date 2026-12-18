import json

import pytest
from fastapi.testclient import TestClient

from app import main
from app.claude_client import AnalysisError, build_content, parse_result
from app.models import AnalysisResult, AnalyzeRequest
from app.prompts import system_prompt
from app.usage import UsageRecord, record, summarize

client = TestClient(main.app)
FRAME = "A" * 200  # stand-in for a base64 JPEG

GOOD_REPLY = json.dumps(
    {
        "summary": "Solid depth, knees cave on the way up.",
        "strengths": ["Good depth"],
        "corrections": [
            {"issue": "Knee valgus", "fix": "Push knees out", "priority": "high", "bodyParts": ["femur", "shin"]}
        ],
        "cues": ["Spread the floor"],
    }
)


def test_health():
    assert client.get("/api/health").json() == {"status": "ok"}


def test_analyze_returns_camel_case(monkeypatch):
    async def fake_analyze(request):
        return parse_result(GOOD_REPLY)

    monkeypatch.setattr(main, "analyze_frames", fake_analyze)
    res = client.post("/api/analyze", json={"lift": "squat", "frames": [FRAME] * 6})

    assert res.status_code == 200
    body = res.json()
    assert "overallScore" not in body
    assert body["summary"].startswith("Solid depth")
    assert body["corrections"][0]["bodyParts"] == ["femur", "shin"]


def test_unsupported_lift_rejected():
    res = client.post("/api/analyze", json={"lift": "bench", "frames": [FRAME] * 6})
    assert res.status_code == 422


def test_too_few_frames_rejected():
    res = client.post("/api/analyze", json={"lift": "squat", "frames": [FRAME]})
    assert res.status_code == 422


def test_analysis_error_becomes_502(monkeypatch):
    async def broken(request):
        raise AnalysisError("The AI reply was incomplete. Please try again.")

    monkeypatch.setattr(main, "analyze_frames", broken)
    res = client.post("/api/analyze", json={"lift": "deadlift", "frames": [FRAME] * 6})
    assert res.status_code == 502


def test_parse_strips_markdown_fences():
    result = parse_result("```json\n" + GOOD_REPLY + "\n```")
    assert isinstance(result, AnalysisResult)
    assert result.corrections[0].body_parts == ["femur", "shin"]


BAD_REPLIES = [
    "no json here",
    '{"strengths": ["missing summary"]}',
    '{"summary": "x", "corrections": [{"issue": "a", "fix": "b", "bodyParts": ["elbow"]}]}',
]


@pytest.mark.parametrize("bad", BAD_REPLIES)
def test_parse_rejects_bad_replies(bad):
    with pytest.raises(AnalysisError):
        parse_result(bad)


def test_usage_cost_and_summary(tmp_path):
    log = tmp_path / "usage.jsonl"
    entry = UsageRecord(lift="squat", model="claude-haiku-4-5-20251001", input_tokens=6000, output_tokens=500)
    assert entry.cost_usd == pytest.approx(0.0085)

    record(entry, log)
    record(entry, log)
    summary = summarize(log)

    assert summary.analyses == 2
    assert summary.input_tokens == 12000
    assert summary.cost_usd == pytest.approx(0.017)


def test_usage_summary_empty(tmp_path):
    assert summarize(tmp_path / "missing.jsonl").analyses == 0


# ─── Coach request and prompt ────────────────────────────────────────────────

CONTEXT = {
    "calibrated": True,
    "romCm": 52,
    "meanVelocity": 0.45,
    "maxDriftCm": 6.2,
    "stickingPointHeightCm": 18,
    "concentricS": 1.4,
    "frames": [
        {"torsoDeg": 55, "hipDeg": 70, "kneeDeg": 110, "barHeightCm": 0, "barSpeed": 0},
        {"torsoDeg": 50, "hipDeg": 95, "kneeDeg": 150, "barHeightCm": 20, "barSpeed": 0.4},
    ],
}


def test_labels_and_measurements_sit_next_to_their_frames():
    request = AnalyzeRequest.model_validate(
        {"lift": "deadlift", "frames": [FRAME, FRAME], "frameLabels": ["Setup", "Bar at the knees"], "context": CONTEXT}
    )
    content = build_content(request)
    kinds = [block["type"] for block in content]
    assert kinds == ["text", "image", "text", "image", "text"]
    assert "Bar at the knees" in content[2]["text"] and "150° knee angle" in content[2]["text"]
    assert "6.2 cm maximum" in content[-1]["text"] and "18 cm above" in content[-1]["text"]


def test_speeds_left_out_when_not_calibrated():
    request = AnalyzeRequest.model_validate(
        {"lift": "squat", "frames": [FRAME, FRAME], "context": {**CONTEXT, "calibrated": False}}
    )
    text = " ".join(block["text"] for block in build_content(request) if block["type"] == "text")
    assert "m/s" not in text and "torso lean" in text


def test_frames_alone_still_work():
    content = build_content(AnalyzeRequest.model_validate({"lift": "squat", "frames": [FRAME] * 3}))
    assert [b["type"] for b in content].count("image") == 3
    assert "judge from the frames only" in content[-1]["text"]


def test_label_count_must_match_frames():
    res = client.post("/api/analyze", json={"lift": "squat", "frames": [FRAME] * 3, "frameLabels": ["a", "b"]})
    assert res.status_code == 422


def test_prompt_has_lift_specific_checklist():
    assert "breaks the floor" in system_prompt("deadlift")
    assert "butt wink" in system_prompt("squat")
    assert "keep your core tight" in system_prompt("squat")  # named as an example of what not to write


def test_frame_notes_accepted_but_optional():
    result = parse_result(json.dumps({**json.loads(GOOD_REPLY), "frameNotes": ["neutral back"]}))
    assert result.frame_notes == ["neutral back"]
    assert parse_result(GOOD_REPLY).frame_notes == []


def test_coach_switch(monkeypatch):
    called = False

    async def fake_analyze(request):
        nonlocal called
        called = True
        return parse_result(GOOD_REPLY)

    monkeypatch.setattr(main, "analyze_frames", fake_analyze)
    monkeypatch.setenv("COACH_ENABLED", "false")
    assert client.get("/api/config").json() == {"coachEnabled": False}
    res = client.post("/api/analyze", json={"lift": "squat", "frames": [FRAME] * 3})
    assert res.status_code == 503 and not called

    monkeypatch.setenv("COACH_ENABLED", "true")
    assert client.get("/api/config").json() == {"coachEnabled": True}
    assert client.post("/api/analyze", json={"lift": "squat", "frames": [FRAME] * 3}).status_code == 200


def test_coach_on_by_default(monkeypatch):
    monkeypatch.delenv("COACH_ENABLED", raising=False)
    assert client.get("/api/config").json() == {"coachEnabled": True}

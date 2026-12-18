"""Bar path and speed analysis, tested on synthetic lifts with known answers."""

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import main
from app.motion import (
    EYE_HEIGHT_RATIO,
    MotionError,
    Track,
    analyse_motion,
    fill_gaps,
    joint_angle,
    planted_ankle,
    smooth,
    torso_lean,
)

FPS = 30
WIDTH = HEIGHT = 1000
LIFTER_CM = 175
M_PER_PX = 0.002  # synthetic camera scale
HEEL_Y = 950
EYE_Y = HEEL_Y - (LIFTER_CM / 100) * EYE_HEIGHT_RATIO / M_PER_PX


def make_pose(bar_x_m: float, bar_y_m: float, visible: float = 0.95) -> list[list[float]]:
    """A side-on pose facing the camera with its left side; only the landmarks we use matter."""
    pose = [[0.5, 0.5, 0.1] for _ in range(33)]
    wrist_px_y = HEEL_Y - bar_y_m / M_PER_PX
    pose[2] = [0.5, EYE_Y / HEIGHT, 0.95]  # left eye
    pose[29] = [0.5, HEEL_Y / HEIGHT, 0.95]  # left heel
    pose[11] = [0.5, 0.3, 0.95]  # left shoulder
    pose[15] = [0.4 + bar_x_m / M_PER_PX / WIDTH, wrist_px_y / HEIGHT, visible]  # left wrist
    return pose


def run(lift, heights_m, xs_m=None, height_cm=LIFTER_CM, drop_every=None):
    n = len(heights_m)
    xs_m = xs_m if xs_m is not None else [0.0] * n
    t = [i / FPS for i in range(n)]
    poses = [make_pose(x, y) for x, y in zip(xs_m, heights_m, strict=True)]
    if drop_every:
        poses = [None if i % drop_every == 0 else p for i, p in enumerate(poses)]
    return analyse_motion(lift, t, poses, WIDTH, HEIGHT, height_cm)


def squat_path(depth=0.5, down_s=1.0, up_s=1.0, pause_s=0.3):
    """Stand, descend at constant speed, ascend at constant speed, stand."""
    top = 1.45
    pause = [top] * int(pause_s * FPS)
    down = list(np.linspace(top, top - depth, int(down_s * FPS)))
    up = list(np.linspace(top - depth, top, int(up_s * FPS)))
    return pause + down + up + pause


def deadlift_path(rom=0.55, up_s=1.1, floor_s=0.4, hold_s=0.4):
    floor = 0.22
    return (
        [floor] * int(floor_s * FPS)
        + list(np.linspace(floor, floor + rom, int(up_s * FPS)))
        + [floor + rom] * int(hold_s * FPS)
    )


def test_squat_speed_depth_and_phases():
    result = run("squat", squat_path(depth=0.5, down_s=1.0, up_s=1.0))
    m = result.metrics
    assert result.calibrated
    assert m.rom_cm == pytest.approx(50, abs=2)
    assert m.mean_velocity == pytest.approx(0.5, abs=0.05)
    assert m.descent_velocity == pytest.approx(0.5, abs=0.05)
    assert m.descent_s == pytest.approx(1.0, abs=0.1)
    assert result.phases.bottom == pytest.approx(0.3 + 1.0, abs=0.07)


def test_deadlift_starts_at_liftoff():
    result = run("deadlift", deadlift_path(rom=0.55, up_s=1.1, floor_s=0.4))
    m = result.metrics
    assert result.phases.concentric_start == pytest.approx(0.4, abs=0.1)
    assert m.rom_cm == pytest.approx(55, abs=2)
    assert m.mean_velocity == pytest.approx(0.5, abs=0.06)
    assert m.descent_s is None


def test_sticking_point_found_where_bar_slows():
    # Fast out of the hole, slow grind in the middle, fast to lockout.
    bottom, segments = 0.95, [(0.15, 0.25), (0.10, 0.60), (0.25, 0.35)]
    path, y = [1.45] * 9 + list(np.linspace(1.45, bottom, 30)), bottom
    for rise, seconds in segments:
        path += list(np.linspace(y, y + rise, int(seconds * FPS)))[1:]
        y += rise
    path += [y] * 9
    result = run("squat", path)
    stick_t = result.metrics.sticking_point_t
    grind_start = (9 + 30 + int(0.25 * FPS)) / FPS
    assert stick_t is not None
    assert grind_start - 0.1 < stick_t < grind_start + 0.6


def test_no_sticking_point_on_smooth_rep():
    assert run("squat", squat_path()).metrics.sticking_point_t is None


def test_horizontal_drift_measured():
    # Bar drifts 5 cm forward, steadily, on the way up.
    path = squat_path(depth=0.5, down_s=1.0, up_s=1.0, pause_s=0.3)
    up_start, up_frames = 9 + 30, 30
    drift = [0.05 * min(max(i - up_start, 0), up_frames) / up_frames for i in range(len(path))]
    result = run("squat", path, xs_m=drift)
    assert result.metrics.max_drift_cm == pytest.approx(5, abs=0.6)


def test_gaps_are_filled_with_a_warning():
    result = run("squat", squat_path(), drop_every=3)
    assert result.detection_rate == pytest.approx(0.66, abs=0.02)
    assert any("visible in only" in w for w in result.warnings)
    assert result.metrics.mean_velocity == pytest.approx(0.5, abs=0.06)


def test_without_height_speeds_are_withheld():
    result = run("squat", squat_path(), height_cm=None)
    assert not result.calibrated
    assert result.metrics.mean_velocity is None
    assert result.metrics.concentric_s == pytest.approx(1.0, abs=0.1)
    assert any("Add your height" in w for w in result.warnings)


def test_barely_visible_lifter_is_rejected():
    t = [i / FPS for i in range(40)]
    poses = [make_pose(0, 1.0) if i < 5 else None for i in range(40)]
    with pytest.raises(MotionError):
        analyse_motion("squat", t, poses, WIDTH, HEIGHT, LIFTER_CM)


def test_no_rep_in_clip_warns():
    result = run("squat", [1.45] * 60)
    assert any("No clear rep" in w for w in result.warnings)


def test_fill_gaps_and_smooth_keep_shape():
    filled = fill_gaps(np.array([np.nan, 1.0, np.nan, 3.0, np.nan]))
    assert filled.tolist() == [1.0, 1.0, 2.0, 3.0, 3.0]
    ramp = np.linspace(0, 10, 50)
    assert np.allclose(smooth(ramp, 2.0), ramp, atol=1e-6)


# ─── API ─────────────────────────────────────────────────────────────────────

client = TestClient(main.app)


def payload(**overrides):
    path = squat_path()
    body = {
        "lift": "squat",
        "heightCm": LIFTER_CM,
        "imageWidth": WIDTH,
        "imageHeight": HEIGHT,
        "timestamps": [i / FPS for i in range(len(path))],
        "poses": [make_pose(0, y) for y in path],
    }
    body.update(overrides)
    return body


def test_motion_endpoint_returns_camel_case():
    res = client.post("/api/motion", json=payload())
    assert res.status_code == 200
    body = res.json()
    assert body["metrics"]["meanVelocity"] == pytest.approx(0.5, abs=0.05)
    assert len(body["series"]["t"]) == len(body["series"]["v"])


def test_motion_endpoint_rejects_mismatched_lengths():
    body = payload()
    body["timestamps"] = body["timestamps"][:-1]
    assert client.post("/api/motion", json=body).status_code == 422


def test_motion_endpoint_rejects_unordered_timestamps():
    body = payload()
    body["timestamps"][5] = body["timestamps"][4]
    assert client.post("/api/motion", json=body).status_code == 422


def test_motion_endpoint_reports_untrackable_clip():
    body = payload(poses=[None] * len(payload()["poses"]))
    res = client.post("/api/motion", json=body)
    assert res.status_code == 422
    assert "Film from the side" in res.json()["detail"]


# ─── Joint angles ────────────────────────────────────────────────────────────


def track(xs, ys):
    xs, ys = np.asarray(xs, dtype=float), np.asarray(ys, dtype=float)
    return Track(x=xs, y=ys, valid=~np.isnan(xs))


def test_joint_angle_straight_and_right_angle():
    hip, knee = track([0, 0], [0, 0]), track([0, 0], [100, 100])
    ankle = track([0, 100], [200, 100])  # straight leg, then shin at 90°
    assert joint_angle(hip, knee, ankle) == pytest.approx([180, 90])


def test_torso_lean_from_vertical():
    hip = track([0, 0, 0], [100, 100, 100])
    shoulder = track([0, 100, 100], [0, 0, 100])  # upright, 45°, horizontal
    assert torso_lean(shoulder, hip) == pytest.approx([0, 45, 90], abs=0.01)


def test_ankle_held_where_seen_while_plates_hide_it():
    # Bar low (large y) for the first half: the model drifts the ankle onto the plate.
    n = 20
    bar_y = np.array([900.0] * 10 + list(np.linspace(900, 500, 10)))
    raw = track([600.0] * 10 + [500.0] * 10, [780.0] * 10 + [850.0] * 10)
    hip_y = np.full(n, 500.0)
    held = planted_ankle(raw, raw, hip_y, bar_y, torso_px=300)
    assert held is not None
    assert held.x == pytest.approx([500.0] * n)
    assert held.y == pytest.approx([850.0] * n)


def test_ankle_left_alone_when_the_feet_moved():
    bar_y = np.array(list(np.linspace(900, 500, 20)))
    raw = track([400.0] * 17 + [700.0] * 3, [850.0] * 20)  # the lifter steps forward near the top
    assert planted_ankle(raw, raw, np.full(20, 500.0), bar_y, torso_px=300) is raw


def test_angles_reported_per_frame_and_none_when_joints_unseen():
    result = run("squat", squat_path())
    n = len(result.series.t)
    # The synthetic poses don't include hips or knees, so there's nothing to measure.
    assert result.series.torso == [None] * n
    assert result.series.knee == [None] * n


def test_angles_follow_a_squat():
    heights = squat_path(depth=0.4)
    t = [i / FPS for i in range(len(heights))]
    poses = []
    for h in heights:
        pose = make_pose(0, h)
        depth = (1.45 - h) / 0.4  # 0 standing, 1 at the bottom
        pose[23] = [0.5, 0.55 + 0.15 * depth, 0.95]  # hip drops
        pose[25] = [0.5 + 0.12 * depth, 0.72, 0.95]  # knee travels forward
        pose[27] = [0.5, 0.9, 0.95]  # ankle planted
        pose[11] = [0.5 + 0.1 * depth, 0.3 + 0.15 * depth, 0.95]  # shoulders lean forward
        poses.append(pose)
    result = analyse_motion("squat", t, poses, WIDTH, HEIGHT, LIFTER_CM)
    standing, bottom = 2, len(heights) // 2
    assert result.series.knee[standing] > 170
    assert result.series.knee[bottom] < result.series.knee[standing] - 30
    assert result.series.torso[bottom] > result.series.torso[standing] + 15


def test_ankle_ignores_frames_that_put_it_at_knee_height():
    # Lockout frames (bar high) have the ankle just below the hip: a tracking error. Setup frames are right.
    bar_y = np.array(list(np.linspace(900, 500, 20)))
    raw = track([520.0] * 12 + [450.0] * 8, [860.0] * 12 + [560.0] * 8)
    held = planted_ankle(raw, raw, np.full(20, 500.0), bar_y, torso_px=300)
    assert held is not None
    assert held.y == pytest.approx([860.0] * 20)


def test_no_believable_ankle_gives_no_knee_angle():
    raw = track([450.0] * 20, [560.0] * 20)  # always up by the knees
    assert planted_ankle(raw, raw, np.full(20, 500.0), np.linspace(900, 500, 20), torso_px=300) is None

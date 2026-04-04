/**
 * RepTracker.jsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Multi-exercise Form & Repetition Tracker
 *
 * Layout
 * ──────
 *   ┌─────────────────────────────────────────────────────┐
 *   │  🏋 RepTracker          [Exercise ▾]                │  ← top bar
 *   ├──────────────────────────────────┬──────────────────┤
 *   │                                  │  Reps            │
 *   │         CAMERA + CANVAS          │  Stage           │
 *   │         (fills remaining         │  Form Status     │
 *   │          vertical space)         │  ──────────      │
 *   │                                  │  Finish & Sync   │
 *   │                                  │  Reset           │
 *   └──────────────────────────────────┴──────────────────┘
 *
 * Exercise counting logic
 * ────────────────────────
 * PUSH-UP
 *   Primary : elbow angle (shoulder→elbow→wrist)
 *   Torso   : shoulder→hip→belowHip  must be < 130° (body horizontal)
 *   UP      : both elbows > 160° AND torso horizontal
 *   DOWN    : both elbows < 100° AND torso horizontal  → rep
 *   Form    : shoulder→hip→ankle < 150°  (hip sag)
 *
 * BICEP CURL
 *   Primary : elbow angle
 *   Torso   : must be vertical (> 150°) — prevents push-ups counting as curls
 *   UP      : elbow > 160° AND vertical
 *   DOWN    : elbow < 50°  AND vertical  → rep
 *   Form    : torso < 120°  (swinging for momentum)
 *
 * SQUAT
 *   Primary : knee angle (hip→knee→ankle)
 *   UP      : both knees > 160°
 *   DOWN    : both knees < 90°  → rep
 *   Form    : only checked when knee > 130° (coming back up) to allow
 *             the natural forward lean at the bottom; flags back rounding
 *             on the ascent (shoulder→hip→knee < 140°)
 */

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import "./RepTracker.css";

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const MEDIAPIPE_CDN_BASE =
  "https://cdn.jsdelivr.net/npm/@mediapipe/pose@0.5.1675469404";

const FORM_DEBOUNCE_FRAMES = 6;
const API_ENDPOINT = "/api/workouts/";

// ─────────────────────────────────────────────────────────────────────────────
// Exercise definitions
// ─────────────────────────────────────────────────────────────────────────────

const EXERCISES = {
  "Push-up": {
    label:             "Push-up",
    primaryAngleLabel: "Elbow",
    upCondition: (a) =>
      a.leftElbow  > 160 && a.rightElbow  > 160 &&
      a.leftHip    > 160 && a.rightHip    > 160 &&
      a.leftTorso  < 130 && a.rightTorso  < 130,
    downCondition: (a) =>
      a.leftElbow  < 100 && a.rightElbow  < 100 &&
      a.leftHip    > 160 && a.rightHip    > 160 &&
      a.leftTorso  < 130 && a.rightTorso  < 130,
    formCheck:   (a) => a.leftBodyAlign < 150 || a.rightBodyAlign < 150,
    formWarning: "⚠  Hips sagging — keep body straight!",
    primaryAngle:(a) => Math.round((a.leftElbow + a.rightElbow) / 2),
    jointKey:    "elbow",
  },

  "Bicep Curl": {
    label:             "Bicep Curl",
    primaryAngleLabel: "Elbow",
    upCondition: (a) => a.leftElbow > 160 && a.leftTorso > 150,
    downCondition:(a) => a.leftElbow <  50 && a.leftTorso > 150,
    formCheck:   (a) => a.leftTorso < 120,
    formWarning: "⚠  Keep your torso upright — no swinging!",
    primaryAngle:(a) => Math.round(a.leftElbow),
    jointKey:    "elbow",
  },

  "Squat": {
    label:             "Squat",
    primaryAngleLabel: "Knee",
    upCondition: (a) => a.leftKnee  > 160 && a.rightKnee  > 160,
    downCondition:(a) => a.leftKnee  <  90 && a.rightKnee  <  90,
    // Only check back rounding on the way UP (knee > 130°) — forward lean
    // at the bottom of a squat is normal and should not be flagged.
    formCheck:   (a) =>
      a.leftKnee > 130 && (a.leftBackAlign < 140 || a.rightBackAlign < 140),
    formWarning: "⚠  Stand tall — don't round your back on the way up!",
    primaryAngle:(a) => Math.round((a.leftKnee + a.rightKnee) / 2),
    jointKey:    "knee",
  },
};

const EXERCISE_KEYS = Object.keys(EXERCISES);

// ─────────────────────────────────────────────────────────────────────────────
// Landmark indices
// ─────────────────────────────────────────────────────────────────────────────

const LM = Object.freeze({
  LEFT_SHOULDER:  11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW:     13,
  RIGHT_ELBOW:    14,
  LEFT_WRIST:     15,
  RIGHT_WRIST:    16,
  LEFT_HIP:       23,
  RIGHT_HIP:      24,
  LEFT_KNEE:      25,
  RIGHT_KNEE:     26,
  LEFT_ANKLE:     27,
  RIGHT_ANKLE:    28,
});

const SKELETON_CONNECTIONS = [
  [LM.LEFT_SHOULDER,  LM.RIGHT_SHOULDER],
  [LM.LEFT_SHOULDER,  LM.LEFT_ELBOW],
  [LM.LEFT_ELBOW,     LM.LEFT_WRIST],
  [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW],
  [LM.RIGHT_ELBOW,    LM.RIGHT_WRIST],
  [LM.LEFT_SHOULDER,  LM.LEFT_HIP],
  [LM.RIGHT_SHOULDER, LM.RIGHT_HIP],
  [LM.LEFT_HIP,       LM.RIGHT_HIP],
  [LM.LEFT_HIP,       LM.LEFT_KNEE],
  [LM.RIGHT_HIP,      LM.RIGHT_KNEE],
  [LM.LEFT_KNEE,      LM.LEFT_ANKLE],
  [LM.RIGHT_KNEE,     LM.RIGHT_ANKLE],
];

// ─────────────────────────────────────────────────────────────────────────────
// Geometry helpers
// ─────────────────────────────────────────────────────────────────────────────

function calculateAngle(A, B, C) {
  const ax = A.x - B.x, ay = A.y - B.y, az = (A.z ?? 0) - (B.z ?? 0);
  const cx = C.x - B.x, cy = C.y - B.y, cz = (C.z ?? 0) - (B.z ?? 0);
  const dot  = ax * cx + ay * cy + az * cz;
  const magA = Math.sqrt(ax * ax + ay * ay + az * az);
  const magC = Math.sqrt(cx * cx + cy * cy + cz * cz);
  if (magA === 0 || magC === 0) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, dot / (magA * magC)))) * 180) / Math.PI;
}

function computeAngles(lm) {
  const lS = lm[LM.LEFT_SHOULDER],  rS = lm[LM.RIGHT_SHOULDER];
  const lE = lm[LM.LEFT_ELBOW],     rE = lm[LM.RIGHT_ELBOW];
  const lW = lm[LM.LEFT_WRIST],     rW = lm[LM.RIGHT_WRIST];
  const lH = lm[LM.LEFT_HIP],       rH = lm[LM.RIGHT_HIP];
  const lK = lm[LM.LEFT_KNEE],      rK = lm[LM.RIGHT_KNEE];
  const lA = lm[LM.LEFT_ANKLE],     rA = lm[LM.RIGHT_ANKLE];

  // A point directly below each hip — used to measure torso orientation.
  // Small angle = horizontal (push-up), large angle = upright (curl/squat).
  const belowL = { x: lH.x, y: lH.y + 0.1, z: lH.z ?? 0 };
  const belowR = { x: rH.x, y: rH.y + 0.1, z: rH.z ?? 0 };

  return {
    leftElbow:      calculateAngle(lS, lE, lW),
    rightElbow:     calculateAngle(rS, rE, rW),
    leftKnee:       calculateAngle(lH, lK, lA),
    rightKnee:      calculateAngle(rH, rK, rA),
    leftTorso:      calculateAngle(lS, lH, belowL),
    rightTorso:     calculateAngle(rS, rH, belowR),
    leftBodyAlign:  calculateAngle(lS, lH, lA),   // push-up hip sag
    rightBodyAlign: calculateAngle(rS, rH, rA),
    leftBackAlign:  calculateAngle(lS, lH, lK),   // squat back angle
    rightBackAlign: calculateAngle(rS, rH, rK),
    // Hip angle for push-up horizontal check
    leftHip:        calculateAngle(lS, lH, lK),
    rightHip:       calculateAngle(rS, rH, rK),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Canvas rendering helpers
// ─────────────────────────────────────────────────────────────────────────────

// Video is CSS-mirrored; canvas is not — flip x coords in JS
const mx = (x, w) => (1 - x) * w;

function drawSkeleton(ctx, lm, w, h, isBadForm) {
  ctx.lineWidth   = 3;
  ctx.strokeStyle = isBadForm ? "rgba(255,70,70,0.90)" : "rgba(0,255,170,0.85)";
  SKELETON_CONNECTIONS.forEach(([a, b]) => {
    const A = lm[a], B = lm[b];
    if (!A || !B) return;
    ctx.beginPath();
    ctx.moveTo(mx(A.x, w), A.y * h);
    ctx.lineTo(mx(B.x, w), B.y * h);
    ctx.stroke();
  });
}

function drawLandmarks(ctx, lm, w, h) {
  lm.forEach((pt) => {
    if (!pt) return;
    ctx.beginPath();
    ctx.arc(mx(pt.x, w), pt.y * h, 5, 0, Math.PI * 2);
    ctx.fillStyle   = "rgba(255,255,255,0.92)";
    ctx.strokeStyle = "rgba(0,0,0,0.55)";
    ctx.lineWidth   = 1.5;
    ctx.fill();
    ctx.stroke();
  });
}

function drawAngleLabel(ctx, lm, angle, w, h, color) {
  ctx.font        = "bold 16px 'JetBrains Mono','Space Mono',monospace";
  ctx.fillStyle   = color;
  ctx.shadowColor = "rgba(0,0,0,0.85)";
  ctx.shadowBlur  = 5;
  ctx.fillText(`${Math.round(angle)}°`, mx(lm.x, w) + 12, lm.y * h - 12);
  ctx.shadowBlur  = 0;
}

function drawWarningBanner(ctx, message, w) {
  ctx.fillStyle   = "rgba(20,20,20,0.70)";
  ctx.fillRect(0, 0, w, 44);
  ctx.fillStyle   = "#FF4444";
  ctx.font        = "bold 16px 'JetBrains Mono','Space Mono',monospace";
  ctx.shadowColor = "rgba(0,0,0,0.95)";
  ctx.shadowBlur  = 4;
  ctx.fillText(message, 14, 28);
  ctx.shadowBlur  = 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// RepTracker component
// ─────────────────────────────────────────────────────────────────────────────

export default function RepTracker() {
  // ── UI state ──────────────────────────────────────────────────────────────
  const [selectedExercise, setSelectedExercise] = useState("Push-up");
  const [dropdownOpen,     setDropdownOpen]     = useState(false);
  const [repCount,         setRepCount]         = useState(0);
  const [stage,            setStage]            = useState("UP");
  const [formStatus,       setFormStatus]       = useState("GOOD");
  const [primaryAngle,     setPrimaryAngle]     = useState(0);
  const [isSyncing,        setIsSyncing]        = useState(false);
  const [syncResult,       setSyncResult]       = useState(null);
  const [cameraError,      setCameraError]      = useState(null);
  const [isLoading,        setIsLoading]        = useState(true);

  // ── Refs ──────────────────────────────────────────────────────────────────
  const videoRef            = useRef(null);
  const canvasRef           = useRef(null);
  const poseRef             = useRef(null);
  const cameraRef           = useRef(null);
  const dropdownRef         = useRef(null);
  const stageRef            = useRef("UP");
  const repCountRef         = useRef(0);
  const formBadRef          = useRef(0);
  const formGoodRef         = useRef(0);
  const formStatusRef       = useRef("GOOD");
  const startTimeRef        = useRef(null);
  const selectedExerciseRef = useRef("Push-up");

  // ── Close dropdown when clicking outside ─────────────────────────────────
  useEffect(() => {
    function handleClickOutside(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // ── State committers (skip setState if value unchanged) ───────────────────
  const commitStage = useCallback((s) => {
    if (stageRef.current === s) return;
    stageRef.current = s;
    setStage(s);
  }, []);

  const commitRep = useCallback(() => {
    repCountRef.current += 1;
    setRepCount(repCountRef.current);
  }, []);

  const commitForm = useCallback((status) => {
    if (formStatusRef.current === status) return;
    formStatusRef.current = status;
    setFormStatus(status);
  }, []);

  // ── Exercise selection ────────────────────────────────────────────────────
  const handleSelectExercise = useCallback((ex) => {
    selectedExerciseRef.current = ex;
    setSelectedExercise(ex);
    setDropdownOpen(false);
    // Full session reset on exercise change
    repCountRef.current   = 0;
    stageRef.current      = "UP";
    formBadRef.current    = 0;
    formGoodRef.current   = 0;
    formStatusRef.current = "GOOD";
    startTimeRef.current  = Date.now();
    setRepCount(0);
    setStage("UP");
    setFormStatus("GOOD");
    setPrimaryAngle(0);
    setSyncResult(null);
  }, []);

  // ── MediaPipe onResults ───────────────────────────────────────────────────
  const onResults = useCallback((results) => {
    const canvas = canvasRef.current;
    const video  = videoRef.current;
    if (!canvas || !video) return;

    const w = video.videoWidth  || 640;
    const h = video.videoHeight || 480;
    if (canvas.width  !== w) canvas.width  = w;
    if (canvas.height !== h) canvas.height = h;

    const ctx = canvas.getContext("2d");

    // Draw video frame mirrored
    ctx.save();
    ctx.scale(-1, 1);
    ctx.drawImage(results.image, -w, 0, w, h);
    ctx.restore();

    if (!results.poseLandmarks) return;
    const lm = results.poseLandmarks;

    const hasCore =
      lm[LM.LEFT_SHOULDER] && lm[LM.RIGHT_SHOULDER] &&
      lm[LM.LEFT_HIP]      && lm[LM.RIGHT_HIP];

    if (!hasCore) {
      drawSkeleton(ctx, lm, w, h, false);
      drawLandmarks(ctx, lm, w, h);
      return;
    }

    const angles = computeAngles(lm);
    const exKey  = selectedExerciseRef.current;
    const exDef  = EXERCISES[exKey];

    // ── Primary display angle ────────────────────────────────────────────
    const primary = exDef.primaryAngle(angles);
    setPrimaryAngle((prev) => Math.abs(primary - prev) >= 2 ? primary : prev);

    // ── Form check ───────────────────────────────────────────────────────
    if (exDef.formCheck(angles)) {
      formBadRef.current  += 1;
      formGoodRef.current  = 0;
      if (formBadRef.current >= FORM_DEBOUNCE_FRAMES) commitForm("BAD");
    } else {
      formGoodRef.current += 1;
      formBadRef.current   = 0;
      if (formGoodRef.current >= FORM_DEBOUNCE_FRAMES) commitForm("GOOD");
    }

    // ── Rep counting state machine ───────────────────────────────────────
    if (exDef.upCondition(angles)) {
      if (stageRef.current === "DOWN") commitRep();
      commitStage("UP");
    } else if (exDef.downCondition(angles)) {
      commitStage("DOWN");
    }

    // ── Draw skeleton + labels ───────────────────────────────────────────
    const bad = formStatusRef.current === "BAD";
    drawSkeleton(ctx, lm, w, h, bad);
    drawLandmarks(ctx, lm, w, h);

    // Angle label at the primary joint
    const jointLm = exDef.jointKey === "knee"
      ? lm[LM.LEFT_KNEE]
      : lm[LM.LEFT_ELBOW];
    if (jointLm) {
      drawAngleLabel(ctx, jointLm, primary, w, h, bad ? "#FF5050" : "#00FFAA");
    }

    // Torso orientation label for push-up and curl (gold) — helps tuning
    if (exKey === "Push-up" || exKey === "Bicep Curl") {
      const hipLm = lm[LM.LEFT_HIP];
      if (hipLm) drawAngleLabel(ctx, hipLm, angles.leftTorso, w, h, "#FFD700");
    }

    if (bad) drawWarningBanner(ctx, exDef.formWarning, w);
  }, [commitForm, commitRep, commitStage]);

  // ── Initialise MediaPipe ──────────────────────────────────────────────────
  useEffect(() => {
    let alive = true;

    async function init() {
      try {
        const [{ Pose }, { Camera }] = await Promise.all([
          import("@mediapipe/pose"),
          import("@mediapipe/camera_utils"),
        ]);
        if (!alive) return;

        const pose = new Pose({
          locateFile: (file) => `${MEDIAPIPE_CDN_BASE}/${file}`,
        });
        pose.setOptions({
          modelComplexity:        1,
          smoothLandmarks:        true,
          enableSegmentation:     false,
          minDetectionConfidence: 0.6,
          minTrackingConfidence:  0.6,
        });
        pose.onResults(onResults);
        poseRef.current = pose;

        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width:      { ideal: 1280 },
            height:     { ideal: 720 },
            facingMode: "user",
          },
          audio: false,
        });
        if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }

        videoRef.current.srcObject = stream;

        const camera = new Camera(videoRef.current, {
          onFrame: async () => {
            if (poseRef.current) {
              await poseRef.current.send({ image: videoRef.current });
            }
          },
          width: 1280, height: 720,
        });
        cameraRef.current = camera;
        await camera.start();

        if (alive) {
          startTimeRef.current = Date.now();
          setIsLoading(false);
        }
      } catch (err) {
        if (alive) {
          setCameraError(
            err?.name === "NotAllowedError"
              ? "Camera access denied. Please allow camera permissions and refresh."
              : err?.message ?? "Failed to initialise camera or pose model."
          );
          setIsLoading(false);
        }
      }
    }

    init();
    return () => {
      alive = false;
      cameraRef.current?.stop();
      poseRef.current?.close();
    };
  }, [onResults]);

  // ── Finish & Sync ─────────────────────────────────────────────────────────
  const handleFinishSync = useCallback(async () => {
    if (repCountRef.current === 0) return;
    setIsSyncing(true);
    setSyncResult(null);

    const formScore = formStatusRef.current === "GOOD" ? 95.0 : 68.0;
    const durationS = startTimeRef.current
      ? Math.round((Date.now() - startTimeRef.current) / 1000)
      : null;

    try {
      const res = await fetch(API_ENDPOINT, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exercise_type: selectedExerciseRef.current,
          rep_count:     repCountRef.current,
          form_score:    formScore,
          duration_s:    durationS,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.detail ?? `HTTP ${res.status}`);
      }
      setSyncResult("ok");
    } catch (err) {
      console.error("[RepTracker] sync error:", err);
      setSyncResult("error");
    } finally {
      setIsSyncing(false);
    }
  }, []);

  // ── Reset ─────────────────────────────────────────────────────────────────
  const handleReset = useCallback(() => {
    repCountRef.current   = 0;
    stageRef.current      = "UP";
    formBadRef.current    = 0;
    formGoodRef.current   = 0;
    formStatusRef.current = "GOOD";
    startTimeRef.current  = Date.now();
    setRepCount(0);
    setStage("UP");
    setFormStatus("GOOD");
    setPrimaryAngle(0);
    setSyncResult(null);
  }, []);

  // ── Derived render values ─────────────────────────────────────────────────
  const syncLabel = isSyncing         ? "Syncing…"
    : syncResult === "ok"             ? "✓ Saved!"
    : syncResult === "error"          ? "Retry Sync"
    : "Finish & Sync";

  const exDef = EXERCISES[selectedExercise];

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="rt-app">

      {/* ══ TOP BAR ══════════════════════════════════════════════════════════ */}
      <header className="rt-topbar">
        <div className="rt-logo">
          <span className="rt-logo-icon">🏋</span>
          <span className="rt-logo-text">Rep<strong>Tracker</strong></span>
        </div>

        {/* Exercise dropdown */}
        <div className="rt-dropdown" ref={dropdownRef}>
          <button
            className="rt-dropdown-btn"
            onClick={() => setDropdownOpen((o) => !o)}
          >
            <span>{selectedExercise}</span>
            <span className={`rt-chevron ${dropdownOpen ? "rt-chevron--open" : ""}`}>
              ▾
            </span>
          </button>
          {dropdownOpen && (
            <ul className="rt-dropdown-menu">
              {EXERCISE_KEYS.map((key) => (
                <li key={key}>
                  <button
                    className={`rt-dropdown-item ${selectedExercise === key ? "rt-dropdown-item--active" : ""}`}
                    onClick={() => handleSelectExercise(key)}
                  >
                    {EXERCISES[key].label}
                    {selectedExercise === key && <span className="rt-check">✓</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </header>

      {/* ══ MAIN CONTENT ════════════════════════════════════════════════════ */}
      <div className="rt-body">

        {/* ── Camera panel ── */}
        <div className="rt-camera-panel">
          <div className="rt-video-wrapper">
            {isLoading && !cameraError && (
              <div className="rt-overlay rt-overlay--loading">
                <div className="rt-spinner" />
                <p>Initialising MediaPipe Pose…</p>
              </div>
            )}
            {cameraError && (
              <div className="rt-overlay rt-overlay--error">
                <span>⚠</span>
                <p>{cameraError}</p>
              </div>
            )}
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="rt-video"
            />
            <canvas
              ref={canvasRef}
              className="rt-canvas"
              aria-hidden="true"
            />
          </div>

          {/* Angle badge */}
          <div className="rt-angle-badge">
            <span className="rt-angle-label">{exDef.primaryAngleLabel}</span>
            <strong className="rt-angle-value">{primaryAngle}°</strong>
            <span className="rt-angle-track">
              <span
                className="rt-angle-fill"
                style={{ width: `${Math.min(100, (primaryAngle / 180) * 100)}%` }}
              />
            </span>
          </div>
        </div>

        {/* ── Sidebar ── */}
        <aside className="rt-sidebar">

          {/* Rep count */}
          <div className="rt-stat">
            <p className="rt-stat-label">Reps</p>
            <p className="rt-stat-value rt-reps">{repCount}</p>
          </div>

          <div className="rt-divider" />

          {/* Stage */}
          <div className="rt-stat">
            <p className="rt-stat-label">Stage</p>
            <p className={`rt-stat-value rt-stage rt-stage--${stage.toLowerCase()}`}>
              {stage}
            </p>
          </div>

          <div className="rt-divider" />

          {/* Form status */}
          <div className="rt-stat">
            <p className="rt-stat-label">Form</p>
            <div className={`rt-form-badge rt-form-badge--${formStatus.toLowerCase()}`}>
              {formStatus === "GOOD" ? "✓ Good" : "⚠ Fix Form"}
            </div>
          </div>

          {/* Spacer pushes buttons to bottom */}
          <div className="rt-spacer" />

          {/* Live indicator */}
          <div className="rt-live-row">
            <span className="rt-live-dot" />
            <span className="rt-live-text">LIVE</span>
          </div>

          <div className="rt-divider" />

          {/* Action buttons */}
          <button
            className={[
              "rt-btn rt-btn--primary",
              isSyncing             ? "rt-btn--loading" : "",
              syncResult === "ok"   ? "rt-btn--success" : "",
              syncResult === "error"? "rt-btn--error"   : "",
            ].filter(Boolean).join(" ")}
            onClick={handleFinishSync}
            disabled={isSyncing || repCount === 0}
          >
            {syncLabel}
          </button>

          <button className="rt-btn rt-btn--ghost" onClick={handleReset}>
            Reset
          </button>

          {syncResult === "ok" && (
            <p className="rt-sync-note">
              {repCount} rep{repCount !== 1 ? "s" : ""} logged.
            </p>
          )}
          {syncResult === "error" && (
            <p className="rt-sync-note rt-sync-note--error">
              Sync failed.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

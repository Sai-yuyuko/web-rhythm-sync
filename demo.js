import {
  CLICK_INTERVAL,
  COUNT_IN,
  CLICKS,
  createCalibration,
  createRun
} from "./src/engine.js";
import { scheduleCalibrationClicks, scheduleSyncTest } from "./src/synth.js";

const STORAGE_KEY = "web-rhythm-sync-offset";
const PRE_ROLL = 0.65;
const SYNC_BEATS = 16;

const $ = id => document.getElementById(id);
const fmtMs = value => `${value > 0 ? "+" : ""}${value} ms`;

function loadOffset() {
  try {
    const parsed = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isInteger(parsed) && parsed >= -200 && parsed <= 400 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveOffset(ms) {
  try { localStorage.setItem(STORAGE_KEY, String(ms)); } catch { /* Session only. */ }
}

let savedOffsetMs = loadOffset();
let mode = "idle"; // "idle" | "cal" | "sync"
let ctx = null;
let frame = 0;
let startAt = 0;
let calibration = null;
let lastReport = null;
let syncRun = null;
let syncNotes = [];

const dots = [...$("beat-dots").children];
const canvas = $("sync-canvas");
const g = canvas.getContext("2d");

function syncOffsetUi() {
  $("saved-offset").textContent = fmtMs(savedOffsetMs);
  $("slider-readout").textContent = fmtMs(savedOffsetMs);
  $("offset-slider").value = String(savedOffsetMs);
}

function updateLatencyReadout(audioCtx) {
  const fmt = val => (typeof val === "number" && Number.isFinite(val))
    ? `${(val * 1000).toFixed(1)} ms`
    : "Unavailable";
  $("base-latency").textContent = fmt(audioCtx.baseLatency);
  $("output-latency").textContent = fmt(audioCtx.outputLatency);
}

function stopSession() {
  cancelAnimationFrame(frame);
  mode = "idle";
  calibration = null;
  syncRun = null;
  if (ctx) {
    ctx.close().catch(() => {});
    ctx = null;
  }
  dots.forEach(dot => { dot.className = ""; });
  $("start-cal").disabled = false;
  $("tap-cal").disabled = true;
  $("stop-cal").hidden = true;
  $("start-sync").disabled = false;
  $("tap-sync").disabled = true;
  $("stop-sync").hidden = true;
}

async function openAudio() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new AudioCtx();
  await audioCtx.resume();
  updateLatencyReadout(audioCtx);
  return audioCtx;
}

function renderSyncTrack(time) {
  const w = canvas.width;
  const h = canvas.height;
  const targetX = 110;
  const pxPerSec = 260;

  g.clearRect(0, 0, w, h);
  g.fillStyle = "#121422";
  g.fillRect(0, 0, w, h);

  // Target judgement line.
  g.strokeStyle = "#f3a8c4";
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(targetX, 16);
  g.lineTo(targetX, h - 16);
  g.stroke();

  // Perfect (+-50 ms) subtle band.
  const perfectPx = 0.05 * pxPerSec;
  g.fillStyle = "rgba(141, 224, 182, 0.12)";
  g.fillRect(targetX - perfectPx, 16, perfectPx * 2, h - 32);

  for (let i = 0; i < syncNotes.length; i++) {
    if (syncRun && syncRun.judged.has(i)) continue;
    const dt = syncNotes[i].t - time;
    const x = targetX + dt * pxPerSec;
    if (x < -20 || x > w + 20) continue;
    g.fillStyle = i % 4 === 0 ? "#f7c2d7" : "#8ea2e8";
    g.beginPath();
    g.roundRect(x - 8, 30, 16, h - 60, 6);
    g.fill();
  }
}

function finishCalibration() {
  const report = calibration ? calibration.result() : null;
  lastReport = report;
  stopSession();
  $("cal-status").textContent = report?.stable ? "Complete" : "Retry needed";
  $("cal-result").hidden = false;

  if (!report || !report.stable) {
    $("res-mean").textContent = "—";
    $("res-median").textContent = "—";
    $("res-spread").textContent = "—";
    $("res-used").textContent = "—";
    $("res-note").textContent = report?.insufficient
      ? `Not enough valid taps yet (need ${CLICKS} steady taps). Try again.`
      : "Timing spread was too wide (> 45 ms) or too many outliers. Try again.";
    $("apply-cal").hidden = true;
    return;
  }

  $("res-mean").textContent = fmtMs(report.mean);
  $("res-median").textContent = fmtMs(report.median);
  $("res-spread").textContent = `${report.spread} ms`;
  $("res-used").textContent = `${report.used} / ${report.total}`;
  const dir = report.mean < 0 ? "early" : report.mean > 0 ? "late" : "on the beat";
  $("res-note").textContent = report.mean === 0
    ? "You tapped right on the beat on average."
    : `You tapped ${Math.abs(report.mean)} ms ${dir} on average. Median (${fmtMs(report.median)}) is recommended.`;
  $("apply-cal").textContent = `Apply ${fmtMs(report.median)}`;
  $("apply-cal").hidden = false;
}

function tickCalibration() {
  if (mode !== "cal" || !ctx || !calibration) return;
  const time = ctx.currentTime - startAt;
  if (time >= calibration.end) {
    finishCalibration();
    return;
  }

  const beatIndex = Math.floor(time / CLICK_INTERVAL);
  const inCountIn = beatIndex < COUNT_IN;
  dots.forEach((dot, i) => {
    dot.className = beatIndex >= 0 && beatIndex % 4 === i
      ? (inCountIn ? "is-count" : "is-beat")
      : "";
  });

  if (time < 0) {
    $("cal-status").textContent = "Starting…";
  } else if (inCountIn) {
    $("cal-status").textContent = `Count-in ${beatIndex + 1} / ${COUNT_IN}`;
  } else {
    $("cal-status").textContent = `Tap ${calibration.samples.length} / ${CLICKS}`;
  }

  frame = requestAnimationFrame(tickCalibration);
}

function tickSync() {
  if (mode !== "sync" || !ctx || !syncRun) return;
  const activeOffset = $("use-offset").checked ? savedOffsetMs / 1000 : 0;
  const time = ctx.currentTime - startAt - activeOffset;
  const missed = syncRun.advance(time);
  if (missed) {
    $("sync-grade").textContent = "Miss";
    $("sync-grade").dataset.grade = "Miss";
    $("sync-delta").textContent = "Missed beat";
  }
  renderSyncTrack(time);

  const endAt = SYNC_BEATS * CLICK_INTERVAL + 0.5;
  if (time >= endAt) {
    const { Perfect, Good, Miss } = syncRun.stats;
    stopSession();
    $("sync-grade").textContent = "Done";
    $("sync-grade").dataset.grade = "";
    $("sync-delta").textContent = `Perfect ${Perfect} · Good ${Good} · Miss ${Miss}`;
    return;
  }
  frame = requestAnimationFrame(tickSync);
}

async function startCalibration() {
  stopSession();
  $("cal-result").hidden = true;
  $("tap-log").textContent = "";
  try {
    ctx = await openAudio();
  } catch {
    $("cal-status").textContent = "Audio blocked";
    return;
  }
  mode = "cal";
  calibration = createCalibration();
  startAt = ctx.currentTime + PRE_ROLL;
  scheduleCalibrationClicks(ctx, ctx.destination, startAt);
  $("start-cal").disabled = true;
  $("start-sync").disabled = true;
  $("tap-cal").disabled = false;
  $("stop-cal").hidden = false;
  tickCalibration();
}

async function startSyncTest() {
  stopSession();
  try {
    ctx = await openAudio();
  } catch {
    $("sync-delta").textContent = "Audio blocked by browser";
    return;
  }
  mode = "sync";
  syncNotes = Array.from({ length: SYNC_BEATS }, (_, i) => ({
    t: i * CLICK_INTERVAL,
    lane: 0
  }));
  syncRun = createRun(syncNotes);
  startAt = ctx.currentTime + PRE_ROLL;
  scheduleSyncTest(ctx, ctx.destination, startAt, SYNC_BEATS);
  $("start-cal").disabled = true;
  $("start-sync").disabled = true;
  $("tap-sync").disabled = false;
  $("stop-sync").hidden = false;
  $("sync-grade").textContent = "Ready";
  $("sync-grade").dataset.grade = "";
  $("sync-delta").textContent = $("use-offset").checked
    ? `Using saved offset (${fmtMs(savedOffsetMs)})`
    : "Using 0 ms offset";
  tickSync();
}

function handleTap() {
  if (!ctx) return;
  if (mode === "cal" && calibration) {
    const time = ctx.currentTime - startAt;
    const sample = calibration.tap(time);
    if (sample) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = fmtMs(sample.delta);
      $("tap-log").append(chip);
    }
    return;
  }
  if (mode === "sync" && syncRun) {
    const activeOffset = $("use-offset").checked ? savedOffsetMs / 1000 : 0;
    const time = ctx.currentTime - startAt - activeOffset;
    const res = syncRun.hit(0, time);
    if (res) {
      $("sync-grade").textContent = res.grade;
      $("sync-grade").dataset.grade = res.grade;
      $("sync-delta").textContent = res.deltaMs === null
        ? "Missed beat"
        : `Error: ${fmtMs(res.deltaMs)} (offset ${fmtMs($("use-offset").checked ? savedOffsetMs : 0)})`;
    }
  }
}

$("offset-slider").addEventListener("input", event => {
  savedOffsetMs = Number(event.target.value);
  saveOffset(savedOffsetMs);
  syncOffsetUi();
});

$("reset-btn").addEventListener("click", () => {
  savedOffsetMs = 0;
  saveOffset(0);
  syncOffsetUi();
});

$("start-cal").addEventListener("click", startCalibration);
$("stop-cal").addEventListener("click", () => {
  stopSession();
  $("cal-status").textContent = "Stopped";
});
$("apply-cal").addEventListener("click", () => {
  if (!lastReport?.stable) return;
  savedOffsetMs = Math.max(-200, Math.min(400, lastReport.median));
  saveOffset(savedOffsetMs);
  syncOffsetUi();
});

$("start-sync").addEventListener("click", startSyncTest);
$("stop-sync").addEventListener("click", () => {
  stopSession();
  $("sync-grade").textContent = "—";
  $("sync-grade").dataset.grade = "";
  $("sync-delta").textContent = "Stopped";
});

for (const id of ["tap-cal", "tap-sync"]) {
  $(id).addEventListener("pointerdown", event => {
    if (event.button !== 0 || $(id).disabled) return;
    event.preventDefault();
    handleTap();
  });
}

window.addEventListener("keydown", event => {
  if (event.code !== "Space" || event.repeat || mode === "idle") return;
  if (event.target instanceof HTMLInputElement) return;
  event.preventDefault();
  handleTap();
});

syncOffsetUi();
renderSyncTrack(0);

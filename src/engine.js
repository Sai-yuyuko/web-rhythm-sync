/**
 * Core timing, judgement, and latency calibration engine.
 * All timestamps are expressed in seconds on a single AudioContext clock.
 */

export const PERFECT = 0.050;
export const GOOD = 0.110;
const EPSILON = 1e-9; // Preserve exact millisecond boundaries after floating-point subtraction.

export function judge(delta) {
  const abs = Math.abs(delta);
  if (abs <= PERFECT + EPSILON) return "Perfect";
  if (abs <= GOOD + EPSILON) return "Good";
  return "Miss";
}

export function createRun(notes) {
  const stats = { Perfect: 0, Good: 0, Miss: 0, score: 0, combo: 0, maxCombo: 0 };
  const judged = new Set();
  let first = 0;

  function record(index, grade) {
    judged.add(index);
    stats[grade]++;
    stats.combo = grade === "Miss" ? 0 : stats.combo + 1;
    stats.maxCombo = Math.max(stats.maxCombo, stats.combo);
    stats.score = stats.Perfect * 1000 + stats.Good * 500;
    while (judged.has(first)) first++;
    return grade;
  }

  function advance(time) {
    let grade;
    while (first < notes.length && time - notes[first].t > GOOD + EPSILON) {
      grade = record(first, "Miss");
    }
    return grade;
  }

  function hit(lane, time) {
    // Expire overdue notes even if the previous animation frame was delayed.
    const missed = advance(time);
    let best = -1;
    let bestDelta = Infinity;
    for (let i = first; i < notes.length && notes[i].t <= time + GOOD + EPSILON; i++) {
      const signed = time - notes[i].t;
      const distance = Math.abs(signed);
      if (notes[i].lane === lane && !judged.has(i) && distance < Math.abs(bestDelta)) {
        best = i;
        bestDelta = signed;
      }
    }
    if (best < 0) return missed ? { grade: missed, deltaMs: null } : null;
    const grade = record(best, judge(bestDelta));
    return { grade, deltaMs: Math.round(bestDelta * 1000) || 0 };
  }

  return { stats, advance, hit, judged, get first() { return first; } };
}

export const CLICK_INTERVAL = 60 / 100; // 100 BPM = 0.6 s per beat
export const COUNT_IN = 4;
export const CLICKS = 8;
// Schedule spare beats for missed or rejected taps up to ~15 s total.
export const MAX_BEATS = 20;
// Asymmetric capture window [-180 ms, +420 ms] leaves room for Bluetooth A2DP lag.
export const EARLY = 0.18;
export const SAMPLE_START = COUNT_IN * CLICK_INTERVAL - EARLY;
export const SAMPLE_END = SAMPLE_START + MAX_BEATS * CLICK_INTERVAL;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function filterOffsets(offsets) {
  if (offsets.length < CLICKS) return offsets;
  const center = median(offsets);
  const mad = median(offsets.map(x => Math.abs(x - center)));
  // Median absolute deviation resists stray taps while keeping consistent Bluetooth lag valid.
  const cutoff = Math.min(300, Math.max(60, 4.5 * mad));
  return offsets.filter(x => Math.abs(x - center) <= cutoff);
}

export function summarize(kept, total) {
  if (!total) return null;
  if (total < CLICKS) return { stable: false, insufficient: true };
  const mean = kept.reduce((sum, x) => sum + x, 0) / kept.length;
  const spread = Math.sqrt(kept.reduce((sum, x) => sum + (x - mean) ** 2, 0) / kept.length);
  if (kept.length < total * 0.75 || spread > 45) return { stable: false, insufficient: false };
  if (kept.length < CLICKS) return { stable: false, insufficient: true };
  return {
    mean: Math.round(mean),
    median: Math.round(median(kept)),
    spread: Math.round(spread),
    used: kept.length,
    total,
    stable: true
  };
}

export function createCalibration() {
  const offsets = [];
  let samples = [];
  let lastBeat = -1;
  let end = SAMPLE_END;
  let result = null;

  return {
    tap(time) {
      if (time < SAMPLE_START || time >= end) return;
      const beat = Math.floor((time + EARLY + EPSILON) / CLICK_INTERVAL) - COUNT_IN;
      if (beat >= MAX_BEATS || beat <= lastBeat) return;
      lastBeat = beat;
      const delta = Math.round((time - (beat + COUNT_IN) * CLICK_INTERVAL) * 1000) || 0;
      offsets.push(delta);
      samples = filterOffsets(offsets);
      result = summarize(samples, offsets.length);
      if (!result.insufficient) end = SAMPLE_START + (beat + 1) * CLICK_INTERVAL;
      return { beat, delta };
    },
    get samples() { return samples; },
    get rawOffsets() { return [...offsets]; },
    get end() { return end; },
    result() { return result; }
  };
}

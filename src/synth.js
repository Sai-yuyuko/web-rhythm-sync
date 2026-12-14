/**
 * Pure Web Audio API click synthesizer (zero external audio files).
 */

import { CLICK_INTERVAL, COUNT_IN, MAX_BEATS } from "./engine.js";

function scheduleTone(ctx, output, at, hz, length, volume, type = "sine") {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(hz, at);
  env.gain.setValueAtTime(0, at);
  env.gain.linearRampToValueAtTime(volume, at + 0.004);
  env.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(env).connect(output);
  osc.start(at);
  osc.stop(at + length);
}

/**
 * Schedule calibration clicks: 4 lower-pitched count-in beats followed by
 * MAX_BEATS measurement beats on the AudioContext timeline.
 */
export function scheduleCalibrationClicks(ctx, output, startAt) {
  for (let i = 0; i < COUNT_IN + MAX_BEATS; i++) {
    const hz = i < COUNT_IN ? 1040 : 1320;
    scheduleTone(ctx, output, startAt + i * CLICK_INTERVAL, hz, 0.10, 0.45);
  }
}

/**
 * Schedule a short 16-beat sync test pattern (100 BPM) so visitors can
 * immediately compare 0 ms vs their calibrated offset.
 */
export function scheduleSyncTest(ctx, output, startAt, beats = 16) {
  for (let i = 0; i < beats; i++) {
    const accent = i % 4 === 0;
    scheduleTone(
      ctx,
      output,
      startAt + i * CLICK_INTERVAL,
      accent ? 1320 : 990,
      0.11,
      accent ? 0.42 : 0.30,
      accent ? "sine" : "triangle"
    );
  }
}

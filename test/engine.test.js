import test from "node:test";
import assert from "node:assert/strict";
import {
  CLICK_INTERVAL,
  COUNT_IN,
  CLICKS,
  MAX_BEATS,
  SAMPLE_END,
  judge,
  createRun,
  createCalibration
} from "../src/engine.js";
import { scheduleCalibrationClicks } from "../src/synth.js";

const sampleAt = i => (i + COUNT_IN) * CLICK_INTERVAL;

function measure(offsets) {
  const cal = createCalibration();
  offsets.forEach((ms, i) => cal.tap(sampleAt(i) + ms / 1000));
  return cal.result();
}

test("judgement includes both edges of Perfect (+-50 ms) and Good (+-110 ms)", () => {
  for (const sign of [1, -1]) {
    assert.equal(judge(0), "Perfect");
    assert.equal(judge(sign * 0.050), "Perfect");
    assert.equal(judge(sign * 0.05001), "Good");
    assert.equal(judge(sign * 0.110), "Good");
    assert.equal(judge(sign * 0.11001), "Miss");
  }
});

test("overdue notes expire as Miss before judging a hit", () => {
  const run = createRun([{ t: 1.0, lane: 0 }, { t: 2.0, lane: 0 }]);
  const res = run.hit(0, 2.02);
  assert.deepEqual(res, { grade: "Perfect", deltaMs: 20 });
  assert.equal(run.stats.Miss, 1);
  assert.equal(run.stats.Perfect, 1);
  assert.equal(run.stats.combo, 1);
});

test("calibration schedules 4 count-in clicks plus MAX_BEATS spare clicks", () => {
  const starts = [];
  const param = { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} };
  const connect = target => target;
  const ctx = {
    createGain: () => ({ gain: param, connect }),
    createOscillator: () => ({ frequency: param, connect, start: t => starts.push(t), stop() {} })
  };
  scheduleCalibrationClicks(ctx, {}, 0.65);
  assert.deepEqual(starts, Array.from({ length: COUNT_IN + MAX_BEATS }, (_, i) => 0.65 + i * CLICK_INTERVAL));
});

test("count-in and duplicate taps are ignored; early and Bluetooth taps map to the right beat", () => {
  for (const delta of [-120, -47, 0, 212, 380]) {
    const cal = createCalibration();
    for (let i = 0; i < COUNT_IN; i++) cal.tap(i * CLICK_INTERVAL + delta / 1000);
    assert.equal(cal.samples.length, 0);
    assert.equal(cal.result(), null);
    for (let i = 0; i < CLICKS; i++) {
      const time = sampleAt(i) + delta / 1000;
      assert.deepEqual(cal.tap(time), { beat: i, delta });
      assert.equal(cal.tap(time + 0.005), undefined);
    }
    assert.equal(cal.samples.length, CLICKS);
    assert.equal(cal.result().median, delta);
    assert.equal(cal.result().stable, true);
  }
});

test("missed beats can be made up until SAMPLE_END", () => {
  const cal = createCalibration();
  assert.equal(cal.tap(sampleAt(1)).beat, 1);
  assert.equal(cal.tap(sampleAt(6)).beat, 6);
  assert.equal(cal.result().insufficient, true);
  for (let i = 7; i <= 12; i++) cal.tap(sampleAt(i));
  assert.equal(cal.result().stable, true);
  assert.equal(cal.tap(sampleAt(13)), undefined);
  assert.equal(createCalibration().tap(SAMPLE_END), undefined);
});

test("MAD filtering replaces a stray outlier before reporting 8 valid samples", () => {
  const offsets = [95, 98, 100, 100, 102, 105, 135, 405];
  assert.equal(measure(offsets).insufficient, true);
  assert.deepEqual(measure([...offsets, 100]), {
    mean: 104,
    median: 100,
    spread: 12,
    used: 8,
    total: 9,
    stable: true
  });
});

test("high spread or too many outliers requires a retry", () => {
  assert.equal(measure([0, 0, 0, 0, 0, 0, 0]).stable, false);
  assert.deepEqual(measure([-100, 110, -105, 100, -110, 100, 105, -100]), {
    stable: false,
    insufficient: false
  });
  assert.equal(measure([10, 10, 10, 10, 10, 250, 250, 250]).stable, false);
});

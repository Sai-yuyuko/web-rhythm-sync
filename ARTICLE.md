# Audio Clock Synchronization and Latency Calibration in the Browser

While building a hidden 4-lane mini rhythm game (*Moonlit Steps*) on my personal site ([saigyouji.me](https://saigyouji.me)), I quickly ran into the hardest part of browser rhythm games—and it isn't Canvas rendering. It's **time**. Even a 30–50 ms mismatch between what you see and what you hear breaks the feel of the game.

This note documents the minimal, zero-dependency approach I ended up using, along with initial latency measurements across desktop and mobile setups.

- **Live Demo (GitHub Pages)**: <https://sai-yuyuko.github.io/web-rhythm-sync/>
- **Source & Unit Tests**: <https://github.com/Sai-yuyuko/web-rhythm-sync>

---

## 1. Why `setTimeout` and Frame-Loop Timers Drift

Two common approaches to browser rhythm timing break down in practice:

1. **`setTimeout` is subject to main-thread jitter.** As Chris Wilson explains in [*A Tale of Two Clocks*](https://web.dev/articles/audio-scheduling), JavaScript timers only guarantee a minimum delay—layout, rendering, garbage collection, and other main-thread work routinely push callbacks late by tens of milliseconds. Rescheduling each beat relative to `Date.now()` compounds that error, and aligning playback start or pause/resume cleanly becomes fragile.
2. **Audio hardware runs on its own clock.** Web Audio exposes the audio subsystem's hardware clock and processes scheduled audio events on a separate audio rendering thread, so scheduled sounds stay on time even when the main thread stalls. While the clock skew between the system clock (`performance.now()`) and the audio hardware clock is typically small (often tens of ppm—only a few milliseconds over a 30-second track), anchoring both audio scheduling and visual/input timing to the audio clock eliminates clock mismatch and pause/resume drift altogether.

---

## 2. Single Source of Truth: `AudioContext.currentTime`

The core idea is simple: **trust one clock—`AudioContext.currentTime`.**

Two details from the [Web Audio API specification](https://www.w3.org/TR/webaudio/) are worth keeping in mind:

- `currentTime` advances in discrete render quanta (typically 128 sample frames, or ~2.67 ms at 48 kHz), not continuously.
- `currentTime` reports *where the audio graph is currently rendering*, not *when the sound physically reaches the listener's ears*. That gap is why latency calibration is still needed (browsers also expose [`AudioContext.getOutputTimestamp()`](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/getOutputTimestamp) to correlate `contextTime` with `performance.now()`).

In practice, I pre-schedule synthesized audio directly on the Web Audio timeline (`startAt = ctx.currentTime + 0.65`), and sample the exact same clock for both rendering and input judgement. Pausing calls `ctx.suspend()` to freeze the audio clock in place, and resuming calls `ctx.resume()` without accumulating drift.

The core loop is under 20 lines:

```js
// 1. Pre-schedule synthesized clicks on the hardware audio timeline.
const startAt = ctx.currentTime + 0.65;
scheduleCalibrationClicks(ctx, ctx.destination, startAt);

// 2. Rendering and input judgement sample the exact same clock.
// Sign convention:
//   offsetSeconds > 0 (e.g. +0.212 on Bluetooth): player taps late after the
//     rendered audio time, so we subtract the lag to align taps with note.t.
//   offsetSeconds < 0 (e.g. -0.047): player consistently anticipates early,
//     so subtracting a negative offset shifts songTime forward to compensate.
const songTime = () => ctx.currentTime - startAt - offsetSeconds;

function onTap(lane) {
  const time = songTime();
  const result = run.hit(lane, time); // Perfect <= 50 ms, Good <= 110 ms
}

function tick() {
  const time = songTime();
  run.advance(time);                  // Expire overdue notes even after a dropped frame
  render(time);
  requestAnimationFrame(tick);
}
```

---

## 3. Latency Calibration: Measuring and Storing Offset

Even with a unified software clock, sound still passes through OS mixing buffers, DACs or wireless codecs, speakers, and finally human perception and input hardware. In my measurements below, switching to Bluetooth headphones on Android Chrome shifted the measured offset to `+212 ms`, though exact values vary widely by codec and device.

To measure that end-to-end offset reliably without over-engineering it, the calibrator uses four rules:

1. **4-beat count-in + 8 valid taps (100 BPM / 600 ms per beat).** The first 4 beats let the player lock into the tempo before sampling starts; up to 20 beats are scheduled so missed or rejected taps can be made up automatically.
2. **Asymmetric capture window (`[-180 ms, +420 ms]`).** A symmetric `±300 ms` window misassigns high-latency Bluetooth taps (`> 300 ms` late) as early taps for the *next* beat. Shifting the window toward positive lag keeps late Bluetooth taps anchored to the right beat—with the trade-off that any tap earlier than `180 ms` is attributed as a late tap on the *previous* beat.
3. **MAD outlier filtering + stability gate.** Once at least 8 taps are collected, outliers are filtered using raw Median Absolute Deviation (MAD, without the 1.4826 normal-consistency scaling factor) centered on the player's **own median**, using `cutoff = Math.min(300, Math.max(60, 4.5 * mad))`. Centering on the player's median avoids discarding consistent Bluetooth lag as an outlier. Results are accepted only when at least 75% of all taps survive filtering (e.g., at least 6 of 8, or 8 of 10), at least 8 valid taps are kept, and the standard deviation is `<= 45 ms`.
4. **Persisting the offset.** The **median** offset is saved to `localStorage` (in the full game, split into a measured `base` plus a manual 5 ms `trim` slider) and applied automatically on the next session.

---

## 4. Initial Measurements

The table below shows initial single-run measurements collected with the calibrator (100 BPM, 8 valid taps per run):

| Environment | Mean | Median (Applied) | Std. dev | Samples |
| :--- | :---: | :---: | :---: | :---: |
| PC (Chrome) + USB headset | `-36 ms` | **`-47 ms`** | `21 ms` | 8 / 8 |
| Android (Chrome) + Phone speaker | `-32 ms` | **`-34 ms`** | `21 ms` | 8 / 8 |
| Android (Chrome) + Bluetooth headphones | `+199 ms` | **`+212 ms`** | `36 ms` | 8 / 8 |

*Test notes: Single tester, one 8-tap run per condition, measured on 2026-12-14. Desktop used keyboard input (`Space`); Android used touchscreen input (`pointerdown`).*

**Observations:**

- **Speaker vs. Bluetooth on the same phone (`+246 ms` shift):** On the same Android phone and Chrome browser, switching only the audio output from speaker to Bluetooth headphones moved the measured median from `-34 ms` to `+212 ms`. Against a `±110 ms` Good window, if a player taps strictly to the audio cue without calibration, nearly every tap falls outside the Good window.
- **Negative offsets on USB and phone speaker:** Both setups measured near zero or slightly negative (`-47 ms` and `-34 ms`), which is consistent with *negative mean asynchrony* (people tend to anticipate a steady beat slightly early). However, these numbers cannot separate true device output latency from tapping habit—Android speaker latency is not necessarily small.
- **Median vs. mean:** Mean and median differed by up to `13 ms` across these 8-tap runs, which is why the calibrator applies the median rather than the mean. (With only 8 taps in a single run, the `21 ms` vs. `36 ms` standard-deviation difference may simply be sampling noise rather than a Bluetooth-specific jitter effect.)

---

## 5. Limitations and Open Questions

This setup works well for a lightweight browser rhythm game, but several important limitations remain:

- **Audio-only calibration vs. visual judgement:** Calibration measures *taps relative to sound*, whereas gameplay judgement evaluates *taps relative to falling visual notes* (which do not experience Bluetooth audio delay). The game assumes players primarily time their hits to the audio; players who rely purely on visuals while wearing high-latency Bluetooth headphones will still see a mismatch.
- **`outputLatency` is an estimate, not a full end-to-end measurement:** Mainstream browsers now support [`AudioContext.outputLatency`](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/outputLatency) (Chrome/Edge 102+, Firefox 70+, Safari 18.4+; MDN Baseline Newly Available since March 2025). However, MDN notes that it is an instantaneous estimate of hardware output latency that can fluctuate rapidly, and it does not cover input latency or human tapping habits. The [live demo](https://sai-yuyuko.github.io/web-rhythm-sync/) prints both `baseLatency` and `outputLatency` alongside tap results so you can compare them directly on your own setup.
- **Hardware delay and tapping habit are conflated:** The saved offset mixes device latency with the player's own anticipation. Switching headphones—or handing the device to another player—invalidates the stored offset, and browsers cannot reliably detect an audio-route change to trigger automatic recalibration.
- **Main-thread input jitter:** Even with a hardware-locked audio clock, `keydown` and `pointerdown` callbacks still pass through the main-thread event loop and can be delayed by heavy concurrent work.
- **Small sample size and narrow device coverage:** The measurements above come from a single tester with one 8-tap run per condition, mix keyboard (PC) and touch (Android) input, and do not yet include iOS Safari or repeated multi-run ranges (e.g., 5 runs per condition plus logged `ctx.outputLatency` values and a multi-minute `currentTime` vs. `performance.now()` drift check—both good follow-up experiments).

---

## References

- [W3C Web Audio API Specification](https://www.w3.org/TR/webaudio/)
- [A Tale of Two Clocks — Scheduling Web Audio with Precision (Chris Wilson)](https://web.dev/articles/audio-scheduling)
- [Synchronize audio and video playback on the web (`outputLatency`)](https://web.dev/articles/audio-output-latency)
- [MDN: `AudioContext.outputLatency`](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/outputLatency)
- [MDN: `AudioContext.getOutputTimestamp()`](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/getOutputTimestamp)

---

*This article is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (attribution required). The accompanying source code is licensed under MIT.*

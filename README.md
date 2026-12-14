# web-rhythm-sync

Minimal **Web Audio clock synchronization** and **latency calibration** demo, unit tests, and technical write-up extracted from the hidden mini rhythm game (*Moonlit Steps*) on [saigyouji.me](https://saigyouji.me).

- **Live Demo (GitHub Pages)**: <https://sai-yuyuko.github.io/web-rhythm-sync/>
- **Full Technical Write-up**: [ARTICLE.md](./ARTICLE.md)

## Why This Exists

Driving a browser rhythm game with `setTimeout` or accumulated `requestAnimationFrame` deltas drifts over time because JavaScript timers run on the main thread rather than the audio hardware clock.

This repo demonstrates a minimal, zero-dependency alternative:

1. **Single Clock Source**: Schedule synthesized audio on `AudioContext.currentTime`, and compute both note positions and hit judgements from `ctx.currentTime - startAt - offset`.
2. **Bluetooth-Friendly Calibration**: Use a 4-beat count-in, an asymmetric capture window (`[-180 ms, +420 ms]`), Median Absolute Deviation (MAD) outlier filtering, and a standard-deviation gate (`<= 45 ms`) to measure real end-to-end offset.
3. **Pure Synthesized Audio**: All metronome clicks are generated with Web Audio oscillators and gain envelopes—no copyrighted audio files.

## Core Timing Snippet

```js
// Schedule synthesized clicks ahead on the hardware audio timeline.
const startAt = ctx.currentTime + 0.65;
scheduleCalibrationClicks(ctx, ctx.destination, startAt);

// Both rendering and input judgement sample the exact same clock.
const songTime = () => ctx.currentTime - startAt - offsetSeconds;
```

## Measured Latency Data

Initial single-run measurements collected with the calibrator (100 BPM, 8 valid taps per run, single tester on 2026-12-14; keyboard on PC, touch on Android):

| Environment | Mean | Median (Applied) | Std. dev | Samples |
| :--- | :---: | :---: | :---: | :---: |
| PC (Chrome) + USB headset | `-36 ms` | **`-47 ms`** | `21 ms` | 8 / 8 |
| Android (Chrome) + Phone speaker | `-32 ms` | **`-34 ms`** | `21 ms` | 8 / 8 |
| Android (Chrome) + Bluetooth headphones | `+199 ms` | **`+212 ms`** | `36 ms` | 8 / 8 |

Observations:
- Switching only the audio output on the same Android phone from speaker to Bluetooth shifted the measured median by **`+246 ms`** (`-34 ms` → `+212 ms`). If a player taps to the audio cue without calibration, nearly every tap falls outside a `±110 ms` Good window.
- PC USB and Android speaker both measured near zero or slightly negative (`-47 ms` and `-34 ms`), consistent with human early anticipation (*negative mean asynchrony*), though these runs cannot separate device latency from tapping habit. Calibration therefore supports both negative and positive offsets.

## Project Structure

```text
web-rhythm-sync/
├── index.html          # Minimal GitHub Pages demo (calibrator + sync track)
├── demo.css            # Demo styles
├── demo.js             # Web Audio UI glue, localStorage offset, base/outputLatency readout
├── src/
│   ├── engine.js       # Judgement windows, run state, MAD-filtered calibration engine
│   └── synth.js        # Pure Web Audio click synthesizer
├── test/
│   └── engine.test.js  # Node built-in test suite (zero dependencies)
├── ARTICLE.md          # Concise technical write-up (~950 words)
└── LICENSE             # MIT License (code)
```

## Run Locally & Test

Requires Node.js 18+ (no `npm install` needed):

```bash
node --test
```

To try the demo locally, serve the folder with any static HTTP server (ES modules require HTTP rather than `file://`):

```bash
npx serve .
```

## License

- **Code** (`src/`, `test/`, `index.html`, `demo.js`, `demo.css`): [MIT License](./LICENSE).
- **Article** ([ARTICLE.md](./ARTICLE.md)): [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (attribution required for redistribution).
- **Audio**: 100% synthesized at runtime via the Web Audio API.

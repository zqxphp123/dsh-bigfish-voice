# GTCRN speech-enhancement runtime (vendored)

This directory contains the browser AudioWorklet runtime used by BigFish Voice
for on-device voice isolation before VAD / speech recognition.

- `workletProcessor.js` is unmodified from `@sapphi-red/web-noise-suppressor@0.4.2`
  (`dist/gtcrn/workletProcessor.js`), MIT license.
- `gtcrn.wasm` is unmodified from the same package (`dist/gtcrn.wasm`), built from
  `@sapphi-red/gtcrn-wasm@0.0.3` / GTCRN by Rong Xiaobin, MIT license.
- `LICENSE.web-noise-suppressor` and `LICENSE.gtcrn-wasm` are the upstream licenses.

During `npm run build`, the worklet source and WASM binary are inlined into the
generated `client.js`. Nothing is downloaded or executed remotely at runtime.

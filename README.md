<p align="center">
  <img src="extension/icons/icon-128.png" width="76" height="76" alt="Hiraishin Meet icon">
</p>

<h1 align="center">Hiraishin Meet</h1>

<p align="center">
  <strong>Two fingers to your forehead to vanish from your webcam in a golden flash during browser video calls.</strong><br>
  100% local in Chrome. Zero servers. Zero network requests.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome Manifest V3">
  <img src="https://img.shields.io/badge/Privacy-100%25%20Local-16a34a?style=flat-square" alt="100% Local">
  <img src="https://img.shields.io/badge/License-MIT-ffd12e?style=flat-square" alt="MIT License">
</p>

---

## How it works

1. **Join a Google Meet call** as usual. The extension intercepts your webcam stream locally inside Chrome.
2. **Step out of frame for 2 seconds.** Once the room is empty and still, Hiraishin Meet captures a clean background frame in tab memory.
3. **Hold two fingers (index + middle, together) to your forehead for ~0.5s.** Your silhouette collapses into a golden flash and beam, leaving everyone else looking at your empty chair.
4. **Do the same gesture to teleport back in** (or use the popup button / `Ctrl+Shift+9`).

Built for **Google Meet** (including compatibility with Meet's background blur and virtual backgrounds). Experimental support for **Zoom** and **Microsoft Teams** in the browser can be toggled under *Advanced*.

---

## Install (30 seconds, no Node or build step needed)

### Option A: Download Release Zip (recommended)
1. Download `hiraishin-meet-0.1.0.zip` from the [Releases](../../releases) page and unzip it.
2. Open `chrome://extensions` in Google Chrome.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped `hiraishin-meet` folder.
5. Reload your Google Meet tab (`F5`).

### Option B: From source
```bash
git clone https://github.com/cnick26/hiraishin-meet.git
```
Load the `extension/` directory directly via **Load unpacked** in `chrome://extensions` (models and MediaPipe WASM are already bundled).

---

## Privacy & Security

- **Zero network requests:** extension pages enforce `connect-src 'self'` in `manifest.json`, and automated tests assert 0 outbound requests on every run.
- **No cloud, no API keys:** hand tracking, face detection, and person segmentation run locally on your GPU/CPU via bundled MediaPipe Tasks Vision (`0.10.35`, pinned before 1.0 telemetry).
- **Nothing saved to disk:** your empty-room snapshot lives strictly in tab RAM and disappears as soon as you close the tab. Only your toggle settings and numeric per-tab status (FPS, resolution, state) are stored in `chrome.storage.local`.

---

## Architecture

- **`extension/src/hook.js` (`MAIN` world):** wraps `getUserMedia` with a `MediaStreamTrackGenerator` pipeline. On Google Meet, it also hooks into Meet's post-processing video output so the flash/beam layer renders on top of Meet's virtual background or blur instead of getting clipped.
- **`extension/src/frame.js` (isolated extension iframe):** runs MediaPipe Hand Landmarker, Face Detector, and Selfie Segmenter, manages empty-room capture and camera-shift detection (`core/photo.js`), gesture hold timing (`core/gesture.js`), Meet crop alignment (`core/crop.js`), and WebGL2 rendering (`render.js`).
- **`extension/src/bridge.js`:** connects page state with `chrome.storage` and renders the local-only status banner inside a closed Shadow DOM.

---

## Known Limitations

- Works in **Google Chrome** on desktop (browser calls only; not native Zoom/Teams desktop apps).
- Requires an empty-room snapshot first: if you move the laptop significantly to a different angle or lighting shifts heavily, it asks you to step out for 2 seconds to refresh. Small laptop lid bumps are tolerated.
- Running hand detection continuously uses GPU/CPU while a call camera is active; pause the extension from the popup switch when you don't need it.

---

## Development & Tests

Requires Node.js 22.2+.

```bash
npm install               # test tooling only (the extension itself needs no build)
npm run build             # verify extension files & model SHA-256 checksums
npm test                  # unit tests (gesture, states, timeline, photo, crop)
npm run test:e2e          # end-to-end test in Chromium / Chrome (--chrome)
npm run zip               # build dist/hiraishin-meet-0.1.0.zip
```

---

## Licenses

- Extension code: [MIT](LICENSE)
- Bundled MediaPipe Tasks Vision & models (`extension/models/`, `extension/vendor/tasks-vision/`): Apache-2.0 (`extension/vendor/NOTICE.txt`).

<p align="center">
  <img src="extension/icons/icon-128.png" width="76" height="76" alt="Vanish no Jutsu icon">
</p>

<h1 align="center">Vanish no Jutsu</h1>

<p align="center">
  <strong>Make a hand sign and vanish from your webcam during a video call: in a golden flash, by bursting into a flock of crows, or sucked into your own eye.</strong><br>
  100% local in Chrome. Zero servers. Zero network requests.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome Manifest V3">
  <img src="https://img.shields.io/badge/Privacy-100%25%20Local-16a34a?style=flat-square" alt="100% Local">
  <img src="https://img.shields.io/badge/License-MIT-ffd12e?style=flat-square" alt="MIT License">
</p>

---

## What is this?

A Chrome extension for Google Meet. You make a ninja hand sign in front of your webcam, and everyone in the call sees you disappear, leaving only your empty room. Make the sign again and you come back. Nobody else needs to install anything: they just see your camera.

It is a visual effect, not a privacy tool: your microphone stays on, and you should not rely on it to hide something important.

## How it works

1. **Join a Google Meet call** as usual. The extension intercepts your webcam stream locally inside Chrome.
2. **Step out of frame for 2 seconds.** Once the room is empty and still, Vanish no Jutsu captures a clean background frame in tab memory.
3. **Hold the hand sign of your skin for ~0.5s** (with the default one: index + middle fingers, together, at your forehead). You vanish, leaving everyone else looking at your empty chair.
4. **Do the same sign to teleport back in** (or use the popup button / `Ctrl+Shift+9`).

### Skins

Pick one in the popup (click the extension icon). Each skin has its own effect and its own gesture:

| Skin | Effect | Gesture (hold ~0.5s, repeat to return) |
|---|---|---|
| **Golden flash** (default) | Collapse into a golden beam and shockwave | Index + middle fingers together at your forehead |
| **Itachi crows** | Crows push their way out through your mouth, your eyes and your body, each leaving a black hole behind it, then you come apart piece by piece into a flock | Index finger upright (middle finger may join it), in front of your upper chest |
| **Obito Kamui** | One of your eyes turns into a black hole: it pulls in the wind, then your whole body in torn strips; everything flies back out when you return | Index + middle fingers together, beside one eye; the other eye does the pulling |

The crows skin is slightly creepy on purpose, and draws more than the flash, so it can stutter on slower computers.

Built for **Google Meet** (including compatibility with Meet's background blur and virtual backgrounds). Experimental support for **Zoom** and **Microsoft Teams** in the browser can be toggled under *Advanced*.

### What's new in 0.2.1

- **New name:** Hiraishin Meet is now **Vanish no Jutsu**. Hiraishin is only the flash; there are three skins now.
- **Quieter:** harmless startup messages from the hand and face models no longer show up under *Errors* in `chrome://extensions`.

### What's new in 0.2.0

- **Two new skins, Itachi crows and Obito Kamui**, each with its own hand sign, and a skin picker in the popup.
- **Lighter while an effect plays:** the hand search pauses until it is over, and frames are scaled down on the GPU.
- **Smoother empty room:** hands and face are searched on alternate frames while you are hidden.

---

## Install (30 seconds, no Node or build step needed)

### Option A: Download Release Zip

1. Download the latest `vanish-no-jutsu` zip from the [Releases](../../releases) page and unzip it.
2. Open `chrome://extensions` in Google Chrome.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped `vanish-no-jutsu` folder.
5. Reload your Google Meet tab (`F5`).

### Option B: From source
Without git: press the green **Code** button on this page, choose **Download ZIP** and unzip it. With git:
```bash
git clone https://github.com/cnick26/vanish-no-jutsu.git
```
Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, select the `extension/` directory inside it, and reload your Google Meet tab. Models and MediaPipe WASM are already bundled.

---

## Privacy & Security

- **Zero network requests:** extension pages enforce `connect-src 'self'` in `manifest.json`, and automated tests assert 0 outbound requests on every run.
- **No cloud, no API keys:** hand tracking, face detection, and person segmentation run locally on your GPU/CPU via bundled MediaPipe Tasks Vision (`0.10.35`, pinned before 1.0 telemetry).
- **Nothing saved to disk:** your empty-room snapshot lives strictly in tab RAM and disappears as soon as you close the tab. Only your toggle settings and numeric per-tab status (FPS, resolution, state) are stored in `chrome.storage.local`.

---

## Architecture

- **`extension/src/hook.js` (`MAIN` world):** wraps `getUserMedia` with a `MediaStreamTrackGenerator` pipeline. On Google Meet, it also hooks into Meet's post-processing video output so the flash/beam layer renders on top of Meet's virtual background or blur instead of getting clipped.
- **`extension/src/frame.js` (isolated extension iframe):** runs MediaPipe Hand Landmarker, Face Detector, and Selfie Segmenter, manages empty-room capture and camera-shift detection (`core/photo.js`), gesture hold timing (`core/gesture.js`), Meet crop alignment (`core/crop.js`), and WebGL2 rendering (`render.js`, with the crow flock in `crows.js`). Skins (gesture, timings, colors) are defined in `skins.js`.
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
npm run zip               # build dist/vanish-no-jutsu-0.2.1.zip
```

---

## Licenses

- Extension code: [MIT](LICENSE)
- Bundled MediaPipe Tasks Vision & models (`extension/models/`, `extension/vendor/tasks-vision/`): Apache-2.0 (`extension/vendor/NOTICE.txt`).

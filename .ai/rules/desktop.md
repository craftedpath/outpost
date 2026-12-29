---
paths:
  - 'desktop/**'
---

# Desktop

## Install signed macOS bundles with a clean replacement
When updating /Applications/Outpost.app from desktop/dist/mac-arm64/Outpost.app, do not merge into the existing bundle with ditto: stale sealed resources such as app-update.yml can remain and invalidate the signature. Do not keep an app backup. Remove only the exact Outpost.app target, copy the clean bundle, then run codesign --verify --deep --strict before launch.

## The preload is sandboxed: only require electron
`desktop/electron/preload.cjs` runs with `sandbox: true`, so `require()` of anything except `electron` (and the tiny sandbox allowlist) throws at load time. When that happens `window.outpost` is never exposed and the renderer silently falls back to relative `fetch` calls against `file://`, so the packaged app shows "Failed to fetch" while `npm run dev` still looks fine. Pass values from main through `webPreferences.additionalArguments` (see `preloadArguments()` in `main.mjs`) or an IPC channel; never require `node:*` modules in the preload. `tests/code-mode.test.mjs` asserts the preload has exactly one `require(`.

## Verify Electron imports inside the macOS ASAR
Electron main-process modules import shared JavaScript from desktop/src. Keep src/**/*.js in the electron-builder files list, and make dist:mac inspect the completed app.asar so every /src import resolves before a bundle is considered successful.

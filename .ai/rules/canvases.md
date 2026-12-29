---
paths:
  - 'desktop/{electron/canvases/**,electron/canvas-rename-migration.mjs,package.json,tests/macos-package.test.mjs}'
---

# Canvases

## Exercise Canvas compilation inside packaged Electron
Canvas is compiled at runtime. Include canvas-sdk.d.ts and TypeScript lib declarations explicitly because electron-builder excludes d.ts by default; include Recharts' react-is peer. Unpack esbuild and @esbuild, and read archived JS dependencies through Electron filesystem callbacks. Packaging must run a real chart Canvas save/load/state test inside packaged Electron, not only check file presence.

## Canvas is the only name
The product term is canvas, everywhere: UI text, agent tools (`present_canvas`, `list_canvases`, `get_canvas`, `delete_canvas`, `add_canvas_to_project`), the SDK import path `orbit/canvas`, and code names. Do not reintroduce "artifact". A canvas card's own id is `canvasId`; the id of its compiled file on disk is `fileId` (`message.canvas.file.id`), and the two can differ. `desktop/electron/canvas-rename-migration.mjs` converts data saved before the Nov 2026 rename on first launch.

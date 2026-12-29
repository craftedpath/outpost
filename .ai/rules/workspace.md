---
paths:
  - 'desktop/src/{App.jsx,workspaceStartup.js,workspace*.js}'
  - 'desktop/electron/{workspace/**,preload.cjs,main.mjs}'
---

# Workspace state

## Keep startup previews read-only
Desktop startup reads core and selected live chat asynchronously before loading all history chunks. Preview snapshots intentionally omit histories: never enable persistence, menus, keyboard editing, setup, or queued runs until the full snapshot is applied. Hold live journal events until full hydration and replay.

## Acknowledge ordered message patches and closing saves
Workspace message patches run through one ordered worker; commit renderer delta baselines only after acknowledgement. Journals carry checkpoint epochs/revisions so interrupted cleanup cannot replay covered deletions. Preserve legacy checkpoint reads. The rare final unload checkpoint uses the synchronous preload bridge to await the worker write; queued renderer promises alone cannot preserve final edits after a window closes.

## The first save after launch is a delta
`applyWorkspace` seeds the delta tracker from the complete hydrated snapshot (never a startup preview), so launch rewrites nothing. A load migration therefore reaches disk only when that chat next changes: it must keep running on every load, and must stay idempotent. Saves compare chats by object identity, so `normalizeChatArchives` returns an already normalized chat as is; do not rebuild chats on a read path. The unload checkpoint is a delta with the full message order, because an unacknowledged write can sit between its baseline and its snapshot, and only a refused delta resends everything.

## The workspace worker holds a bounded chunk cache
`cachedChunks` keeps `CACHED_CHUNK_LIMIT` chats; anything else is reread on its next edit. Loading folds journals of `IDLE_JOURNAL_BYTES` or more into their chat, because a quiet chat never reaches the edit-time checkpoint. Read a slice of state with a dedicated worker method such as `loadRoutines`, not `loadAsync`, which clones every chat onto the main thread.

## Keep attachment bytes out of hydrated chat state
Store inline image dataUrl bytes in content-addressed workspace-state/media files and retain file URLs in chat checkpoints, message journals, queues and edit history. Compact legacy chunks one at a time before accumulating or posting a hydrated snapshot: loading all inline image histories can abort Electron's workspace worker with OOM. Rehydrate only explicitly submitted images at the main-process run, steer and follow-up boundaries; restrict reads to the managed media directory and verify the content hash. Never discard chats or images to recover startup.

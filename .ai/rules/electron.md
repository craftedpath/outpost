---
paths:
  - 'desktop/electron/**'
---

# Electron main process

## Cache parsed desktop settings between file changes
electron-store/Conf rereads and parses the entire file for every get. orbit-state.json also contains chat snapshots and images, so model credential scans can block the main process for seconds. Wrap the main store with cacheStoreReads, retaining atomic writes and invalidation for local writes or external file replacement.

## Saved secrets stay on this Mac and never enter a transcript
`electron/secrets/` holds the agent secret vault (`createSecretVault`) and its tools (`request_secret`, `list_secrets`, `call_api_with_secret`). Packaged Outpost encrypts values with safeStorage under `secrets.values.<name>`; the dev server keeps them in macOS Keychain (`Orbit Secret: <name>`) with the index in `secrets.json` (0600). Values never leave this Mac except through `call_api_with_secret`. IPC and `/api/secrets` accept values but never return them. `prepareRunSecrets` gives each run the env vars (Pi bash spawn hook, Claude Code env), the redactor (Pi `tool_result`, Claude Code `PostToolUse.updatedToolOutput`, every forwarded event, the final reply), and the prompt note. `call_api_with_secret` sends a key only over HTTPS to its allowed hosts and never follows redirects. The chat card (`src/secretRequest.js`) and its relay carry the name, env var, and hosts only. Env names that change shell or agent behavior (PATH, NODE_OPTIONS, DYLD_*, ANTHROPIC_*, CLAUDE_*, GIT_*, proxies) are reserved.

## Dictation runs in its own process
`electron/dictation/` starts a native helper (`native/dictation/main.swift`) for the hold key, microphone, TinyASR and pasting, and talks to it in JSON lines. Decisions about where words go belong in `dictation-service.mjs`, which takes every Electron call as an argument so tests need no window or Mac. Never read a microphone buffer without converting it: macOS ignores the sample rate asked for and delivers the device's own. See `docs/decisions/dictation.md`.

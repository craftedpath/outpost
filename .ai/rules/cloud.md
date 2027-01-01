---
paths:
  - 'desktop/electron/cloud/**'
  - 'desktop/src/{CloudSettings.jsx,CloudMergeWarning.jsx,ComposerRunOnPicker.jsx,cloudClient.js,threadWorktrees.js}'
  - 'desktop/tests/cloud-*.test.mjs'
  - 'desktop/src/remoteRunPlace.js'
---

# Cloud threads

A cloud thread is a thread worktree with `worktree.cloud: true`. Its turns run on one E2B machine, on the user's own account, keyed by the worktree's root. Why it works this way is in `desktop/docs/decisions/cloud-threads.md`.

## Claude sign-in stays on the machine
- The user runs `claude setup-token` in a terminal on their machine (`desktop/electron/cloud/sign-in.sh`). The token goes to `~/.outpost-claude-env` there and into the saved image of that machine. Never read it back, return it from a command, log it, or put it in Outpost's vault.
- The machine runs the unmodified `claude` binary. Outpost never proxies its API traffic.

## Codex uses the Mac's sign-in, through E2B
- Cloud threads run on Claude Code, Codex or Pi, and never fall back to another model. Each has an engine file (`claude-engine.mjs`, `codex-engine.mjs`, `pi-engine.mjs`); `cloud-agent.mjs` holds what they share.
- OpenAI allows a Codex `auth.json` on one machine only, because its refresh token changes each time it is used. Never copy that file or the refresh token to a machine. `readCodexSignIn` asks the Mac's Codex for its access token, and `shareCodexSignIn` stores it as an E2B secret. The machine signs in with `codexPlaceholder` as `chatgptAuthTokens`, and E2B puts the real token in its requests to `chatgpt.com` and subdomains.
- The user turns this on in Settings (`state.codexAt`). Never store a token without it, log one, or write one to a machine. Turning it off deletes the secret, and `trash.codex` finishes a delete that failed.
- `updateNetwork` replaces every outbound rule on a machine. Add new rules in `signRequests`, not in a second call.

## Pi uses the user's API keys, through E2B
- Pi runs every other provider's models in `--mode rpc`, with the Mac's Pi version. `sharePiKey` stores the key of the thread's provider as an E2B secret, and E2B puts it in the header that provider reads (`KEY_HEADERS`). The machine holds a placeholder in `models.json`. Never write a key there, and never copy a model's `headers`, which can hold one.
- API keys only. Refuse subscription sign-ins, addresses that are not public https, and APIs that sign requests another way (`piKeyTarget`).
- The user turns this on in Settings (`state.piAt`). `state.piSecrets` lists the providers with a key on E2B, so turning it off, or removing a key in Settings › Models, deletes the copy, at the next start if E2B was offline.
- `endSigning` runs when a turn ends, so nothing left running on the machine can spend on the key. Keep it awaited inside `exclusive`.
- E2B answers for a signed host with its own certificate. Node ignores the machine's certificate store, so Pi needs `NODE_EXTRA_CA_CERTS`.
- `machine-runner.mjs` adds up what Pi reports for each model call and stops the turn at `state.piLimitUsd`.
- `pi-extension.mjs` and `ai/pi-tool-values.mjs` run on the machine too. They may import only Node built-ins and each other. `tests/cloud-pi.test.mjs` runs them in the real Pi against a fake provider, so run it after a Pi update.

## The turn belongs to the machine, not the connection
- `machine-runner.mjs` starts Claude Code, `codex app-server` or Pi and writes its events to `events.ndjson`. The Mac only follows that file, so a dropped connection or a quit must never stop a turn. Quitting detaches; the next start reattaches from `cloud/runs/<runId>.json`.
- Outpost tools, MCP servers and the browser run on the Mac and go through the normal permission gate. Only the agent's own file and shell tools run without asking, because the machine holds nothing but this thread.
- `machine-runner.mjs` runs on the machine without `node_modules`. It may import Node built-ins and the dependency-free `codex-goals.mjs` shipped alongside it in `RUNNER_FILES`.

## Run location
- The composer's Local/Cloud picker shows where this thread's run or next message goes. It must read Cloud from the moment of sending, before the worktree exists (`cloudStarts` in `App.jsx`). Keep `threadRunPlace` in step with `shouldStartThreadOnBranch`.
- `runOn` belongs to the folder's next new thread. Read it once when a run starts, never after an `await`.
- The phone's picker sends `thread.runOn` (`remoteRunPlace.js`) and reads `newChatsInCloud` on a folder, `runPlace` on a chat and `cloudThreads` in the catalog. A chat leaving the cloud asks on the phone before its machine is deleted with files Git ignores, and a check that fails also asks.

## Files
- `repo-sync.mjs` sends Mac edits up before a turn and brings commits and uncommitted files back after it. `record.dirty` means the machine has work the Mac lacks: fetch it (`fetchFiles`) before a merge, removal or machine delete.
- Copy Git's index with `cp -p`. A newer timestamp makes Git miss an edit made in the same second.
- Ignored files never leave the Mac unless `.outpost/cloud.json` names them.
- Merging deletes the machine, so `mergeSelectedBranch` first asks `ignoredFiles` what the thread made there that Git ignores, and `CloudMergeWarning` asks the user. A check that fails also asks; never treat it as nothing to lose. `markStart` runs after setup, so setup's own files are not listed.

## Money
- Every machine gets a time limit when it is created or connected, so a crash cannot leave one running. Label each with the install id, so the start-up sweep can delete it.
- Tests use a fake provider and must not call E2B.

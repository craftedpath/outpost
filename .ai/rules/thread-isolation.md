---
paths:
  - 'desktop/src/{App.jsx,chatArchive.js,runThreads.js,conversationBranch.js}'
  - 'desktop/electron/ai/pi-session.mjs'
  - 'desktop/tests/{thread-model-isolation,run-threads,pi-host}.test.mjs'
---

# Thread isolation

## Threads do not share a Pi session or composer model
Resume a Pi session only from `request.threadId`. Conversation id and bot id are shared by every parked chat in the same place, so they must never be a session-file fallback. A run writes messages, model, and the returned threadId onto the originating thread — live or parked — never whichever chat is currently open. Parking clears live model fields so a new thread inherits the default; reopening a snapshot restores that thread's own model. Settings defaults must not write those fields onto the open thread.

## Conversation branches preserve the selected boundary
Branching is a separate conversation, not a file rollback or Git worktree. Persist a native session checkpoint on each completed response and fork only through that checkpoint; never resume the source session at its latest leaf. Older replies without checkpoints seed a new session from their visible transcript through the selected response. Resolve source links by original message ID because parked chat IDs change when switching.

## Composer drafts belong to their thread
Unsent composer text and chips are kept per thread in `src/composerDrafts.js`, keyed by conversation and thread id. Do not clear the composer when selecting a conversation or opening a thread. When the live chat is parked, opened, archived, or restored, move its draft with the same thread id the chat archive uses. A draft typed into an empty new thread comes back on the next New Chat. Drafts live in memory only.

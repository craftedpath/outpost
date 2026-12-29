# Reviewing changes to Outpost

Outpost runs on one person's Mac with their files, sign-ins and shell. Report what could hurt that person first.

## What matters most
1. **Lost or corrupted work.** Chats, records, memory and images: `workspace.sqlite`, `electron/workspace/**`, load migrations that are not idempotent, saves enabled before the full snapshot has loaded, unsaved drafts or uncommitted code thrown away.
2. **An action the user did not allow.** Anything that lets a tool call skip `decideToolCall`, reads a wrapped command as a harmless one, widens a saved grant, or lets a schedule push, send, pay, publish or deploy.
3. **Leaked secrets.** Keys, tokens or Claude credentials in a transcript, log, IPC reply, file, commit or request to a host that is not on the key's list.
4. **An app that will not start or update.** Preload code that requires more than `electron`, imports missing from the ASAR, a reused or lower version, a wrong update feed.
5. **A blocked main process.** Synchronous reads of large state, unbounded caches or output, processes left running after their thread closes.
6. **iPhone sync out of step.** A change to the remote protocol on one side only.

## Rules for a finding
- Give the file and line, the input or steps that trigger it, and what the user would see. If you cannot show how it happens, call it a question.
- Read the code around the diff before reporting. Many odd-looking lines are settled: check `.ai/rules/` and `desktop/docs/decisions/`.
- Rank by harm to the user. Say plainly when you find nothing serious.
- At most five small points, and none that a test or `ui-ratchet` already enforces.

## Skip
Lockfiles, `dist/`, `build/`, `desktop/__qa/`, the generated `sidepanel/`, and wording or style preferences with no rule behind them.

## Also check
- Behavior changes come with a test that fails without them. Do not accept a loosened assertion or a raised `ui-ratchet` cap as a fix.
- App changes bump the version once, in `package.json` and both root fields of `package-lock.json`.
- A rule or decision the change makes wrong is updated in the same change.
- No new server, account or remote dependency, no business noun hardcoded into the engine, and nothing that brings back teammates.

---
paths:
  - 'desktop/src/{App.jsx,Code*.jsx,code*.js}'
  - 'desktop/electron/code/**'
  - 'desktop/scripts/code-dev-plugin.mjs'
---

# Side panel, Changes and Terminal

## Tabs and sessions
Browser, Terminal, Changes and Canvases are closable tabs of one wide inspector (`CodePaneTabs`), up to 1100px. Header buttons open or focus the matching tab. Panels stay mounted while their tab is open (visibility hidden, not `display: none`), so the page and the terminal never reload. Closing a tab or the pane stops its session, and closing the last tab closes the pane; reopening the pane restores its tabs.

`preferences.codeSessionScope` decides who owns a session. Whole folder (default) keeps one Browser and Terminal across its threads. Per thread parks pane state with the chat: remap pane keys when parking or opening a live thread (`LIVE_THREAD_ID`) and drop the state when that thread is archived or deleted. Opening Agent hides a folder's pane and keeps its sessions, so never wipe all panes (`setCodePanes({})`) on a place or inspector change.

## Header controls
Browser sits immediately left of Terminal. Both are icon-only with a tooltip that does not change their width, muted at rest, with a `--success` dot while their tab is open. The git control shows an icon and `+`/`-` counts, no Changes label and no branch name; off the default branch it gets an `--accent` dot (`isOffDefaultBranch`) and a tooltip naming the branch. `electron/code/git-watch.mjs` keeps those counts live while the panel is closed, and header contrast must not recolor them. There is no Canvases control in the header.

## Git actions stay in the header button
`CodeGitButton` runs the last-used action, with the variants in its menu (`src/codeGitActions.js`). Commit subjects and branch names come from `electron/ai/commit-message.mjs`, pull requests use `gh`, and results show in the shared Toast. Do not put a commit form or push buttons in the Changes panel. Git goes through `electron/code/git.mjs`. The branch switcher locks every row while there are uncommitted changes or unsaved drafts.

## Changes and files
`CodeChangesPanel` opens on changed files, and All files shows the whole tree, switched by quiet text in the branch bar. It has a Diff/Edit toggle over a plain textarea with wrapped lines; do not add Monaco or CodeMirror. File reads and writes go through `electron/code/code-files.mjs`. Folders the user folded stay folded and the open editor stays mounted across live git updates: no Opening flash and no reread on each status payload.

A local file link or path-like inline code in a reply opens the file here, as a diff when it has changes. Keep `file://` markdown destinations; react-markdown's default URL transform strips them. A path outside the open folder opens the same filename inside it.

## Terminal starts in the folder
The Terminal is ghostty-web over a login-shell PTY (`electron/code/terminal-session.mjs`). Load the login env, then `cd` to the folder and exec an interactive shell, because macOS `zsh -l` can land in `$HOME`. Links open in the in-app Browser tab; Command-click, or Ctrl-click elsewhere, opens the default browser. The Cloud sign-in terminal joins Claude authorization links across printed line breaks and opens them in the default browser. Terminal sessions follow the pane session id.

## Folders in the web build
`npm run dev` serves folder and git actions from `scripts/code-dev-plugin.mjs` and can fall back to a typed absolute path; the packaged app uses Electron's dialog. Pi finds `AGENTS.md`, `CLAUDE.md` and `.cursorrules` itself, so do not stack them again with `loadRepoInstructions`.

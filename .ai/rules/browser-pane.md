---
paths:
  - 'desktop/src/{CodeBrowserPanel.jsx,codeBrowser.js,Browser*.jsx,browser*.js,browser*.css,AgentUseOverlay.jsx,agentPill.js,AgentCursor.jsx,AgentScreen.jsx,agentCursorDesigns.jsx}'
---

# Browser pane

## The page and its bar
The panel is an Electron `<webview>`, or an iframe in the web build, under a 48px bar whose address field is the shared `Input` at `--text-body`. An empty stage stays on `--surface-0` with a centered icon, title and caption in `--muted`, plus recent pages from `preferences.browserRecentUrls` (http and https only, deduped, newest first, no favicons). `--guest-paper` is only for a loaded page.

## Browser Select element comments like ChatGPT annotations
Select element in the Code Browser (`⌘⇧C`) outlines the hovered DOM node with a guest overlay, not by mutating the element's CSS outline. Click locks that node, a numbered pin stays on it, and the user comments. Send captures the annotated webview screenshot (`capturePage`) and attaches it as an image with Comment 1 / Comment 2 instructions so the model can apply the change. Do not send pixel coordinates in the prompt; the screenshot carries the spatial target. Vite iframe preview cannot inspect or capture; that path stays desktop-only.

## Keep browser annotations close to ChatGPT's comment flow
Use a compact numbered comment bubble beside the selected element, clamped within the browser pane and tracking its position. Keep selectors, React component names, and HTML out of the comment UI while retaining them in agent context. Show Add another and Enter/Cmd-Enter hints; keep queued comments in a compact editable review list. Verify in native Electron, not the iframe-only Vite preview.

## Dismiss annotations on acceptance and focus the visible editor
Annotation sends enqueue the message and immediately clear the comment UI and guest overlays after capture succeeds; do not await the agent's reply. Retain drafts on capture or acceptance failure. Focus the comment textarea after its positioned bubble becomes visible.

## Browser runs show Envoy's veil and pill
A run using an inline browser page shows Envoy's veil, bottom pill and needs-you bar (`AgentUseOverlay.jsx`, `agentPill.js`), not a strip above the page. Acting holds the person's clicks; waiting never does. Take over stops the run. Keep the pill text and tab states the same as Envoy's.

## Keep browser pause controls in the browser window
The workspace header only launches the browser with the globe. Keep Pause/Resume browser agent inside BrowserWindow; Resume appears when browser control is paused. Do not add a play/pause button beside the globe in the main header.

## The agent cursor is the name-tag pointer at 80%
The user chose the `tag` design (dark rounded pointer with a white edge plus an "Outpost" label) at `--agent-cursor-opacity: .8` for the real inline browser in Electron and the web build. The real call sites in CodeBrowserPanel and AgentScreen pass no `design` and use DEFAULT_AGENT_CURSOR_DESIGN. The other designs stay only as options in the /__qa/cursor sandbox.

## A sleeping tab is not a crash
`outpost:browser-guest-sleeping` arrives before `render-process-gone`, and `CodeBrowserPanel` then skips the crash page. Panel state that would be lost with the page needs `data-keep-awake` on the stage.

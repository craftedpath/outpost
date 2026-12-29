---
paths:
  - 'desktop/src/{App.jsx,WorkTranscript.jsx,workTranscript.js,ActivityStackView.jsx,progressJournal.js,assistantText.js,AgentRows.jsx}'
  - 'desktop/src/{VirtualConversation.jsx,useConversationViewport.js,conversationScroll.js,ConversationThreadRail.jsx,chatReadingState.js,motionTiming.js}'
  - 'desktop/src/{Message*.jsx,message*.js,markdown*.js}'
  - 'desktop/electron/ai/**'
---

# Chat transcript

## Accumulate assistant text across tool rounds
Streamed replies live on one `stream-${runId}` / `group-stream-${runId}` message. Later assistant items and Pi tool rounds must append through `src/assistantText.js` (`mergeAssistantReply` / `appendAssistantDelta` / `createAssistantTextAccumulator`). Pi `text_delta` events are token deltas, not growing snapshots: concatenate them with `appendAssistantDelta` within an utterance and only `mergeAssistantReply` after a tool round. Do not stringify tool args/results into Activity. Do not replace earlier streamed text with a wrap-up. A wrap-up is appended and never becomes the only visible reply. The chat never shrinks an existing stream when a shorter chunk arrives.

## Parse only the part of a reply that changed
`splitMarkdownBlocks` (`src/markdownBlocks.js`) cuts a reply where each part parses the same alone, and `MarkdownBlock` in `src/MessageText.jsx` skips parts whose text is unchanged. A remark or rehype plugin must therefore not look across top-level blocks. If one has to, make the splitter return that text whole. `tests/markdown-blocks.test.mjs` compares split and whole output.

## Work section above the answer
A turn with tool activity shows its work, in order, above the final answer: progress commentary and grouped tool calls, open while running and folded once the answer is confirmed. A turn with no tool activity gets no disclosure, only live status and then the answer. The elapsed-time header (Working for, Worked for) appears from five seconds; shorter tool turns use an Activity disclosure. Work is stored on the run's message, so earlier turns and parked chats keep it. Older messages keep their original rendering. Do not add Normal/Thinking/Verbose modes.

## Live status
While a tool runs, the status names the action in the present tense with its category icon, such as Running npm test, truncated with a full-text title. Between calls, a short public progress message can hold the line without repeating in history. With nothing specific to show, use one of `THINKING_PHRASES` in `src/workTranscript.js`, stable for that stretch of thinking and through rerenders. Hide the status row as soon as reply text streams, and bring it back only when new work starts. Every live status shimmers; completed history is static, and reduced motion removes the shimmer.

## Never show raw reasoning
Provider reasoning text never reaches the transcript, the live status or the Activity summary, and saved thoughts are ignored there too. The journal in `src/progressJournal.js` shows short status, file/search/command counts and a `--success` insertion delta while files are edited. Do not stringify tool arguments or results into it, and draw no avatar or mascot in its heading.

## Expanded tool actions show concrete compact descriptions
Expand grouped tool actions into one muted line per call, using a category icon and its actual command, file path, or search query, with ellipsis and a full-text title. Omit repetitive Done labels; show running, failed, and interrupted states. Cache each Pi tool call's start arguments by toolCallId because completion events can omit args. Preserve the original action details on completion and store errors separately.

## Keep the work transcript divider faint
The divider beneath Working for / Worked for should be subtler than the standard border. Use a 1px line at 40% of the shared --line token; preserve the accessible focus outline.

## Use one gap between expanded work and the final answer
Expanded work history already provides bottom padding. Remove the adjacent final answer's top padding while the work section is open, avoiding doubled spacing after tool calls. Retain answer top padding when the work section is collapsed.

## Keep tool history visually quieter than response prose
Tool group summaries and expanded action rows use --quiet, with summaries brightening only to --muted on hover. Preserve --ink-soft for assistant prose and the existing failure color so actions remain secondary to the response.

## Reveal tool summary carets on interaction
Vertically center the tool-group disclosure caret. Hide it at rest while collapsed; show it on summary hover, keyboard focus, and while expanded. Reserve its space to prevent text shifts.

## Reply tables sit in a card with Show all and Full screen
Chat markdown tables render through `src/MessageTable.jsx` (helpers in `src/messageTable.js`), chosen at `/__qa/table-expand` as option A. Every table sits in a quiet card at the reply's full width, scrolls sideways with the first column pinned and an edge fade on the side with more. Past 8 rows or 5 columns it shows 10 rows, with a muted line under it: the count on the left, Show all and Full screen on the right. Full screen uses the image lightbox's bar and zoom with an opaque window, a left-aligned title and size, Find, Copy as CSV and Exit full screen; it sorts by column and scrolls both ways with the header and first column pinned. Inline canvas tables fill the reply too (`[data-canvas-inline] .outpost-table-wrap table` is `width:100%` in the canvas SDK).

## Keep chat progress inspectable and reading position stable
Chat code blocks have code-only Copy controls. Keep tool output and patches in expandable action details; bound persisted output, label truncation, show eight recent actions with show-all and failure filtering. Preserve interrupted text and offer continuation without claiming rollback. Track the reading anchor across content resizes, offer Jump to latest with a new-content indicator. Reuse stable Markdown component types during streaming; keep waiting/compaction states distinct.

## Where a chat opens
A first visit opens at the latest message. Coming back in the same app session restores the reading position and open disclosures. Scroll identity must tell message histories apart, not only the bot or folder id. Keep Jump to latest and new-turn positioning. Show failed-action summaries even when finished work is folded, and queue timing must describe what Outpost actually does.

## Lift submitted messages while retaining previous-message context
Every submitted message should ease upward over the shared 250ms fast duration and land 96px below the transparent header so a readable final line of the previous message remains visible. Coordinate the lift through the viewport controller: suspend bottom-following, reserve reply space, keep the position as replies grow, cancel on manual navigation, and honor reduced motion.

## Start send motion on its first rendered frame
Start the scroll animation clock from the first requestAnimationFrame timestamp, not from the React layout effect. A large transcript commit can consume most of the duration before the browser paints and make an eased scroll look like a jump. Verify intermediate positions through the actual composer flow, not only the final landing geometry.

## Parse CSS animation durations with units
Use cssTimeMs from motionTiming.js when consuming duration tokens in JavaScript. Production CSS minification rewrites 250ms to .25s; parseFloat alone interprets this as 0.25 milliseconds and causes scrolling to jump. Scroll QA must assert intermediate frames using minified CSS, not development CSS alone.

## Keep chat rail hover growth local
Hover or keyboard focus enlarges only the selected rail tick and the two nearest ticks on each side, with distance falloff. Distant ticks retain their resting widths, including the current-reading marker. Do not apply a rail-wide hover width rule. Size each tick hit area to cover its share of the track gap so the pointer never rests in dead space between ticks.

## Keep virtualized chat reading behavior intact
Transcript turns use stable message ids and measured heights. Keep bottom-follow, sent-message lift, and offscreen navigation in useConversationViewport; rail activity uses cached offsets rather than scanning the whole transcript DOM. Retain selected/focused turns while scrolling, preserve per-run Activity disclosures, and save measurement snapshots only on unmount. Find in conversation searches message data, including unmounted turns.

## Documents in the chat are an inline link
When Outpost writes or updates a Document, the reply names it with an inline Document link (file icon plus title) inside the sentence, and clicking it opens the Document beside the chat. Do not add a Document card, a change card under the reply, or auto-open the Document while Outpost writes. The user chose this at `/__qa/documents?section=chat&option=link`; the card, change-card and live-writing designs stay only as options on that QA page.

## Waiting on the user is always an ask_user question
The sidebar marks a thread as waiting on the user only for a pending ask_user question or permission, never for a question asked in text, so the agent prompt (`ASK_USER_INSTRUCTIONS` in `electron/workspace/teammate-tools.mjs`) tells every run to end a turn that waits on the user with ask_user. Hand-offs (sign in, passkey, code, captcha, a manual step) name the site or app with the finished state as choice A and a way out second. A step that cannot be taken back (send, post, pay, deploy, delete, account settings) is prepared first, then asked once with its exact cost, recipient or target, the action as choice A and Not now second, unless the user asked for that exact step. Reply blocks stay for optional short answers at the end of a finished turn, never in place of ask_user. Scheduled runs still never call ask_user.

---
paths:
  - 'desktop/src/{App.jsx,CodebasePicker.jsx,codebases.js,codebaseFolder.js,folderOrganization.js,runningFolderColor.js,ThreadShelf.jsx,ThreadShelfMotion.jsx,ThreadStatusMark.jsx,threadShelf.css,threadStatus.js,threadSnooze.js}'
  - 'desktop/src/{ChatHistoryMenu.jsx,chatHistory.js,ChatDetailsCard.jsx,sidebarSections.js}'
---

# Sidebar

## One sidebar, one place at a time
There are no Work / Code tabs. The title band holds the sidebar toggle first, then Back, Forward, Search and New chat. The sidebar starts with the page rows, then `CodebasePicker`, which holds one place: Agent (the primary agent, listed first) or a folder (a conversation with `kind === "codebase"`, see `src/codebases.js`). Below it are that place's threads, then Needs you and Running for other places (`liveCodebaseSections`), then Done. Today, Log, Schedules, Projects, Canvases, Images and Plugins are those rows. There is no Projects tree.

The picker lists Pinned, Recent, then the user's folded groups (`folderPickerSections`). Folder icons wear `runningFolderColor` everywhere, and `folderColor` on the folder overrides it. The agent's `organize_folders` tool and the sidebar share `src/folderOrganization.js`, so change group rules there, not in one of them.

Opening Today, Log, Schedules or a Project page does not change the place. `preferences.appMode` only remembers whether the place is Agent or a folder; it never changes what a run can do. Folders never appear in Today, agent payloads or mentions. A folder linked to a Project shows that Project's databases in the floating details card (`src/ChatDetailsCard.jsx`), which hides while the side panel is open. The card and the folder's right-click menu pick that Project from one searchable list (`MenuPickList`): the linked Project first with a check, about eight rows before it scrolls, New Project and Unlink pinned below. Give any menu whose rows grow with the user's data a `searchLabel` so it uses the same list.

## Running, Snoozed and Done
Running lists each run as its own row and keeps a folder's runs together: the folder with the newest run first, newest run first inside it. Running and Snoozed rows (`ShelfThread`) are two lines, title first with the working mark at its end, then folder and elapsed or return time in gray caption text. Chosen at `/__qa/running-cards` on Dec 20, 2026 over folder headings, one-line rows and a live-step line. A running row rests on `--surface-1` and rows sit 4px apart; Snoozed and Done rows have no resting fill. On hover Snooze takes the mark's place and the title keeps its width.

Done is pinned to the foot of the sidebar, folded until opened, newest first. Opening a row opens the thread and Reopen puts it back. Section headings (`.codebase-live-heading`) are 20px tall, `--quiet`, sentence case.

## Thread rows carry their state
Sidebar thread rows (`renderCodebaseThreads`) are one line: the title only, plus a 12px gray cloud right after it (`CloudMark`) when the thread runs in the cloud. The same mark shows on Running, Snoozed and Done rows and in chat history. The iPhone app shows it in the same places in its sidebar, from `cloud` in `remoteProjection.js`. A local thread has no mark. The branch and model go in the row's tooltip, not a second line. A row takes its state from `threadRowState`: working, failed (the last turn failed and is unread, from `threadOutcome` in `src/codebases.js`), approval or input (a pending permission or ask_user question), finished (an unread result), or none. Rows have no state fill, outline or sheen; only hover and the selected row get a fill. The one exception is a running row in the Running section, which rests on `--surface-1` (see `ShelfThread`). A working row's background shimmers: a soft band of light sweeps across the row behind the text (transform only), which reduced motion removes. The status mark comes first in the row's actions, left of Pin and Done (a check and the word Done), and carries the state: `DomeMark small working` while it works, otherwise the still logo with a 12px badge (a hand on `--warning` while waiting, an exclamation on `--danger` when failed, a check on `--success` sage `#86b98f` for a result) ringed in the row's own fill. On hover the title keeps its width: the status folds away and Pin and Done slide over its spot on a fade of the row's hover fill that covers the end of the title. When a row lands in a resting state the mark settles and the badge pops with a halo, and a result's check draws; mounting a row does not. Reduced motion stops the arrival too. Threads waiting on the user sort with unread threads, just under the pins. Do not bring back the red ring, matrix loader or green dot on thread rows. The folder row keeps its own working loader.

## Thread order and live marks
Pinned threads stay at the top, in the sidebar and in chat history; the rest keep last-activity order, and opening one never reorders the list. Only the current thread row looks selected, never the folder row, which also carries no working, unread or idle dot. Clicking the folder name or caret folds its thread list.

Live Browser and Terminal marks show on the folder row when sessions belong to the whole folder, and immediately left of the age on the thread's sidebar and chat history rows when sessions are per thread. Changes and Canvases have no live mark. The age stays far right.

## Chat history
Chat history is the `ChatHistoryMenu` dropdown in the chat header (grouping in `src/chatHistory.js`), with archived chats in an Archived group. Its trigger is the title only.

## The sidebar stays as the user left it
The sidebar keeps its full layout and minimum width at every window size; only the toggle hides it. Hide its title band control as soon as it starts closing, so it never shows beside the show-sidebar control. Section folds survive refresh and restart.

## The page rows and the foot
There is no icon rail and no Home item. `SidebarPages` shows the pages the user checked (Today, Log, Schedules and Plugins by default) as plain icon-and-name rows above the folder picker, then a More row whose menu opens beside the sidebar with the unchecked pages and Customize sidebar. Customize sidebar swaps the rows for `SidebarCustomize`, a checklist with drag grips, until Done. The choice is `preferences.sidebarPages`, an ordered `{ id, shown }` list normalized in `src/sidebarPageLayout.js`; Settings replaces them with its own nav. A fill shows only on hover, or on More while its menu is open; the open page has brighter text and a filled icon, and More takes that look when one of its pages is open. `SidebarFoot` is one row at the bottom in every place, page and Settings: Settings as a named row filling the left, then the update button when there is one and processes at the right. One thin rule sets it apart from the threads; do not make it a card. `N due` on the Today row in `--notify` counts `todayPriorityItems`, and zero shows nothing. A new page goes in `shellPages` in `App.jsx`, which also feeds the command palette, and in `DEFAULT_SIDEBAR_PAGES`, not in a new icon. Pages never hide or take over the sidebar, because the thread list is the way back. Plugins keeps its own nav inside its page.

## Sidebar and chat card
The sidebar and title band share one frame (`--shell-frame`, a 4% tint step over `--surface-base`) with no line between them. The chat is a card on `--surface-base`, rounded on every corner and set off by the `--shell-frame-inset` gap; no borders split the panes, and the chat header has no title band divider.

## A streaming reply redraws one row, not the list
`CodebaseThreadRow` in `App.jsx` is memoized, and `codebaseThreads` returns the same row object for a parked chat until that chat or its age label changes. Pass a row only values that stay equal between updates, and reach handlers through `threadRowActionsRef`. An inline function or a new object as a prop redraws every row 20 times a second during a run.

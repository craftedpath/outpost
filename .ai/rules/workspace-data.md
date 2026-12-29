---
paths:
  - 'desktop/electron/workspace-providers/**'
  - 'desktop/src/{WorkspaceProviderViews.jsx,WorkspaceDatabases.jsx,FormBuilderPage.jsx,MarkdownDocumentPage.jsx,markdownDocument.js,todayWork.js,propertyTone.js,workspaceRecord.js,CanvasView.jsx}'
---

# Databases, documents and forms

## Name default agency work Todo and Todos
The default Work database uses singular `Todo` and plural `Todos`. List headings use the live plural and creation/editor copy uses the live singular; migrations may rename only untouched `Work item` / `Work` defaults and must preserve user-customized database names.

## Keep saved Work priority separate from due-date rank
Today and Project task payloads include live record data so the desktop can infer saved Priority and Status. The numeric `priority` field is only a due-date sorting rank and must never be displayed as the record's Priority.

## Link project rows through either relation direction
Default Project and Service relations point toward Todos. Record editors must expose the opposite database for incoming as well as outgoing relation types. The relation tool takes the selected opposite row and stores source and target ids in the relation type's declared direction. Outgoing-only discovery silently leaves newly created project rows unlinked.

## Render work headings from the live schema
Today and Project work tables must render metadata headings through one shared heading component and style. Resolve title, Priority, Status, and Due labels from the detailed live database definition, including the opposite side of incoming relations; keep display fallbacks centralized instead of embedding labels in JSX.

## Keep Work rows in their current workspace
Clicking Work rows in Today or a Project opens the generic record modal over the current view, even when the provider payload includes a record URL; the URL must not take precedence. Preserve dedicated full-page editors for rich Documents and Forms, and open canvas Documents in-app: match the Project record's `data.source_canvas_id` to the local canvas (`findPublishedCanvasRecord`), select that chat, and show it in the canvas inspector.

## Close Todo creation after a successful save
Creating an ordinary row from a Project must refresh the Project and close the modal, including when the API returns open_record. Keep the modal open on save errors. Dedicated Form and rich Document editors may remain open after creation.

## Keep Todos independent of Services
Projects show one Todos list regardless of legacy Service relations. Ignore old Service-backed Work group pins. Do not show a Service column. Project headers create Todos, and focused database headers create their own rows. Preserve existing server data.

## Open rich documents in the Markdown editor
Rows in Databases with the `rich_document` capability open the full-page Markdown editor instead of the generic record modal. The editor stores Markdown in the capability-configured content property (or the inferred long-text body), autosaves through the generic record API with revisions, and returns to the same Project Database list.

## Keep document theme local to the editor
The rich-document editor offers a persistent light/dark reading preference without changing Outpost's app-wide theme. The editing toolbar and canvas must consume the same document paper, ink, and muted tokens so they always share one background and contrast model.

## Keep rich-document surfaces metadata-free
The focused rich-document editor exposes writing controls and the local theme toggle, not Type or Status selectors. Project Documents lists show Document and Updated only. Underlying configurable metadata may still support canvas routing, but do not surface it in document writing UI.

## Keep the document canvas borderless
The focused document editor separates its letter-sized canvas from the workspace with surface color and shadow only. Do not add a visible perimeter border in light or dark mode; preserve its square corners, dimensions, margins, and writing padding.

## Keep document controls in the file header
The focused rich-document editor keeps formatting controls and the local theme toggle in one compact header group immediately before Delete. Autosave and Command/Ctrl-S stay silent: do not show Saved, Saving, or Unsaved state chrome. Show only actionable save errors or conflicts below the document. Do not add a second full-width editing toolbar row below the file header.

## Truncate canvas inspector titles
The open canvas inspector topbar ellipsizes the title so its actions stay fully visible.

## Call form destinations spaces
In form response routing, call a destination container a Space/space in user-facing copy. Database remains the internal schema/API term. Do not expose “Database record,” “Another Database,” or “Destination Database” in this flow; agents should translate destination Databases to spaces when speaking to users.

## Configure destinations while creating forms
New Form Settings must show Send responses to. Draft Email, Space, and Document destinations save as part of Create Form; do not hide response routing until the form already has an id.

## Animate form Settings into the layout
Opening the form builder Settings tab expands a 420px right grid column over 220ms and pushes the form canvas left in sync. Do not overlay the Settings rail or snap the canvas to its final position.

---
paths:
  - 'desktop/src/{AppSettingsModal.jsx,PermissionsSettings.jsx,shortcutSearch.js}'
---

# Settings pages

## Settings is a shell view
Settings is not a modal. Its nav replaces the sidebar on layer 1 and the selected page fills the workspace on layer 0. The nav has no Settings heading. Pages sit in four groups, Agent, Models, Tools and App; `sectionGroups` in `AppSettingsModal.jsx` is the list. Settings opens on Agent.

## Keyboard Shortcuts is a searchable catalog of keycap cards
Groups are ordered by use (Workspace, File, Composer, Code, Annotation, Document), each a `--surface-2` card under the shared Settings group heading (`SettingsGroupHeading`), flowing in two CSS columns (one when narrow). Keys are separate keycaps; alternates render as "or". Key ids (`mod`, `shift`, `enter`) resolve per platform, so show Ctrl on Windows and Linux instead of a note about it. Search filters by title, detail, group, or spoken key name through `src/shortcutSearch.js`. Only list shortcuts that exist in `app-menu.mjs` or the app's key handlers.

/**
 * Outpost application menu.
 *
 * Pure template builders shared by the Electron main process. Kept free of
 * Electron imports so the structure, shortcuts, and recent-folder handling
 * stay unit-testable without a running app.
 */
import { APP_NAME } from "../src/appIdentity.js";

export const MENU_ACTIONS = {
  NEW_CHAT: "new-chat",
  NEW_PROJECT: "new-project",
  NEW_TODO: "new-todo",
  OPEN_FOLDER: "open-folder",
  OPEN_FOLDER_PATH: "open-folder-path",
  EXPORT_CHAT: "export-chat",
  ARCHIVE_THREAD: "archive-thread",
  CLOSE: "close",
  ZOOM_IN: "zoom-in",
  ZOOM_OUT: "zoom-out",
  ZOOM_RESET: "zoom-reset",
  CHECK_FOR_UPDATES: "check-for-updates",
};

export const MAX_RECENT_FOLDERS = 10;

export function normalizeRecentFolders(value) {
  const seen = new Set();
  const folders = [];
  for (const entry of Array.isArray(value) ? value : []) {
    const folder = String(entry || "").trim();
    if (!folder || seen.has(folder)) continue;
    seen.add(folder);
    folders.push(folder);
    if (folders.length >= MAX_RECENT_FOLDERS) break;
  }
  return folders;
}

export function pushRecentFolder(list, folder) {
  const current = normalizeRecentFolders(list);
  const next = String(folder || "").trim();
  if (!next) return current;
  return normalizeRecentFolders([next, ...current]);
}

function recentSubmenu(recentFolders, onAction) {
  const folders = normalizeRecentFolders(recentFolders);
  if (!folders.length) {
    return [{ label: "No recent folders", enabled: false }];
  }
  return folders.map((folder) => ({
    label: folder,
    click: () => onAction(MENU_ACTIONS.OPEN_FOLDER_PATH, { path: folder }),
  }));
}

/**
 * The File submenu. Creation items send an action to the renderer, which owns
 * the dialogs and workspace state; window items use standard roles.
 */
export function buildFileMenu({ onAction, recentFolders = [] } = {}) {
  const send = typeof onAction === "function" ? onAction : () => {};
  return {
    label: "File",
    submenu: [
      {
        label: "New Chat",
        accelerator: "CmdOrCtrl+N",
        click: () => send(MENU_ACTIONS.NEW_CHAT),
      },
      {
        label: "New Project...",
        accelerator: "CmdOrCtrl+Shift+N",
        click: () => send(MENU_ACTIONS.NEW_PROJECT),
      },
      {
        label: "New To-do",
        accelerator: "CmdOrCtrl+Shift+T",
        click: () => send(MENU_ACTIONS.NEW_TODO),
      },
      { type: "separator" },
      {
        label: "Open Folder...",
        accelerator: "CmdOrCtrl+O",
        click: () => send(MENU_ACTIONS.OPEN_FOLDER),
      },
      {
        label: "Open Recent",
        submenu: recentSubmenu(recentFolders, send),
      },
      { type: "separator" },
      {
        label: "Export Chat as Markdown...",
        accelerator: "CmdOrCtrl+Shift+S",
        click: () => send(MENU_ACTIONS.EXPORT_CHAT),
      },
      {
        label: "Archive Thread",
        accelerator: "CmdOrCtrl+Shift+A",
        click: () => send(MENU_ACTIONS.ARCHIVE_THREAD),
      },
      { type: "separator" },
      // Not the close role: with an inline browser page focused, Cmd+W closes that tab instead of the window.
      { label: "Close", accelerator: "CmdOrCtrl+W", click: () => send(MENU_ACTIONS.CLOSE) },
    ],
  };
}

/**
 * Full application template. Setting a custom menu replaces Electron's
 * default, so Edit (copy/paste in inputs), View (zoom), and Window get
 * standard roles to keep the app feeling native.
 */
export function buildAppMenuTemplate({
  platform = process.platform,
  appName = APP_NAME,
  onAction,
  recentFolders = [],
  dev = false,
} = {}) {
  const isMac = platform === "darwin";
  const send = typeof onAction === "function" ? onAction : () => {};
  const template = [
    ...(isMac
      ? [
        {
          label: appName,
          submenu: [
            { role: "about", label: `About ${appName}` },
            { label: "Check for Updates...", click: () => send(MENU_ACTIONS.CHECK_FOR_UPDATES) },
            { type: "separator" },
            { role: "services" },
            { type: "separator" },
            { role: "hide", label: `Hide ${appName}` },
            { role: "hideOthers" },
            { role: "unhide" },
            { type: "separator" },
            { role: "quit", label: `Quit ${appName}` },
          ],
        },
      ]
      : []),
    buildFileMenu({ onAction, recentFolders }),
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      // Not the zoom roles: with an inline browser page focused, zoom changes only that page.
      submenu: [
        { label: "Actual Size", accelerator: "CmdOrCtrl+0", click: () => send(MENU_ACTIONS.ZOOM_RESET) },
        { label: "Zoom In", accelerator: "CmdOrCtrl+Plus", click: () => send(MENU_ACTIONS.ZOOM_IN) },
        { label: "Zoom In", accelerator: "CmdOrCtrl+=", visible: false, acceleratorWorksWhenHidden: true, click: () => send(MENU_ACTIONS.ZOOM_IN) },
        { label: "Zoom Out", accelerator: "CmdOrCtrl+-", click: () => send(MENU_ACTIONS.ZOOM_OUT) },
        { type: "separator" },
        { role: "togglefullscreen" },
        ...(dev ? [{ type: "separator" }, { role: "toggleDevTools" }] : []),
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        // File > Close already holds Cmd+W everywhere.
        ...(isMac ? [{ role: "front" }] : []),
      ],
    },
  ];
  return template;
}

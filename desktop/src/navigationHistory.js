/**
 * Back/forward history for the window title bar. A location is the part of
 * App state that decides what the workspace shows: mode, chat, workspace view,
 * Routines, and Settings. Panels, menus, and scroll position are not history.
 */

export const NAVIGATION_HISTORY_LIMIT = 50;

export function emptyNavigationHistory() {
  return { entries: [], index: -1 };
}

/**
 * @param {{ appMode?: string, selectedId?: string|null, workspaceView?: { kind?: string, providerId?: string, projectId?: string, databaseId?: string, recordId?: string, spaceId?: string }, routinesOpen?: boolean, appSettingsOpen?: boolean, appSettingsSection?: string }} state
 */
export function navigationLocation({ appMode = "work", selectedId = null, workspaceView = {}, routinesOpen = false, appSettingsOpen = false, appSettingsSection = "" } = {}) {
  const mode = appMode === "code" ? "code" : "work";
  const chatId = selectedId || "";
  if (appSettingsOpen) {
    return { kind: "settings", appMode: mode, selectedId: chatId, section: appSettingsSection || "" };
  }
  if (routinesOpen) {
    return { kind: "routines", appMode: mode, selectedId: chatId };
  }
  const view = workspaceView || {};
  if (view.kind && view.kind !== "agent") {
    return {
      kind: view.kind,
      appMode: mode,
      selectedId: chatId,
      providerId: view.providerId || "",
      projectId: view.projectId || "",
      databaseId: view.databaseId || "",
      recordId: view.recordId || "",
      spaceId: view.spaceId || "",
    };
  }
  return { kind: "chat", appMode: mode, selectedId: chatId };
}

/** Two locations are the same history entry when they show the same page. */
export function navigationKey(location) {
  if (!location) {
    return "";
  }
  const { kind, appMode, selectedId, section = "", providerId = "", projectId = "", databaseId = "", recordId = "", spaceId = "" } = location;
  if (kind === "settings") {
    return `settings|${section}`;
  }
  if (kind === "routines") {
    return `routines|${appMode}`;
  }
  if (kind === "chat") {
    return `chat|${appMode}|${selectedId}`;
  }
  return [kind, appMode, providerId, projectId, databaseId, recordId, spaceId].join("|");
}

/** Visiting a new page drops any forward entries, like a browser. */
export function recordNavigation(history, location, limit = NAVIGATION_HISTORY_LIMIT) {
  const current = history.entries[history.index];
  if (current && navigationKey(current) === navigationKey(location)) {
    if (current.selectedId === location.selectedId) {
      return history;
    }
    const entries = history.entries.slice();
    entries[history.index] = location;
    return { entries, index: history.index };
  }
  const entries = [...history.entries.slice(0, history.index + 1), location].slice(-limit);
  return { entries, index: entries.length - 1 };
}

/**
 * Moves back (-1) or forward (+1), skipping entries that no longer resolve,
 * such as a deleted chat. Returns null when there is nowhere to go.
 *
 * @param {{ entries: Array<object>, index: number }} history
 * @param {number} delta
 * @param {(location: object) => boolean} [isAvailable]
 */
export function stepNavigation(history, delta, isAvailable = () => true) {
  const direction = delta < 0 ? -1 : 1;
  for (let index = history.index + direction; index >= 0 && index < history.entries.length; index += direction) {
    if (isAvailable(history.entries[index])) {
      return { history: { entries: history.entries, index }, location: history.entries[index] };
    }
  }
  return null;
}

export function canStepNavigation(history, delta, isAvailable) {
  return stepNavigation(history, delta, isAvailable) !== null;
}

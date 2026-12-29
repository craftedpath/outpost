import { browserTabSections, groupBrowserTabs, normalizeBrowserGroups, visibleBrowserGroups } from "./browserTabGroups.js";
import { LIVE_THREAD_ID } from "./chatArchive.js";

export const CODE_PANE_TABS = ["browser", "terminal", "files", "changes", "canvas", "launcher", "space"];
const CODE_PANE_TAB_SET = new Set(CODE_PANE_TABS);
const LIVE_SESSION_TABS = ["browser", "terminal"];
/**
 * Kinds the pane can open again. Browser and Terminal are each a live
 * session; a Files tab is its own editor on the codebase tree. A launcher is
 * an empty tab that turns into the tool picked from it, and a space tab shows
 * one of a Project's databases. Changes and Canvases only make sense once.
 */
export const MULTI_CODE_PANE_TABS = ["browser", "terminal", "files", "launcher", "space"];
/** Kinds the + menu offers directly; launcher and space tabs open from their own controls. */
export const ADDABLE_CODE_PANE_TABS = ["browser", "terminal", "files"];
/** Kinds every chat's pane can host. Agent chats have no folder, so no Terminal, Files, or Changes. */
const ANY_CHAT_PANE_TABS = ["browser", "launcher", "space"];

/**
 * A tab id is its kind (`browser`) for the first of that kind and
 * `kind:n` (`browser:2`) for every further one. Changes and Canvases only
 * ever use the bare kind.
 */
export function codePaneTabKind(tab) {
  const value = String(tab || "");
  const index = value.indexOf(":");
  return index === -1 ? value : value.slice(0, index);
}

export function isCodePaneTab(tab) {
  const kind = codePaneTabKind(tab);
  if (!CODE_PANE_TAB_SET.has(kind)) return false;
  return tab === kind || (MULTI_CODE_PANE_TABS.includes(kind) && /^[a-z]+:[a-zA-Z0-9_-]+$/.test(tab));
}

/**
 * Whether a chat's pane hosts this tab. Work chats only host Browser tabs;
 * their Canvases open in the regular canvas inspector.
 */
export function paneHostsTab(tab, { codebase = false } = {}) {
  return isCodePaneTab(tab) && (codebase || ANY_CHAT_PANE_TABS.includes(codePaneTabKind(tab)));
}

/** Tabs keep the order they were opened in; this only drops junk and repeats. */
export function normalizeCodePaneTabs(tabs = []) {
  return [...new Set((Array.isArray(tabs) ? tabs : []).filter(isCodePaneTab))];
}

export function codePaneTabsOfKind(tabs, kind) {
  return normalizeCodePaneTabs(tabs).filter((tab) => codePaneTabKind(tab) === kind);
}

export function newCodePaneTabId(tabs, kind) {
  if (!CODE_PANE_TAB_SET.has(kind)) return "";
  const taken = new Set(normalizeCodePaneTabs(tabs));
  if (!taken.has(kind) || !MULTI_CODE_PANE_TABS.includes(kind)) return kind;
  let index = 2;
  while (taken.has(`${kind}:${index}`)) index += 1;
  return `${kind}:${index}`;
}

/** The tab a kind-level opener (header menu, shortcut, link) should land on. */
export function codePaneTabForKind(tabs, kind, current = "") {
  const matches = codePaneTabsOfKind(tabs, kind);
  if (matches.includes(current)) return current;
  return matches[0] || newCodePaneTabId(tabs, kind);
}

export function openCodePaneTab(tabs, tab) {
  if (!isCodePaneTab(tab)) return normalizeCodePaneTabs(tabs);
  return normalizeCodePaneTabs([...(Array.isArray(tabs) ? tabs : []), tab]);
}

export function closeCodePaneTab(tabs, tab) {
  return normalizeCodePaneTabs(tabs).filter((item) => item !== tab);
}

/** A launcher turns into the tool picked from it, in the same slot of the strip. */
export function replaceCodePaneTab(tabs, from, to) {
  const open = normalizeCodePaneTabs(tabs);
  if (!isCodePaneTab(to)) return open;
  if (open.includes(to)) return open.filter((item) => item !== from);
  const index = open.indexOf(from);
  if (index === -1) return normalizeCodePaneTabs([...open, to]);
  const next = open.slice();
  next.splice(index, 1, to);
  return normalizeCodePaneTabs(next);
}

/** The open space tab already showing this Project database, if any. */
export function codePaneSpaceTab(pane, target = {}) {
  const spaces = normalizeCodePane(pane).spaces;
  return Object.entries(spaces).find(([, space]) => (
    space.providerId === target.providerId && space.projectId === target.projectId && space.spaceId === (target.spaceId || "")
  ))?.[0] || "";
}

// Tab strip geometry, mirrored in styles.css: a full tab never shrinks below
// TAB_MIN_WIDTH; once that many no longer fit, the strip goes compact.
const TAB_MIN_WIDTH = 64;
const TAB_GAP = 4;
const ADD_BUTTON_WIDTH = 28;

/** True once the open tabs can no longer all keep their minimum width. */
export function codePaneTabsAreCompact(count, stripWidth, hasAdd = true) {
  if (count < 2 || !(stripWidth > 0)) return false;
  const available = stripWidth - (hasAdd ? ADD_BUTTON_WIDTH + TAB_GAP : 0);
  return count * TAB_MIN_WIDTH + (count - 1) * TAB_GAP > available;
}

/** Drag-to-reorder: move one open tab to a new position in the strip. */
export function moveCodePaneTab(tabs, tab, toIndex) {
  const open = normalizeCodePaneTabs(tabs);
  const from = open.indexOf(tab);
  if (from === -1) return open;
  const index = Math.min(Math.max(Math.trunc(Number(toIndex)) || 0, 0), open.length - 1);
  if (index === from) return open;
  const next = open.filter((item) => item !== tab);
  next.splice(index, 0, tab);
  return next;
}

/**
 * Where a dragged tab lands: it takes the slot of the furthest neighbour
 * whose midpoint its own centre has crossed.
 */
export function codePaneTabDropIndex(rects, from, dx) {
  const center = rects[from].left + rects[from].width / 2 + dx;
  let index = from;
  rects.forEach((rect, position) => {
    const middle = rect.left + rect.width / 2;
    if (position < from && center < middle) index = Math.min(index, position);
    if (position > from && center > middle) index = Math.max(index, position);
  });
  return index;
}

export function nextCodePaneTab(tabs, closed, current) {
  const open = normalizeCodePaneTabs(tabs);
  const remaining = open.filter((item) => item !== closed);
  if (current !== closed && remaining.includes(current)) return current;
  const index = open.indexOf(closed);
  return remaining[Math.min(Math.max(index, 0), remaining.length - 1)] || "";
}

/**
 * The tab to show after Outpost closes one of the tabs it opened. A tab the
 * person opened is never brought forward. Keep a surviving agent tab mounted
 * when its neighbor closes, especially a draft or a sign-in waiting for input.
 */
export function nextCodePaneTabAfterAgentClose(pane, closed, current, isAgentTab = () => false) {
  const normalized = normalizeCodePane(pane);
  if (current !== closed && normalized.tabs.includes(current)) return current;
  return normalized.tabs.find(tab => tab !== closed && isAgentTab(tab)) || "";
}

export function visibleCodePaneTabs(tabs, current) {
  if (tabs?.length) return normalizeCodePaneTabs(tabs);
  return isCodePaneTab(current) ? [current] : [];
}

export function liveCodePaneTabs(tabs, inspectorVisible) {
  return inspectorVisible ? normalizeCodePaneTabs(tabs) : [];
}

/**
 * Tab strip labels: a browser names its site, a Files tab its open file, a
 * Terminal started from a command preset names that preset, and repeated
 * kinds get a number.
 */
export function codePaneTabLabel(tab, tabs = [], urls = {}, paths = {}, terminalRuns = {}, spaces = {}, pages = {}) {
  const kind = codePaneTabKind(tab);
  if (kind === "launcher") return "New tab";
  if (kind === "space") return spaces?.[tab]?.title || "Database";
  if (kind === "files" && paths?.[tab]) return String(paths[tab]).split("/").filter(Boolean).at(-1) || "Files";
  if (kind === "terminal" && terminalRuns?.[tab]?.label) return terminalRuns[tab].label;
  if (kind === "changes") return "Changes";
  if (kind === "canvas") return "Canvases";
  if (kind === "browser") {
    if (urls?.[tab] && pages?.[tab]?.title) return pages[tab].title;
    try {
      const host = new URL(urls?.[tab] || "").hostname.replace(/^www\./, "");
      if (host) return host;
    } catch { /* A blank or partial address is still a new tab. */ }
    return "New tab";
  }
  const name = kind === "files" ? "Files" : "Terminal";
  const position = codePaneTabsOfKind(tabs, kind).indexOf(tab);
  return position > 0 ? `${name} ${position + 1}` : name;
}

/** Stored browser URLs overlaid with where each tab's page has navigated since. */
export function browserTabLocations(urls = {}, locations = {}, key = "") {
  const merged = { ...urls };
  for (const tab of Object.keys(urls)) {
    const location = locations[`${key}|${tab}`];
    if (location && urls[tab]) merged[tab] = location;
  }
  return merged;
}

export const CODE_SESSION_SCOPES = ["codebase", "thread"];
export const DEFAULT_CODE_SESSION_SCOPE = "codebase";
export const CODEBASE_PANE_THREAD_ID = "codebase";
export const CODE_SESSION_SCOPE_OPTIONS = [
  { value: "codebase", label: "Whole codebase", description: "Swap chats and the same Browser and Terminal stay open." },
  { value: "thread", label: "Each thread", description: "Every chat keeps its own Browser and Terminal." },
];

export function normalizeCodeSessionScope(value) {
  return value === "thread" ? "thread" : DEFAULT_CODE_SESSION_SCOPE;
}

export function codePaneScopeId(threadId = LIVE_THREAD_ID, scope = DEFAULT_CODE_SESSION_SCOPE) {
  return normalizeCodeSessionScope(scope) === "codebase"
    ? CODEBASE_PANE_THREAD_ID
    : (threadId || LIVE_THREAD_ID);
}

export function codePaneThreadKey(codebaseId, threadId = LIVE_THREAD_ID, scope = DEFAULT_CODE_SESSION_SCOPE) {
  return `${codebaseId}:${codePaneScopeId(threadId, scope)}`;
}

export function codebaseIdFromPaneKey(key) {
  const value = String(key || "");
  const index = value.indexOf(":");
  return index === -1 ? value : value.slice(0, index);
}

export function threadIdFromPaneKey(key) {
  const value = String(key || "");
  const index = value.indexOf(":");
  return index === -1 ? "" : value.slice(index + 1);
}

export function emptyCodePane() {
  return { tabs: [], inspectorOpen: false, activeTab: "", browserUrl: "", browserUrls: {}, filePaths: {}, terminalRuns: {}, spaces: {}, canvasId: "", sessionId: "" };
}

/**
 * Thread-scoped keys follow the chat (`codebase:live` ↔ `codebase:thread-…`)
 * as threads park and reopen. Codebase-scoped keys stay on `codebase:codebase`
 * so Browser and Terminal survive thread swaps. The session id does not remap:
 * it names the mounted Browser and Terminal so a key change never restarts them.
 */
export function createCodePaneSessionId(now = Date.now()) {
  return `pane-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * `browserUrls` holds one address per browser tab. `browserUrl` mirrors the
 * first browser tab so a closed Browser still reopens on its last page.
 */
function normalizeBrowserUrls(pane, tabs) {
  const source = pane.browserUrls && typeof pane.browserUrls === "object" ? pane.browserUrls : {};
  const urls = {};
  for (const tab of tabs) {
    if (codePaneTabKind(tab) === "browser" && typeof source[tab] === "string") urls[tab] = source[tab];
  }
  const primary = typeof source.browser === "string" ? source.browser : (typeof pane.browserUrl === "string" ? pane.browserUrl : "");
  if (primary) urls.browser = primary;
  return urls;
}

/** The file each open Files tab is showing, for its label. */
function normalizeFilePaths(pane, tabs) {
  const source = pane.filePaths && typeof pane.filePaths === "object" ? pane.filePaths : {};
  return Object.fromEntries(tabs
    .filter((tab) => codePaneTabKind(tab) === "files" && typeof source[tab] === "string" && source[tab])
    .map((tab) => [tab, source[tab]]));
}

/**
 * A Terminal tab started from a command preset: its label, and the command
 * it still has to type (`pending`) until the PTY has taken it.
 */
function normalizeTerminalRuns(pane, tabs) {
  const source = pane.terminalRuns && typeof pane.terminalRuns === "object" ? pane.terminalRuns : {};
  return Object.fromEntries(tabs
    .filter((tab) => codePaneTabKind(tab) === "terminal" && source[tab] && typeof source[tab].command === "string")
    .map((tab) => [tab, {
      presetId: String(source[tab].presetId || ""),
      label: String(source[tab].label || ""),
      command: source[tab].command,
      pending: Boolean(source[tab].pending),
    }]));
}

/** The Project database each open space tab shows. An empty `spaceId` is the Project's overview. */
function normalizeSpaces(pane, tabs) {
  const source = pane.spaces && typeof pane.spaces === "object" ? pane.spaces : {};
  return Object.fromEntries(tabs
    .filter((tab) => codePaneTabKind(tab) === "space" && source[tab] && source[tab].providerId && source[tab].projectId)
    .map((tab) => [tab, {
      providerId: String(source[tab].providerId),
      projectId: String(source[tab].projectId),
      spaceId: String(source[tab].spaceId || ""),
      title: String(source[tab].title || ""),
      icon: String(source[tab].icon || ""),
    }]));
}

/** The open Terminal tab a preset already runs in, if any. */
export function codePaneTerminalForPreset(pane, presetId) {
  if (!presetId) return "";
  const normalized = normalizeCodePane(pane);
  return Object.entries(normalized.terminalRuns).find(([, run]) => run.presetId === presetId)?.[0] || "";
}

export function normalizeCodePane(pane) {
  const empty = emptyCodePane();
  if (!pane || typeof pane !== "object") return empty;
  const tabs = normalizeCodePaneTabs(pane.tabs);
  const activeTab = isCodePaneTab(pane.activeTab) ? pane.activeTab : (tabs[0] || "");
  const browserUrls = normalizeBrowserUrls(pane, tabs);
  const browserGroups = normalizeBrowserGroups(pane.browserGroups, tabs);
  return {
    // Keep next/close order in sync even when a later agent open joins an earlier group.
    tabs: browserGroups.length ? browserTabSections(tabs, browserGroups).flatMap(section => section.tabs) : tabs,
    inspectorOpen: Boolean(pane.inspectorOpen) && tabs.length > 0,
    activeTab,
    browserUrl: browserUrls.browser || "",
    browserUrls,
    ...(browserGroups.length ? { browserGroups } : {}),
    filePaths: normalizeFilePaths(pane, tabs),
    terminalRuns: normalizeTerminalRuns(pane, tabs),
    spaces: normalizeSpaces(pane, tabs),
    canvasId: typeof pane.canvasId === "string" ? pane.canvasId : "",
    sessionId: typeof pane.sessionId === "string" ? pane.sessionId : "",
  };
}

export function codePaneBrowserUrl(pane, tab = "browser") {
  return normalizeCodePane(pane).browserUrls[tab] || "";
}

/** Patch for `patchCodePane` that points one browser tab at an address. */
export function codePaneBrowserUrlPatch(pane, tab, url) {
  const browserUrls = { ...(pane?.browserUrls || {}), [tab]: typeof url === "string" ? url : "" };
  return tab === "browser" ? { browserUrls, browserUrl: browserUrls.browser } : { browserUrls };
}

/**
 * The pane an agent run's browser opens in. A run's browser scope is its pane
 * session id, or its codebase or Work agent id before that pane has one.
 * Anything else returns "" and the agent falls back to the Outpost browser window.
 */
export function codePaneKeyForBrowserScope(panes, scope, { ownerIds = [], liveKey = () => "" } = {}) {
  if (!scope) return "";
  for (const [key, pane] of Object.entries(panes || {})) {
    if (normalizeCodePane(pane).sessionId === scope) return key;
  }
  return ownerIds.includes(scope) ? liveKey(scope) : "";
}

/** Show a preview without rewriting the guest's src or resetting its scroll position. */
export function previewSelection(pane, tab) {
  return {
    activeTab: tab,
    inspectorOpen: true,
    browserGroups: pane.browserGroups?.map(group => group.tabs.includes(tab) ? { ...group, collapsed: false } : group),
  };
}

/** Chat links follow the selection. Page links follow their own source tab. */
export function codePaneInlineLink(pane, url, { opener, background = false, locations } = {}) {
  const current = normalizeCodePane(pane);
  const { tabs, activeTab, browserGroups } = current;
  if (!opener && !background && /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+(?:\/|$)/i.test(url)) {
    const live = locations || current.browserUrls;
    const existing = [activeTab, ...tabs].find(tab => live[tab] === url);
    if (existing) return { tab: existing, patch: previewSelection(current, existing) };
  }
  const source = opener || activeTab;
  const index = tabs.indexOf(source);
  const group = visibleBrowserGroups(browserGroups).find(item => item.tabs.includes(source));
  const blank = !opener && codePaneTabKind(activeTab) === "browser" && !current.browserUrls[activeTab]
    && !browserGroups?.some(item => item.tabs.includes(activeTab));
  const tab = blank ? activeTab : newCodePaneTabId(tabs, "browser");
  if (!blank) {
    if (index < 0) tabs.push(tab);
    else if (codePaneTabKind(source) === "launcher") tabs[index] = tab;
    else tabs.splice(index + 1, 0, tab);
  }
  return {
    tab,
    patch: {
      tabs, activeTab: background ? activeTab : tab, inspectorOpen: background ? current.inspectorOpen : true,
      ...(group ? { browserGroups: browserGroups.map(item => item === group
        ? { ...item, collapsed: background ? item.collapsed : false, tabs: tabs.filter(id => id === tab || item.tabs.includes(id)) }
        : item) } : {}),
      ...codePaneBrowserUrlPatch(current, tab, url),
    },
  };
}

/** A link without a group may reuse only a blank, ungrouped browser tab. */
export function codePaneAgentBrowserTab(pane, url, { background = false, group } = {}) {
  const normalized = normalizeCodePane(pane);
  const tab = !group && codePaneTabsOfKind(normalized.tabs, "browser").find((item) =>
    !normalized.browserUrls[item] && !(background && item === normalized.activeTab)
    && !normalized.browserGroups?.some((entry) => entry.tabs.includes(item)))
    || newCodePaneTabId(normalized.tabs, "browser");
  const tabs = openCodePaneTab(normalized.tabs, tab);
  return {
    tab,
    patch: {
      tabs,
      ...(group ? { browserGroups: groupBrowserTabs({ ...normalized, tabs }, [tab], group) } : {}),
      inspectorOpen: background ? normalized.inspectorOpen : true,
      activeTab: background ? normalized.activeTab || tab : tab,
      ...codePaneBrowserUrlPatch(normalized, tab, url),
    },
  };
}

export function getCodePane(panes, key) {
  if (!key) return emptyCodePane();
  return normalizeCodePane(panes?.[key]);
}

export function dropCodePane(panes, key) {
  if (!panes?.[key]) return panes || {};
  const { [key]: _dropped, ...rest } = panes;
  return rest;
}

/** Drop every pane owned by one codebase id or by any id in an array or Set. */
export function dropCodebasePanes(panes, codebaseIds) {
  const ids = typeof codebaseIds === "string" ? [codebaseIds] : [...(codebaseIds || [])];
  const prefixes = ids.filter(Boolean).map((id) => `${id}:`);
  if (!prefixes.length) return panes || {};
  return Object.fromEntries(Object.entries(panes || {}).filter(([key]) => !prefixes.some((prefix) => key.startsWith(prefix))));
}

export function dropCodePaneForThread(panes, codebaseId, threadId, scope = DEFAULT_CODE_SESSION_SCOPE) {
  if (normalizeCodeSessionScope(scope) === "codebase") return panes || {};
  return dropCodePane(panes, codePaneThreadKey(codebaseId, threadId, scope));
}

export function patchCodePane(panes, key, patch) {
  if (!key) return panes || {};
  const current = getCodePane(panes, key);
  const changes = (typeof patch === "function" ? patch(current) : patch) || {};
  const next = normalizeCodePane({
    ...current,
    ...changes,
    // A bare `browserUrl` patch addresses the first browser tab.
    ...(typeof changes.browserUrl === "string" && !changes.browserUrls
      ? { browserUrls: { ...current.browserUrls, browser: changes.browserUrl } }
      : null),
  });
  if (!next.tabs.length && !next.browserUrl) return dropCodePane(panes, key);
  if (!next.sessionId) next.sessionId = current.sessionId || createCodePaneSessionId();
  return { ...(panes || {}), [key]: next };
}

export function remapCodePaneKey(panes, fromKey, toKey) {
  const current = panes || {};
  if (!fromKey || !toKey || fromKey === toKey || !current[fromKey]) return current;
  const { [fromKey]: pane, ...rest } = current;
  return { ...rest, [toKey]: pane };
}

export function remapCodePaneOnPark(panes, codebaseId, parkedId, scope = DEFAULT_CODE_SESSION_SCOPE) {
  if (normalizeCodeSessionScope(scope) === "codebase") return panes || {};
  const liveKey = codePaneThreadKey(codebaseId, LIVE_THREAD_ID, scope);
  if (!parkedId) return dropCodePane(panes, liveKey);
  return remapCodePaneKey(panes, liveKey, codePaneThreadKey(codebaseId, parkedId, scope));
}

export function remapCodePaneOnOpenParked(panes, codebaseId, parkedId, outgoingLiveId = "", scope = DEFAULT_CODE_SESSION_SCOPE) {
  if (normalizeCodeSessionScope(scope) === "codebase") return panes || {};
  let next = outgoingLiveId ? remapCodePaneOnPark(panes, codebaseId, outgoingLiveId, scope) : (panes || {});
  return remapCodePaneKey(next, codePaneThreadKey(codebaseId, parkedId, scope), codePaneThreadKey(codebaseId, LIVE_THREAD_ID, scope));
}

export function migrateCodePaneScope(panes, codebaseIds = [], fromScope, toScope) {
  const from = normalizeCodeSessionScope(fromScope);
  const to = normalizeCodeSessionScope(toScope);
  if (from === to) return panes || {};
  let next = panes || {};
  for (const codebaseId of codebaseIds) {
    const prefix = `${codebaseId}:`;
    if (to === "codebase") {
      const candidates = Object.entries(next).filter(([key]) => key.startsWith(prefix));
      const live = candidates.find(([key]) => threadIdFromPaneKey(key) === LIVE_THREAD_ID);
      const withSessions = candidates.find(([, pane]) => liveSessionTabs(normalizeCodePane(pane)).length);
      const preferred = (live && liveSessionTabs(normalizeCodePane(live[1])).length)
        ? live
        : (withSessions || live || candidates[0]);
      const source = preferred ? normalizeCodePane(preferred[1]) : emptyCodePane();
      next = Object.fromEntries(Object.entries(next).filter(([key]) => !key.startsWith(prefix)));
      if (source.tabs.length || source.browserUrl) {
        next = patchCodePane(next, codePaneThreadKey(codebaseId, LIVE_THREAD_ID, "codebase"), source);
      }
    } else {
      const sharedKey = codePaneThreadKey(codebaseId, LIVE_THREAD_ID, "codebase");
      const source = getCodePane(next, sharedKey);
      next = dropCodePane(next, sharedKey);
      if (source.tabs.length || source.browserUrl) {
        next = patchCodePane(next, codePaneThreadKey(codebaseId, LIVE_THREAD_ID, "thread"), source);
      }
    }
  }
  return next;
}

export function liveSessionTabs(pane) {
  const normalized = normalizeCodePane(pane);
  return liveCodePaneTabs(normalized.tabs, normalized.inspectorOpen)
    .filter((tab) => LIVE_SESSION_TABS.includes(codePaneTabKind(tab)));
}

function hasLiveKind(tabs, kind) {
  return tabs.some((tab) => codePaneTabKind(tab) === kind);
}

export function threadHasLiveBrowser(pane) {
  return hasLiveKind(liveSessionTabs(pane), "browser");
}

export function threadHasLiveTerminal(pane) {
  return hasLiveKind(liveSessionTabs(pane), "terminal");
}

export function codebaseLiveSessionTabs(panes, codebaseId, scope = DEFAULT_CODE_SESSION_SCOPE) {
  if (!codebaseId || normalizeCodeSessionScope(scope) !== "codebase") return [];
  return liveSessionTabs(getCodePane(panes, codePaneThreadKey(codebaseId, LIVE_THREAD_ID, scope)));
}

export function codebaseHasLiveBrowser(panes, codebaseId, scope = DEFAULT_CODE_SESSION_SCOPE) {
  return hasLiveKind(codebaseLiveSessionTabs(panes, codebaseId, scope), "browser");
}

export function codebaseHasLiveTerminal(panes, codebaseId, scope = DEFAULT_CODE_SESSION_SCOPE) {
  return hasLiveKind(codebaseLiveSessionTabs(panes, codebaseId, scope), "terminal");
}

export function withLivePaneFlags(threads = [], panes, codebaseId, scope = DEFAULT_CODE_SESSION_SCOPE) {
  return (Array.isArray(threads) ? threads : []).map((thread) => {
    if (!thread?.id) return thread;
    if (!codebaseId || normalizeCodeSessionScope(scope) !== "thread") {
      return { ...thread, liveBrowser: false, liveTerminal: false };
    }
    const pane = getCodePane(panes, codePaneThreadKey(codebaseId, thread.id, scope));
    return {
      ...thread,
      liveBrowser: threadHasLiveBrowser(pane),
      liveTerminal: threadHasLiveTerminal(pane),
    };
  });
}

/**
 * Keeps a just-closed pane's sessions mounted while the side panel animates
 * shut, so its page or terminal stays on screen instead of leaving an empty
 * panel to slide away. `closing.pane` is the pane as it was when it closed.
 * Once that pane reopens or is dropped, the live panes win.
 */
export function panesWithClosingPane(panes, closing) {
  const key = closing?.key;
  if (!key || !closing.pane || !panes?.[key]) return panes || {};
  const live = getCodePane(panes, key);
  if (live.inspectorOpen) return panes;
  // The live session id names the page and terminal, so reopening mid-close keeps them instead of remounting.
  return { ...panes, [key]: { ...closing.pane, sessionId: live.sessionId || closing.pane.sessionId, inspectorOpen: true } };
}

export function mountedCodePaneSessions(panes, browserRuns = {}, agentTabs = new Map()) {
  return Object.entries(panes || {}).flatMap(([key, pane]) => {
    const normalized = normalizeCodePane(pane);
    const sessionId = normalized.sessionId || key;
    // Closing the pane should not destroy a running browser or prevent it
    // from registering its next page. Other sessions still stop on close.
    const tabs = liveSessionTabs(normalized);
    if (!normalized.inspectorOpen && normalized.tabs.some((tab) => browserRuns[`${key}|${tab}`])) {
      for (const tab of codePaneTabsOfKind(normalized.tabs, "browser")) {
        const id = `${key}|${tab}`;
        if (browserRuns[id] || agentTabs.has(id)) tabs.push(tab);
      }
    }
    // Reordering tabs must not move a webview or terminal in the DOM and reload it.
    return tabs.sort().map((tab) => ({
      key,
      tab,
      kind: codePaneTabKind(tab),
      pane: normalized,
      sessionId,
      // The first tab of a kind keeps the bare pane session id so an open
      // Browser or PTY is not restarted; further tabs get their own.
      tabSessionId: tab === codePaneTabKind(tab) ? sessionId : `${sessionId}-${tab.replace(":", "-")}`,
      codebaseId: codebaseIdFromPaneKey(key),
      threadId: threadIdFromPaneKey(key),
    }));
  });
}

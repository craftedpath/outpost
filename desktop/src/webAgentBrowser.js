/**
 * The localhost web build has no Electron browser, so the dev server runs the
 * agent's tabs headless and streams them here: open, frame, pointer, activity,
 * focus, close and agent messages. One EventSource serves every listener.
 */
const EVENTS_URL = "/api/computer/browser-events";
const listeners = new Set();
let source = null;
// The last `agent` message, so panes that mount after it know which run is using their tab.
let agentTabs = {};

export function webAgentBrowserAvailable() {
  return typeof window !== "undefined" && !window.outpost && typeof EventSource !== "undefined";
}

export function subscribeWebAgentBrowser(listener) {
  if (!webAgentBrowserAvailable()) return () => {};
  listeners.add(listener);
  if (!source) {
    source = new EventSource(EVENTS_URL);
    source.onmessage = (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.type === "agent") agentTabs = message.tabs || {};
      for (const current of listeners) current(message);
    };
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && source) {
      source.close();
      source = null;
      agentTabs = {};
    }
  };
}

/** Calls back with the run id using one web agent tab, or "" once no run is using it. */
export function subscribeWebAgentUse(tabId, callback) {
  const stop = subscribeWebAgentBrowser((message) => {
    if (message.type === "agent") callback(message.tabs?.[tabId] || "");
  });
  callback(agentTabs[tabId] || "");
  return stop;
}

/** Pointer messages for one web agent tab, shaped like Electron's pointer events. */
export function subscribeWebAgentPointer(tabId, callback) {
  return subscribeWebAgentBrowser((message) => {
    if (message.type === "pointer" && message.tabId === tabId) callback(message);
  });
}

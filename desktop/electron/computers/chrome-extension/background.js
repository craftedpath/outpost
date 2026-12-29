const METHODS = new Set([
  "Runtime.evaluate",
  "Runtime.callFunctionOn",
  "Runtime.releaseObject",
  "Accessibility.getFullAXTree",
  "Network.enable",
  "Page.getFrameTree",
  "DOM.resolveNode",
  "DOM.setFileInputFiles",
  "Input.dispatchMouseEvent",
  "Input.dispatchKeyEvent",
  "Input.insertText",
  "Page.navigate",
  "Page.reload",
  "Page.getNavigationHistory",
  "Page.navigateToHistoryEntry",
  "Page.handleJavaScriptDialog",
  "Page.captureScreenshot",
]);
let running = false;
let wake = null;
let epoch = 0;
// The first poll after the worker starts asks Outpost to send its status again.
let freshPoll = true;

/** The pairing lasts across Chrome restarts; shared tabs end with the browser session. */
async function settings() {
  const [{ pairing }, { shared = [] }] = await Promise.all([
    chrome.storage.local.get("pairing"),
    chrome.storage.session.get("shared"),
  ]);
  return { pairing, shared };
}

function validPairing(value) {
  try {
    const pairing = typeof value === "string" ? JSON.parse(value) : value;
    const url = new URL(pairing.url);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || !/^[a-f0-9]{64}$/.test(pairing.token)) return null;
    return { url: url.origin, token: pairing.token };
  } catch {
    return null;
  }
}

/**
 * Outpost writes pairing.json into this unpacked extension's folder whenever its
 * bridge starts, so the extension pairs itself. A pasted code still works.
 */
async function autoPair() {
  try {
    const response = await fetch(chrome.runtime.getURL("pairing.json"), { cache: "no-store" });
    if (!response.ok) return null;
    const pairing = validPairing(await response.json());
    if (!pairing) return null;
    const { pairing: current } = await chrome.storage.local.get("pairing");
    if (current?.url !== pairing.url || current?.token !== pairing.token) {
      await chrome.storage.local.set({ pairing });
      await chrome.storage.session.set({ error: "" });
    }
    return pairing;
  } catch {
    return null;
  }
}

async function post(pairing, path, body, signal) {
  let response;
  try {
    response = await fetch(pairing.url + path, {
      method: "POST",
      headers: { Authorization: `Bearer ${pairing.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error.name !== "AbortError") void autoPair();
    throw error;
  }
  if (response.status === 401) void autoPair();
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error || `Outpost connection failed (${response.status})`);
  }
  return response.json();
}

async function sharedTabs(ids) {
  const tabs = [];
  for (const id of ids) {
    try {
      const tab = await chrome.tabs.get(id);
      tabs.push({ id, url: tab.url || tab.pendingUrl, title: tab.title });
    } catch {}
  }
  return tabs;
}

async function run() {
  if (running) return;
  running = true;
  try {
    while (true) {
      const { pairing, shared } = await settings();
      // Poll whenever paired: a panel chat can open tabs in Chrome, and the badge shows Outpost's status with the panel closed.
      if (!pairing) {
        await clearStatus();
        break;
      }
      wake = new AbortController();
      const currentEpoch = epoch;
      const commands = await post(pairing, "/poll", { tabs: await sharedTabs(shared), fresh: freshPoll }, wake.signal);
      freshPoll = false;
      for (const command of commands) {
        void (async () => {
          let result, error;
          try {
            const current = await settings();
            const global = command.method === "Orbit.open" || command.method === "Orbit.status";
            if (!global && (currentEpoch !== epoch || !current.shared.includes(command.tabId)))
              throw new Error("Tab is no longer shared");
            if (command.method === "Orbit.status") {
              await applyStatus(command.params);
              result = {};
            } else if (command.method === "Orbit.open") {
              result = await openTab(command.params?.url);
            } else if (command.method === "Orbit.focus") {
              const tab = await chrome.tabs.update(command.tabId, { active: true });
              await chrome.windows.update(tab.windowId, { focused: true });
              result = {};
            } else if (command.method === "Orbit.close") {
              await chrome.tabs.remove(command.tabId);
              result = {};
            } else {
              if (!METHODS.has(command.method)) throw new Error("Unsupported browser command");
              noteCommand(command.tabId, command.method, command.params);
              // Screenshots show the page as it is, without Outpost's overlay on top.
              const screenshot = command.method === "Page.captureScreenshot" && overlayShown.get(command.tabId);
              if (screenshot) await evaluateOverlay(command.tabId, "window.__outpostOverlay.hide(true)");
              try {
                result = await chrome.debugger.sendCommand({ tabId: command.tabId }, command.method, command.params);
              } finally {
                if (screenshot) await evaluateOverlay(command.tabId, "window.__outpostOverlay.hide(false)");
              }
            }
          } catch (e) {
            error = e.message;
          }
          await post(pairing, "/result", { id: command.id, result, error });
        })().catch(() => {});
      }
    }
  } catch (error) {
    if (error.name !== "AbortError") {
      await chrome.storage.session.set({ error: error.message });
      await clearStatus();
    }
  } finally {
    running = false;
    wake = null;
  }
}

async function unshare(tabId) {
  const { shared, pairing } = await settings();
  if (!shared.includes(tabId)) return;
  const remaining = shared.filter((id) => id !== tabId);
  await chrome.storage.session.set({ shared: remaining });
  if (overlayShown.get(tabId)) await evaluateOverlay(tabId, "window.__outpostOverlay.set('')");
  overlayShown.delete(tabId);
  actingUntil.delete(tabId);
  await ungroupTab(tabId);
  epoch++;
  wake?.abort();
  try {
    await chrome.debugger.detach({ tabId });
  } catch {}
  if (pairing) await post(pairing, "/tabs", { tabs: await sharedTabs(remaining) }).catch(() => {});
  setTimeout(run, 50);
}

async function share(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!/^https?:\/\//.test(tab.url || tab.pendingUrl || "")) throw new Error("Open a website before sharing this tab.");
  let { shared, pairing } = await settings();
  pairing ||= await autoPair();
  if (!pairing) throw new Error("Pair with Outpost first.");
  if (!shared.includes(tab.id)) {
    await chrome.debugger.attach({ tabId: tab.id }, "1.3");
    await chrome.debugger.sendCommand({ tabId: tab.id }, "Page.enable");
    await chrome.storage.session.set({ shared: [...shared, tab.id], error: "" });
  }
  await groupTab(tab.id);
  // The open poll was sent before this tab was shared, so tell Outpost now instead of when that poll ends.
  await post(pairing, "/tabs", { tabs: await sharedTabs((await settings()).shared) }).catch(() => {});
}

/* ---- How Outpost's work shows in Chrome: the toolbar badge, an "Outpost" tab group, and a page overlay. ---- */

let outpostStatus = { tabs: {}, working: 0, waiting: 0 };
// Tabs that just took a command from Outpost, so their overlay reads "acting" before the next status arrives.
const actingUntil = new Map();
// The overlay state each tab last showed, so it is only re-applied when it changes.
const overlayShown = new Map();
const ACTING_MS = 1500;

const GROUP_LOOK = {
  waiting: { title: "Outpost · Needs you", color: "yellow" },
  working: { title: "Outpost · Working", color: "blue" },
  idle: { title: "Outpost", color: "grey" },
};

function tabState(tabId) {
  const reported = outpostStatus.tabs?.[tabId] || "";
  if (reported === "waiting") return "waiting";
  if ((actingUntil.get(tabId) || 0) > Date.now()) return "acting";
  return reported;
}

async function updateBadge() {
  const { working = 0, waiting = 0 } = outpostStatus;
  const text = waiting ? String(waiting) : working ? String(working) : "";
  try {
    await chrome.action.setBadgeText({ text });
    if (!text) return;
    await chrome.action.setBadgeBackgroundColor({ color: waiting ? "#F0A63A" : "#3B3B3F" });
    await chrome.action.setBadgeTextColor?.({ color: waiting ? "#1C1300" : "#FFFFFF" });
    await chrome.action.setTitle({ title: waiting ? `Outpost: ${waiting} need${waiting === 1 ? "s" : ""} you` : `Outpost: ${working} working` });
  } catch {}
}

async function clearBadge() {
  try {
    await chrome.action.setBadgeText({ text: "" });
    await chrome.action.setTitle({ title: "Open Outpost" });
  } catch {}
}

/** The Outpost group in a window, if it still exists. */
async function outpostGroup(windowId) {
  const { groups = {} } = await chrome.storage.session.get("groups");
  const id = groups[windowId];
  if (id == null) return null;
  try {
    const group = await chrome.tabGroups.get(id);
    return group.windowId === windowId ? group : null;
  } catch {
    return null;
  }
}

async function rememberGroup(windowId, groupId) {
  const { groups = {} } = await chrome.storage.session.get("groups");
  await chrome.storage.session.set({ groups: { ...groups, [windowId]: groupId } });
}

/** Puts a shared tab in its window's Outpost group. A tab already in one of the user's own groups stays there. */
async function groupTab(tabId) {
  if (!chrome.tabGroups) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    const group = await outpostGroup(tab.windowId);
    if (tab.pinned || (tab.groupId !== -1 && tab.groupId !== group?.id)) return;
    if (group && tab.groupId === group.id) return;
    const groupId = await chrome.tabs.group(group ? { tabIds: [tabId], groupId: group.id } : { tabIds: [tabId], createProperties: { windowId: tab.windowId } });
    if (!group) await rememberGroup(tab.windowId, groupId);
    await titleGroups();
  } catch {}
}

/** Takes a tab out of the Outpost group when Outpost stops using it. */
async function ungroupTab(tabId) {
  if (!chrome.tabGroups) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    const group = await outpostGroup(tab.windowId);
    if (group && tab.groupId === group.id) await chrome.tabs.ungroup(tabId);
  } catch {}
}

/** Each Outpost group's title and color follow the busiest tab in it. */
async function titleGroups() {
  if (!chrome.tabGroups) return;
  const { groups = {} } = await chrome.storage.session.get("groups");
  for (const [windowId, groupId] of Object.entries(groups)) {
    try {
      const tabs = await chrome.tabs.query({ groupId });
      const states = tabs.map((tab) => tabState(tab.id));
      const look = states.includes("waiting") ? GROUP_LOOK.waiting : states.some(Boolean) ? GROUP_LOOK.working : GROUP_LOOK.idle;
      const group = await chrome.tabGroups.get(groupId);
      if (group.title !== look.title || group.color !== look.color) await chrome.tabGroups.update(groupId, { title: look.title, color: look.color });
    } catch {
      delete groups[windowId];
      await chrome.storage.session.set({ groups });
    }
  }
}

/**
 * The page overlay, injected into a shared tab: an edge that glows while Outpost
 * works, a status pill, and the agent cursor where Outpost last clicked. It sits in
 * a shadow root, hidden from accessibility and from clicks, and Outpost hides it
 * while it takes a screenshot.
 */
function overlayScript(call) {
  return `(() => {
  if (!window.__outpostOverlay) {
    const host = document.createElement("outpost-agent-overlay");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:none;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = \`<style>
      .edge { position: fixed; inset: 0; border-radius: 0; box-shadow: inset 0 0 0 2px var(--tone), inset 0 0 22px var(--glow); opacity: .9; transition: box-shadow .25s ease; }
      :host([data-state="acting"]) .edge { animation: breathe 1.8s ease-in-out infinite; }
      :host([data-state="held"]) .edge { opacity: .45; }
      @keyframes breathe { 50% { opacity: .55; } }
      .pill { position: fixed; left: 50%; bottom: 14px; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 12px 0 10px; border-radius: 14px; color: #f4f4f5; background: rgba(24, 24, 27, .92); box-shadow: 0 0 0 1px rgba(255, 255, 255, .08), 0 8px 24px rgba(0, 0, 0, .35); font: 500 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; letter-spacing: 0; white-space: nowrap; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tone); }
      :host([data-state="acting"]) .dot { animation: breathe 1.2s ease-in-out infinite; }
      .cursor { position: fixed; left: 0; top: 0; width: 22px; height: 22px; opacity: 0; transition: transform .35s cubic-bezier(.2, .8, .2, 1), opacity .2s ease; }
      .cursor.is-on { opacity: 1; }
      .cursor path { fill: var(--tone); stroke: #fff; stroke-width: 1.4; stroke-linejoin: round; }
      @media (prefers-reduced-motion: reduce) { .edge, .dot { animation: none !important; } .cursor { transition: opacity .2s ease; } }
    </style>
    <div class="edge"></div>
    <svg class="cursor" viewBox="0 0 22 22"><path d="M4 2.5 17.5 11l-6 1.4L8.6 18.6Z"/></svg>
    <div class="pill"><span class="dot"></span><span class="label"></span></div>\`;
    const label = root.querySelector(".label");
    const cursor = root.querySelector(".cursor");
    const TONES = { acting: ["#6E9BFF", "rgba(110, 155, 255, .28)"], held: ["#8A8F98", "rgba(138, 143, 152, .18)"], waiting: ["#F0A63A", "rgba(240, 166, 58, .3)"] };
    const LABELS = { acting: "Outpost is working in this tab", held: "Outpost is using this tab", waiting: "Outpost is waiting for you" };
    let state = "";
    window.__outpostOverlay = {
      set(next) {
        state = next || "";
        if (!host.isConnected) document.documentElement.appendChild(host);
        host.style.display = state ? "block" : "none";
        if (!state) return;
        host.dataset.state = state;
        const [tone, glow] = TONES[state] || TONES.held;
        host.style.setProperty("--tone", tone);
        host.style.setProperty("--glow", glow);
        label.textContent = LABELS[state] || LABELS.held;
      },
      cursor(x, y) {
        cursor.style.transform = \`translate(\${Math.round(x) - 4}px, \${Math.round(y) - 2}px)\`;
        cursor.classList.add("is-on");
      },
      hide(hidden) {
        host.style.visibility = hidden ? "hidden" : "";
      },
    };
  }
  ${call};
})()`;
}

async function evaluateOverlay(tabId, call) {
  try {
    await chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", { expression: overlayScript(call), returnByValue: true });
  } catch {}
}

async function showOverlay(tabId, force = false) {
  const state = tabState(tabId);
  if (!force && (overlayShown.get(tabId) || "") === state) return;
  overlayShown.set(tabId, state);
  await evaluateOverlay(tabId, `window.__outpostOverlay.set(${JSON.stringify(state)})`);
}

async function refreshOverlays() {
  const { shared } = await settings();
  for (const tabId of shared) await showOverlay(tabId);
}

/** A command reached a shared tab: show Outpost acting there, and move its cursor to a click. */
function noteCommand(tabId, method, params) {
  const wasActing = tabState(tabId) === "acting";
  actingUntil.set(tabId, Date.now() + ACTING_MS);
  if (!wasActing) void showOverlay(tabId).then(titleGroups);
  if (method === "Input.dispatchMouseEvent" && params?.type === "mousePressed") {
    void evaluateOverlay(tabId, `window.__outpostOverlay.cursor(${Number(params.x) || 0}, ${Number(params.y) || 0})`);
  }
  setTimeout(() => void showOverlay(tabId).then(titleGroups), ACTING_MS + 50);
}

async function applyStatus(status = {}) {
  outpostStatus = { tabs: status.tabs || {}, working: status.working || 0, waiting: status.waiting || 0 };
  await updateBadge();
  await refreshOverlays();
  await titleGroups();
}

/** Outpost went away: no badge, and every overlay comes down. */
async function clearStatus() {
  outpostStatus = { tabs: {}, working: 0, waiting: 0 };
  actingUntil.clear();
  await clearBadge();
  await refreshOverlays();
  await titleGroups();
}

// A page that navigates loses its overlay; put it back once the new page loads.
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status !== "complete" || !overlayShown.get(tabId)) return;
  void showOverlay(tabId, true);
});

/** Waits until a tab finishes loading, or `ms` passes. */
function loaded(tabId, ms) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const listener = (id, change) => {
      if (id === tabId && change.status === "complete") done();
    };
    const timer = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") done();
    }).catch(done);
  });
}

/**
 * A chat in the side panel asked to open a page: it opens as a background tab in
 * the panel's window (else the last focused one) and is shared with Outpost.
 */
async function openTab(url) {
  if (!/^https?:\/\//.test(String(url || ""))) throw new Error("Outpost can only open websites in Chrome.");
  const [windowId] = [...panelPorts.keys()].slice(-1);
  const tab = await chrome.tabs.create({ url, active: false, ...(windowId == null ? {} : { windowId }) });
  await loaded(tab.id, 10000);
  await share(tab.id);
  const { shared } = await settings();
  return { tabId: tab.id, tabs: await sharedTabs(shared) };
}

/** Messages from the side panel. Exposed on self so tests can drive it from the worker. */
async function handle(message = {}) {
  if (message.type === "pair") {
    const pairing = validPairing(message.code);
    if (!pairing) throw new Error("Invalid Outpost pairing code");
    await chrome.storage.local.set({ pairing });
    await chrome.storage.session.set({ error: "" });
  } else if (message.type === "auto-pair") {
    const pairing = await autoPair();
    if (!pairing) throw new Error("Outpost has not paired this extension yet.");
  } else if (message.type === "share") await share(message.tabId);
  else if (message.type === "unshare") await unshare(message.tabId);
  else if (message.type === "disconnect") {
    const { shared, pairing } = await settings();
    if (pairing) await post(pairing, "/tabs", { tabs: [] }).catch(() => {});
    await chrome.storage.session.clear();
    await chrome.storage.local.remove("pairing");
    epoch++;
    wake?.abort();
    for (const id of shared) {
      try {
        await chrome.debugger.detach({ tabId: id });
      } catch {}
    }
  }
  void run();
  return { ok: true };
}
self.outpostHandle = handle;

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  handle(message).then(reply, (error) => reply({ error: error.message }));
  return true;
});
chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId) void unshare(source.tabId);
});
chrome.tabs.onRemoved.addListener((id) => void unshare(id));
chrome.alarms.create("orbit-reconnect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => void run());
// The toolbar button opens the side panel.
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

// Each open side panel holds a port named for its window, so the shortcut knows whether to open or close it.
const panelPorts = new Map();
chrome.runtime.onConnect.addListener((port) => {
  const match = /^sidepanel:(\d+)$/.exec(port.name);
  if (!match) return;
  const windowId = Number(match[1]);
  panelPorts.set(windowId, port);
  void run();
  port.onDisconnect.addListener(() => {
    if (panelPorts.get(windowId) === port) panelPorts.delete(windowId);
  });
});

// Cmd+Shift+O toggles the panel. open() must run inside the shortcut's user gesture, so nothing is awaited first.
chrome.commands?.onCommand.addListener((command, tab) => {
  if (command !== "toggle-panel") return;
  const windowId = tab?.windowId;
  if (windowId == null) return;
  const port = panelPorts.get(windowId);
  if (port) {
    if (chrome.sidePanel.close) chrome.sidePanel.close({ windowId }).catch(() => port.postMessage({ type: "close" }));
    else port.postMessage({ type: "close" });
    return;
  }
  chrome.sidePanel.open({ windowId }).catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => void autoPair());
chrome.runtime.onStartup.addListener(() => void autoPair());
void autoPair().then(() => run());

chrome.debugger.onEvent.addListener(async (source, method, params) => {
  if (!["Page.javascriptDialogOpening", "Page.javascriptDialogClosed", "Network.requestWillBeSent", "Network.loadingFinished", "Network.loadingFailed"].includes(method)) return;
  if (method.startsWith("Network.")) params = { requestId: params.requestId, type: params.type };
  const { pairing, shared } = await settings();
  if (pairing && shared.includes(source.tabId))
    await post(pairing, "/event", { tabId: source.tabId, method, params }).catch(() => {});
});

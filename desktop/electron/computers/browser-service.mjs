import { browserGroupName } from "../../src/browserTabGroups.js";
import { findTerminalHttpLinks } from "../../src/codeTerminalLinks.js";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { browserUrl } from "./browser-cdp.mjs";

/** Owns browser sessions independently of the agent runtime and UI mounting. */
export function createBrowserService({ enabled = () => true, createTab, onGroup, onPreview, onChange = () => {}, onAgentUse = () => {} } = {}) {
  const tabs = new Map();
  // Chat ownership enables reuse. Only a new Outpost page incurs cleanup for its opening turn.
  const agentOpened = new Map();
  const cleanup = new Map();
  const pendingOpens = new Set();
  const opening = new Map();
  // Only preview_server can attest to a local URL. A link alone never opens a page.
  const verified = new Map();
  const previewTabs = new Map();
  const taskGroups = new Map();
  function taskGroup(sandbox, label) {
    const name = browserGroupName(label);
    const id = JSON.stringify([sandbox, name.toLowerCase()]);
    // A person may rename a group while a script is still opening its pages.
    // Both the original task key and the visible name resolve to that group.
    for (const [tabId, task] of taskGroups) {
      if (agentOpened.get(tabId) !== sandbox) continue;
      if (task.id === id || (name && !task.automatic && task.name.toLowerCase() === name.toLowerCase())) return task;
    }
    return { id, name: name || "Research", automatic: !name };
  }
  // Tabs a run has touched, by tab id, so the UI can show the agent is using them until the run ends.
  const agentUse = new Map();
  // The tab each run acted on last, by run, for the acting and held states.
  const agentCurrent = new Map();
  const subscribers = new Set();
  let paused = false;
  let generation = 0;
  // Operations on different tabs run concurrently, so separate runs do not block each other.
  // A tab takes one operation at a time, and an external harness command takes the whole browser.
  let running = 0;
  const lockedTabs = new Set();
  let externalGuard = null;
  let externalRunning = false;
  // Opens a tab in the user's Chrome through the extension; set while the Chrome bridge runs.
  let chromeOpener = null;

  function list() {
    return {
      enabled: enabled(),
      paused,
      busy: running > 0 || externalRunning,
      tabs: [...tabs].map(([id, tab]) => ({ id, ...tab.metadata(), ...(agentOpened.has(id) ? { openedByAgent: true } : {}) })),
    };
  }
  function changed() {
    const state = list();
    onChange(state);
    for (const subscriber of subscribers) subscriber(state);
  }
  function register(tab, id = `outpost-${randomUUID()}`) {
    for (const [existingId, existing] of tabs) if (existing === tab) return existingId;
    if (tabs.has(id)) return id;
    tabs.set(id, tab);
    changed();
    return id;
  }
  function remove(id) {
    tabs.delete(id);
    previewTabs.delete(id);
    agentOpened.delete(id);
    cleanup.delete(id);
    taskGroups.delete(id);
    releaseAgentUse((tabId) => tabId === id);
    changed();
  }
  function agentTabs() {
    return Object.fromEntries(agentUse);
  }
  /** The tab each run touched last, so the UI can tell the page it is working in from pages it only holds. */
  function agentCurrentTabs() {
    return [...agentCurrent.values()].filter((id) => agentUse.has(id));
  }
  function claimAgentUse(id, turn) {
    if (!turn) return;
    // Never close a page under a second run, even if the first run touches it again.
    if (cleanup.has(id) && cleanup.get(id) !== turn) cleanup.delete(id);
    const claimed = agentUse.get(id) !== turn;
    const moved = agentCurrent.get(turn) !== id;
    if (claimed) agentUse.set(id, turn);
    if (moved) agentCurrent.set(turn, id);
    if (claimed || moved) onAgentUse(agentTabs());
  }
  function releaseAgentUse(matches) {
    let released = false;
    for (const [id, turn] of agentUse) {
      if (!matches(id, turn)) continue;
      agentUse.delete(id);
      released = true;
    }
    for (const [turn, id] of agentCurrent) if (!agentUse.has(id)) agentCurrent.delete(turn);
    if (released) onAgentUse(agentTabs());
  }
  function check(signal, expectedGeneration = generation) {
    signal?.throwIfAborted();
    if (!enabled()) throw new Error("Turn on Browser Use in Settings first.");
    if (paused || generation !== expectedGeneration)
      throw new Error("Browser control is paused. The user must resume it in Outpost.");
  }
  function tabFor(id) {
    const tab = tabs.get(id);
    if (!tab) throw new Error("This tab is no longer available. List tabs again.");
    return tab;
  }
  async function cleanTab(id, turn) {
    const tab = tabs.get(id);
    if (!tab || cleanup.get(id) !== turn) return;
    try {
      if (paused || lockedTabs.has(id) || externalRunning) return;
      if (tab.canAutoClose && !(await tab.canAutoClose())) return;
      // A takeover, another run, or a manual close can race the draft check.
      if (cleanup.get(id) !== turn || tabs.get(id) !== tab || paused || lockedTabs.has(id) || externalRunning) return;
      lockedTabs.add(id);
      try {
        await tab.close();
        if (tabs.get(id) === tab) remove(id);
      } finally {
        lockedTabs.delete(id);
      }
    } catch {
      // A failed check or close leaves the page available for manual review.
    } finally {
      if (cleanup.get(id) === turn) cleanup.delete(id);
    }
  }
  async function openPage(options, turn, sandbox) {
    const pending = { turn };
    if (turn) pendingOpens.add(pending);
    try {
      const tab = await createTab(options);
      const id = register(tab);
      if (options.group) taskGroups.set(id, options.group);
      if (turn) {
        agentOpened.set(id, sandbox || "");
        if (!pending.keep && !["chrome", "outpost-preview", "outpost-popup"].includes(tab.metadata().source))
          cleanup.set(id, turn);
        if (pending.ended) await cleanTab(id, turn);
        else if (!paused && !pending.keep) claimAgentUse(id, turn);
      }
      return { id, tab };
    } finally {
      pendingOpens.delete(pending);
    }
  }
  async function observe(tab, options, signal, expectedGeneration, user = false) {
    // Retry reads only. Never replay a click, submission, or upload.
    for (let attempt = 0; ; attempt++) {
      if (!user) check(signal, expectedGeneration);
      else signal?.throwIfAborted();
      try {
        return await tab.inspect(options);
      } catch (error) {
        if (
          attempt >= 3 ||
          !/changed during inspection|context.*destroyed|Cannot find context|navigat/i.test(error.message)
        )
          throw error;
        await delay(150, null, { signal });
      }
    }
  }
  async function execute(operation, input = {}, options = {}) {
    const { signal, user, sandbox } = options;
    if (operation !== "open" || user || !sandbox || !input.turn || input.userChrome === "prefer")
      return perform(operation, input, options);
    check(signal);
    const url = browserUrl(input.url);
    if (input.newTab === true || url === "about:blank") return perform(operation, input, options);

    // Concurrent calls in one run must not both create the page before it registers.
    const key = JSON.stringify([sandbox, input.turn, url]);
    const pending = opening.get(key);
    if (pending) {
      const started = generation;
      const { tabId } = await pending;
      check(signal, started);
      return perform("inspect", { ...input, tabId }, options);
    }
    const request = openOrResume(url, input, options);
    opening.set(key, request);
    try {
      return await request;
    } finally {
      opening.delete(key);
    }
  }
  async function openOrResume(url, input, options) {
    const { sandbox, signal } = options;
    const preview = verified.get(input.turn);
    const revising = preview?.sandbox === sandbox && preview.urls.has(url);
    let candidate;
    for (const [id, thread] of agentOpened) {
      if (thread !== sandbox || (agentUse.has(id) && agentUse.get(id) !== input.turn)) continue;
      const live = tabs.get(id)?.metadata().url;
      // A second open within a turn should see exactly the state the agent left.
      if (revising && !agentUse.has(id) && live && previewTabs.get(id) === live
        && new URL(live).origin === new URL(url).origin && !lockedTabs.has(id)) {
        candidate = { id, live };
        if (live === url) break;
      } else if (live === url) {
        return perform("inspect", { ...input, tabId: id }, options);
      }
    }
    if (candidate && !externalRunning) {
      const { id, live } = candidate;
      const tab = tabs.get(id);
      const started = generation;
      const safe = await tab.canAutoClose?.().catch(() => false);
      check(signal, started);
      if (verified.get(input.turn) !== preview) throw new Error("The preview turn has ended.");
      // A person may have taken over, navigated, or started a second run during the draft check.
      if (safe && previewTabs.get(id) === live && tab.metadata().url === live
        && !agentUse.has(id) && !lockedTabs.has(id) && !externalRunning) {
        const kind = live === url ? "reload" : "navigate";
        const result = await perform("act", { ...input, tabId: id, url, kind }, options);
        if (result.error) throw new Error(result.error);
        return result;
      }
    }
    return perform("open", input, options);
  }
  function presentPreview(turn, preview, reply) {
    // Follow the first shared preview, even if the agent checked other pages afterwards.
    for (const { text } of findTerminalHttpLinks(reply)) {
      if (!preview.urls.has(text)) continue;
      for (const [id, owner] of agentUse) {
        if (owner !== turn || agentOpened.get(id) !== preview.sandbox) continue;
        const page = tabs.get(id)?.metadata();
        if (page?.url !== text || !["outpost-inline", "outpost-web"].includes(page.source)) continue;
        // Explicit keeps and takeovers stay in the person's hands.
        if (cleanup.get(id) === turn || previewTabs.has(id)) previewTabs.set(id, text);
        cleanup.delete(id);
        onPreview?.(id, preview.sandbox);
        return;
      }
    }
  }
  async function perform(operation, input, { signal, user = false, sandbox } = {}) {
    const checkAccess = (expected = generation) => {
      if (user) signal?.throwIfAborted();
      else check(signal, expected);
    };
    checkAccess();
    if (operation === "tabs") {
      const state = list();
      if (user) return state;
      const visible = input.userChrome ? state.tabs : state.tabs.filter((tab) => tab.source !== "chrome");
      return { ...state, tabs: visible.map(tab => {
        if (!sandbox || agentOpened.get(tab.id) !== sandbox) return tab;
        const task = taskGroups.get(tab.id);
        return { ...tab, currentThread: true, ...(task && !task.automatic ? { group: task.name } : {}) };
      }) };
    }
    if (externalRunning)
      throw new Error("Another browser operation is running. Wait for it to finish before interacting.");
    if (operation === "keep_open") {
      const id = input.tabId;
      if (!input.turn || agentOpened.get(id) !== (sandbox || "") || agentUse.get(id) !== input.turn)
        throw new Error("Keep only an Outpost tab opened by this chat and in use by this run.");
      cleanup.delete(id);
      previewTabs.delete(id);
      return { tabId: id, kept: true };
    }
    if (operation === "group") {
      if (user || !sandbox || !input.turn || !onGroup || input.userChrome === "prefer")
        throw new Error("Grouping requires an Outpost browser chat.");
      const group = taskGroup(sandbox, input.group);
      const ids = [...new Set(Array.isArray(input.tabIds) ? input.tabIds : [])];
      if (!ids.length || !browserGroupName(input.group)) throw new Error("Provide a group name and at least one tab ID.");
      for (const id of ids) {
        if (agentOpened.get(id) !== sandbox || (agentUse.has(id) && agentUse.get(id) !== input.turn)
          || !["outpost-inline", "outpost-web"].includes(tabFor(id).metadata().source))
          throw new Error("Group only Outpost tabs opened by this chat and free of other runs.");
      }
      onGroup(ids, group);
      for (const id of ids) taskGroups.set(id, group);
      return { tabIds: ids, group: group.name };
    }
    const lockedTab = operation === "open" ? null : input.tabId;
    if (lockedTab != null && lockedTabs.has(lockedTab))
      throw new Error("Another operation is running in this tab. Wait for it to finish before interacting.");
    const expectedGeneration = generation;
    if (lockedTab != null) lockedTabs.add(lockedTab);
    running++;
    changed();
    try {
      if (operation === "open" && !user && input.userChrome === "prefer") {
        if (!chromeOpener) throw new Error("Outpost can't reach Chrome right now. Ask the user to reopen the Outpost side panel in Chrome.");
        const id = await chromeOpener(browserUrl(input.url), { signal });
        check(signal, expectedGeneration);
        if (input.turn) agentOpened.set(id, "");
        claimAgentUse(id, input.turn);
        return { tabId: id, ...(await observe(tabFor(id), input, signal, expectedGeneration, user)) };
      }
      if (operation === "open") {
        const group = !user && input.turn && sandbox ? taskGroup(sandbox, input.group) : undefined;
        const { tab, id } = await openPage({ url: browserUrl(input.url), scope: input.scope, user, group }, user ? null : input.turn, sandbox);
        return { tabId: id, ...(await observe(tab, input, signal, expectedGeneration, user)) };
      }
      const tab = tabFor(input.tabId);
      if (user && !["inspect", "logs", "query"].includes(operation)) {
        cleanup.delete(input.tabId);
        previewTabs.delete(input.tabId);
      }
      if (!user && !input.userChrome && tab.metadata().source === "chrome")
        throw new Error("This is the user's Chrome tab. Use Outpost's browser unless the user asks for Chrome.");
      if (!user && operation !== "close") claimAgentUse(input.tabId, input.turn);
      if (operation === "logs") return { tabId: input.tabId, ...(await tab.logs(input)) };
      if (operation === "focus") {
        await tab.focus();
        return { tabId: input.tabId, ...tab.metadata() };
      }
      if (operation === "close") {
        tab.discardRecording?.();
        await tab.close();
        remove(input.tabId);
        return list();
      }
      if (operation === "query") {
        tab.setGuard?.(() => checkAccess(expectedGeneration));
        return { tabId: input.tabId, value: await tab.query(input.target, input.property) };
      }
      if (operation === "inspect")
        return { tabId: input.tabId, ...(await observe(tab, input, signal, expectedGeneration, user)) };
      if (operation === "capture_proof") {
        if (typeof tab.captureProof !== "function") throw new Error("This tab cannot capture proof screenshots.");
        tab.setGuard?.(() => checkAccess(expectedGeneration));
        const selector = String(input.selector || "").trim();
        const text = String(input.text || "").trim();
        if (!selector && !text) throw new Error("Pass text visible in the part to capture, or a CSS selector.");
        const shot = await tab.captureProof({
          ...(selector ? { selector } : { text: text.slice(0, 300) }),
          ...(input.padding !== undefined ? { padding: input.padding } : {}),
        });
        return { tabId: input.tabId, ...shot };
      }
      if (operation === "record_proof") {
        if (typeof tab.startRecording !== "function") throw new Error("This tab cannot record proof clips.");
        tab.setGuard?.(() => checkAccess(expectedGeneration));
        if (input.action === "start") {
          const selector = String(input.selector || "").trim();
          const text = String(input.text || "").trim().slice(0, 300);
          return { tabId: input.tabId, ...(await tab.startRecording({ selector, text, owner: input.turn || "" })) };
        }
        if (input.action === "step") return { tabId: input.tabId, ...tab.markRecordingStep(input.label) };
        if (input.action === "stop") return { tabId: input.tabId, ...(await tab.stopRecording()) };
        if (input.action === "discard") return { tabId: input.tabId, discarded: tab.discardRecording() };
        throw new Error("Use action start, step, stop or discard.");
      }
      if (operation === "mobile") {
        const mobile = input.mobile !== false;
        tab.setGuard?.(() => checkAccess(expectedGeneration));
        await tab.setMobile(mobile);
        return { tabId: input.tabId, mobile, ...(await observe(tab, { screenshot: Boolean(input.screenshot) }, signal, expectedGeneration, user)) };
      }
      if (operation !== "act" && operation !== "batch") throw new Error("Unknown browser operation.");
      const actions = operation === "batch" ? input.actions : [input];
      if (!Array.isArray(actions) || !actions.length || actions.length > 12)
        throw new Error("Provide between 1 and 12 browser actions.");
      let latest = null;
      let lastUrl = tab.metadata().url;
      tab.setGuard?.(() => checkAccess(expectedGeneration));
      let completed = 0;
      try {
        for (const action of actions) {
          checkAccess(expectedGeneration);
          // Later batch steps must use semantic locators, not references/coordinates from an older page.
          if (completed && (action.target?.ref || action.x != null || action.kind === "drag"))
            throw new Error(
              "Later batch steps need role/name or selector targets. Inspect again for coordinates or element references.",
            );
          const next = completed
            ? { ...action, observationId: latest.observationId }
            : { ...action, observationId: action.observationId || input.observationId };
          await tab.act(next);
          completed++;
          checkAccess(expectedGeneration);
          await delay(100, null, { signal });
          // Indexed actions skip the follow-up read; the caller reads the page when it needs to.
          if (input.observe === false && actions.length === 1) {
            latest = null;
            break;
          }
          latest = await observe(
            tab,
            { screenshot: Boolean(input.screenshot) },
            signal,
            expectedGeneration,
            user,
          );
          if (latest.dialog) break;
          if (
            latest.url &&
            actions.length > completed &&
            ["click", "press"].includes(action.kind) &&
            latest.url !== lastUrl
          )
            break;
          lastUrl = latest.url;
        }
        return { tabId: input.tabId, completed, remaining: actions.length - completed, ...latest };
      } catch (error) {
        let fresh = null;
        if (!paused && !signal?.aborted && enabled()) {
          try {
            fresh = await observe(tab, {}, signal, expectedGeneration, user);
          } catch {
            /* The page may have closed or a dialog may be blocking. */
          }
        }
        return {
          tabId: input.tabId,
          error: error.message,
          completed,
          remaining: actions.length - completed,
          ...fresh,
        };
      }
    } finally {
      if (lockedTab != null) {
        tabs.get(lockedTab)?.setGuard?.(null);
        lockedTabs.delete(lockedTab);
      }
      running--;
      changed();
    }
  }
  return {
    list,
    checkExternalAccess() {
      if (!externalGuard) throw new Error("No active Outpost browser operation.");
      externalGuard();
    },
    async activateExternalTab(id) { await tabFor(id).activate?.(); },
    async runExternal(callback, { signal } = {}) {
      check(signal);
      if (running || externalRunning) throw new Error("Another browser operation is running.");
      const expectedGeneration = generation;
      externalRunning = true;
      externalGuard = () => check(signal, expectedGeneration);
      changed();
      try { return await callback(); }
      finally { externalGuard = null; externalRunning = false; changed(); }
    },
    register,
    remove,
    changed,
    execute,
    /** The Chrome bridge's tab opener, used by runs that started in Chrome's side panel; null clears it. */
    setChromeOpener(opener) {
      chromeOpener = typeof opener === "function" ? opener : null;
    },
    // Follow links that open new tabs outside the browser_open tool.
    openChild(opener, options) {
      return openPage(options, agentUse.get(opener), agentOpened.get(opener));
    },
    keepTab(id, turn, { interaction = false } = {}) {
      if (!id || (turn && agentUse.get(id) !== turn)) return false;
      cleanup.delete(id);
      // Clicking around a finished mockup is normal. Check its URL and drafts again on revision.
      if (!interaction || agentUse.has(id)) previewTabs.delete(id);
      return true;
    },
    verifyPreview(turn, sandbox, url) {
      if (!turn || !sandbox) return;
      if (!verified.has(turn)) verified.set(turn, { sandbox, urls: new Set() });
      verified.get(turn).urls.add(url);
    },
    async endTurn(turn, { waiting = false, takeover = false, reply = "" } = {}) {
      if (!turn) return;
      const preview = verified.get(turn);
      verified.delete(turn);
      if (preview && reply && !waiting && !takeover && !paused && enabled()) presentPreview(turn, preview, reply);
      // A clip the run never stopped would otherwise keep recording into memory.
      for (const tab of tabs.values()) tab.discardRecording?.(turn);
      for (const pending of pendingOpens) {
        if (pending.turn !== turn) continue;
        pending.ended = true;
        pending.keep ||= waiting || takeover;
      }
      const current = agentCurrent.get(turn);
      const closing = [];
      for (const [id, owner] of cleanup) {
        if (owner !== turn) continue;
        if (takeover || (waiting && id === current)) cleanup.delete(id);
        else closing.push(id);
      }
      await Promise.all(closing.map(id => cleanTab(id, turn)));
      releaseAgentUse((_, usedBy) => usedBy === turn);
    },
    subscribe(callback) {
      subscribers.add(callback);
      return () => subscribers.delete(callback);
    },
    // Only the trusted desktop host calls this, never the browser script API.
    editTaskGroup(id, label) {
      const name = browserGroupName(label);
      for (const [tabId, task] of taskGroups) {
        if (task.id !== id) continue;
        if (name) taskGroups.set(tabId, { id, name, automatic: false });
        else taskGroups.delete(tabId);
      }
    },
    groupFor: id => taskGroups.get(id),
    agentTabs,
    agentCurrentTabs,
    /** A run holds this tab, or an operation is running in it. */
    tabBusy: (id) => externalRunning || agentUse.has(id) || lockedTabs.has(id),
    pause() {
      paused = true;
      generation++;
      previewTabs.clear();
      verified.clear();
      cleanup.clear();
      for (const pending of pendingOpens) pending.keep = true;
      releaseAgentUse(() => true);
      for (const tab of tabs.values()) tab.invalidate?.();
      changed();
    },
    resume() {
      paused = false;
      changed();
    },
    async dispose() {
      generation++;
      paused = true;
      releaseAgentUse(() => true);
      for (const tab of tabs.values()) await tab.close().catch(() => {});
      tabs.clear();
      verified.clear();
      previewTabs.clear();
      agentOpened.clear();
      cleanup.clear();
      taskGroups.clear();
      changed();
    },
  };
}

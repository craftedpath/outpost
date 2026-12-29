import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createCdpTab } from "./browser-cdp.mjs";
import { createBrowserService } from "./browser-service.mjs";
import { pointerTravelMs } from "./browser-pointer.mjs";
import { browserScriptSource } from "./browser-script-source.mjs";

export const WEB_BROWSER_VIEWPORT = { width: 1280, height: 800 };
const TAB_EVENTS = [
  "Network.requestWillBeSent",
  "Network.loadingFinished",
  "Network.loadingFailed",
  "Network.responseReceived",
  "Page.javascriptDialogOpening",
  "Page.javascriptDialogClosed",
  "Runtime.consoleAPICalled",
  "Runtime.exceptionThrown",
  "Log.entryAdded",
];
const SCRIPT_OPERATIONS = new Set(["tabs", "open", "group", "query", "inspect", "act", "batch", "focus", "keep_open", "close", "logs"]);

async function loadChromium() {
  return (await import("playwright")).chromium;
}

/**
 * The agent browser for the localhost web build. There is no Electron window to
 * embed a page in, so tabs run in headless Chromium and the Code pane shows each
 * one as a live screencast. Events: open, frame, pointer, activity, focus, close,
 * and agent ({ tabs: { [tabId]: runId } } for tabs a run is using until it ends).
 */
export function createWebBrowser({ enabled = () => true, profileDir, headless = true, chromium = null } = {}) {
  let contextPromise = null;
  const listeners = new Set();
  const pages = new Map();
  const service = createBrowserService({ enabled, createTab,
    onPreview: (tabId, sandbox) => emit({ type: "preview", tabId, sandbox }),
    onGroup: (tabIds, group) => emit({ type: "group", tabIds, group }),
    onAgentUse: (tabs) => emit({ type: "agent", tabs }) });
  const emit = (message) => {
    for (const listener of listeners) listener(message);
  };

  function context() {
    contextPromise ||= (async () => (chromium || await loadChromium()).launchPersistentContext(profileDir, {
      headless,
      viewport: WEB_BROWSER_VIEWPORT,
      acceptDownloads: false,
    }))().catch((error) => {
      contextPromise = null;
      throw error;
    });
    return contextPromise;
  }

  async function createTab({ url, scope = "", group }) {
    const page = await (await context()).newPage();
    const cdp = await page.context().newCDPSession(page);
    let id = "";
    let title = "";
    let lastPointer = null;
    const describe = () => ({ tabId: id, scope, group: service.groupFor(id) || group, url: page.isClosed() ? "" : page.url(), title });
    const tab = createCdpTab({
      send: (method, params = {}) => {
        if (page.isClosed()) throw new Error("This browser tab was closed.");
        return cdp.send(method, params);
      },
      metadata: () => ({ url: page.isClosed() ? "" : page.url(), title: page.isClosed() ? "Closed tab" : title, source: "outpost-web", scope }),
      activate: async () => emit({ type: "activity", ...describe() }),
      focus: async () => emit({ type: "focus", ...describe() }),
      close: () => page.close(),
      pointer: async ({ x, y, kind }) => {
        const durationMs = pointerTravelMs(lastPointer, { x, y });
        lastPointer = { x, y };
        emit({ type: "pointer", tabId: id, x, y, kind, durationMs });
        await delay(durationMs);
      },
    });
    for (const event of TAB_EVENTS) cdp.on(event, (params) => tab.handleEvent(event, params));
    cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      const frame = { type: "frame", tabId: id, data, width: metadata.deviceWidth, height: metadata.deviceHeight, url: page.url(), title };
      pages.get(id).frame = frame;
      emit(frame);
      cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      tab.invalidate();
      page.title().then((next) => { title = next; service.changed(); }).catch(() => {});
    });
    page.on("load", () => page.title().then((next) => { title = next; service.changed(); }).catch(() => {}));
    // Links that open a new window become their own tab in the same run.
    page.on("popup", (popup) => {
      const target = popup.url();
      void popup.close().catch(() => {});
      if (/^https?:/.test(target)) void service.openChild(id, { url: target, scope, group: service.groupFor(id) || group }).catch(() => {});
    });
    page.on("close", () => {
      pages.delete(id);
      service.remove(id);
      emit({ type: "close", tabId: id });
    });
    id = service.register(tab);
    pages.set(id, { page, scope, frame: null });
    await cdp.send("Page.enable");
    await tab.startObserving().catch(() => {});
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 70,
      maxWidth: WEB_BROWSER_VIEWPORT.width,
      maxHeight: WEB_BROWSER_VIEWPORT.height,
    });
    emit({ type: "open", ...describe(), url });
    try {
      await page.goto(url, { timeout: 15000, waitUntil: "domcontentloaded" });
      title = await page.title().catch(() => "");
    } catch (error) {
      if (!/ERR_ABORTED/.test(error.message)) {
        await page.close().catch(() => {});
        throw error;
      }
    }
    service.changed();
    return tab;
  }

  return {
    service,
    /** Replays open tabs and their latest frames to a new viewer, then streams. */
    subscribe(listener) {
      for (const [tabId, entry] of pages) {
        listener({ type: "open", tabId, scope: entry.scope, url: entry.page.url(), replay: true });
        if (entry.frame) listener(entry.frame);
      }
      listener({ type: "agent", tabs: service.agentTabs(), replay: true });
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Closes every tab and the browser while keeping the service usable. */
    async closeAll() {
      const current = contextPromise;
      contextPromise = null;
      await (await current?.catch(() => null))?.close().catch(() => {});
    },
    async dispose() {
      await service.dispose();
      const current = contextPromise;
      contextPromise = null;
      await (await current?.catch(() => null))?.close().catch(() => {});
    },
  };
}

/**
 * browser_execute for the web build. Scripts run in an offline headless page,
 * the same isolation Electron gets from its sandboxed script renderer. They never
 * run in the dev server's Node process.
 */
export function createWebBrowserScriptRunner(service, { timeoutMs = 25000, chromium = null } = {}) {
  let browserPromise = null;
  const contexts = new Map();
  const active = new Map();
  const executing = new Set();

  async function sandbox(scope) {
    const existing = contexts.get(scope);
    if (existing && !existing.page.isClosed()) return existing;
    browserPromise ||= (async () => (chromium || await loadChromium()).launch({ headless: true }))().catch((error) => {
      browserPromise = null;
      throw error;
    });
    const browserContext = await (await browserPromise).newContext({ offline: true, acceptDownloads: false });
    await browserContext.route("**/*", (route) => route.abort());
    const page = await browserContext.newPage();
    await page.exposeBinding("__outpostScriptInvoke", async (_source, runId, operation, input) => {
      const run = active.get(runId);
      if (!run || run.page !== page) throw new Error("Inactive browser script.");
      if (!SCRIPT_OPERATIONS.has(operation)) throw new Error("Unknown browser operation.");
      return service.execute(operation, { ...input, scope: run.scope, userChrome: run.userChrome, turn: run.turn }, { signal: run.controller.signal, sandbox: run.sandbox });
    });
    await page.evaluate(() => {
      window.outpostBrowserScript = { invoke: (runId, operation, input) => window.__outpostScriptInvoke(runId, operation, input) };
    });
    const entry = { page, context: browserContext };
    contexts.set(scope, entry);
    return entry;
  }

  return {
    async execute(code, { scope = "default", sandbox: thread = scope, signal, userChrome = false, turn = "" } = {}) {
      if (typeof code !== "string" || code.length > 24000)
        throw new Error("Browser scripts must be at most 24000 characters.");
      if (executing.has(thread)) throw new Error("This conversation already has a running browser script.");
      signal?.throwIfAborted();
      executing.add(thread);
      let entry;
      try {
        entry = await sandbox(thread);
      } catch (error) {
        executing.delete(thread);
        throw error;
      }
      const runId = randomUUID();
      const controller = new AbortController();
      active.set(runId, { page: entry.page, scope, sandbox: thread, controller, userChrome: userChrome === "prefer" ? "prefer" : Boolean(userChrome), turn });
      let timer;
      const stop = () => {
        controller.abort();
        contexts.delete(thread);
        void entry.context.close().catch(() => {});
      };
      signal?.addEventListener("abort", stop, { once: true });
      try {
        signal?.throwIfAborted();
        return await Promise.race([
          entry.page.evaluate(browserScriptSource(runId, code)),
          new Promise((_, reject) => {
            timer = setTimeout(() => {
              reject(new Error("Browser script timed out and was stopped. Inspect tabs before continuing; completed actions were not rolled back."));
              stop();
            }, timeoutMs);
          }),
        ]);
      } finally {
        controller.abort();
        clearTimeout(timer);
        active.delete(runId);
        executing.delete(thread);
        signal?.removeEventListener("abort", stop);
      }
    },
    async dispose() {
      for (const run of active.values()) run.controller.abort();
      active.clear();
      for (const entry of contexts.values()) await entry.context.close().catch(() => {});
      contexts.clear();
      const current = browserPromise;
      browserPromise = null;
      await (await current?.catch(() => null))?.close().catch(() => {});
    },
  };
}

import { createServer } from "node:http";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createCdpTab, browserUrl } from "./browser-cdp.mjs";

const CHAT_HEARTBEAT_MS = 15000;

/**
 * Loopback, token-authenticated bridge for the Outpost Chrome extension. Only
 * tabs shared by the extension exist here. `token` and `port` come from the
 * last launch so the extension stays paired across restarts. `chat` is the
 * local chat hub the side panel talks to; chat works without Browser Use,
 * while tab control needs it on.
 */
export async function createChromeBridge({ service, enabled = () => true, timeoutMs = 15000, token: savedToken = "", port: preferredPort = 0, chat = null }) {
  const token = /^[a-f0-9]{64}$/.test(String(savedToken || "")) ? savedToken : randomBytes(32).toString("hex");
  const chatStreams = new Set();
  const pending = new Map();
  const queued = [];
  const shared = new Map();
  let poll = null;
  let origin = "";
  let lastSeen = 0;
  let chatStatus = { working: 0, waiting: 0, waitingRuns: [] };
  let sentStatus = "";
  const respond = (response, status, value) => {
    if (!response.writableEnded) {
      response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify(value));
    }
  };
  function dispatch() {
    if (poll && queued.length) {
      const response = poll;
      poll = null;
      respond(response, 200, queued.splice(0));
    }
  }
  function command(tabId, method, params = {}, wait = timeoutMs) {
    if (!enabled() || service.list().paused)
      return Promise.reject(new Error("Browser control is disabled or paused."));
    if (Date.now() - lastSeen > 35000)
      return Promise.reject(new Error(method === "Orbit.open" ? "Chrome isn't connected. Ask the user to reopen the Outpost side panel in Chrome." : "Chrome tab disconnected. Share it again from the Outpost extension."));
    if (method !== "Orbit.open" && !shared.has(tabId))
      return Promise.reject(new Error("Chrome tab disconnected. Share it again from the Outpost extension."));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        const index = queued.findIndex((item) => item.id === id);
        if (index >= 0) queued.splice(index, 1);
        reject(new Error("Chrome command timed out. Inspect the tab before retrying."));
      }, wait);
      pending.set(id, { resolve, reject, timer });
      queued.push({ id, tabId, method, params });
      dispatch();
    });
  }
  /**
   * Each shared tab a run is using: acting (the run's current tab), waiting (its
   * run waits on an approval) or held. The extension shows these as its tab
   * group, page overlay and badge.
   */
  function tabStates() {
    const using = service.agentTabs?.() || {};
    const current = new Set(service.agentCurrentTabs?.() || []);
    const states = {};
    for (const [chromeId, item] of shared) {
      const turn = using[item.id];
      if (!turn) continue;
      states[chromeId] = chatStatus.waitingRuns.includes(turn) ? "waiting" : current.has(item.id) ? "acting" : "held";
    }
    return states;
  }
  /** Queues the latest status for the extension when it changed; an older undelivered one is dropped. */
  function pushStatus() {
    if (!lastSeen || Date.now() - lastSeen > 35000) return;
    const status = { tabs: tabStates(), working: chatStatus.working, waiting: chatStatus.waiting };
    const json = JSON.stringify(status);
    if (json === sentStatus) return;
    sentStatus = json;
    for (let index = queued.length - 1; index >= 0; index--) if (queued[index].method === "Orbit.status") queued.splice(index, 1);
    queued.push({ id: randomUUID(), tabId: null, method: "Orbit.status", params: status });
    dispatch();
  }
  /** Opens `url` as a new tab in the user's Chrome, shared with Outpost, and returns its Outpost tab id. */
  async function openTab(url, { signal } = {}) {
    signal?.throwIfAborted();
    const result = await command(null, "Orbit.open", { url }, timeoutMs * 2);
    if (Array.isArray(result?.tabs)) syncTabs(result.tabs);
    const item = shared.get(result?.tabId);
    if (!item) throw new Error("Chrome opened the tab, but Outpost could not reach it. List tabs again.");
    return item.id;
  }
  function syncTabs(tabs) {
    const ids = new Set();
    for (const info of tabs.slice(0, 100)) {
      if (!Number.isInteger(info.id)) continue;
      try {
        browserUrl(info.url);
      } catch {
        continue;
      }
      ids.add(info.id);
      const current = shared.get(info.id);
      if (current) {
        if (current.info.url !== info.url) current.tab.invalidate();
        current.info = info;
        continue;
      }
      const item = { info };
      const tab = createCdpTab({
        send: (method, params) => command(info.id, method, params),
        focus: () => command(info.id, "Orbit.focus"),
        close: () => command(info.id, "Orbit.close"),
        metadata: () => ({ source: "chrome", title: item.info.title, url: item.info.url }),
      });
      item.tab = tab;
      item.id = service.register(tab, `chrome-${info.id}`);
      shared.set(info.id, item);
    }
    for (const [id, item] of shared)
      if (!ids.has(id)) {
        shared.delete(id);
        service.remove(item.id);
      }
    service.changed();
  }
  const server = createServer(async (request, response) => {
    const requestOrigin = request.headers.origin || "";
    if (
      request.headers.host !== `127.0.0.1:${server.address().port}` ||
      (requestOrigin && !/^chrome-extension:\/\/[a-p]{32}$/.test(requestOrigin)) ||
      (origin && requestOrigin !== origin)
    )
      return respond(response, 403, { error: "Forbidden" });
    if (requestOrigin) {
      response.setHeader("Access-Control-Allow-Origin", requestOrigin);
      response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    }
    if (request.method === "OPTIONS") return respond(response, 200, {});
    const received = Buffer.from(String(request.headers.authorization || "").replace(/^Bearer /, ""));
    const expected = Buffer.from(token);
    if (received.length !== expected.length || !timingSafeEqual(received, expected))
      return respond(response, 401, { error: "Invalid pairing code" });
    if (request.method !== "POST") return respond(response, 405, { error: "POST required" });
    if (requestOrigin && !origin) origin = requestOrigin;
    let body = "";
    try {
      for await (const chunk of request) {
        body += chunk;
        if (body.length > 12_000_000) throw new Error("Request too large");
      }
      const data = JSON.parse(body || "{}");
      if (request.url === "/hello") return respond(response, 200, { ok: true, chat: Boolean(chat), browserUse: Boolean(enabled()) });
      if (request.url === "/chat/stream") return openChatStream(response);
      if (request.url === "/chat/request") return answerChatRequest(response, data);
      if (!enabled()) return respond(response, 403, { error: "Turn on Browser Use in Outpost." });
      // An extension that just started, or one that was away, has no status yet.
      if (data.fresh || Date.now() - lastSeen > 35000) sentStatus = "";
      lastSeen = Date.now();
      if (request.url === "/poll") {
        if (!Array.isArray(data.tabs)) return respond(response, 400, { error: "tabs required" });
        syncTabs(data.tabs);
        pushStatus();
        if (poll) respond(poll, 200, []);
        poll = response;
        const timer = setTimeout(() => {
          if (poll === response) poll = null;
          respond(response, 200, []);
        }, 20000);
        response.on("close", () => {
          clearTimeout(timer);
          if (poll === response) poll = null;
        });
        dispatch();
      } else if (request.url === "/tabs") {
        if (!Array.isArray(data.tabs)) return respond(response, 400, { error: "tabs required" });
        syncTabs(data.tabs);
        respond(response, 200, {});
      } else if (request.url === "/event") {
        shared.get(data.tabId)?.tab.handleEvent(data.method, data.params || {});
        respond(response, 200, {});
      } else if (request.url === "/result") {
        const operation = pending.get(data.id);
        if (operation) {
          clearTimeout(operation.timer);
          pending.delete(data.id);
          data.error ? operation.reject(new Error(data.error)) : operation.resolve(data.result || {});
        }
        respond(response, 200, {});
      } else respond(response, 404, { error: "Unknown endpoint" });
    } catch (error) {
      respond(response, 400, { error: error.message });
    }
  });
  /** One side panel's event stream: newline-delimited JSON frames until it closes. */
  function openChatStream(response) {
    if (!chat) return respond(response, 404, { error: "Chat is not available." });
    response.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
    const write = (frame) => {
      if (!response.writableEnded) response.write(`${JSON.stringify(frame)}\n`);
    };
    const clientId = chat.connect(write);
    const stream = { response, clientId };
    chatStreams.add(stream);
    write({ event: "hello", clientId, browserUse: Boolean(enabled()) });
    const heartbeat = setInterval(() => write({ event: "ping", browserUse: Boolean(enabled()) }), CHAT_HEARTBEAT_MS);
    response.on("close", () => {
      clearInterval(heartbeat);
      chatStreams.delete(stream);
      chat.disconnect(clientId);
    });
  }
  async function answerChatRequest(response, data) {
    if (!chat) return respond(response, 404, { error: "Chat is not available." });
    try {
      const result = await chat.request(String(data.clientId || ""), String(data.method || ""), data.params || {});
      respond(response, 200, { ok: true, result: result ?? null });
    } catch (error) {
      respond(response, 200, { ok: false, error: String(error?.message || error || "Outpost could not do that.") });
    }
  }
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  const listen = (port) => new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  // The saved port keeps the extension's pairing valid; another app holding it means pairing again.
  try {
    await listen(Number.isInteger(preferredPort) && preferredPort > 1023 && preferredPort < 65536 ? preferredPort : 0);
  } catch {
    await listen(0);
  }
  service.setChromeOpener?.(openTab);
  // Tab use changes with every agent action; a cheap check each second keeps the extension current.
  const statusTimer = setInterval(pushStatus, 1000);
  statusTimer.unref?.();
  const cleanup = setInterval(() => {
    if (lastSeen && Date.now() - lastSeen > 35000) syncTabs([]);
  }, 10000);
  cleanup.unref();
  const unsubscribe = service.subscribe((state) => {
    if (!state.paused && state.enabled) return;
    queued.length = 0;
    for (const operation of pending.values()) {
      clearTimeout(operation.timer);
      operation.reject(new Error("Browser control stopped."));
    }
    pending.clear();
  });
  return {
    pairingCode: () => JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, token }),
    pairing: () => ({ url: `http://127.0.0.1:${server.address().port}`, token }),
    port: () => server.address().port,
    token,
    /** Stops controlling Chrome tabs when Browser Use turns off; the side panel's chat stays connected. */
    releaseTabs() {
      queued.length = 0;
      for (const operation of pending.values()) {
        clearTimeout(operation.timer);
        operation.reject(new Error("Browser control stopped."));
      }
      pending.clear();
      if (poll) respond(poll, 200, []);
      syncTabs([]);
    },
    /** The renderer's chat counts and the runs waiting on an approval. */
    setChatStatus(status = {}) {
      chatStatus = {
        working: Number(status.working) || 0,
        waiting: Number(status.waiting) || 0,
        waitingRuns: Array.isArray(status.waitingRuns) ? status.waitingRuns : [],
      };
      pushStatus();
    },
    async close() {
      clearInterval(statusTimer);
      service.setChromeOpener?.(null);
      unsubscribe();
      clearInterval(cleanup);
      syncTabs([]);
      for (const operation of pending.values()) {
        clearTimeout(operation.timer);
        operation.reject(new Error("Chrome disconnected."));
      }
      pending.clear();
      if (poll) respond(poll, 200, []);
      for (const stream of chatStreams) {
        if (!stream.response.writableEnded) stream.response.end(`${JSON.stringify({ event: "closed", reason: "Outpost closed." })}\n`);
      }
      chatStreams.clear();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

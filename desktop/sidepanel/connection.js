/**
 * The side panel's link to Outpost on this Mac: one streamed POST to the Chrome
 * bridge's /chat/stream for events (newline-delimited JSON), and a POST to
 * /chat/request for each command. It speaks the iPhone protocol, so places,
 * catalog and thread frames are the ones Outpost Remote sends.
 *
 * Pairing lives in chrome.storage.local; the background worker fills it from
 * the pairing.json Outpost writes into the extension folder.
 */

const RETRY_MS = [1000, 2000, 4000, 8000, 10000];

export function createOutpostConnection({ onEvent, onState, onOpen, storage = globalThis.chrome?.storage, runtime = globalThis.chrome?.runtime }) {
  let pairing = null;
  let clientId = "";
  let controller = null;
  let attempt = 0;
  let stopped = false;
  let retryTimer = null;

  function setState(state, detail = "") {
    onState?.({ state, detail });
  }

  async function readPairing() {
    const stored = await storage.local.get("pairing");
    if (stored.pairing) return stored.pairing;
    await runtime.sendMessage({ type: "auto-pair" }).catch(() => null);
    return (await storage.local.get("pairing")).pairing || null;
  }

  function scheduleRetry() {
    if (stopped) return;
    clearTimeout(retryTimer);
    const delay = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)];
    attempt += 1;
    retryTimer = setTimeout(connect, delay);
  }

  async function connect() {
    if (stopped) return;
    clearTimeout(retryTimer);
    controller?.abort();
    controller = new AbortController();
    clientId = "";
    pairing = await readPairing();
    if (!pairing) {
      setState("unpaired");
      return;
    }
    setState(attempt ? "reconnecting" : "connecting");
    let response;
    try {
      response = await fetch(`${pairing.url}/chat/stream`, {
        method: "POST",
        headers: { Authorization: `Bearer ${pairing.token}`, "Content-Type": "application/json" },
        body: "{}",
        signal: controller.signal,
      });
    } catch (error) {
      if (error.name === "AbortError") return;
      // Outpost is closed, or it came back on a new port: refresh the pairing and try again.
      await runtime.sendMessage({ type: "auto-pair" }).catch(() => null);
      setState("offline");
      scheduleRetry();
      return;
    }
    if (response.status === 401) {
      await storage.local.remove("pairing");
      await runtime.sendMessage({ type: "auto-pair" }).catch(() => null);
      setState("unpaired", "Outpost did not accept this extension's pairing.");
      scheduleRetry();
      return;
    }
    if (!response.ok || !response.body) {
      setState("offline", `Outpost answered ${response.status}.`);
      scheduleRetry();
      return;
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let newline = buffer.indexOf("\n");
        while (newline >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf("\n");
          if (!line) continue;
          let frame;
          try {
            frame = JSON.parse(line);
          } catch {
            continue;
          }
          if (frame.event === "hello") {
            clientId = frame.clientId;
            attempt = 0;
            setState("open");
            onEvent?.(frame);
            void onOpen?.();
          } else onEvent?.(frame);
        }
      }
    } catch (error) {
      if (error.name === "AbortError") return;
    }
    clientId = "";
    setState("offline");
    scheduleRetry();
  }

  async function request(method, params = {}) {
    if (!pairing || !clientId) throw new Error("Outpost is not connected.");
    const response = await fetch(`${pairing.url}/chat/request`, {
      method: "POST",
      headers: { Authorization: `Bearer ${pairing.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ clientId, method, params }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Outpost answered ${response.status}.`);
    if (!body.ok) throw new Error(body.error || "Outpost could not do that.");
    return body.result;
  }

  const onStorage = (changes, area) => {
    if (area === "local" && changes.pairing && changes.pairing.newValue && !clientId) {
      attempt = 0;
      void connect();
    }
  };
  storage?.onChanged?.addListener(onStorage);

  return {
    start() {
      stopped = false;
      void connect();
    },
    reconnect() {
      attempt = 0;
      void connect();
    },
    request,
    stop() {
      stopped = true;
      clearTimeout(retryTimer);
      controller?.abort();
      storage?.onChanged?.removeListener(onStorage);
    },
  };
}

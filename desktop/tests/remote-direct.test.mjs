import test from "node:test";
import assert from "node:assert/strict";
import WebSocket, { WebSocketServer } from "ws";
import { createRemoteHost } from "../electron/remote/remote-host.mjs";
import { detectDirectEndpoints } from "../electron/remote/remote-main.mjs";
import { nodeRemoteCrypto } from "../electron/remote/node-crypto.mjs";
import {
  REMOTE_PROTOCOL_VERSION,
  base64UrlDecode,
  base64UrlEncode,
  createNoiseInitiator,
  decodeJson,
  decodePairingLink,
  encodeJson,
  openFrame,
  relaySocketUrl,
  sealFrame,
} from "../src/remoteProtocol.js";

test("detectDirectEndpoints prioritizes Tailscale over LAN interfaces", () => {
  const endpoints = detectDirectEndpoints({
    port: 47831,
    interfaces: {
      lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
      en0: [{ address: "192.168.1.42", family: "IPv4", internal: false }],
      utun4: [{ address: "100.88.12.5", family: "IPv4", internal: false }],
    },
  });
  assert.equal(endpoints.length, 2);
  assert.equal(endpoints[0].kind, "tailscale");
  assert.equal(endpoints[0].url, "ws://100.88.12.5:47831");
  assert.equal(endpoints[1].kind, "lan");
  assert.equal(endpoints[1].url, "ws://192.168.1.42:47831");
});

test("createRemoteHost accepts direct WebSocket clients and completes Noise IK pairing with zero relay", async () => {
  let state = { enabled: false };
  const settings = {
    read: () => ({ ...state }),
    write: (patch) => { state = { ...state, ...patch }; },
  };
  let readyResolve, offlineResolve;
  const disconnected = new Promise(resolve => { offlineResolve = resolve; });
  const ready = new Promise((resolve) => { readyResolve = resolve; });

  const host = createRemoteHost({
    settings,
    relayUrl: () => "",
    pairingUrl: ({ listeningPort }) => `ws://127.0.0.1:${listeningPort}`,
    directPort: () => 0,
    hostName: () => "Test Mac",
    WebSocketImpl: WebSocket,
    WebSocketServerImpl: WebSocketServer,
    renderer: {
      command: async (cmd) => ({ echo: cmd.method }),
      setSubscriptions: () => {},
    },
    onStatus: (status) => {
      if (status.devices[0] && !status.devices[0].connected) offlineResolve();
      if (status.relay === "connected" && status.listeningPort > 0) readyResolve(status.listeningPort);
    },
  });

  try {
    host.setEnabled(true);
    const port = await ready;
    assert.ok(port > 0);

    const { link } = await host.createPairing();
    const parsed = decodePairingLink(link);
    assert.equal(parsed.relayUrl, `ws://127.0.0.1:${port}`);

    const phoneKeys = nodeRemoteCrypto.generateKeyPair();
    const client = new WebSocket(relaySocketUrl(parsed.relayUrl, parsed.hostId, "client"));
    const initiator = createNoiseInitiator({
      crypto: nodeRemoteCrypto,
      staticKeyPair: phoneKeys,
      remoteStaticPublicKey: parsed.hostKey,
    });

    const handshake = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Handshake timed out")), 5000);
      function onMessage(raw) {
        const frame = JSON.parse(String(raw));
        if (frame.t === "host" && frame.online) {
          const msg1 = initiator.writeMessage1(encodeJson({
            protocol: REMOTE_PROTOCOL_VERSION,
            deviceName: "Test iPhone",
            code: parsed.code,
          }));
          client.send(JSON.stringify({ t: "data", d: base64UrlEncode(msg1) }));
          return;
        }
        if (frame.t === "data") {
          clearTimeout(timer);
          client.off("message", onMessage);
          const done = initiator.readMessage2(base64UrlDecode(frame.d));
          resolve({ payload: decodeJson(done.payload), transport: done.transport });
        }
      }
      client.on("message", onMessage);
      client.on("error", reject);
    });

    assert.equal(handshake.payload.ok, true);
    assert.equal(handshake.payload.hostName, "Test Mac");

    // Verify encrypted RPC round-trip over the direct socket
    const rpcReply = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("RPC timed out")), 5000);
      client.on("message", (raw) => {
        const frame = JSON.parse(String(raw));
        if (frame.t !== "data") return;
        const msg = openFrame(handshake.transport, frame.d);
        if (msg.id === 1) {
          clearTimeout(timer);
          resolve(msg);
        }
      });
      client.send(JSON.stringify({
        t: "data",
        d: sealFrame(handshake.transport, { id: 1, method: "places.subscribe", params: {} }),
      }));
    });
    assert.equal(rpcReply.ok, true);

    assert.equal(host.status().devices[0].connection, "lan");
    client.close();
    await Promise.race([disconnected, new Promise((_, reject) => setTimeout(() => reject(new Error("Still connected")), 2000).unref())]);
    assert.equal(host.status().devices[0].connected, false);
  } finally {
    host.stop();
  }
});

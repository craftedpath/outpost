import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createBrowserService } from "../electron/computers/browser-service.mjs";
import { createChromeBridge } from "../electron/computers/chrome-bridge.mjs";
import { createLocalChatHub } from "../electron/remote/local-chat-hub.mjs";

const KEY = "agent-1|live";

test("the Chrome panel uses the app's dome for the agent and running work", async () => {
  const panel = await readFile(new URL("../sidepanel/SidePanelApp.jsx", import.meta.url), "utf8");
  const card = await readFile(new URL("../sidepanel/WorkCard.jsx", import.meta.url), "utf8");
  assert.match(panel, /<DomeMark small className="panel-place-mark"/);
  assert.match(panel, /<DomeMark working className="panel-empty__mark"/);
  assert.match(card, /<DomeMark small working className="work-card__mark"/);
  assert.match(card, /<DomeMark small working className="work-card__step-mark"/);
});

function hub(commands = []) {
  const subscriptions = [];
  const chat = createLocalChatHub({
    command: async (command) => {
      commands.push(command);
      return { key: command.key };
    },
    onSubscriptions: (next) => subscriptions.push(next),
    setTimer: (fn) => setTimeout(fn, 0),
  });
  return { chat, subscriptions, commands };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

test("local chat hub sends a snapshot, then patches, and only for subscribed threads", async () => {
  const { chat, subscriptions } = hub();
  const frames = [];
  const id = chat.connect((frame) => frames.push(frame));
  assert.deepEqual(subscriptions.at(-1), { active: true, keys: [] });
  await chat.request(id, "places.subscribe");
  await chat.request(id, "thread.subscribe", { key: KEY });
  assert.deepEqual(subscriptions.at(-1).keys, [KEY]);
  const thread = { key: KEY, title: "Chat", messages: [{ id: "m1", kind: "assistant", text: "Hel" }] };
  chat.publish({ places: [{ id: "agent-1", threads: [] }], threads: { [KEY]: thread, "agent-1|other": { key: "other", messages: [] } } });
  await tick();
  assert.deepEqual(frames.map((frame) => frame.event), ["places", "thread"]);
  assert.equal(frames[1].snapshot.title, "Chat");
  chat.publish({ threads: { [KEY]: { ...thread, messages: [{ id: "m1", kind: "assistant", text: "Hello" }] } } });
  await tick();
  assert.deepEqual(frames.at(-1).patch.upserts, [{ id: "m1", append: "lo" }]);
  assert.equal(frames.filter((frame) => frame.key === "agent-1|other").length, 0);
  chat.disconnect(id);
  assert.deepEqual(subscriptions.at(-1), { active: false, keys: [] });
});

test("local chat hub passes chat commands to the renderer and refuses Mac-wide ones", async () => {
  const { chat, commands } = hub();
  const id = chat.connect(() => {});
  const result = await chat.request(id, "message.send", { key: KEY, text: "Hi", context: "tab" });
  assert.deepEqual(result, { key: KEY });
  assert.deepEqual(commands[0], { key: KEY, text: "Hi", context: "tab", type: "message.send", deviceId: "chrome" });
  await assert.rejects(chat.request(id, "code.run", { placeId: "x" }), /does not support/);
  await assert.rejects(chat.request(id, "message.send", { key: "nope" }), /Unknown chat/);
  await assert.rejects(chat.request("local-999", "places.subscribe"), /disconnected/);
});

test("Chrome bridge streams chat without Browser Use and keeps its token and port", async () => {
  const { chat, commands } = hub();
  const service = createBrowserService();
  const bridge = await createChromeBridge({ service, enabled: () => false, chat });
  const { url, token } = bridge.pairing();
  const port = bridge.port();
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" };
  try {
    assert.equal((await fetch(`${url}/chat/stream`, { method: "POST", body: "{}" })).status, 401);
    // Tab control still needs Browser Use.
    assert.equal((await fetch(`${url}/poll`, { method: "POST", headers, body: '{"tabs":[]}' })).status, 403);
    const controller = new AbortController();
    const stream = await fetch(`${url}/chat/stream`, { method: "POST", headers, body: "{}", signal: controller.signal });
    assert.equal(stream.status, 200);
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    const hello = JSON.parse((await reader.read()).value.split("\n")[0]);
    assert.equal(hello.event, "hello");
    assert.equal(hello.browserUse, false);
    const answer = await fetch(`${url}/chat/request`, { method: "POST", headers, body: JSON.stringify({ clientId: hello.clientId, method: "run.stop", params: { key: KEY } }) }).then((response) => response.json());
    assert.deepEqual(answer, { ok: true, result: { key: KEY } });
    assert.equal(commands[0].type, "run.stop");
    const failed = await fetch(`${url}/chat/request`, { method: "POST", headers, body: JSON.stringify({ clientId: hello.clientId, method: "code.git", params: {} }) }).then((response) => response.json());
    assert.equal(failed.ok, false);
    controller.abort();
  } finally {
    await bridge.close();
  }
  const reopened = await createChromeBridge({ service, token, port, chat });
  try {
    assert.equal(reopened.token, token);
    assert.equal(reopened.pairing().url, url);
  } finally {
    await reopened.close();
  }
});

test("the extension opens a side panel and pairs itself from pairing.json", async () => {
  const manifest = JSON.parse(await readFile(new URL("../electron/computers/chrome-extension/manifest.json", import.meta.url), "utf8"));
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.equal(manifest.side_panel.default_path, "sidepanel/index.html");
  assert.equal(manifest.action.default_popup, undefined, "the toolbar button opens the side panel");
  const background = await readFile(new URL("../electron/computers/chrome-extension/background.js", import.meta.url), "utf8");
  assert.match(background, /chrome\.runtime\.getURL\("pairing\.json"\)/);
  assert.match(background, /openPanelOnActionClick: true/);
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(main, /writeFile\(join\(folder, "pairing\.json"\)/);
  assert.match(main, /chromeBridge\?\.releaseTabs\(\)/, "turning off Browser Use keeps the side panel connected");
});

test("Chat history groups a place's chats like Envoy's and knows when a chat can be marked done", async () => {
  const { historyGroups, chatAfterDone, canMarkDone, pendingPrompt } = await import("../sidepanel/panelChats.js");
  const now = new Date(2026, 11, 7, 15).getTime();
  const hour = 3600000;
  const place = {
    threads: [
      { key: "a|1", title: "Pinned one", status: "idle", pinned: true, updatedAt: now - 90 * hour },
      { key: "a|2", title: "Result", status: "idle", unread: true, updatedAt: now - hour },
      { key: "a|3", title: "Question", status: "input", updatedAt: now - 2 * hour },
      { key: "a|4", title: "Yesterday's", status: "idle", updatedAt: now - 20 * hour },
      { key: "a|5", title: "Old", status: "idle", updatedAt: now - 30 * 24 * hour },
    ],
    done: [{ key: "a|d", title: "Closed", updatedAt: now - 3 * 24 * hour }],
  };
  assert.deepEqual(historyGroups(place, now).map((group) => [group.id, group.threads.map((thread) => thread.key)]), [
    ["pinned", ["a|1"]],
    ["today", ["a|2", "a|3"]],
    ["yesterday", ["a|4"]],
    ["older", ["a|5"]],
  ]);
  assert.equal(chatAfterDone(place, "a|2"), "a|3");
  assert.equal(chatAfterDone(place, "a|5"), "a|4");
  const reply = { kind: "assistant", text: "Done" };
  assert.equal(canMarkDone({ status: "idle", running: false, messages: [{ kind: "user" }, reply] }), true);
  assert.equal(canMarkDone({ status: "working", running: true, messages: [reply] }), false, "a running chat can't be closed");
  assert.equal(canMarkDone({ status: "input", running: false, messages: [reply] }), false);
  assert.equal(canMarkDone({ status: "idle", running: false, messages: [{ kind: "user" }] }), false);
  const prompt = { kind: "prompt", state: "pending", id: "p" };
  assert.equal(pendingPrompt({ messages: [reply, prompt] }), prompt);
  assert.equal(pendingPrompt({ messages: [{ ...prompt, state: "answered" }] }), null);
});

test("Open in Outpost selects the chat on the Mac and brings Outpost forward", async () => {
  const { REMOTE_COMMANDS } = await import("../electron/remote/remote-host.mjs");
  assert.ok(REMOTE_COMMANDS.has("thread.show"));
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /command\.type === "thread\.show"\) return showRemoteThread/);
  const preload = await readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8");
  assert.match(preload, /focusMainWindow: \(\) => ipcRenderer\.invoke\("outpost:focus-main-window"\)/);
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(main, /ipcMain\.handle\("outpost:focus-main-window"/);
});

test("Cmd+Shift+O toggles the panel from the extension", async () => {
  const manifest = JSON.parse(await readFile(new URL("../electron/computers/chrome-extension/manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.commands["toggle-panel"].suggested_key.mac, "Command+Shift+O");
  const background = await readFile(new URL("../electron/computers/chrome-extension/background.js", import.meta.url), "utf8");
  assert.match(background, /onCommand\.addListener/);
  assert.match(background, /chrome\.sidePanel\.open\(\{ windowId \}\)/);
  const main = await readFile(new URL("../sidepanel/main.jsx", import.meta.url), "utf8");
  assert.match(main, /sidepanel:\$\{id\}/);
});

test("Outpost's chat counts reach Chrome for its badge", async () => {
  const { chromeChatStatus } = await import("../src/chromeStatus.js");
  const status = chromeChatStatus([
    { id: "a", status: "working", runId: "r1", messages: [], previousChats: [{ id: "p", status: "idle", messages: [] }] },
    { id: "b", status: "working", runId: "r2", messages: [{ author: "choice", choiceStatus: "pending", livePermission: true }] },
    { id: "c", status: "needs-input", runId: null, messages: [] },
  ]);
  assert.deepEqual(status, { working: 1, waiting: 2, waitingRuns: ["r2"] });
});

test("the bridge tells the extension which shared tabs a run is using, and how many chats wait", async () => {
  const { createBrowserService } = await import("../electron/computers/browser-service.mjs");
  const service = createBrowserService({ createTab: async () => { throw new Error("no Outpost tabs here"); } });
  const bridge = await createChromeBridge({ service, enabled: () => true });
  const { url, token } = bridge.pairing();
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" };
  const poll = (body) => fetch(`${url}/poll`, { method: "POST", headers, body: JSON.stringify(body) }).then((response) => response.json());
  try {
    const first = await poll({ tabs: [{ id: 7, url: "https://example.test/", title: "Example" }], fresh: true });
    assert.deepEqual(first.map((command) => [command.method, command.params]), [["Orbit.status", { tabs: {}, working: 0, waiting: 0 }]]);
    // A run uses the shared tab, then waits on an approval.
    await service.execute("tabs", { userChrome: true, turn: "run-9" });
    const tab = service.list().tabs.find((item) => item.id === "chrome-7");
    assert.ok(tab, "the shared Chrome tab is registered");
    await service.execute("focus", { tabId: "chrome-7", userChrome: true, turn: "run-9" }).catch(() => {});
    bridge.setChatStatus({ working: 0, waiting: 1, waitingRuns: ["run-9"] });
    const second = await poll({ tabs: [{ id: 7, url: "https://example.test/", title: "Example" }] });
    const status = second.find((command) => command.method === "Orbit.status");
    assert.deepEqual(status.params, { tabs: { 7: "waiting" }, working: 0, waiting: 1 });
  } finally {
    await bridge.close();
  }
});

test("the extension groups Outpost's tabs, badges its toolbar button and overlays pages Outpost works in", async () => {
  const manifest = JSON.parse(await readFile(new URL("../electron/computers/chrome-extension/manifest.json", import.meta.url), "utf8"));
  assert.ok(manifest.permissions.includes("tabGroups"));
  const background = await readFile(new URL("../electron/computers/chrome-extension/background.js", import.meta.url), "utf8");
  assert.match(background, /command\.method === "Orbit\.status"/);
  assert.match(background, /Outpost · Needs you/);
  assert.match(background, /chrome\.action\.setBadgeText/);
  assert.match(background, /host\.setAttribute\("aria-hidden", "true"\)/, "the overlay stays out of the accessibility tree Outpost reads");
  assert.match(background, /window\.__outpostOverlay\.hide\(true\)/, "screenshots leave the overlay out");
});

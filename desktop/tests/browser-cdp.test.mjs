import assert from "node:assert/strict";
import test from "node:test";
import { createCdpTab, parseKeyCombo } from "../electron/computers/browser-cdp.mjs";

/** A minimal DevTools transport: one document, a mutable accessibility tree and recorded input. */
function fakePage() {
  const page = {
    documentId: "doc-1",
    mutations: 0,
    nodes: [
      { nodeId: "root", role: { value: "RootWebArea" }, name: { value: "Form" }, childIds: ["email", "save"] },
      { nodeId: "email", parentId: "root", role: { value: "textbox" }, name: { value: "Email" }, backendDOMNodeId: 11 },
      { nodeId: "save", parentId: "root", role: { value: "button" }, name: { value: "Save" }, backendDOMNodeId: 12 },
    ],
    detached: new Set(),
    commands: [],
  };
  page.send = async (method, params = {}) => {
    page.commands.push({ method, params });
    if (method === "Runtime.evaluate")
      return { result: { value: { url: "https://example.test/", title: "Form", width: 800, height: 600, x: 0, y: 0, mutations: page.mutations, documentId: page.documentId } } };
    if (method === "Accessibility.getFullAXTree") return { nodes: page.nodes };
    if (method === "Page.getFrameTree") return { frameTree: {} };
    if (method === "DOM.resolveNode") {
      if (page.detached.has(params.backendNodeId)) throw new Error("No node with given id found");
      return { object: { objectId: `object-${params.backendNodeId}` } };
    }
    if (method === "Runtime.callFunctionOn")
      return { result: { value: params.functionDeclaration.includes("getBoundingClientRect") ? { x: 40, y: 50 } : undefined } };
    return {};
  };
  return page;
}

test("key combinations map to trusted key events and editing commands", () => {
  assert.deepEqual(parseKeyCombo("Return", [], "darwin"), { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 0, text: "\r" });
  assert.deepEqual(parseKeyCombo("super+a", [], "darwin"), { key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 4, commands: ["selectAll"] });
  assert.deepEqual(parseKeyCombo("ctrl+a", [], "darwin").commands, undefined, "Control+A is not select-all on macOS");
  assert.deepEqual(parseKeyCombo("ctrl+c", [], "linux").commands, ["copy"]);
  assert.equal(parseKeyCombo("shift+Tab").modifiers, 8);
  assert.equal(parseKeyCombo("Enter", ["Shift"]).modifiers, 8, "legacy modifier arrays still apply");
  assert.equal(parseKeyCombo("Page_Down").key, "PageDown");
  assert.equal(parseKeyCombo("F5").windowsVirtualKeyCode, 116);
  assert.equal(parseKeyCombo("KP_0").code, "Numpad0");
  assert.throws(() => parseKeyCombo("hyper+a"), /Unknown modifier/);
  assert.throws(() => parseKeyCombo("Launchpad"), /Unknown key/);
});

test("indexed actions follow earlier actions in the same document without a new read", async () => {
  const page = fakePage();
  const tab = createCdpTab({ send: page.send });
  const first = await tab.inspect();
  assert.match(first.snapshot, /\[e1\] textbox "Email"/);
  page.mutations++;
  await tab.act({ kind: "fill", target: { ref: "e1" }, text: "a@b.test" });
  page.mutations++;
  await tab.act({ kind: "click", target: { ref: "e2" } });
  assert.ok(page.commands.some((command) => command.method === "Input.insertText" && command.params.text === "a@b.test"));
  assert.ok(page.commands.some((command) => command.method === "Input.dispatchMouseEvent" && command.params.type === "mousePressed"));

  await assert.rejects(
    tab.act({ kind: "click", observationId: first.observationId, target: { ref: "e2" } }),
    /Stale observation/,
    "an explicit old observation stays strict",
  );
  await assert.rejects(tab.act({ kind: "click", target: { role: "button", name: "Save" } }), /Stale observation/, "semantic locators still need a fresh observation");
  await assert.rejects(tab.act({ kind: "click", x: 10, y: 10 }), /Stale observation/, "coordinates still need a fresh screenshot");

  page.detached.add(12);
  await assert.rejects(tab.act({ kind: "click", target: { ref: "e2" } }), /e2 is no longer on the page/);
  page.documentId = "doc-2";
  await assert.rejects(tab.act({ kind: "click", target: { ref: "e1" } }), /out of date/);
});

test("reads can return a diff against the last baseline read", async () => {
  const page = fakePage();
  const tab = createCdpTab({ send: page.send });
  assert.equal((await tab.inspect({ diff: true, baseline: true })).snapshotKind, "full", "the first read is complete");
  page.nodes[1] = { ...page.nodes[1], value: { value: "a@b.test" } };
  const other = await tab.inspect();
  assert.equal(other.snapshotKind, "full", "reads without a baseline do not move it");
  const changes = await tab.inspect({ diff: true, baseline: true });
  assert.equal(changes.snapshotKind, "diff");
  assert.equal(changes.snapshot, 'Changes since the last observation:\n~ [e1] textbox "Email" value="a@b.test"');
  const again = await tab.inspect({ diff: true, baseline: true });
  assert.equal(again.snapshot, "No accessibility changes since the last observation.");
  tab.invalidate();
  assert.equal((await tab.inspect({ diff: true, baseline: true })).snapshotKind, "diff", "iframe and in-page navigation keep the baseline");
  page.documentId = "doc-2";
  assert.equal((await tab.inspect({ diff: true, baseline: true })).snapshotKind, "full", "a new document resets the baseline");
});

test("typing and key presses can target an element or the focused field", async () => {
  const page = fakePage();
  const tab = createCdpTab({ send: page.send });
  await tab.inspect();
  await tab.act({ kind: "type", target: { ref: "e1" }, text: "hello" });
  await tab.act({ kind: "press", key: "super+a" });
  const keyDown = page.commands.find((command) => command.method === "Input.dispatchKeyEvent" && command.params.key === "a");
  assert.equal(keyDown.params.type, "rawKeyDown");
  assert.equal(keyDown.params.text, undefined, "shortcuts do not type their letter");
  const focusCalls = page.commands.filter((command) => command.method === "Runtime.callFunctionOn" && command.params.functionDeclaration.includes("this.focus()"));
  assert.equal(focusCalls.length, 1);
});

test("console messages, exceptions and failed requests are readable after a cursor", async () => {
  const page = fakePage();
  const tab = createCdpTab({ send: page.send });
  tab.handleEvent("Runtime.consoleAPICalled", { type: "log", args: [{ type: "string", value: "ready" }, { type: "number", value: 3 }] });
  tab.handleEvent("Runtime.exceptionThrown", { exceptionDetails: { exception: { description: "TypeError: x is undefined" }, url: "https://example.test/app.js", lineNumber: 9 } });
  tab.handleEvent("Network.requestWillBeSent", { requestId: "r1", type: "Fetch", request: { url: "https://example.test/api" } });
  tab.handleEvent("Network.responseReceived", { requestId: "r1", response: { status: 500, statusText: "Server Error", url: "https://example.test/api" } });
  tab.handleEvent("Network.requestWillBeSent", { requestId: "r2", type: "Image", request: { url: "https://cdn.test/a.png" } });
  tab.handleEvent("Network.loadingFailed", { requestId: "r2", errorText: "net::ERR_NAME_NOT_RESOLVED" });
  const all = await tab.logs();
  assert.deepEqual(all.entries.map((entry) => [entry.level, entry.text]), [
    ["log", "ready 3"],
    ["error", "TypeError: x is undefined"],
    ["network", "500 Server Error https://example.test/api"],
    ["network", "net::ERR_NAME_NOT_RESOLVED https://cdn.test/a.png"],
  ]);
  assert.equal(all.entries[1].url, "https://example.test/app.js:10");
  const errors = await tab.logs({ levels: ["error"] });
  assert.equal(errors.entries.length, 1);
  tab.handleEvent("Runtime.consoleAPICalled", { type: "warning", args: [{ type: "string", value: "slow" }] });
  const newer = await tab.logs({ afterSequence: all.cursor });
  assert.deepEqual(newer.entries.map((entry) => [entry.level, entry.text]), [["warn", "slow"]]);
  assert.ok(page.commands.some((command) => command.method === "Runtime.enable"));
});

test("extension frames, extension logs and password values stay out of agent reads", async () => {
  const page = fakePage();
  const send = page.send;
  let reader = "";
  page.send = async (method, params = {}) => {
    if (method === "Runtime.callFunctionOn" && params.functionDeclaration.includes("this.value")) reader = params.functionDeclaration;
    if (method === "Page.getFrameTree")
      return { frameTree: { childFrames: [
        { frame: { id: "autofill", url: "chrome-extension://nngceckbapebfimnlniiiahkandclblb/overlay/menu.html" }, childFrames: [{ frame: { id: "nested", url: "chrome-extension://nngceckbapebfimnlniiiahkandclblb/inner.html" } }] },
        { frame: { id: "ad", url: "https://ads.example.test/frame" } },
      ] } };
    if (method === "Accessibility.getFullAXTree" && params.frameId)
      return { nodes: [{ nodeId: `${params.frameId}-root`, role: { value: "RootWebArea" }, name: { value: `frame ${params.frameId}` } }] };
    return send(method, params);
  };
  const tab = createCdpTab({ send: page.send });
  const { snapshot } = await tab.inspect();
  assert.match(snapshot, /ads\.example\.test/);
  assert.doesNotMatch(snapshot, /chrome-extension|frame autofill|frame nested/);
  assert.ok(!page.commands.some((command) => command.method === "Accessibility.getFullAXTree" && ["autofill", "nested"].includes(command.params.frameId)), "extension frames are never read");

  tab.handleEvent("Runtime.consoleAPICalled", { type: "log", args: [{ type: "string", value: "filled vault login" }], stackTrace: { callFrames: [{ url: "chrome-extension://nngceckbapebfimnlniiiahkandclblb/content/autofill.js", lineNumber: 1 }] } });
  tab.handleEvent("Runtime.exceptionThrown", { exceptionDetails: { text: "vault error", url: "chrome-extension://nngceckbapebfimnlniiiahkandclblb/content/autofill.js" } });
  tab.handleEvent("Runtime.consoleAPICalled", { type: "log", args: [{ type: "string", value: "page ready" }] });
  assert.deepEqual((await tab.logs()).entries.map((entry) => entry.text), ["page ready"]);

  await tab.query({ role: "textbox", name: "Email" }, "value");
  assert.ok(reader, "value reads run the field reader");
  const read = (element) => Function(`return (${reader})`)().call(element);
  assert.equal(read({ type: "password", value: "hunter2" }), "[password hidden]");
  assert.equal(read({ type: "password", value: "" }), "");
  assert.equal(read({ type: "email", value: "me@example.test" }), "me@example.test");
});

test("animated pages can be read and acted on while their DOM keeps changing", async () => {
  const page = fakePage();
  const send = page.send;
  // Every state read sees a new mutation count, like a page running an animation.
  page.send = async (method, params) => {
    if (method === "Runtime.evaluate") page.mutations++;
    return send(method, params);
  };
  const tab = createCdpTab({ send: page.send });
  const observed = await tab.inspect();
  await tab.act({ kind: "click", observationId: observed.observationId, target: { role: "button", name: "Save" } });
  tab.invalidate();
  await tab.act({ kind: "click", target: { ref: "e2" } });
  const clicks = page.commands.filter((command) => command.method === "Input.dispatchMouseEvent" && command.params.type === "mousePressed");
  assert.equal(clicks.length, 2, "iframe or in-page navigation events keep element references");
});

test("label locators find time inputs by a partial label, like Playwright", async () => {
  const page = fakePage();
  page.nodes.push({ nodeId: "time", parentId: "root", role: { value: "InputTime" }, name: { value: "Preferred delivery time: " }, backendDOMNodeId: 13 });
  page.nodes[0].childIds.push("time");
  const tab = createCdpTab({ send: page.send });
  assert.equal(await tab.query({ label: "preferred delivery time", exact: false }, "count"), 1);
  assert.equal(await tab.query({ label: "Preferred delivery time:" }, "count"), 1, "exact matching ignores trailing whitespace");
  assert.equal(await tab.query({ label: "Preferred delivery" }, "count"), 0, "exact matching still needs the whole label");
});

test("hosts can replace Page.reload, which reloads a webview's embedding window", async () => {
  const page = fakePage();
  let hostReloads = 0;
  const tab = createCdpTab({ send: page.send, reload: async () => { hostReloads++; } });
  await tab.act({ kind: "reload" });
  assert.equal(hostReloads, 1);
  assert.ok(!page.commands.some((command) => command.method === "Page.reload"), "Page.reload is never sent when the host reloads");
  const plain = fakePage();
  await createCdpTab({ send: plain.send }).act({ kind: "reload" });
  assert.ok(plain.commands.some((command) => command.method === "Page.reload"), "other hosts keep Page.reload");
});

test("mobile view goes through the host's pane and waits until the page reports a phone", async () => {
  const page = fakePage();
  const phone = { on: false, reported: false };
  const original = page.send;
  page.send = async (method, params = {}) => {
    if (method === "Runtime.evaluate" && params.expression.includes("navigator.userAgent")) {
      // The first read after the switch still sees the desktop page, as before the reload lands.
      const report = phone.reported ? phone.on : !phone.on;
      phone.reported = true;
      return { result: { value: { width: report ? 390 : 1200, phone: report } } };
    }
    return original(method, params);
  };
  const requests = [];
  const tab = createCdpTab({ send: page.send, mobile: async (on) => { requests.push(on); phone.on = on; phone.reported = false; } });
  await tab.setMobile(true);
  await tab.setMobile(false);
  assert.deepEqual(requests, [true, false]);
  await assert.rejects(createCdpTab({ send: fakePage().send }).setMobile(true), /only for pages in the chat's browser pane/);
});

test("network observers ask the page to keep no response bodies", async () => {
  const page = fakePage();
  const sent = [];
  const tab = createCdpTab({ send: (method, params) => { sent.push([method, params]); return page.send(method, params); } });
  await tab.inspect?.({});
  const enable = sent.find(([method]) => method === "Network.enable");
  assert.deepEqual(enable?.[1], { maxTotalBufferSize: 0, maxResourceBufferSize: 0, maxPostDataSize: 0 });
});

test("after the debugger detaches, observers are enabled again and old requests are forgotten", async () => {
  const page = fakePage();
  const sent = [];
  const tab = createCdpTab({ send: (method, params) => { sent.push(method); return page.send(method, params); } });
  await tab.inspect?.({});
  tab.handleEvent("Network.requestWillBeSent", { requestId: "stuck", type: "Fetch", request: { url: "https://example.test/poll" } });
  tab.detached();
  await tab.inspect?.({});
  assert.equal(sent.filter((method) => method === "Network.enable").length, 2);
});

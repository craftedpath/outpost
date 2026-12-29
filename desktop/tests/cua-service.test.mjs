import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createCuaService, combineBrowserRuntimes, combineComputerRuntime, connectPackedCuaMcp, jpegSize, packedCuaLaunch, CUA_CURSOR_CONFIG, CUA_KEY_GAP_MS, CUA_SESSION_REFRESH_MS } from "../electron/computers/cua-service.mjs";
import { CUA_RUST_VERSION, CUA_SOURCE_COMMIT, CUA_VERSION, validManifest } from "../scripts/prepare-cua.mjs";

function fixture({ now = () => Date.now(), granted = true, connectFailure = false, desktop = false, toolNames = ["get_browser_state", "browser_cdp", "launch_app", "clipboard_read"], startFailure = null, packedHandler = null } = {}) {
  const calls = [];
  const packedCalls = [];
  const packedClients = [];
  let enabled = true;
  let desktopOn = desktop;
  let paused = false;
  let requests = 0;
  let live = null;
  let viewCounter = 0;
  const client = {
    async listTools() { return { tools: toolNames.map((name) => ({ name, inputSchema: { type: "object", properties: { pid: {}, session: {}, window_id: {}, target_id: {}, tab_id: {}, scope: {}, delivery_mode: {}, path: {}, topic: {} } } })) }; },
    async close() { calls.push("close"); },
    async callTool({ name, arguments: input }) {
      calls.push({ name, input });
      const outputs = {
        browser_prepare: { prepared_pid: 42 },
        list_windows: { windows: [{ window_id: 7 }] },
        get_browser_state: { status: "ok", binding_quality: "exact", mutation_allowed: true, target_id: "owned", tabs: [{ tab_id: "tab" }] },
        browser_cdp: { status: "ok" },
      };
      return { structuredContent: outputs[name], content: [] };
    },
  };
  const makePackedClient = (grant) => {
    const channel = grant.foreground ? "fg" : "bg";
    const packed = {
      async listTools() {
        return {
          tools: [
            { name: "apps", description: "List or select apps.", inputSchema: { type: "object", properties: { select: { type: "integer" }, launch: { type: "string" }, focus: { type: "boolean" } }, additionalProperties: false } },
            { name: "computer", description: "Observe and act in batches.", inputSchema: { type: "object", properties: { view: { type: "integer" }, actions: { type: "array" }, stop: { type: "boolean" }, replay: { type: "boolean" }, query: { type: "string" } }, additionalProperties: false } },
            { name: "browser", description: "Packed browser.", inputSchema: { type: "object", properties: {} } },
            { name: "recording", description: "Packed recording.", inputSchema: { type: "object", properties: {} } },
          ],
        };
      },
      async close() { packedCalls.push(`${channel}:close`); },
      async callTool({ name, arguments: input }, _schema, options) {
        packedCalls.push({ channel, name, input });
        if (packedHandler) {
          const custom = await packedHandler({ channel, name, input, options });
          if (custom !== undefined) return custom;
        }
        if (name === "apps") {
          if (input.select) return { content: [{ type: "text", text: `Selected Notes (pid ${input.select}). Observe it with computer({}).` }] };
          if (input.launch) return { content: [{ type: "text", text: `Selected ${input.launch} (pid 99). Observe it with computer({}).` }] };
          return { content: [{ type: "text", text: 'Apps with visible windows, frontmost first: [{"pid":1,"app":"Outpost","windows":1,"title":"Outpost"},{"pid":99,"app":"Notes","windows":1,"title":"Draft"}]. Selected: none. Select one with {"select":PID}.' }] };
        }
        if (name === "computer") {
          if (input.stop) return { content: [{ type: "text", text: "Stopped. No actions sent. Previews discarded." }], _meta: { "ai.cua/live": { view: null, attempted: 0, completed: 0 } } };
          viewCounter += 1;
          const frames = input.replay
            ? [{ type: "image", mimeType: "image/jpeg", data: "ZnJhbWUx" }, { type: "image", mimeType: "image/jpeg", data: "ZnJhbWUy" }]
            : [{ type: "image", mimeType: "image/jpeg", data: "ZnJhbWUy" }];
          return {
            content: [{ type: "text", text: `View ${viewCounter} (${channel})` }, ...frames],
            _meta: { "ai.cua/live": { view: viewCounter, window: 7, attempted: input.actions?.length || 0, completed: input.actions?.length || 0 } },
          };
        }
        return { content: [] };
      },
    };
    packedClients.push(packed);
    return packed;
  };
  const host = {
    async start() { calls.push("start"); if (startFailure) throw startFailure; live = { generation: "1", mcp: { args: ["mcp", "--embedded", "--socket", "/tmp/mock-cua.sock"] } }; return live; },
    async stop() { calls.push("stop"); live = null; },
    uniffiDestroy() { calls.push("destroy"); },
    connection() { return live ?? undefined; },
    waitForExit() { throw new Error("waitForExit leaks a libuv handle per poll; watch connection() instead."); },
  };
  const service = createCuaService({
    binaryPath: "/bundled/cua-driver", platform: "darwin", exitCheckMs: 5,
    enabled: () => enabled, paused: () => paused, checkBinary: async () => {},
    desktopEnabled: () => desktopOn, protectedPids: () => new Set([1, 2]),
    loadSdk: async () => ({
      currentMacOsPermissionStatus: () => ({ accessibility: granted, screenRecording: granted }),
      requestMacOsPermissions: () => { requests++; },
      EmbeddedPermissionMode: { Standard: 0 },
      EmbeddedDriverHostOptions: { new: (value) => value },
      EmbeddedCuaDriverHost: { withOptions: (options) => {
        assert.equal(options.permissionMode, 0);
        assert.equal(options.dangerouslyBypassApprovals, false);
        // The embedded host refuses any variable outside its allowlist.
        assert.deepEqual(options.environment, [{ name: "CUA_DRIVER_KEY_GAP_MS", value: CUA_KEY_GAP_MS }]);
        return host;
      } },
    }),
    connect: async () => { if (connectFailure) throw new Error("Connection failed"); return client; },
    connectPacked: async (_config, grant) => makePackedClient(grant),
    now,
  });
  return { service, calls, packedCalls, packedClients, client, setEnabled: (value) => { enabled = value; }, setDesktop: (value) => { desktopOn = value; }, setPaused: (value) => { paused = value; }, requests: () => requests, exit: () => { live = null; } };
}

test("missing OS grants never launch the driver or request permissions implicitly", async () => {
  const f = fixture({ granted: false });
  const runtime = await f.service.runtime();
  assert.deepEqual(runtime.tools.map((tool) => tool.name), ["cua_browser_open"]);
  await assert.rejects(runtime.executeTool("cua_browser_open"), /Accessibility/);
  assert.equal(f.requests(), 0);
  assert.deepEqual(f.calls, []);
  await f.service.requestPermissions();
  assert.equal(f.requests(), 1);
  await f.service.dispose();
});

test("only browser tools attach and all actions bind to the dedicated profile", async () => {
  const f = fixture();
  const runtime = await f.service.runtime();
  assert.deepEqual(runtime.tools.map((tool) => tool.name), ["cua_browser_open", "cua_browser_guide", "cua_browser_batch", "cua_get_browser_state", "cua_browser_cdp"]);
  assert.equal(runtime.tools[3].parameters.properties.pid, undefined);
  await assert.rejects(runtime.executeTool("cua_browser_cdp", { target_id: "other" }), /exact target/);
  await runtime.executeTool("cua_browser_open");
  const session = f.calls.find((call) => call.name === "start_session").input.session;
  assert.match(session, /^outpost-browser-/);
  assert.deepEqual(f.calls.find((call) => call.name === "browser_prepare").input, { allow_launch: true, profile: { mode: "isolated_named", name: "orbit" }, session });
  await runtime.executeTool("cua_browser_cdp", { target_id: "owned", tab_id: "tab" });
  assert.equal(f.calls.find((call) => call.name === "browser_cdp").input.session, session);
  await assert.rejects(runtime.executeTool("cua_browser_cdp", { target_id: "owned", pid: 99 }), /exact target/);
  f.setPaused(true);
  await assert.rejects(runtime.executeTool("cua_browser_cdp", { target_id: "owned" }), /paused/);
  f.setPaused(false);
  f.setEnabled(false);
  await assert.rejects(runtime.executeTool("cua_browser_open"), /Turn on/);
  await f.service.dispose();
  assert.deepEqual(f.calls.slice(-3), ["close", "stop", "destroy"]);
});

test("the session starts with only the settings Cua 0.88 accepts", async () => {
  const f = fixture();
  const runtime = await f.service.runtime();
  await runtime.executeTool("cua_browser_open");
  const configIndex = f.calls.findIndex((call) => call.name === "set_config");
  const sessionIndex = f.calls.findIndex((call) => call.name === "start_session");
  assert.ok(configIndex >= 0 && configIndex < sessionIndex, "the badge is off before the session shows a cursor");
  assert.deepEqual(f.calls[configIndex].input, CUA_CURSOR_CONFIG);
  assert.deepEqual(Object.keys(f.calls[sessionIndex].input), ["session"], "cursor_theme and cursor_motion are refused");
  await f.service.dispose();
});

test("the background helper stays inside Outpost's daemon", () => {
  const launch = packedCuaLaunch({ command: "/bundled/cua-driver", args: ["mcp", "--embedded", "--socket", "/tmp/s.sock"] });
  assert.equal(launch.command, "/bundled/cua-driver");
  assert.deepEqual(launch.args.slice(0, 3), ["mcp", "--socket", "/tmp/s.sock"]);
  assert.ok(launch.args.includes("--image-format"), "the packed tools need a packed option in embedded mode");
  assert.equal(launch.env.CUA_DRIVER_EMBEDDED, "1", "never launches a standalone Cua app");
  assert.throws(() => packedCuaLaunch({ command: "x", args: ["mcp"] }), /socket path/);
});

test("foreground control opens a session on the daemon's socket and unwraps its records", async () => {
  const directory = await mkdtemp(join(tmpdir(), "outpost-cua-"));
  const path = join(directory, "s.sock");
  const received = [];
  let accept = true;
  const server = createServer((socket) => {
    let sequence = 0;
    createInterface({ input: socket }).on("line", (line) => {
      const message = JSON.parse(line);
      received.push(message);
      if (message.method === "session_begin") return socket.write(accept
        ? ` ${JSON.stringify({ ok: true, result: { session_begin: true, version: 1, session: "mcp-1", mapping: "scm_rights" } })}\n`
        : `${JSON.stringify({ ok: false, error: "invalid daemon protocol or grant" })}\n`);
      if (message.id === undefined) return;
      const result = message.method === "initialize"
        ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "cua", version: "1" } }
        : { content: [{ type: "text", text: "Café" }, { type: "image", mimeType: "image/jpeg", data: { w: 3, h: 2, n: 9 } }], _meta: { "ai.cua/live": { view: 1 } } };
      const bytes = Buffer.from(`${JSON.stringify({ q: ++sequence, reply: { jsonrpc: "2.0", id: message.id, result } })}\n`);
      // Split inside the two-byte character.
      const split = bytes.indexOf(0xc3) + 1 || 5;
      socket.write(bytes.subarray(0, split));
      setTimeout(() => socket.write(bytes.subarray(split)), 5);
    });
  });
  await new Promise((resolve) => server.listen(path, resolve));
  const configuration = { command: "unused", args: ["mcp", "--socket", path] };
  try {
    const client = await connectPackedCuaMcp(configuration, { foreground: true });
    assert.deepEqual(received[0], { method: "session_begin", args: { version: 1, surface: { kind: "live", pid: null, foreground: true, image: { format: "jpeg", quality: 75 } } } });
    const result = await client.callTool({ name: "computer", arguments: {} });
    assert.deepEqual(result.content, [{ type: "text", text: "Café" }]);
    assert.deepEqual(result._meta["outpost/pending-image"], { width: 3, height: 2 });
    await client.close();
    accept = false;
    await assert.rejects(connectPackedCuaMcp(configuration, { foreground: true }), /invalid daemon protocol/);
  } finally { server.close(); await rm(directory, { recursive: true, force: true }); }
});

test("a foreground view gets its screenshot only when the size matches", async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 2, 0, 3, 1, 1, 0x11, 0]).toString("base64");
  assert.deepEqual(jpegSize(jpeg), { width: 3, height: 2 });
  assert.equal(jpegSize("ZnJhbWUy"), null);
  let width = 3;
  const f = fixture({ desktop: true, packedHandler: ({ channel, name, input }) => {
    if (name !== "computer" || input.stop) return undefined;
    if (channel === "bg") return { content: [{ type: "image", mimeType: "image/jpeg", data: jpeg }] };
    return { content: [{ type: "text", text: "View 4" }], _meta: { "ai.cua/live": { view: 4, window: 7 }, "outpost/pending-image": { width, height: 2 } } };
  } });
  const runtime = await f.service.desktopRuntime();
  await runtime.executeTool("computer_apps", { select: 99 });
  const look = () => runtime.executeTool("computer_live", { delivery_mode: "foreground", max_width: 800 }, { approvedForeground: true });
  const matched = await look();
  assert.equal(matched.imageDataUrl, `data:image/jpeg;base64,${jpeg}`);
  assert.equal(JSON.parse(matched.text).live.view, 4);
  assert.deepEqual(f.packedCalls.at(-1), { channel: "bg", name: "computer", input: { window: 7, max_width: 800, format: "jpeg", image_only: true } });
  width = 5;
  const mismatched = await look();
  assert.equal(mismatched.imageDataUrl, undefined);
  assert.match(mismatched.text, /screenshot of this view is unavailable/);
  await f.service.dispose();
});

test("a packed helper that dies is started again by the next call", async () => {
  const f = fixture({ desktop: true });
  const runtime = await f.service.desktopRuntime();
  await runtime.executeTool("computer_apps", { select: 99 });
  assert.equal(f.packedClients.length, 1);
  f.packedClients[0].onclose();
  await runtime.executeTool("computer_apps", {});
  assert.equal(f.packedClients.length, 2);
  await assert.rejects(runtime.executeTool("computer_live", { delivery_mode: "foreground" }, { approvedForeground: true }), /Select a target app/, "the new helper has no selected app");
  await f.service.dispose();
});

test("an idle session is started again before the next action", async () => {
  let clock = 1_000;
  const f = fixture({ now: () => clock });
  const runtime = await f.service.runtime();
  await runtime.executeTool("cua_browser_open");
  const starts = () => f.calls.filter((call) => call.name === "start_session");
  assert.equal(starts().length, 1);
  clock += CUA_SESSION_REFRESH_MS - 1;
  await runtime.executeTool("cua_browser_cdp", { target_id: "owned", tab_id: "tab" });
  assert.equal(starts().length, 1, "a busy session is left alone");
  clock += CUA_SESSION_REFRESH_MS * 6;
  await runtime.executeTool("cua_browser_cdp", { target_id: "owned", tab_id: "tab" });
  assert.equal(starts().length, 2);
  assert.deepEqual(starts()[1].input, starts()[0].input);
  const restart = f.calls.indexOf(starts()[1]);
  assert.equal(f.calls.slice(restart).findIndex((call) => call.name === "browser_cdp"), 1, "the session is back before the action runs");
  await f.service.dispose();
});

test("a driver that refuses to start reports its own reason, not just the error tag", async () => {
  const refusal = Object.assign(new Error("EmbeddedDriverError.Configuration"), { inner: { reason: "environment variable X is not in the embedded safe allowlist" } });
  const f = fixture({ desktop: true, startFailure: refusal });
  const runtime = await f.service.desktopRuntime();
  assert.equal(runtime.ready, false);
  assert.equal(runtime.reason, "EmbeddedDriverError.Configuration: environment variable X is not in the embedded safe allowlist");
  await f.service.dispose();
});

test("connection failure closes the native host and preserves ordinary tool availability", async () => {
  const f = fixture({ connectFailure: true });
  const runtime = await f.service.runtime();
  assert.equal(runtime.tools.length, 1);
  assert.match((await f.service.status()).error, /Connection failed/);
  assert.deepEqual(f.calls, ["start", "stop", "destroy"]);
  await f.service.dispose();
});

test("unexpected exit invalidates all target capabilities without replay", async () => {
  const f = fixture();
  const runtime = await f.service.runtime();
  await runtime.executeTool("cua_browser_open");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal((await f.service.status()).running, true, "a live driver is not mistaken for an exit");
  f.exit();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const status = await f.service.status();
  assert.equal(status.running, false);
  assert.match(status.error, /stopped unexpectedly/);
  await assert.rejects(runtime.executeTool("cua_browser_cdp", { target_id: "owned" }), /exact target/);
  await f.service.dispose();
});

test("abort is checked before browser setup and native input", async () => {
  const f = fixture();
  const runtime = await f.service.runtime();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(runtime.executeTool("cua_browser_open", {}, { signal: controller.signal }), /abort/i);
  assert.equal(f.calls.some((call) => call.name === "browser_prepare"), false);
  await f.service.dispose();
});

test("combined runtime preserves the existing Code preview route", async () => {
  const original = { tools: [{ name: "browser_tabs" }], executeTool: () => "existing" };
  const cua = { tools: [{ name: "cua_browser_open" }], executeTool: () => "cua" };
  const runtime = combineBrowserRuntimes(original, cua);
  assert.deepEqual(runtime.tools.map(tool => tool.name), ["browser_tabs", "cua_browser_open"]);
  assert.equal(runtime.executeTool("browser_tabs"), "existing");
  assert.equal(runtime.executeTool("cua_browser_open"), "cua");
});

test("a packaged Cua build must match the pinned source, target and binary", () => {
  const binary = Buffer.from("Cua test binary");
  const manifest = { version: CUA_VERSION, sourceCommit: CUA_SOURCE_COMMIT, rustVersion: CUA_RUST_VERSION,
    target: "aarch64-apple-darwin", binarySha256: createHash("sha256").update(binary).digest("hex") };
  assert.equal(validManifest(manifest, binary, "arm64"), true);
  assert.equal(validManifest(manifest, binary, "x64"), false);
  assert.equal(validManifest(manifest, Buffer.from("other"), "arm64"), false);
  assert.equal(validManifest({ ...manifest, sourceCommit: "unverified" }, binary, "arm64"), false);
  assert.equal(validManifest({ ...manifest, rustVersion: "1.0.0" }, binary, "arm64"), false);
});

test("the Cua SDK and its resolved package match the source build version", async () => {
  const lockFile = new URL("../package-lock.json", import.meta.url);
  const { packages } = JSON.parse(await readFile(lockFile, "utf8"));
  assert.equal(packages[""].dependencies["@trycua/cua-driver"], CUA_VERSION);
  assert.equal(packages["node_modules/@trycua/cua-driver"].version, CUA_VERSION);
});

test("native input is scoped, observed, and never exposes process or desktop overrides", async () => {
  const f = fixture();
  f.client.listTools = async () => ({ tools: ["get_window_state", "press_key"].map((name) => ({ name, inputSchema: { type: "object", properties: { pid: {}, window_id: {}, session: {}, target: {}, scope: {}, key: {}, delivery_mode: {}, post_action_wait: {}, locked_input: {} }, required: ["pid"] } })) });
  const runtime = await f.service.runtime();
  await runtime.executeTool("cua_browser_open");
  const keyTool = runtime.tools.find((tool) => tool.name === "cua_press_key");
  assert.equal(keyTool.parameters.properties.locked_input, undefined);
  assert.equal(keyTool.parameters.properties.target, undefined);
  assert.equal(keyTool.parameters.properties.scope, undefined);
  assert.equal(keyTool.parameters.properties.post_action_wait, undefined);
  await assert.rejects(runtime.executeTool("cua_press_key", { target_id: "owned", key: "return" }), /Inspect/);
  await runtime.executeTool("cua_get_window_state", { target_id: "owned" });
  await runtime.executeTool("cua_press_key", { target_id: "owned", key: "return" });
  const input = f.calls.find((call) => call.name === "press_key").input;
  assert.equal(input.pid, 42);
  assert.equal(input.window_id, 7);
  assert.equal(input.delivery_mode, "background");
  await assert.rejects(runtime.executeTool("cua_press_key", { target_id: "owned", key: "return", target: { kind: "desktop" } }), /exact target/);
  await assert.rejects(runtime.executeTool("cua_press_key", { target_id: "owned", key: "return", post_action_wait: "none" }), /exact target/);
  await assert.rejects(runtime.executeTool("cua_press_key", { target_id: "owned", key: "return", locked_input: true }), /exact target/);
  await assert.rejects(runtime.executeTool("cua_press_key", { target_id: "owned", key: "return" }), /Inspect/);
  await f.service.dispose();
});

test("reading a browser window refreshes the exact bound target", async () => {
  const f = fixture();
  const runtime = await f.service.runtime();
  const tool = runtime.tools.find((item) => item.name === "cua_get_browser_state");
  assert.deepEqual(Object.keys(tool.parameters.properties), ["target_id"]);
  await runtime.executeTool("cua_browser_open");
  await runtime.executeTool("cua_get_browser_state", { target_id: "owned" });
  const { session, ...input } = f.calls.filter((call) => call.name === "get_browser_state").at(-1).input;
  assert.match(session, /^outpost-browser-/);
  assert.deepEqual(input, { pid: 42, window_id: 7, refresh_target_id: "owned" });
  await f.service.dispose();
});

test("page screenshots reach the model as images and accessibility trees as an outline", async () => {
  const f = fixture();
  const runtime = await f.service.runtime();
  await runtime.executeTool("cua_browser_open");
  const original = f.client.callTool;
  const results = {
    "Page.captureScreenshot": { data: "iVBORw0KGgo=" },
    "Accessibility.getFullAXTree": { nodes: [
      { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Form" }, childIds: ["2"], backendDOMNodeId: 5 },
      { nodeId: "2", parentId: "1", role: { value: "textbox" }, name: { value: "Name" }, value: { value: "Ada" }, backendDOMNodeId: 9 },
    ] },
    "Runtime.evaluate": { result: { type: "number", value: 3 } },
  };
  f.client.callTool = async (request) => request.name === "browser_cdp"
    ? { structuredContent: { status: "ok", nav_epoch: 1, result: results[request.arguments.method] }, content: [{ type: "text", text: JSON.stringify(results[request.arguments.method]) }] }
    : original(request);
  const read = (method) => runtime.executeTool("cua_browser_cdp", { target_id: "owned", tab_id: "tab", method });
  const picture = await read("Page.captureScreenshot");
  assert.equal(picture.imageDataUrl, "data:image/png;base64,iVBORw0KGgo=");
  assert.doesNotMatch(picture.text, /iVBORw0KGgo/, "the image is not repeated as text");
  const tree = JSON.parse((await read("Accessibility.getFullAXTree")).text);
  assert.equal(tree.result.outline, '[5] RootWebArea "Form"\n  [9] textbox "Name" value="Ada"');
  assert.deepEqual(tree.messages, []);
  assert.equal(JSON.parse((await read("Runtime.evaluate")).text).result.result.value, 3);
  await f.service.dispose();
});

test("window reads always ask for structured elements the model cannot turn off", async () => {
  const f = fixture();
  f.client.listTools = async () => ({ tools: [{ name: "get_window_state", inputSchema: { type: "object", properties: { pid: {}, window_id: {}, tree_format: {}, since: {}, query: {} }, required: ["pid", "window_id"] } }] });
  const runtime = await f.service.runtime();
  await runtime.executeTool("cua_browser_open");
  assert.deepEqual(Object.keys(runtime.tools.find((tool) => tool.name === "cua_get_window_state").parameters.properties).sort(), ["query", "target_id"]);
  await runtime.executeTool("cua_get_window_state", { target_id: "owned" });
  assert.equal(f.calls.find((call) => call.name === "get_window_state").input.tree_format, "elements");
  await assert.rejects(runtime.executeTool("cua_get_window_state", { target_id: "owned", since: "latest" }), /exact target/);
  await f.service.dispose();
});

test("batches stop at refusal without dispatching or replaying later actions", async () => {
  const f = fixture();
  const runtime = await f.service.runtime();
  await runtime.executeTool("cua_browser_open");
  const original = f.client.callTool;
  f.client.callTool = async (request) => request.name === "browser_cdp" ? { structuredContent: { effect: "refused" }, content: [] } : original(request);
  const result = JSON.parse((await runtime.executeTool("cua_browser_batch", { steps: [
    { name: "cua_browser_cdp", arguments: { target_id: "owned", tab_id: "tab" } },
    { name: "cua_get_browser_state", arguments: { target_id: "owned", tab_id: "tab" } },
  ] })).text);
  assert.equal(result.stopped, true);
  assert.equal(result.completed, 0);
  assert.equal(result.results.length, 1);
  await f.service.dispose();
});

test("model arguments cannot carry Cua's private approval fields", async () => {
  const f = fixture();
  const runtime = await f.service.runtime();
  await runtime.executeTool("cua_browser_open");
  await assert.rejects(runtime.executeTool("cua_browser_cdp", { target_id: "owned", tab_id: "tab", method: "Runtime.evaluate", _cua_approved: true }), /exact target/);
  await assert.rejects(runtime.executeTool("cua_browser_cdp", { target_id: "owned", tab_id: "tab", method: "Page.bringToFront", delivery_mode: "foreground" }), /requires Outpost approval/);
  assert.equal(f.calls.some((call) => call.name === "browser_cdp"), false);
  await f.service.dispose();
});

test("the user Browser button shows only the dedicated exact native window", async () => {
  const f = fixture();
  await f.service.show();
  const show = f.calls.find((call) => call.name === "bring_to_front");
  assert.deepEqual(show.input, { pid: 42, window_id: 7 });
  const runtime = await f.service.runtime();
  assert.equal(runtime.tools.some((tool) => tool.name === "cua_bring_to_front"), false);
  await f.service.dispose();
});

test("official Cua guides are allowlisted and digest-verified before model use", async () => {
  const f = fixture();
  const uri = "skill://cua-driver/BROWSER.md";
  const text = "Official test browser instructions";
  f.client.request = async () => ({ skill: { resources: [{ uri, size: Buffer.byteLength(text), digest: `sha256:${createHash("sha256").update(text).digest("hex")}` }] } });
  f.client.readResource = async () => ({ contents: [{ uri, text }] });
  const runtime = await f.service.runtime();
  assert.match((await runtime.executeTool("cua_browser_guide", { topic: "browser" })).text, /Official test browser instructions/);
  await assert.rejects(runtime.executeTool("cua_browser_guide", { topic: "../../private" }), /Choose/);
  f.client.readResource = async () => ({ contents: [{ uri, text: "Modified instructions" }] });
  await assert.rejects(runtime.executeTool("cua_browser_guide", { topic: "browser" }), /integrity/);
  await f.service.dispose();
});

test('compact Cua discovery preserves the guarded batch execution path', async () => {
  const {compactCuaRuntime} = await import('../electron/computers/cua-service.mjs');
  const calls = [];
  const original = {
    tools: ['cua_browser_open','cua_browser_guide','cua_browser_batch','cua_press_key'].map(name => ({name,parameters:{type:'object'}})),
    executeTool: async (...args) => {calls.push(args);return {text:'done'};},
  };
  const compact = compactCuaRuntime(original);
  assert.ok(!compact.tools.some(tool => tool.name === 'cua_press_key'));
  assert.ok(!compact.tools.some(tool => tool.name === 'cua_browser_open'));
  assert.throws(()=>compact.executeTool('cua_browser_tools',{}),/limitation/);
  assert.match((await compact.executeTool('cua_browser_tools',{reason:'The task requires native browser UI.'})).text,/cua_press_key/);
  const options = {approvedForeground:true};
  await compact.executeTool('cua_browser_batch',{steps:[{name:'cua_press_key',arguments:{key:'Enter'}}]},options);
  assert.equal(calls.length,1);assert.equal(calls[0][2],options);
  assert.throws(()=>compact.executeTool('cua_press_key',{}),/guarded|batch/);
});

const DESKTOP_DRIVER_TOOLS = ["get_browser_state", "list_windows", "get_window_state", "click", "launch_app", "bring_to_front", "invoke_menu", "kill_app", "clipboard_read", "run_script", "run_steps", "move_cursor"];

test("computer use is absent until the user turns it on", async () => {
  const f = fixture({ toolNames: DESKTOP_DRIVER_TOOLS });
  assert.equal(await f.service.desktopRuntime(), null);
  assert.deepEqual(f.calls, []);
  await f.service.dispose();
});

test("computer use explains missing macOS grants without starting the driver", async () => {
  const f = fixture({ granted: false, desktop: true, toolNames: DESKTOP_DRIVER_TOOLS });
  const runtime = await f.service.desktopRuntime();
  assert.equal(runtime.ready, false);
  assert.match(runtime.reason, /Accessibility|Screen Recording/);
  assert.deepEqual(runtime.tools, []);
  assert.deepEqual(f.calls, []);
  await f.service.dispose();
});

test("computer use exposes Cua's packed live loop plus safe companion tools", async () => {
  const f = fixture({
    desktop: true,
    toolNames: DESKTOP_DRIVER_TOOLS,
  });
  f.setEnabled(false); // Browser Use off: computer use still runs on its own.
  const runtime = await f.service.desktopRuntime();
  assert.equal(runtime.ready, true);
  assert.deepEqual(
    runtime.tools.map((tool) => tool.name),
    ["computer_apps", "computer_live", "computer_bring_to_front", "computer_invoke_menu"],
  );
  const appsTool = runtime.tools.find((tool) => tool.name === "computer_apps");
  const liveTool = runtime.tools.find((tool) => tool.name === "computer_live");
  const menuTool = runtime.tools.find((tool) => tool.name === "computer_invoke_menu");
  assert.deepEqual(appsTool.policy, { source: "computer", effect: "read" });
  assert.equal(appsTool.parameters.properties.focus, undefined, "raising an app goes through computer_bring_to_front");
  await assert.rejects(runtime.executeTool("computer_apps", { select: 99, focus: true }), /computer_bring_to_front/);
  assert.deepEqual(liveTool.policy, { source: "computer", effect: "desktop" });
  assert.deepEqual(liveTool.parameters.properties.delivery_mode.enum, ["background", "foreground"]);
  assert.equal(menuTool.parameters.properties.session, undefined);
  assert.equal(menuTool.parameters.properties.scope, undefined);
  assert.ok(menuTool.parameters.required.includes("pid"));
  await f.service.dispose();
});

test("packed computer loop filters Outpost, runs background batches, gates foreground, and cancels on abort", async () => {
  let abortSeen = false;
  const f = fixture({
    desktop: true,
    toolNames: DESKTOP_DRIVER_TOOLS,
    packedHandler: async ({ name, input, options }) => {
      if (name === "computer" && input.query === "hang") {
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            abortSeen = true;
            reject(new Error("aborted"));
          }, { once: true });
        });
      }
      return undefined;
    },
  });
  const runtime = await f.service.desktopRuntime();

  // Listing apps strips Outpost's protected PIDs.
  const listed = await runtime.executeTool("computer_apps", {});
  const listedPayload = JSON.parse(listed.text);
  assert.doesNotMatch(listedPayload.messages[0], /"Outpost"/);
  assert.match(listedPayload.messages[0], /"Notes"/);

  // Refuses Outpost PIDs and Outpost launch names.
  await assert.rejects(runtime.executeTool("computer_apps", { select: 1 }), /Outpost's own windows/);
  await assert.rejects(runtime.executeTool("computer_apps", { select: 2 }), /Outpost's own windows/);
  await assert.rejects(runtime.executeTool("computer_apps", { launch: "Outpost" }), /cannot launch Outpost/);
  await assert.rejects(runtime.executeTool("computer_apps", { launch: "/Applications/Outpost.app" }), /cannot launch Outpost/);
  await assert.rejects(runtime.executeTool("computer_apps", { launch: "com.orbit.desktop" }), /cannot launch Outpost/);
  await assert.rejects(runtime.executeTool("computer_kill_app", { pid: 99 }), /Unknown computer use operation/);
  await assert.rejects(runtime.executeTool("computer_live", { scope: "desktop" }), /Outpost owns/);

  // Foreground requires both approval and a selected app.
  await assert.rejects(runtime.executeTool("computer_live", { delivery_mode: "foreground" }), /approval/);
  await assert.rejects(runtime.executeTool("computer_live", { delivery_mode: "foreground" }, { approvedForeground: true }), /Select a target app/);

  // Select Notes (pid 99), observe with replay frames, then execute a background batch.
  await runtime.executeTool("computer_apps", { select: 99 });
  const obs = await runtime.executeTool("computer_live", { replay: true });
  const obsPayload = JSON.parse(obs.text);
  assert.equal(obsPayload.live.view, 1);
  assert.equal(obs.imageDataUrl, "data:image/jpeg;base64,ZnJhbWUy");
  assert.deepEqual(obs.imageDataUrls, ["data:image/jpeg;base64,ZnJhbWUx", "data:image/jpeg;base64,ZnJhbWUy"]);

  const acted = await runtime.executeTool("computer_live", { view: 1, actions: [{ click: { row: 0 } }, { insert: "Hi" }], delivery_mode: "background" });
  const actedPayload = JSON.parse(acted.text);
  assert.equal(actedPayload.live.view, 2);
  assert.equal(actedPayload.live.completed, 2);
  assert.deepEqual(f.packedCalls.at(-1), { channel: "bg", name: "computer", input: { view: 1, actions: [{ click: { row: 0 } }, { insert: "Hi" }] } });

  // Approved foreground lazily opens the foreground stream, syncs the selected PID, and runs there.
  await runtime.executeTool("computer_live", { delivery_mode: "foreground" }, { approvedForeground: true });
  assert.ok(f.packedCalls.some((c) => c.channel === "fg" && c.name === "apps" && c.input.select === 99));
  assert.deepEqual(f.packedCalls.at(-1), { channel: "fg", name: "computer", input: {} });

  // Aborting an in-flight computer_live call fires computer({stop:true}) immediately.
  const controller = new AbortController();
  const pending = runtime.executeTool("computer_live", { query: "hang" }, { signal: controller.signal });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(pending, /aborted/);
  assert.equal(abortSeen, true);
  assert.ok(f.packedCalls.some((c) => c.channel === "bg" && c.name === "computer" && c.input.stop === true));

  // Explicit stop halts both streams and clears selection.
  await runtime.executeTool("computer_live", { stop: true });
  assert.ok(f.packedCalls.some((c) => c.channel === "fg" && c.name === "computer" && c.input.stop === true));
  await assert.rejects(runtime.executeTool("computer_live", { delivery_mode: "foreground" }, { approvedForeground: true }), /Select a target app/);

  // Companion legacy tools enforce pid, Outpost refusal, and foreground approval.
  await assert.rejects(runtime.executeTool("computer_invoke_menu", { pid: 1, window_id: 7, path: ["File", "Save"] }), /Outpost's own windows/);
  await assert.rejects(runtime.executeTool("computer_invoke_menu", { window_id: 7, path: ["File", "Save"] }), /pid/);
  await assert.rejects(runtime.executeTool("computer_bring_to_front", { pid: 99 }), /approval/);
  await runtime.executeTool("computer_bring_to_front", { pid: 99 }, { approvedForeground: true });
  assert.equal(f.calls.at(-1).name, "bring_to_front");

  f.setDesktop(false);
  await assert.rejects(runtime.executeTool("computer_apps", {}), /Turn on Computer use/);
  await f.service.dispose();
});

test("computer_ tools route to the desktop runtime alongside browser tools", async () => {
  const browser = { tools: [{ name: "browser_open" }], executeTool: async (name) => `browser:${name}` };
  const desktop = { tools: [{ name: "computer_live" }], executeTool: async (name) => `desktop:${name}` };
  const runtime = combineComputerRuntime(browser, desktop);
  assert.deepEqual(runtime.tools.map((tool) => tool.name), ["browser_open", "computer_live"]);
  assert.equal(await runtime.executeTool("computer_live"), "desktop:computer_live");
  assert.equal(await runtime.executeTool("browser_execute"), "browser:browser_execute");
});

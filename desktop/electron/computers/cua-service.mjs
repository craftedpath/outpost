import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { createConnection } from "node:net";
import { createHash, randomUUID } from "node:crypto";
import { EFFECT } from "../../src/toolPolicyTable.js";
import { accessibilitySnapshot } from "./browser-snapshot.mjs";

let cuaMcpDepsPromise = null;
const loadCuaMcpDeps = () => (cuaMcpDepsPromise ??= Promise.all([
  import("@modelcontextprotocol/sdk/client/index.js"),
  import("@modelcontextprotocol/sdk/client/stdio.js"),
]).then(([{ Client }, { StdioClientTransport }]) => ({ Client, StdioClientTransport })));

let skillManifestSchemaPromise = null;
const loadSkillManifestSchema = () => (skillManifestSchemaPromise ??= import("zod").then(({ z }) => (
  z.object({ skill: z.object({ resources: z.array(z.object({ uri: z.string(), digest: z.string(), size: z.number() })) }) })
)));

const NATIVE_OPERATIONS = new Set(["get_window_state", "press_key", "click", "hover", "scroll", "drag", "type_text", "set_value"]);
// post_action_wait=none (Cua 0.39+) returns before window changes are observed,
// which defeats Outpost's verify-after-every-action contract. locked_input (Cua 0.71+)
// types into a window while the screen is locked, unverified and with nobody present.
const PRIVATE_ARGUMENTS = ["pid", "window_id", "session", "scope", "target", "capture_id", "screenshot_out_file", "debug_image_out", "element_index", "snapshot_id", "post_action_wait", "locked_input"];
// Outpost reads window elements itself: it always asks for the structured rows,
// and a `since` diff would leave out tokens that are still current. A `region`
// crop (Cua 0.88+) has its own coordinates, and only the hidden capture_id says
// which image a later click was read from.
const WINDOW_STATE_PRIVATE_ARGUMENTS = ["tree_format", "since", "full_output", "display_only", "region", "coordinate_space"];
// Cua's macOS default is 8ms between synthesized key events. Its embedding guide
// measured exact read-back at 2ms; 4ms keeps margin for a loaded browser.
export const CUA_KEY_GAP_MS = "4";
export const CUA_EXIT_CHECK_MS = 2_000;

/** The driver's own reason, which UniFFI keeps in `inner` while `message` is only the tag. */
export function cuaErrorMessage(cause) {
  const reason = cause?.inner?.reason || cause?.inner?.message;
  return reason ? `${cause.message}: ${reason}` : String(cause?.message || cause);
}

/**
 * Cua 0.88 draws one fixed arrow in a color it picks per session, and refuses
 * cursor themes and motion. The only setting left is the badge under the arrow,
 * which would show an internal session id, so it stays off. Cua keeps it for
 * the whole driver, not per session.
 */
export const CUA_CURSOR_CONFIG = { "cursor.badges": "off" };
/**
 * Cua reaps a session after about five idle minutes. After this much idle time
 * Outpost calls start_session again (it is idempotent), so an action never
 * names a session that has ended.
 */
export const CUA_SESSION_REFRESH_MS = 60_000;

/**
 * Cua 0.85 replaced its page tools with one policy-filtered DevTools command.
 * Its packed `browser` tool cannot reach a browser Cua launched itself, so the
 * isolated browser stays on these two.
 */
const BROWSER_OPERATIONS = new Set(["get_browser_state", "browser_cdp"]);

/**
 * Computer use: Cua's packed live desktop loop (`apps` + `computer`) over a
 * `cua-driver mcp` helper process, paired with a tiny companion set
 * (`bring_to_front`, `invoke_menu`) on the full-registry MCP client.
 * Offered only when Settings > Computer Use is on. Outpost's own PIDs and bundle
 * are refused everywhere, and foreground control always requires Outpost approval.
 */
const DESKTOP_COMPANION_ACTIONS = new Set(["bring_to_front", "invoke_menu"]);
const DESKTOP_PRIVATE_ARGUMENTS = ["session", "scope", "target", "capture_id", "screenshot_out_file", "debug_image_out", "post_action_wait", "locked_input"];
export const DESKTOP_TOOL_PREFIX = "computer_";
export const DESKTOP_APPS_TOOL = `${DESKTOP_TOOL_PREFIX}apps`;
export const DESKTOP_LIVE_TOOL = `${DESKTOP_TOOL_PREFIX}live`;

export function loadCuaSdk() {
  // Rust's dlopen cannot resolve Electron's virtual ASAR paths.
  const sdkUrl = import.meta.resolve("@trycua/cua-driver").replace("/app.asar/", "/app.asar.unpacked/");
  return import(sdkUrl);
}
const openTool = {
  name: "cua_browser_open",
  description: "Start or reuse Outpost's Cua-owned isolated browser. Read cua_browser_guide topic=browser first. Returns exact browser targets and tabs. Work on a tab with cua_browser_cdp and verify each result. For Enter, Tab, browser chrome, and native dialogs, read the native and macos guides, inspect cua_get_window_state, then use scoped native cua_ controls. Foreground delivery requires Outpost approval. Never retry an uncertain submission automatically.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
};

const guideTool = {
  name: "cua_browser_guide",
  description: "Read the official operating instructions bundled with the installed Cua driver. Read browser before first page control. Read native and macos before native keyboard, accessibility, or pixel fallback. Outpost verifies each document against the driver skill manifest.",
  parameters: { type: "object", properties: { topic: { type: "string", enum: ["browser", "native", "macos"] } }, required: ["topic"], additionalProperties: false },
};
const guideFiles = { browser: "BROWSER.md", native: "SKILL.md", macos: "MACOS.md" };

const batchTool = {
  name: "cua_browser_batch",
  description: "Execute up to 12 ordered Cua operations in one round trip. Use current observed targets, tabs and tokens only. Stops at the first refusal, error, or uncertain native effect. Results include completed count and stop reason. Include fresh reads to verify changes. Never retry a batch blindly.",
  parameters: { type: "object", properties: { steps: { type: "array", minItems: 1, maxItems: 12, items: { type: "object", properties: { name: { type: "string" }, arguments: { type: "object" } }, required: ["name", "arguments"], additionalProperties: false } } }, required: ["steps"], additionalProperties: false },
};

function failed(result) {
  const value = structured(result);
  return Boolean(result.isError || value.status === "refused" || value.status === "error" || value.effect === "refused" || value.error);
}

function structured(result) {
  if (result.structuredContent) return result.structuredContent;
  for (const part of result.content || []) {
    if (part.type !== "text") continue;
    try { return JSON.parse(part.text); } catch { /* Some driver messages are plain text. */ }
  }
  return {};
}

/**
 * Page results the model can read: a screenshot becomes an image, and an
 * accessibility tree becomes the outline Outpost's own browser uses, with each
 * element's DevTools backendNodeId in brackets.
 */
function readablePageResult(method, result) {
  const value = structured(result);
  if (failed(result) || !value.result) return result;
  if (method === "Page.captureScreenshot" && value.result.data) {
    const { data } = value.result;
    const mimeType = data.startsWith("/9j/") ? "image/jpeg" : data.startsWith("UklGR") ? "image/webp" : "image/png";
    return { ...result, structuredContent: { ...value, result: {} }, content: [{ type: "image", mimeType, data }] };
  }
  if (method === "Accessibility.getFullAXTree" && Array.isArray(value.result.nodes)) {
    const { lines } = accessibilitySnapshot(value.result.nodes, { refFor: String });
    return { ...result, structuredContent: { ...value, result: { outline: lines.join("\n") } }, content: [] };
  }
  return result;
}

function toolResult(result, { type = "browser", title = "Cua browser" } = {}) {
  const images = (result.content || [])
    .filter((part) => part.type === "image" && part.data)
    .map((part) => `data:${part.mimeType};base64,${part.data}`);
  const live = result._meta?.["ai.cua/live"];
  return {
    text: JSON.stringify({
      ...structured(result),
      ...(live ? { live } : {}),
      isError: Boolean(result.isError),
      messages: result.content?.filter((part) => part.type === "text").map((part) => part.text),
    }),
    ...(images.length ? { imageDataUrl: images.at(-1) } : {}),
    ...(images.length > 1 ? { imageDataUrls: images } : {}),
    activity: { type, title, status: failed(result) ? "failed" : "completed" },
  };
}

/** The model-facing schema for one companion desktop operation: Outpost owns the session, and actions name their app. */
function desktopToolSchema(operation, inputSchema) {
  const schema = structuredClone(inputSchema || { type: "object", properties: {} });
  schema.properties ||= {};
  for (const key of DESKTOP_PRIVATE_ARGUMENTS) delete schema.properties[key];
  schema.required = (schema.required || []).filter((key) => !DESKTOP_PRIVATE_ARGUMENTS.includes(key));
  if (DESKTOP_COMPANION_ACTIONS.has(operation) && schema.properties.pid && !schema.required.includes("pid")) schema.required.push("pid");
  schema.additionalProperties = false;
  return schema;
}

/** Packed `apps` schema without `focus`, which raises an app and belongs to computer_bring_to_front's approval. */
function packedAppsSchema(inputSchema) {
  const schema = structuredClone(inputSchema || { type: "object", properties: {} });
  delete schema.properties?.focus;
  schema.additionalProperties = false;
  return schema;
}

/** Packed live `computer` schema, adding Outpost's approval-gated delivery_mode switch. */
function packedLiveSchema(inputSchema) {
  const schema = structuredClone(inputSchema || { type: "object", properties: {} });
  schema.properties ||= {};
  schema.properties.delivery_mode = {
    type: "string",
    enum: ["background", "foreground"],
    description: "Use background by default. For hover or when background input fails, observe first with delivery_mode foreground and no actions, then use that view with foreground actions. Outpost handles permission automatically. An ask_user answer cannot grant it.",
  };
  schema.additionalProperties = false;
  return schema;
}

export const DESKTOP_RULES = "Computer use acts on the user's real Mac apps. Outpost's own windows are off limits. Select or launch an app with computer_apps, then observe and run up to 12 guarded actions per call with computer_live (send computer_live({stop:true}) to end the watch). Background delivery is the default; foreground delivery and computer_bring_to_front need Outpost approval unless the user allowed them for this chat or always, so use them only when background delivery did not work. Never retry an uncertain action blindly. ";

function isOutpostAppLaunch(value, hostBundleId) {
  const normalized = String(value || "").trim().toLowerCase().replace(/\/+$/, "");
  if (!normalized) return false;
  if (normalized === String(hostBundleId || "").toLowerCase()) return true;
  const leaf = normalized.split(/[\\/]/).pop() || normalized;
  // An app updated in place can keep its former file name.
  return ["outpost", "outpost.app", "orbit", "orbit.app"].includes(leaf);
}

function parseSelectedPid(result) {
  for (const part of result?.content || []) {
    if (part.type !== "text") continue;
    const match = String(part.text).match(/\(pid\s+(\d+)\)/i);
    if (match) return Number(match[1]);
  }
  return null;
}

function filterProtectedAppsResult(result, protectedSet) {
  if (!protectedSet?.size || !Array.isArray(result?.content)) return result;
  let changed = false;
  const content = result.content.map((part) => {
    if (part.type !== "text") return part;
    const text = String(part.text || "");
    const start = text.indexOf("[");
    const end = text.lastIndexOf("]");
    if (start === -1 || end <= start) return part;
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (!Array.isArray(parsed)) return part;
      const filtered = parsed.filter((item) => !protectedSet.has(Number(item?.pid)));
      if (filtered.length === parsed.length) return part;
      changed = true;
      return { ...part, text: `${text.slice(0, start)}${JSON.stringify(filtered)}${text.slice(end + 1)}` };
    } catch {
      return part;
    }
  });
  return changed ? { ...result, content } : result;
}

export function daemonSocketPath(configuration) {
  const args = configuration?.args;
  if (!Array.isArray(args)) return "";
  const index = args.indexOf("--socket");
  return index >= 0 && typeof args[index + 1] === "string" ? args[index + 1] : "";
}

/**
 * Background control: the `cua-driver mcp` helper that serves the packed `apps`
 * and `computer` tools from the embedded daemon. The daemon hands screenshots
 * over as a shared-memory descriptor Node cannot receive, and the helper turns
 * them back into images. CUA_DRIVER_EMBEDDED keeps it from ever launching a
 * standalone Cua app; naming an image format keeps the packed tools on with it.
 */
export function packedCuaLaunch(configuration) {
  const socketPath = daemonSocketPath(configuration);
  if (!socketPath) throw new Error("Cua daemon socket path is unavailable for packed live control.");
  return {
    command: configuration.command,
    args: ["mcp", "--socket", socketPath, "--image-format", "jpeg", "--image-quality", "75"],
    env: { CUA_DRIVER_EMBEDDED: "1" },
  };
}

const PENDING_IMAGE = "outpost/pending-image";

/** A daemon reply as MCP: a screenshot descriptor becomes a note of the size to fetch. */
export function readDaemonReply(reply) {
  const content = reply?.result?.content;
  if (!Array.isArray(content)) return reply;
  const pending = content.findLast((part) => part.type === "image" && typeof part.data !== "string")?.data;
  if (!pending) return reply;
  return { ...reply, result: {
    ...reply.result,
    content: content.filter((part) => part.type !== "image" || typeof part.data === "string"),
    _meta: { ...reply.result._meta, [PENDING_IMAGE]: { width: pending.w, height: pending.h } },
  } };
}

/**
 * Foreground control: a session on the embedded daemon's own socket (Cua's local
 * daemon protocol v1). `cua-driver mcp` grants foreground input only to a second
 * runtime, and macOS lets one Cua process at a time capture the screen, so the
 * second one times out. Screenshots come from the background helper instead.
 */
function foregroundDaemonTransport(configuration) {
  const socketPath = daemonSocketPath(configuration);
  if (!socketPath) throw new Error("Cua daemon socket path is unavailable for packed live control.");
  let socket = null;
  let ready = false;
  const transport = {
    start: () => new Promise((resolve, reject) => {
      let pending = Buffer.alloc(0);
      const refuse = (cause) => { socket.destroy(); reject(cause); };
      socket = createConnection(socketPath);
      socket.on("error", (cause) => (ready ? transport.onerror?.(cause) : reject(cause)));
      socket.once("close", () => (ready ? transport.onclose?.() : reject(new Error("Cua closed the socket before the foreground session began."))));
      socket.once("connect", () => socket.write(`${JSON.stringify({ method: "session_begin", args: {
        version: 1, surface: { kind: "live", pid: null, foreground: true, image: { format: "jpeg", quality: 75 } },
      } })}\n`));
      socket.on("data", (chunk) => {
        pending = Buffer.concat([pending, chunk]);
        for (let end = pending.indexOf(10); end !== -1; end = pending.indexOf(10)) {
          const line = pending.subarray(0, end).toString("utf8");
          pending = pending.subarray(end + 1);
          try {
            const record = JSON.parse(line);
            if (ready) {
              const message = record.reply ? readDaemonReply(record.reply) : record.notice;
              if (message) transport.onmessage?.(message);
            } else if (record.ok && record.result?.version === 1) {
              ready = true;
              resolve();
            } else return refuse(new Error(record.error || "Cua refused the foreground session."));
          } catch (cause) {
            if (!ready) return refuse(cause);
            transport.onerror?.(cause);
          }
        }
      });
    }),
    send: (message) => new Promise((resolve, reject) => {
      if (!socket || socket.destroyed) return reject(new Error("The Cua foreground session is closed."));
      socket.write(`${JSON.stringify(message)}\n`, (cause) => (cause ? reject(cause) : resolve()));
    }),
    async close() { socket?.end(); },
  };
  return transport;
}

/** Width and height of a base64 JPEG, or null. */
export function jpegSize(data) {
  const bytes = Buffer.from(String(data), "base64");
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return null;
  for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff; at += 2 + bytes.readUInt16BE(at + 2)) {
    const marker = bytes[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
  }
  return null;
}

export async function connectPackedCuaMcp(configuration, { foreground = false } = {}) {
  const { Client, StdioClientTransport } = await loadCuaMcpDeps();
  const transport = foreground
    ? foregroundDaemonTransport(configuration)
    : new StdioClientTransport({ ...packedCuaLaunch(configuration), stderr: "ignore" });
  const client = new Client({ name: foreground ? "outpost-desktop-live-fg" : "outpost-desktop-live", version: "0.1.0" });
  try {
    await client.connect(transport, { timeout: 15_000 });
    return client;
  } catch (cause) {
    await transport.close().catch(() => {});
    throw cause;
  }
}

export async function connectCuaMcp(configuration) {
  const { Client, StdioClientTransport } = await loadCuaMcpDeps();
  const transport = new StdioClientTransport({
    command: configuration.command,
    args: configuration.args,
    env: Object.fromEntries(configuration.environment.map(({ name, value }) => [name, value])),
    stderr: "pipe",
  });
  const client = new Client({ name: "outpost-browser", version: "0.1.0" });
  try {
    await client.connect(transport, { timeout: 15_000 });
    return client;
  } catch (error) {
    await transport.close();
    throw error;
  }
}

export function createCuaService({
  binaryPath, enabled, paused, onChange = () => {}, platform = process.platform,
  desktopEnabled = () => false, protectedPids = () => new Set([process.pid]),
  hostBundleId = "com.orbit.desktop",
  loadSdk = loadCuaSdk, browserProfile = { mode: "isolated_named", name: "orbit" },
  connect = connectCuaMcp, connectPacked = connectPackedCuaMcp,
  checkBinary = () => access(binaryPath, constants.X_OK),
  exitCheckMs = CUA_EXIT_CHECK_MS,
  now = () => Date.now(),
}) {
  let host = null;
  let client = null;
  let packedClient = null;
  let packedFgClient = null;
  let startingPacked = null;
  let startingPackedFg = null;
  let connection = null;
  let exitCheck = null;
  let starting = null;
  let stopping = null;
  let disposed = false;
  let tools = [];
  let companionDesktopTools = [];
  let packedDesktopTools = [];
  let nativeSchemas = new Map();
  let error = "";
  let busy = false;
  let browserPid = null;
  let sessionId = null;
  let sessionArguments = null;
  let sessionUsedAt = 0;
  let selectedDesktopPid = null;
  let packedFgSyncedPid = null;
  const targets = new Map();
  const nativeSnapshots = new Map();

  function allDesktopTools() {
    return [...packedDesktopTools, ...companionDesktopTools];
  }

  function admitted(mode = "browser") {
    if (disposed || stopping) throw new Error("Cua is shutting down.");
    if (mode === "desktop") {
      if (!desktopEnabled()) throw new Error("Turn on Computer use in Settings first.");
      return;
    }
    if (mode === "any") {
      if (!enabled() && !desktopEnabled()) throw new Error("Turn on Browser Use or Computer use in Settings first.");
      return;
    }
    if (!enabled()) throw new Error("Turn on Browser Use in Settings first.");
    if (paused()) throw new Error("Browser control is paused. Resume it in Outpost.");
  }

  async function status() {
    try {
      if (platform !== "darwin") return { available: false, ready: false, error: "Bundled Cua is currently available on macOS." };
      await checkBinary();
      const sdk = await loadSdk();
      const permissions = sdk.currentMacOsPermissionStatus();
      return { available: true, ready: permissions.accessibility && permissions.screenRecording, running: Boolean(client), permissions, error };
    } catch (cause) {
      return { available: false, ready: false, error: cause.message };
    }
  }

  /**
   * Notices a driver that died on its own. Do not use host.waitForExit: the
   * UniFFI runtime polls that future about 19 times a second and leaks one
   * libuv async handle per poll, so after a day the main process spends all
   * its time walking millions of handles and every window stutters.
   * connection() is a synchronous read that makes no future polls.
   */
  function watchForExit(owner, generation) {
    clearInterval(exitCheck);
    exitCheck = setInterval(() => {
      if (host !== owner || stopping || disposed) {
        clearInterval(exitCheck);
        return;
      }
      if (owner.connection()?.generation === generation) return;
      clearInterval(exitCheck);
      error = "Cua stopped unexpectedly. Inspect the browser before retrying any action.";
      void stop().catch(() => {});
    }, exitCheckMs);
    exitCheck.unref?.();
  }

  async function stop() {
    if (stopping) return stopping;
    clearInterval(exitCheck);
    stopping = (async () => {
      const oldHost = host;
      const oldClient = client;
      const oldPacked = packedClient;
      const oldPackedFg = packedFgClient;
      const oldSessionId = sessionId;
      sessionId = null;
      sessionArguments = null;
      client = null;
      packedClient = null;
      packedFgClient = null;
      startingPacked = null;
      startingPackedFg = null;
      connection = null;
      browserPid = null;
      selectedDesktopPid = null;
      packedFgSyncedPid = null;
      targets.clear();
      nativeSnapshots.clear();
      tools = [];
      companionDesktopTools = [];
      packedDesktopTools = [];
      try {
        await oldPackedFg?.callTool({ name: "computer", arguments: { stop: true } }, undefined, { timeout: 3_000 }).catch(() => {});
        await oldPacked?.callTool({ name: "computer", arguments: { stop: true } }, undefined, { timeout: 3_000 }).catch(() => {});
        await oldPackedFg?.close().catch(() => {});
        await oldPacked?.close().catch(() => {});
        if (oldClient && oldSessionId) await oldClient.callTool({ name: "end_session", arguments: { session: oldSessionId } }, undefined, { timeout: 5_000 }).catch(() => {});
        try { await oldClient?.close(); } finally { await oldHost?.stop(); }
        await starting?.catch(() => {});
      } finally {
        oldHost?.uniffiDestroy();
        if (host === oldHost) host = null;
      }
    })().finally(() => { stopping = null; onChange(); });
    return stopping;
  }

  async function ensurePackedDesktop() {
    admitted("desktop");
    if (packedClient && packedDesktopTools.length) return packedClient;
    if (startingPacked) return startingPacked;
    startingPacked = (async () => {
      await start("desktop");
      const opened = await connectPacked(connection.mcp, { foreground: false });
      if (disposed || stopping) { await opened.close().catch(() => {}); throw new Error("Cua startup was canceled."); }
      const catalog = await opened.listTools();
      const appsTool = catalog.tools.find((tool) => tool.name === "apps");
      const computerTool = catalog.tools.find((tool) => tool.name === "computer");
      if (!appsTool || !computerTool) {
        await opened.close().catch(() => {});
        throw new Error("Cua packed live desktop tools (apps, computer) are unavailable.");
      }
      // A helper that dies on its own is started again by the next call.
      opened.onclose = () => { if (packedClient === opened) { packedClient = null; selectedDesktopPid = null; } };
      packedClient = opened;
      packedDesktopTools = [
        {
          name: DESKTOP_APPS_TOOL,
          description: `${DESKTOP_RULES}${appsTool.description}`,
          parameters: packedAppsSchema(appsTool.inputSchema),
          policy: { source: "computer", effect: EFFECT.Read },
        },
        {
          name: DESKTOP_LIVE_TOOL,
          description: `${DESKTOP_RULES}${computerTool.description}`,
          parameters: packedLiveSchema(computerTool.inputSchema),
          policy: { source: "computer", effect: EFFECT.Desktop },
        },
      ];
      return opened;
    })().catch((cause) => {
      error = cuaErrorMessage(cause);
      throw cause;
    }).finally(() => { startingPacked = null; });
    return startingPacked;
  }

  async function ensurePackedForeground() {
    admitted("desktop");
    if (packedFgClient) return packedFgClient;
    if (startingPackedFg) return startingPackedFg;
    startingPackedFg = (async () => {
      await start("desktop");
      const opened = await connectPacked(connection.mcp, { foreground: true });
      if (disposed || stopping) { await opened.close().catch(() => {}); throw new Error("Cua startup was canceled."); }
      opened.onclose = () => { if (packedFgClient === opened) { packedFgClient = null; packedFgSyncedPid = null; } };
      packedFgClient = opened;
      packedFgSyncedPid = null;
      return opened;
    })().finally(() => { startingPackedFg = null; });
    return startingPackedFg;
  }

  async function start(mode = "browser") {
    admitted(mode);
    if (client) return client;
    if (starting) return starting;
    starting = (async () => {
      const state = await status();
      admitted("any");
      if (!state.ready) throw new Error(state.error || "Allow Accessibility and Screen Recording for Outpost in Settings.");
      const sdk = await loadSdk();
      admitted("any");
      host = sdk.EmbeddedCuaDriverHost.withOptions(sdk.EmbeddedDriverHostOptions.new({
        binaryPath, hostBundleId,
        permissionMode: sdk.EmbeddedPermissionMode.Standard,
        approveSessionPolicy: false, dangerouslyBypassApprovals: false,
        environment: [{ name: "CUA_DRIVER_KEY_GAP_MS", value: CUA_KEY_GAP_MS }], inheritStderr: false,
      }));
      const owner = host;
      connection = await owner.start();
      if (disposed || stopping) throw new Error("Cua startup was canceled.");
      const opened = await connect(connection.mcp);
      if (disposed || stopping) { await opened.close(); throw new Error("Cua startup was canceled."); }
      client = opened;
      sessionId = `outpost-browser-${randomUUID()}`;
      await client.callTool({ name: "set_config", arguments: CUA_CURSOR_CONFIG }).catch(() => {});
      sessionArguments = { session: sessionId };
      const session = await client.callTool({ name: "start_session", arguments: sessionArguments });
      if (session.isError) throw new Error("Cua could not start its browser session.");
      sessionUsedAt = now();
      const catalog = await client.listTools();
      nativeSchemas = new Map(catalog.tools.map((tool) => [tool.name, tool.inputSchema]));
      tools = catalog.tools.filter((tool) => BROWSER_OPERATIONS.has(tool.name) || NATIVE_OPERATIONS.has(tool.name)).map((tool) => {
        const schema = structuredClone(tool.inputSchema);
        const hidden = tool.name === "get_window_state" ? [...PRIVATE_ARGUMENTS, ...WINDOW_STATE_PRIVATE_ARGUMENTS] : PRIVATE_ARGUMENTS;
        for (const key of hidden) delete schema.properties?.[key];
        schema.required = (schema.required || []).filter((key) => !hidden.includes(key));
        if (tool.name === "get_browser_state") {
          schema.properties = { target_id: { type: "string", description: "Exact target returned by cua_browser_open." } };
          schema.required = ["target_id"];
        }
        if (NATIVE_OPERATIONS.has(tool.name)) {
          schema.properties.target_id = { type: "string", description: "Exact target returned by cua_browser_open. Native actions affect its selected tab only." };
          schema.required.push("target_id");
        }
        schema.additionalProperties = false;
        if (tool.name === "get_browser_state") return { name: "cua_get_browser_state", description: "Refresh one browser window's tab list: tab_id, title, URL and which tab is active. Read page content with cua_browser_cdp.", parameters: schema };
        return { name: `cua_${tool.name}`, description: `${tool.name === "browser_cdp" ? "One DevTools command on a tab from cua_browser_open. Accessibility.getFullAXTree with no params returns an outline whose bracketed numbers are backendNodeId values for DOM.resolveNode, DOM.focus and DOM.getBoxModel. Page.captureScreenshot returns an image. " : ""}${NATIVE_OPERATIONS.has(tool.name) ? "Outpost-owned browser window only. Foreground delivery requires Outpost permission approval. Inspect with cua_get_window_state before native actions. Use cua_press_key with key=return to submit, not newline text. Verify with a fresh page read. " : ""}${tool.description}`, parameters: schema };
      });
      companionDesktopTools = catalog.tools.filter((tool) => DESKTOP_COMPANION_ACTIONS.has(tool.name)).map((tool) => ({
        name: `${DESKTOP_TOOL_PREFIX}${tool.name}`,
        description: `${DESKTOP_RULES}${tool.description}`,
        parameters: desktopToolSchema(tool.name, tool.inputSchema),
        policy: { source: "computer", effect: EFFECT.Desktop },
      }));
      watchForExit(owner, connection.generation);
      error = "";
      onChange();
      return client;
    })().catch(async (cause) => {
      error = cuaErrorMessage(cause);
      if (!stopping) {
        await client?.close().catch(() => {});
        client = null;
        await host?.stop().catch(() => {});
        host?.uniffiDestroy();
        host = null;
        connection = null;
        sessionId = null;
      }
      throw cause;
    }).finally(() => { starting = null; });
    return starting;
  }

  /** Starts the session again when Cua may have reaped it while idle. */
  async function keepSession(signal) {
    const idle = now() - sessionUsedAt;
    sessionUsedAt = now();
    if (!sessionArguments || idle < CUA_SESSION_REFRESH_MS) return;
    await client.callTool({ name: "start_session", arguments: sessionArguments }, undefined, { signal, timeout: 10_000 }).catch(() => {});
  }

  async function call(name, args, signal, mode = "browser") {
    admitted(mode);
    signal?.throwIfAborted();
    await keepSession(signal);
    const input = ["list_windows", "bring_to_front"].includes(name) ? args : { ...args, session: sessionId };
    return client.callTool({ name, arguments: input }, undefined, { signal, timeout: 60_000 });
  }

  async function open(signal) {
    if (!browserPid) {
      const prepared = await call("browser_prepare", { allow_launch: true, profile: browserProfile }, signal);
      const value = structured(prepared);
      if (prepared.isError || !Number.isSafeInteger(value.prepared_pid)) return prepared;
      browserPid = value.prepared_pid;
    }
    const windows = await call("list_windows", { pid: browserPid }, signal);
    if (windows.isError) return windows;
    const states = [];
    targets.clear();
    nativeSnapshots.clear();
    for (const window of structured(windows).windows || []) {
      const result = await call("get_browser_state", { pid: browserPid, window_id: window.window_id }, signal);
      const value = structured(result);
      if (value.status === "ok" && value.binding_quality === "exact" && value.mutation_allowed === true && value.target_id) targets.set(value.target_id, { pid: browserPid, window_id: window.window_id });
      if (targets.has(value.target_id)) states.push(value);
    }
    if (!states.length) { browserPid = null; throw new Error("No exact browser window remains. Call cua_browser_open again to prepare and bind a new browser."); }
    return { structuredContent: { windows: states }, content: [] };
  }

  async function execute(name, args, signal, approvals = {}) {
    if (name === openTool.name) return open(signal);
    if (name === guideTool.name) {
      const filename = guideFiles[args.topic];
      if (!filename) throw new Error("Choose browser, native, or macos instructions.");
      const uri = `skill://cua-driver/${filename}`;
      const skillManifestSchema = await loadSkillManifestSchema();
      const manifest = await client.request({ method: "skills/get", params: { uri: "skill://cua-driver/SKILL.md" } }, skillManifestSchema, { signal });
      const entry = manifest.skill.resources.find((resource) => resource.uri === uri);
      if (!entry) throw new Error("Cua's skill manifest is missing the requested guide.");
      const resource = await client.readResource({ uri }, { signal });
      const content = resource.contents.find((item) => item.uri === uri)?.text;
      if (typeof content !== "string" || Buffer.byteLength(content) !== entry.size || `sha256:${createHash("sha256").update(content).digest("hex")}` !== entry.digest) throw new Error("Cua operating instructions failed integrity verification.");
      return { structuredContent: { topic: args.topic, uri, digest: entry.digest, instructions: "Outpost integration: use only advertised cua_ tools. Native tools take Outpost target_id instead of pid/window_id. Browser setup, sessions and profiles are host-owned. Native snapshots exclude global menus. Foreground actions go through Outpost approval. Do not use shell commands or operate other apps.\n\n" + content }, content: [] };
    }
    if (!tools.some((tool) => tool.name === name)) throw new Error(`Unknown Cua browser operation: ${name}.`);
    if (Object.keys(args).some((key) => key.startsWith("_cua_")) || PRIVATE_ARGUMENTS.some((key) => key in args) || (name === "cua_get_window_state" && WINDOW_STATE_PRIVATE_ARGUMENTS.some((key) => key in args)) || !targets.has(args.target_id)) throw new Error("Use an exact target returned by cua_browser_open. Native delivery is browser-scoped.");
    const operation = name.slice(4);
    if (args.delivery_mode === "foreground" && !approvals.approvedForeground) throw new Error("Foreground browser control requires Outpost approval.");
    if (NATIVE_OPERATIONS.has(operation)) {
      const { target_id, ...nativeArgs } = args;
      const target = targets.get(target_id);
      const observation = nativeSnapshots.get(target_id);
      if (operation !== "get_window_state") {
        if (!observation) throw new Error("Inspect this browser with cua_get_window_state before a native action.");
        if (nativeArgs.element_token && !observation.tokens.has(nativeArgs.element_token)) throw new Error("Use a current element token inside this browser window.");
        if (["x", "y", "from_x", "from_y", "to_x", "to_y", "path"].some((key) => key in nativeArgs) && !observation.hasScreenshot) throw new Error("Get a fresh native screenshot before coordinate input.");
        const keys = [...(nativeArgs.modifiers || []), nativeArgs.key];
        if (keys.some((key) => ["cmd", "command"].includes(String(key).toLowerCase())) && nativeArgs.delivery_mode !== "foreground") throw new Error("Browser command shortcuts require explicit foreground approval; use page navigation for URLs.");
      }
      const result = await call(operation, { ...nativeArgs, ...target, ...(operation === "get_window_state" ? { tree_format: "elements" } : {}), ...(nativeSchemas.get(operation)?.properties?.delivery_mode ? { delivery_mode: nativeArgs.delivery_mode || "background" } : {}) }, signal);
      if (operation === "get_window_state" && !failed(result)) {
        const value = structured(result);
        const excluded = new Set();
        const elements = (value.elements || []).filter((element) => {
          if (element.role === "AXMenuBar" || element.role === "AXMenuBarItem" || excluded.has(element.parent_index)) {
            excluded.add(element.element_index);
            return false;
          }
          return true;
        });
        nativeSnapshots.set(target_id, { tokens: new Set(elements.map((element) => element.element_token)), hasScreenshot: result.content?.some((part) => part.type === "image") });
        result.structuredContent = { ...value, elements, tree_markdown: elements.map((element) => `${element.element_token} ${element.role} ${element.label || ""} ${element.value || ""}`).join("\n") };
        result.content = (result.content || []).filter((part) => part.type !== "text");
      } else nativeSnapshots.delete(target_id);
      return result;
    }
    nativeSnapshots.delete(args.target_id);
    if (operation === "get_browser_state") return call(operation, { ...targets.get(args.target_id), refresh_target_id: args.target_id }, signal);
    return readablePageResult(args.method, await call(operation, args, signal));
  }

  /**
   * Adds the screenshot of a foreground view, read through the background helper
   * on the same daemon. It is left out unless its size matches the view's, since
   * the agent clicks by pixel.
   */
  async function withForegroundImage(result, args, signal) {
    const { [PENDING_IMAGE]: size, ...meta } = result._meta || {};
    if (!size) return result;
    const view = { ...result, _meta: meta };
    const window = meta["ai.cua/live"]?.window;
    const picture = await packedClient?.callTool({ name: "computer", arguments: {
      ...(Number.isSafeInteger(window) ? { window } : {}), ...(args.max_width ? { max_width: args.max_width } : {}), format: "jpeg", image_only: true,
    } }, undefined, { signal, timeout: 15_000 }).catch(() => null);
    const image = picture?.isError ? null : picture?.content?.findLast((part) => part.type === "image");
    const actual = image && jpegSize(image.data);
    if (actual?.width === size.width && actual?.height === size.height) return { ...view, content: [...view.content, image] };
    return { ...view, content: [...view.content, { type: "text", text: "The screenshot of this view is unavailable. Use its rows and names, or observe again." }] };
  }

  /** One computer-use call: routes packed live control (`computer_apps`, `computer_live`) and companion tools while enforcing Outpost's PID and foreground guards. */
  async function executeDesktop(name, args, signal, approvals = {}) {
    const listed = allDesktopTools();
    if (!listed.some((tool) => tool.name === name)) throw new Error(`Unknown computer use operation: ${name}.`);
    if (Object.keys(args).some((key) => key.startsWith("_cua_") || DESKTOP_PRIVATE_ARGUMENTS.includes(key))) {
      throw new Error("Outpost owns the Cua session and screen-wide targeting. Select an app with computer_apps instead.");
    }
    const blocked = protectedPids();

    if (name === DESKTOP_APPS_TOOL) {
      if ("focus" in args) throw new Error("Use computer_bring_to_front to bring an app forward.");
      const liveClient = await ensurePackedDesktop();
      if (args.select !== undefined && blocked.has(Number(args.select))) {
        throw new Error("Computer use cannot act on or read Outpost's own windows.");
      }
      if (args.launch !== undefined && isOutpostAppLaunch(args.launch, hostBundleId)) {
        throw new Error("Computer use cannot launch Outpost.");
      }
      const result = await liveClient.callTool({ name: "apps", arguments: args }, undefined, { signal, timeout: 60_000 });
      if (args.select !== undefined || args.launch !== undefined) {
        if (!failed(result)) {
          const pid = args.select !== undefined ? Number(args.select) : parseSelectedPid(result);
          if (pid !== null && blocked.has(pid)) {
            await liveClient.callTool({ name: "computer", arguments: { stop: true } }, undefined, { timeout: 3_000 }).catch(() => {});
            selectedDesktopPid = null;
            packedFgSyncedPid = null;
            throw new Error("Computer use cannot act on or read Outpost's own windows.");
          }
          selectedDesktopPid = pid;
          if (packedFgClient && packedFgSyncedPid !== null && packedFgSyncedPid !== pid) {
            await packedFgClient.callTool({ name: "computer", arguments: { stop: true } }, undefined, { timeout: 3_000 }).catch(() => {});
          }
          packedFgSyncedPid = null;
        }
        return result;
      }
      return filterProtectedAppsResult(result, blocked);
    }

    if (name === DESKTOP_LIVE_TOOL) {
      if (selectedDesktopPid !== null && blocked.has(selectedDesktopPid)) {
        throw new Error("Computer use cannot act on or read Outpost's own windows.");
      }
      const wantsForeground = args.delivery_mode === "foreground";
      if (wantsForeground && !approvals.approvedForeground) {
        throw new Error("Foreground control of another app requires Outpost approval.");
      }
      const { delivery_mode: _deliveryMode, ...liveArgs } = args;
      const bgClient = await ensurePackedDesktop();
      if (liveArgs.stop === true) {
        selectedDesktopPid = null;
        packedFgSyncedPid = null;
        if (packedFgClient) {
          await packedFgClient.callTool({ name: "computer", arguments: { stop: true } }, undefined, { timeout: 3_000 }).catch(() => {});
        }
        return bgClient.callTool({ name: "computer", arguments: { stop: true } }, undefined, { signal, timeout: 60_000 });
      }
      if (wantsForeground && !Number.isSafeInteger(selectedDesktopPid)) {
        throw new Error("Select a target app with computer_apps before using foreground delivery.");
      }
      const activePacked = wantsForeground ? await ensurePackedForeground() : bgClient;
      if (wantsForeground && packedFgSyncedPid !== selectedDesktopPid) {
        const synced = await activePacked.callTool({ name: "apps", arguments: { select: selectedDesktopPid } }, undefined, { signal, timeout: 30_000 });
        if (failed(synced)) return synced;
        packedFgSyncedPid = selectedDesktopPid;
      }
      const onAbort = () => {
        activePacked.callTool({ name: "computer", arguments: { stop: true } }, undefined, { timeout: 3_000 }).catch(() => {});
        // Stopping also clears the helper's selected app, so the next run selects again.
        selectedDesktopPid = null;
        packedFgSyncedPid = null;
      };
      signal?.addEventListener?.("abort", onAbort, { once: true });
      try {
        const result = await activePacked.callTool({ name: "computer", arguments: liveArgs }, undefined, { signal, timeout: 60_000 });
        return wantsForeground ? await withForegroundImage(result, liveArgs, signal) : result;
      } finally {
        signal?.removeEventListener?.("abort", onAbort);
      }
    }

    const operation = name.slice(DESKTOP_TOOL_PREFIX.length);
    if (args.pid !== undefined && blocked.has(Number(args.pid))) throw new Error("Computer use cannot act on or read Outpost's own windows.");
    if (DESKTOP_COMPANION_ACTIONS.has(operation) && !Number.isSafeInteger(args.pid)) throw new Error("Name the target app's pid from computer_apps.");
    if ((operation === "bring_to_front" || args.delivery_mode === "foreground") && !approvals.approvedForeground) throw new Error("Foreground control of another app requires Outpost approval.");
    await keepSession(signal);
    const input = nativeSchemas.get(operation)?.properties?.session ? { ...args, session: sessionId } : args;
    return client.callTool({ name: operation, arguments: input }, undefined, { signal, timeout: 60_000 });
  }

  return {
    status, stop,
    async show() {
      admitted();
      if (busy) throw new Error("Wait for the current browser action to finish before showing its window.");
      busy = true;
      try {
        await start();
        await open();
        const target = targets.values().next().value;
        const result = await call("bring_to_front", target);
        if (failed(result)) throw new Error("Cua could not show its browser window.");
        return structured(result);
      } finally { busy = false; }
    },
    async requestPermissions() {
      if (platform !== "darwin") return status();
      await stop();
      const sdk = await loadSdk();
      sdk.requestMacOsPermissions();
      return status();
    },
    async runtime() {
      const state = await status();
      if (state.ready && enabled() && !paused()) await start().catch(() => {});
      return {
        tools: [openTool, ...(tools.length ? [guideTool, batchTool] : []), ...tools],
        async executeTool(name, args = {}, { signal, approvedForeground = false } = {}) {
          admitted();
          if (busy) throw new Error("Another Cua browser action is running. Inspect its result before continuing.");
          busy = true;
          try {
            await start();
            if (name === batchTool.name) {
              if (!Array.isArray(args.steps) || args.steps.length < 1 || args.steps.length > 12) throw new Error("A Cua batch requires 1 to 12 steps.");
              const results = [];
              let stopped = false;
              for (const step of args.steps) {
                try {
                  const result = await execute(step.name, step.arguments || {}, signal, { approvedForeground });
                  results.push({ name: step.name, ...toolResult(result) });
                  const value = structured(result);
                  const next = args.steps[results.length];
                  const nextIsRead = ["cua_get_browser_state", "cua_get_window_state"].includes(next?.name);
                  const uncertainNative = NATIVE_OPERATIONS.has(step.name.slice(4)) && ["unverifiable", "suspected_noop"].includes(value.effect);
                  if (failed(result) || (uncertainNative && !nextIsRead)) { stopped = true; break; }
                } catch (cause) { signal?.throwIfAborted(); results.push({ name: step.name, error: cause.message }); stopped = true; break; }
              }
              return { text: JSON.stringify({ results, completed: results.filter((item) => !item.error && item.activity?.status !== "failed").length, stopped }), ...(results.findLast((item) => item.imageDataUrl)?.imageDataUrl ? { imageDataUrl: results.findLast((item) => item.imageDataUrl).imageDataUrl } : {}) };
            }
            return toolResult(await execute(name, args, signal, { approvedForeground }));
          } finally { busy = false; }
        },
      };
    },
    /**
     * Computer use tools for one run, or null when it is off. When macOS has not
     * granted Accessibility and Screen Recording, the runtime explains that instead.
     */
    async desktopRuntime() {
      if (!desktopEnabled()) return null;
      const state = await status();
      if (state.ready) await ensurePackedDesktop().catch(() => {});
      const availableTools = allDesktopTools();
      if (!packedDesktopTools.length) {
        const reason = state.ready ? (error || "Cua Driver did not start.") : (state.error || "Outpost needs Accessibility and Screen Recording in System Settings.");
        return { ready: false, reason, tools: [], executeTool: async () => { throw new Error(reason); } };
      }
      return {
        ready: true,
        tools: availableTools,
        async executeTool(name, args = {}, { signal, approvedForeground = false } = {}) {
          admitted("desktop");
          if (busy) throw new Error("Another Cua action is running. Inspect its result before continuing.");
          busy = true;
          try {
            await ensurePackedDesktop();
            signal?.throwIfAborted();
            return toolResult(await executeDesktop(name, args, signal, { approvedForeground }), { type: "computer", title: "Computer use" });
          } finally { busy = false; }
        },
      };
    },
    async dispose() { disposed = true; await stop(); },
  };
}

export function combineBrowserRuntimes(existing, cua) {
  return {
    tools: [...existing.tools, ...cua.tools],
    executeTool(name, args, options) {
      return (name.startsWith("cua_") ? cua : existing).executeTool(name, args, options);
    },
  };
}

/** Browser tools plus computer use. computer_ names always go to the desktop runtime, whatever the browser runtime lists. */
export function combineComputerRuntime(browser, desktop) {
  return {
    tools: [...browser.tools, ...desktop.tools],
    executeTool(name, args, options) {
      return (String(name).startsWith(DESKTOP_TOOL_PREFIX) ? desktop : browser).executeTool(name, args, options);
    },
  };
}

/** Keep native fallback schemas out of the ordinary page-control prompt until needed. */
export function compactCuaRuntime(runtime) {
  const entryPoints = new Set(['cua_browser_guide', 'cua_browser_batch']);
  const catalog = {
    name: 'cua_browser_tools',
    description: 'Discover native browser fallback operations only after identifying a specific limitation of browser_execute, or a task that explicitly needs native browser UI. State that limitation in reason. Ordinary form fields, dropdowns, dates, tables, and documents use browser_execute. Cua opens a separate profile and cannot continue an existing page tab. Its open and action operations run through cua_browser_batch after reading cua_browser_guide.',
    parameters: {type: 'object', properties: {reason:{type:'string',minLength:1}}, required:['reason'], additionalProperties: false},
  };
  return {
    tools: [...runtime.tools.filter(tool => entryPoints.has(tool.name)), catalog],
    executeTool(name, args, options) {
      if (name === catalog.name) {
        if (!args?.reason?.trim()) throw new Error('Describe the page-control limitation or native browser task before loading fallback tools.');
        return Promise.resolve({text: JSON.stringify(runtime.tools)});
      }
      if (!entryPoints.has(name)) throw new Error('Read Cua operation schemas and use cua_browser_batch.');
      return runtime.executeTool(name, args, options);
    },
  };
}

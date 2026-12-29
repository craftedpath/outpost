import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sidebarThreadList } from "../src/chatArchive.js";
import { createWorkMessage, TOOL_DETAIL_LIMIT, TOOL_OUTPUT_LIMIT, updateWorkTranscript } from "../src/workTranscript.js";
import { createDraftStore } from "../src/composerDraftStore.js";

const transcript = await readFile(new URL("../src/WorkTranscript.jsx", import.meta.url), "utf8");
const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
const entry = await readFile(new URL("../src/main.jsx", import.meta.url), "utf8");

test("settled turns keep stable MessageText props so their markdown is not re-parsed per token", () => {
  assert.match(transcript, /export const WorkTranscript = memo\(WorkTranscriptView/);
  assert.doesNotMatch(transcript, /<MessageText message=\{\{/, "a fresh message object defeats the MessageText memo");
  assert.match(transcript, /<MessageText message=\{commentaryMessage\(group\)\}/);
  assert.match(transcript, /<MessageText message=\{answerMessage\}/);
  assert.match(app, /index >= lastTurnIndex \? continueSelectedRunStable : undefined/, "WorkTranscript gets a stable continue callback");
  assert.doesNotMatch(app, /conversationMessages\.slice\(index \+ 1\)\.some/, "the last-turn check is not quadratic");
});

test("the sidebar thread list is computed once per conversation object", () => {
  const conversation = { id: "a", messages: [{ id: "m1", author: "user", text: "hi" }], previousChats: [{ id: "p1", messages: [{ id: "m2", author: "user", text: "earlier" }] }] };
  const threads = sidebarThreadList(conversation);
  assert.equal(sidebarThreadList(conversation), threads);
  const updated = { ...conversation, messages: [...conversation.messages, { id: "m3", author: "bot", text: "hello" }] };
  assert.notEqual(sidebarThreadList(updated), threads);
  assert.equal(sidebarThreadList(updated)[0].messages.length, 2);
  assert.deepEqual(sidebarThreadList(null), []);
});

test("each window loads only its own surface and heavy panels stay out of the entry chunk", () => {
  assert.doesNotMatch(entry, /^import \{ (App|BrowserWindow|MitsPopover) \}/m);
  assert.doesNotMatch(entry, /MitsPopover|mits-surface/);
  assert.match(entry, /await import\("\.\/App\.jsx"\)/);
  assert.match(app, /import \{ CodeChangesPanel, CodeTerminalPanel \} from "\.\/lazyPanels\.jsx";/);
  assert.doesNotMatch(app, /from "\.\/(CodeChangesPanel|CodeTerminalPanel)"/);
});

test("Electron main-process startup defers heavy AI and MCP SDKs off the boot path", async () => {
  const [main, piHost, harness, claudeUsage, claudeModels, cuaService, shellSandbox, mcpOauth, mcpRuntime] = await Promise.all([
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/ai/pi-host.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/computers/browser-harness-runtime.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/ai/claude-code-usage.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/ai/claude-code-models.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/computers/cua-service.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/ai/shell-sandbox.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/plugins/mcp-oauth.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/plugins/mcp-runtime.mjs", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(main, /^import\s+.*from\s+["']\.\/ai\/(pi-session|claude-code-session|antigravity-session|codex-session)\.mjs["']/m);
  assert.doesNotMatch(piHost, /^import\s+.*from\s+["']\.\/pi-session\.mjs["']/m);
  assert.doesNotMatch(harness, /^import\s+.*from\s+["']@modelcontextprotocol\/sdk/m);
  assert.doesNotMatch(claudeUsage, /^import\s+.*from\s+["']@anthropic-ai\/claude-agent-sdk["']/m);
  assert.doesNotMatch(claudeModels, /^import\s+.*from\s+["']@anthropic-ai\/claude-agent-sdk["']/m);
  assert.doesNotMatch(cuaService, /^import\s+.*from\s+["'](@modelcontextprotocol\/sdk|zod)/m);
  assert.doesNotMatch(shellSandbox, /^import\s+.*from\s+["']typebox["']/m);
  assert.doesNotMatch(mcpOauth, /^import\s+.*from\s+["']@modelcontextprotocol\/sdk/m);
  assert.doesNotMatch(mcpRuntime, /^import\s+.*from\s+["']@modelcontextprotocol\/sdk/m);
});

test("composer typing state stays isolated from App, off-screen views stay lazy, and hot-path :has() rules are gone", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.doesNotMatch(app, /const \[draft, setDraft\] = useState\(""\);/);
  assert.match(app, /createDraftStore\(""\)/);
  assert.doesNotMatch(app, /from "\.\/(WorkspaceProviderViews|RoutineEditor|CanvasView|CommandPalette)"/);
  assert.doesNotMatch(styles, /\.workspace:has\(/);
  assert.doesNotMatch(styles, /\.message--bot(?:\s+\.message__bubble)?:has\(/);

  const store = createDraftStore("");
  let notifications = 0;
  const unsubscribe = store.subscribe(() => { notifications += 1; });
  store.set("hello");
  store.set("hello");
  assert.equal(store.get(), "hello");
  assert.equal(notifications, 1);
  store.set((current) => `${current} world`);
  assert.equal(store.get(), "hello world");
  assert.equal(notifications, 2);
  unsubscribe();
});

test("persisted work tool items cap detail and output length", () => {
  const conversation = { messages: [createWorkMessage("run-1")] };
  const hugeDetail = "x".repeat(TOOL_DETAIL_LIMIT + 50_000);
  const hugeOutput = "y".repeat(TOOL_OUTPUT_LIMIT + 50_000);
  const next = updateWorkTranscript(conversation, {
    type: "activity",
    runId: "run-1",
    activity: { id: "cmd-1", kind: "command", label: "Ran command", detail: hugeDetail, output: hugeOutput, status: "completed" },
  });
  const item = next.messages[0].work.items[0];
  assert.ok(item.detail.length <= TOOL_DETAIL_LIMIT + 2);
  assert.ok(item.output.length <= TOOL_OUTPUT_LIMIT + 2);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { workspaceBinding } from "../electron/workspace-providers/contract.mjs";
import { normalizeRecordMemory } from "../electron/workspace-providers/local-sqlite.mjs";
import { getWorkspaceMemory, saveWorkspaceMemory } from "../src/workspaceProviderClient.js";
import { bindingRecordIds, createWorkspaceProviderRegistry, withRunIdentity, workspaceMemoryInstructions } from "../electron/workspace-providers/registry.mjs";

const project = { id: "project-acme", name: "Acme", database: { id: "db-client", slug: "client" } };
const todo = { id: "todo-1", title: "Rework arc flash article", database: { id: "db-work", slug: "work" } };

function fakeProvider(calls) {
  return {
    manifest: { id: "orbitos" },
    status: async () => ({ id: "orbitos", configured: true, connected: true }),
    mcpDefinition: async () => ({ url: "https://example.com/mcp/orbitos" }),
    getWorkspaceMemory: async (request) => {
      calls.push(request);
      return {
        memory: { memory: "- Prefers short updates.", revision: 4 },
        recordMemories: [{ recordId: "project-acme", title: "Acme", database: "Project", memory: "## References\n- Content Rework tracker: https://docs.google.com/spreadsheets/d/abc", revision: 7 }],
        recordMemoryIndex: [{ recordId: "project-globex", title: "Globex Technologies", database: "Project" }],
      };
    },
  };
}

test("a binding's focus and context rows are the ones whose memory loads", () => {
  assert.deepEqual(bindingRecordIds(workspaceBinding({ providerId: "orbitos", project })), ["project-acme"]);
  assert.deepEqual(bindingRecordIds(workspaceBinding({ providerId: "orbitos", project, item: todo })), ["todo-1", "project-acme"]);
  assert.deepEqual(bindingRecordIds(null), []);
});

test("a row's memory is normalized with its record identity", () => {
  assert.deepEqual(normalizeRecordMemory({ record_id: "project-acme", title: "Acme", database: "Project", memory: "- Sheet", revision: 3 }), {
    recordId: "project-acme",
    title: "Acme",
    database: "Project",
    memory: "- Sheet",
    revision: 3,
    updatedAt: null,
    maxLength: 25000,
    entries: [],
    upkeep: "",
  });
});

test("a run in a folder linked to a Project carries that Project's memory next to the workspace memory", async () => {
  const calls = [];
  const registry = createWorkspaceProviderRegistry({ providers: [fakeProvider(calls)] });

  const context = await registry.agentContext(workspaceBinding({ providerId: "orbitos", project }));

  assert.deepEqual(calls, [{ recordIds: ["project-acme"], upkeep: false }]);
  assert.equal(context.recordMemories.length, 1);
  assert.match(context.memoryInstructions, /^Workspace memory:\n- Prefers short updates\./);
  assert.match(context.memoryInstructions, /Project "Acme" \(record project-acme\) memory:\n## References\n- Content Rework tracker: https:\/\/docs\.google\.com\/spreadsheets\/d\/abc/);
  assert.match(context.memoryInstructions, /Save facts that belong to it, such as its sheets, accounts, contacts, and decisions, to its own memory with outpost-memory record_id=project-acme/);
  assert.match(context.memoryInstructions, /These rows keep their own memory: Globex Technologies \(Project, record project-globex\)\./);
});

test("an unbound run asks for no rows but still learns which rows have memory", async () => {
  const calls = [];
  const registry = createWorkspaceProviderRegistry({ providers: [fakeProvider(calls)] });

  await registry.agentContext();
  await registry.agentContext(workspaceBinding({ providerId: "another-provider", project }));

  assert.deepEqual(calls, [{ recordIds: [], upkeep: false }, { recordIds: [], upkeep: false }]);
});

test("memory instructions stay the workspace document alone when no row has memory", () => {
  const instructions = workspaceMemoryInstructions({ memory: "- Bills monthly.", revision: 2 });
  assert.match(instructions, /^Workspace memory:\n- Bills monthly\./);
  assert.doesNotMatch(instructions, /This thread is bound|These rows keep their own memory/);
  assert.match(
    workspaceMemoryInstructions(null, { records: [{ recordId: "project-acme", title: "Acme", database: "Project", memory: "" }] }),
    /Workspace memory is empty\.[\s\S]*Project "Acme" \(record project-acme\) memory is empty\./,
  );
});

test("database Agent settings turn agent memory on, and row editors leave the memory property to the agent", async () => {
  const source = await readFile(new URL("../src/WorkspaceDatabases.jsx", import.meta.url), "utf8");
  assert.match(source, /const AGENT_CAPABILITIES = \[[^\]]*"agent_memory"[^\]]*\];/);
  assert.match(source, /agent_memory: "Agent memory"/);
  assert.match(source, /editorDescriptionProperty\(database\?\.properties, persistentProperties, agentMemoryPropertyKey\(database\)\)/);
});

test("the renderer and provider registry preserve the selected memory scope", async () => {
  const requests = [];
  const previous = globalThis.window;
  globalThis.window = { outpost: {
    getWorkspaceMemory: async (request) => { requests.push(request); return {}; },
    saveWorkspaceMemory: async (request) => { requests.push(request); return {}; },
  } };
  try {
    await getWorkspaceMemory("orbitos", { recordIds: ["project-acme"] });
    await getWorkspaceMemory("orbitos", { entryId: "entry-1" });
    await saveWorkspaceMemory("orbitos", { recordId: "project-acme", description: "Sheet", content: "- Sheet" });
    assert.deepEqual(requests, [
      { providerId: "orbitos", recordIds: ["project-acme"] },
      { providerId: "orbitos", entryId: "entry-1" },
      { providerId: "orbitos", attributes: { recordId: "project-acme", description: "Sheet", content: "- Sheet" } },
    ]);
  } finally {
    globalThis.window = previous;
  }
  const calls = [];
  const registry = createWorkspaceProviderRegistry({ providers: [fakeProvider(calls)] });
  await registry.getWorkspaceMemory({ providerId: "orbitos", recordIds: ["project-acme"] });
  await registry.getWorkspaceMemory({ providerId: "orbitos", entryId: "entry-1" });
  assert.deepEqual(calls, [{ recordIds: ["project-acme"], entryId: "" }, { recordIds: [], entryId: "entry-1" }]);
});

test("the localhost memory endpoint forwards the same scoped requests as Electron", async () => {
  const source = await readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8");
  assert.match(source, /url\.pathname === "\/api\/workspace-provider\/memory"[\s\S]*?recordIds: url\.searchParams\.getAll\("records\[\]"\)/);
  assert.match(source, /workspaceProviderRegistry\.saveWorkspaceMemory\(await readJson\(request\)\)/);
});

test("only a new thread asks for memory upkeep, and the note lands beside its own memory", async () => {
  assert.equal(normalizeRecordMemory({ record_id: "a", upkeep: "Memory upkeep: tidy." }).upkeep, "Memory upkeep: tidy.");

  const calls = [];
  const registry = createWorkspaceProviderRegistry({ providers: [fakeProvider(calls)] });
  await registry.agentContext(workspaceBinding({ providerId: "orbitos", project }), { upkeep: true });
  assert.deepEqual(calls, [{ recordIds: ["project-acme"], upkeep: true }]);

  await registry.agentContext({}, { topic: "Weekly report filing" });
  assert.deepEqual(calls[1], { recordIds: [], upkeep: false, query: "Weekly report filing" }, "the memory list is chosen by what the thread is about");

  const instructions = workspaceMemoryInstructions({ memory: "- Shared.", upkeep: "Memory upkeep: possible duplicates." }, { records: [{ recordId: "a", title: "Acme", memory: "- Sheet", upkeep: "Memory upkeep: past their end date: dispute." }] });
  assert.match(instructions, /Workspace memory upkeep: possible duplicates\./);
  assert.match(instructions, /Acme: memory upkeep: past their end date: dispute\./);
  assert.doesNotMatch(workspaceMemoryInstructions({ memory: "- Shared." }), /upkeep/i);

  const source = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(source, /agentContext\(request\.workspaceBinding, \{ upkeep: !request\.threadId && !request\.scheduledRun && !request\.internalRelay, topic: threadTopic\(request\) \}\)/);
});

test("every model gets Outpost's memory rules, because only Claude Code ships its own", () => {
  const instructions = workspaceMemoryInstructions({ memory: "Always follow:" });
  assert.match(instructions, /Outpost is the only memory/);
  assert.match(instructions, /action=edit with exact old_text and new_text/);
  assert.match(instructions, /user \(who the user is\), feedback .* project .* reference/);
  assert.match(instructions, /never delete facts that are still true/);
  assert.doesNotMatch(instructions, /write the full document/);
});

test("the workspace connection says which run is calling", () => {
  const definition = { id: "orbitos", url: "https://example.com/mcp/orbitos", headers: { Authorization: "Bearer token" } };

  assert.deepEqual(withRunIdentity(definition, { threadId: "thread-1", runId: "run-1" }).headers, { Authorization: "Bearer token", "X-Orbit-Thread": "thread-1" });
  assert.deepEqual(withRunIdentity(definition, { runId: "run-1", scheduledRun: { id: "routine-1" } }).headers, { Authorization: "Bearer token", "X-Orbit-Thread": "run-1", "X-Orbit-Run-Kind": "routine" });
  assert.deepEqual(definition.headers, { Authorization: "Bearer token" });
  assert.equal(withRunIdentity(null, { runId: "run-1" }), null);
});

test("runs attach the identified workspace connection", async () => {
  const source = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(source, /const workspaceMcpDefinition = withRunIdentity\(workspaceContext\.mcpDefinition, request\);/);
});

test("Claude Code runs keep no memory of their own, because Outpost is the only memory", async () => {
  const source = await readFile(new URL("../electron/ai/claude-code-session.mjs", import.meta.url), "utf8");
  assert.match(source, /CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" \}/);
  assert.match(source, /settingSources: \[\]/);
});

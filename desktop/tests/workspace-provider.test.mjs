import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { normalizeWorkspaceCanvasPlacement, normalizeWorkspaceModule, workspaceBinding, workspaceBindingInstruction } from "../electron/workspace-providers/contract.mjs";
import { createLocalSqliteWorkspaceProvider } from "../electron/workspace-providers/local-sqlite.mjs";
import { createWorkspaceProviderRegistry } from "../electron/workspace-providers/registry.mjs";
import { createWorkspaceSkillAuthor, createWorkspaceSkillLoader, loadWorkspaceSkillPlugins } from "../electron/workspace-providers/workspace-skills.mjs";
import { deleteWorkspaceSkill, getCanvasPlacement, getWorkspaceProviderStatus, placeCanvasInProject, saveWorkspaceSkill } from "../src/workspaceProviderClient.js";
import { canvasPlacementProjectsToRefresh, canvasProjectControlActionLabel, canvasProjectControlLabel } from "../src/canvasPlacement.js";
import { groupTodayItemsByProject, isDueThisWeek, todayPriorityItems } from "../src/todayWork.js";
import { mergeProjectSpaces, nestableProjectDatabases, projectSpacePin, projectSpaces, projectWorkSections, restoreProjectSpacePin, upsertProjectSpacePin } from "../src/projectSpaces.js";
import { recordPriorityValue, recordStatusValue, selectTone, workColumnLabels } from "../src/propertyTone.js";
import { documentInitialData, formatDocumentDate, isMarkdownDocumentDatabase, markdownContentProperty, newestDocumentsFirst } from "../src/markdownDocument.js";
import { requiredSelectDefaults } from "../src/workspaceRecord.js";

function fakeProvider({ connected = true, status, mcpDefinition, ...methods } = {}) {
  return {
    manifest: { id: "fake", name: "Fake workspace" },
    status: status || (async () => ({ id: "fake", configured: true, connected })),
    mcpDefinition: mcpDefinition || (async () => ({ id: "fake:workspace", name: "orbitos", workspaceProvider: true })),
    ...methods,
  };
}

async function withLocalProvider(fn) {
  const dir = await mkdtemp(join(tmpdir(), "orbit-registry-"));
  const provider = createLocalSqliteWorkspaceProvider({ dbPath: join(dir, "workspace.sqlite") });
  try {
    return await fn(provider);
  } finally {
    provider.close?.();
    await rm(dir, { recursive: true, force: true });
  }
}

test("loading activity preserves edits and discards a response for a previously opened row", { skip: process.env.ORBIT_ELECTRON_TESTS !== "1" }, async () => {
  const { build } = await import("esbuild");
  const { chromium } = await import("playwright");
  const bundle = await build({
    stdin: { contents: `
      import { createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { RecordModal } from "./WorkspaceDatabases.jsx";
      const root = createRoot(document.getElementById("root"));
      const database = { id: "work", slug: "work", name: "Todo", pluralName: "Todos", properties: [], layout: [{ type: "activity", title: "Activity" }] };
      window.openRow = (id) => root.render(createElement(RecordModal, { open: true, database, providerId: "orbitos", editor: { record: { id, title: id, data: {} }, events: [{ id: id + "-first", type: "record.created" }], eventsNextPage: 2 }, onSave: (saved) => { window.saved = saved; } }));
      window.openRow("first");
    `, resolveDir: new URL("../src/", import.meta.url).pathname },
    loader: { ".svg": "dataurl" },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<div id="root"></div>');
    await page.evaluate(() => {
      window.requests = [];
      window.outpost = { getDatabaseRecord: (request) => {
        window.requests.push(request);
        return new Promise((resolve) => { window.finishActivity = resolve; });
      } };
    });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByRole("textbox", { name: "Todo", exact: true }).fill("Unsaved edit");
    await page.getByRole("button", { name: "Load more activity" }).click();
    assert.deepEqual(await page.evaluate(() => window.requests[0]), { providerId: "orbitos", database: "work", recordId: "first", options: { events_page: 2 } });
    await page.evaluate(() => window.finishActivity({ activity: { events: [{ id: "second-event", type: "record.updated" }], nextPage: 3 } }));
    await page.waitForFunction(() => document.querySelectorAll(".workspace-database-event").length === 2);
    assert.equal(await page.getByRole("textbox", { name: "Todo", exact: true }).inputValue(), "Unsaved edit");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    assert.equal(await page.evaluate(() => window.saved.title), "Unsaved edit");
    await page.getByRole("button", { name: "Load more activity" }).click();
    await page.evaluate(() => window.openRow("other"));
    await page.waitForFunction(() => document.querySelector('[aria-label="Todo"]').value === "other");
    await page.evaluate(() => window.finishActivity({ activity: { events: [{ id: "stale", type: "record.updated" }], nextPage: null } }));
    await page.getByRole("button", { name: "Load more activity" }).waitFor();
    assert.equal(await page.locator(".workspace-database-event").count(), 1);
    assert.equal(await page.getByRole("textbox", { name: "Todo", exact: true }).inputValue(), "other");
  } finally {
    await browser.close();
  }
});

test("workspace list status tones match the record editor", () => {
  assert.equal(selectTone("In Progress"), "accent");
  assert.equal(selectTone("Review"), "accent");
  assert.equal(selectTone("Ready"), "ready");
  assert.equal(selectTone("Blocked"), "danger");
  assert.equal(selectTone("Done"), "success");
  assert.equal(selectTone("Backlog"), "muted");
  assert.equal(selectTone(""), "empty");
  assert.equal(recordStatusValue({
    state: "In progress",
    database: { properties: [{ key: "workflow_status", name: "Status", config: { options: ["Ready", "In Progress", "Review"] } }] },
  }), "In Progress");
  assert.equal(recordStatusValue({ state: "Ready" }), "Ready");
  assert.equal(recordPriorityValue({ data: { priority: "High" } }), "High");
  assert.equal(recordPriorityValue({
    data: { urgency_level: "normal" },
    database: { properties: [{ key: "urgency_level", name: "Priority", config: { options: ["Urgent", "High", "Normal", "Low"] } }] },
  }), "Normal");
});

test("work table headings use the live database schema", () => {
  assert.deepEqual(workColumnLabels({
    name: "Action",
    pluralName: "Actions",
    properties: [
      { key: "urgency_level", name: "Urgency", type: "select" },
      { key: "workflow_stage", name: "Workflow stage", type: "select" },
      { key: "deadline", name: "Deadline", type: "date" },
    ],
    relations: [
      {
        name: "Action offering",
        targetDatabase: { id: "action", slug: "action", name: "Action" },
        sourceDatabase: { id: "offering", slug: "offering", name: "Offering", templateKey: "agency.service" },
      },
      { name: "Action account", targetDatabase: { name: "Account", templateKey: "agency.client" } },
    ],
  }), {
    project: "Account",
    title: "Actions",
    priority: "Urgency",
    status: "Workflow stage",
    due: "Deadline",
  });
});

test("work table headings share one style and do not embed metadata labels in the row markup", async () => {
  const [views, styles] = await Promise.all([
    readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);

  assert.match(views, /function WorkHeading\(\{ column, children \}\)/);
  assert.match(views, /<WorkHeading column="priority">\{labels\.priority\}<\/WorkHeading>/);
  assert.match(views, /<WorkHeading column="status">\{labels\.status\}<\/WorkHeading>/);
  assert.match(views, /<WorkHeading column="due">\{labels\.due\}<\/WorkHeading>/);
  assert.doesNotMatch(views, /workspace-work-row__status-heading/);
  assert.doesNotMatch(views, /column="service"|workspace-work-row__service|showService/);
  assert.match(styles, /\.workspace-work-heading \{[^}]+color: var\(--muted\);[^}]+font-size: var\(--text-meta\);[^}]+font-weight: var\(--weight-semibold\);/);
});

test("Today and Project work rows open records in place before considering external URLs", async () => {
  const [views, app] = await Promise.all([
    readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  ]);
  const openRecordIndex = views.indexOf("onOpenRecord(item.database, item);");
  const openExternalIndex = views.indexOf("openExternal(item.url).catch(() => {});");

  assert.ok(openRecordIndex >= 0 && openRecordIndex < openExternalIndex);
  assert.match(views, /export function TodayWorkspace\(\{ state, sidebarToggle, onRefresh, onOpenProject, onRun, sessions = null, onOpenSession = null, agentName = "Outpost" \}\)/);
  assert.match(views, /onOpenRecord=\{openTodayRecord\}/);
  assert.match(views, /<RecordModal[\s\S]+onSave=\{saveTodayRecord\}[\s\S]+onDelete=\{deleteTodayRecord\}/);
  assert.doesNotMatch(app, /<TodayWorkspace[\s\S]{0,500}onOpenRecord=/);
});

test("rich document databases resolve their Markdown property from the live capability contract", () => {
  const database = {
    capabilities: [{ name: "rich_document", config: { content_property: "content_markdown" } }],
    properties: [
      { key: "notes", name: "Notes", type: "long_text" },
      { key: "content_markdown", name: "Document", type: "long_text" },
    ],
  };

  assert.equal(isMarkdownDocumentDatabase(database), true);
  assert.equal(markdownContentProperty(database).key, "content_markdown");
  assert.equal(isMarkdownDocumentDatabase({ capabilities: [] }), false);
  assert.deepEqual(documentInitialData({ properties: [{ key: "status", type: "select", required: true, config: { options: ["Draft", "Published"] } }] }), { status: "Draft" });
  assert.equal(formatDocumentDate("2026-08-24T12:00:00.000Z", new Date("2026-08-26T12:00:00.000Z")), "Aug 24");
  const documents = [
    { id: "old", updatedAt: "2026-08-01T12:00:00.000Z" },
    { id: "undated", updatedAt: "" },
    { id: "new", updatedAt: "2026-09-10T12:00:00.000Z" },
    { id: "mid", updatedAt: "2026-08-20T12:00:00.000Z" },
  ];
  assert.deepEqual(newestDocumentsFirst(documents).map((item) => item.id), ["new", "mid", "old", "undated"]);
  assert.deepEqual(documents.map((item) => item.id), ["old", "undated", "new", "mid"], "sorting leaves the source list alone");
});

test("project Documents use the dedicated Markdown editor instead of the Work row modal", async () => {
  const [views, editor, styles] = await Promise.all([
    readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/MarkdownDocumentPage.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);

  assert.match(views, /<DocumentList/);
  assert.match(views, /newestDocumentsFirst\(items\)\.map/, "Documents list newest first");
  assert.match(views, /<MarkdownDocumentPage/);
  assert.match(views, /isMarkdownDocumentDatabase\(modalDatabase\)/);
  assert.match(editor, /contentEditable/);
  assert.match(editor, /htmlToMarkdown/);
  assert.match(editor, /AUTOSAVE_DELAY_MS = 900/);
  assert.match(editor, /orbit-document-theme/);
  assert.match(editor, /aria-pressed=\{documentTheme === "dark"\}/);
  assert.match(editor, /import \{ CustomSelect \} from "\.\/CustomSelect"/);
  assert.match(editor, /<CustomSelect[\s\S]+label="Text style"/);
  assert.doesNotMatch(editor, /<select/);
  assert.doesNotMatch(editor, /markdownStatusProperty|markdownTypeProperty|documentPropertyValue/);
  assert.match(views, /<span>Document<\/span>\s*<span>Updated<\/span>/);
  assert.match(styles, /\.workspace-document-body\.is-dark/);
  assert.match(editor, /workspace-document-header__actions[\s\S]+workspace-document-header__toolbar[\s\S]+workspace-database-popup__delete/);
  assert.doesNotMatch(editor, /className="workspace-document-toolbar"/);
  assert.doesNotMatch(editor, /function SaveStatus|<SaveStatus|workspace-document-save/);
  assert.match(editor, /workspace-document-error" role="alert"/);
  assert.match(editor, /saveStatus === "error" \|\| saveStatus === "conflict"/);
  assert.doesNotMatch(styles, /\.workspace-document-save/);
  assert.match(styles, /\.workspace-document-body[^}]+grid-template-rows: minmax\(0, 1fr\)/);
  assert.match(styles, /\.workspace-document-canvas[^}]+border: 0;/);
  assert.doesNotMatch(editor, />Save</);
});

test("Today does not repeat the app-level sign-in gate", async () => {
  const sources = await Promise.all([
    readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(sources[0], /Sign in to see your work/);
  assert.doesNotMatch(sources[0], /Connect your Outpost account/);
  assert.doesNotMatch(sources[0], /onSignIn/);
  assert.match(sources[0], /Nothing due this week/);
  assert.match(sources[0], /groupTodayItemsByProject/);
  assert.doesNotMatch(sources[0], /Needs attention/);
  assert.doesNotMatch(sources[0], /Ready for an agent/);
  assert.doesNotMatch(sources.join("\n"), /OrbitOS/);
});

test("Today and Projects only render errors from their own requests", async () => {
  const [app, views] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8"),
  ]);

  assert.match(app, /todayError: resultError\(todayResult\)/);
  assert.match(app, /projectsError: resultError\(projectsResult\)/);
  assert.match(views, /state\.todayError/);
  assert.match(views, /state\.projectsError/);
  assert.doesNotMatch(views, /state\.error/);
});

test("local-only mode opens directly into the app without an Outpost account sign-in gate", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(app, /<OrbitSignInGate/);
  assert.match(app, /localOnly: true/);
});

test("the menu bar has no MITs tray or popover, but phone workspace access remains", async () => {
  const [main, preload, views] = await Promise.all([
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8"),
    readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(main, /mitsTray|mitsWindow|MITS_WARMUP|mits-menubar-template|createMitsTray|createMitsWindow/);
  assert.doesNotMatch(preload, /updateMitsTray|resizeMitsWindow|sendMitToOrbit|takeMitHandoff/);
  assert.doesNotMatch(views, /MitsPopover/);
  for (const channel of ["outpost:list-mits", "outpost:complete-mit"]) {
    assert.ok(main.includes(channel) && preload.includes(channel));
  }
});

test("skill saves retain exact server contents for the saved diff and reject mismatched baselines", async () => {
  const previous = { id: "skill-1", name: "reporting", file: { id: "file-1", revision: 2, content: "Before" } };
  const entry = { workspaceSkillId: "skill-1", providerId: "orbitos" };
  let savedRevision = 3;
  const calls = [];
  const author = createWorkspaceSkillAuthor({ registry: {
    async getWorkspaceSkill(request) { calls.push(["read", request]); return { skill: previous }; },
    async saveWorkspaceSkill(request) {
      calls.push(["save", request]);
      return { providerId: "orbitos", created: false, skill: {
        ...previous, description: "Builds reports.",
        file: { ...previous.file, revision: savedRevision, content: "---\nname: reporting\ndescription: Builds reports.\n---\n\nAfter" },
      } };
    },
  } });
  const args = { name: "reporting", description: "Builds reports.", instructions: "After" };
  const saved = await author.saveSkill(args, { replace: true, existingSkill: entry });
  assert.deepEqual(calls[0], ["read", { providerId: "orbitos", skillId: "skill-1" }]);
  assert.equal(calls[1][1].providerId, "orbitos");
  assert.equal(saved.changes.original_content, "Before");
  assert.match(saved.changes.proposed_content, /After$/);
  previous.file.content = "Later update";
  assert.equal(saved.changes.original_content, "Before");
  savedRevision = 5;
  assert.equal((await author.saveSkill(args, { replace: true, existingSkill: entry })).changes, null);
});

test("new records initialize required selects from the live database schema", () => {
  const database = {
    properties: [
      { key: "stage", type: "select", required: true, config: { options: ["Intake", "Active"] } },
      { key: "priority", type: "select", required: false, config: { options: ["Normal"] } },
      { key: "notes", type: "text", required: true, config: {} },
    ],
  };

  assert.deepEqual(requiredSelectDefaults(database), { stage: "Intake" });
  assert.deepEqual(requiredSelectDefaults(database, { stage: "Active" }), { stage: "Active" });
});

test("Today keeps overdue and this-week work and groups it by project", () => {
  const today = "2026-08-26";
  assert.equal(isDueThisWeek("2026-08-28", today), true);
  assert.equal(isDueThisWeek("2026-09-02", today), false);

  const items = todayPriorityItems([
    { id: "next-week", title: "Next week ready", project: { id: "brightline", name: "Brightline Dental" }, dueDate: "2026-09-02", isDueThisWeek: false, priority: 5 },
    { id: "later", title: "Later this week", project: { id: "juniper", name: "Juniper Home Co." }, dueDate: "2026-08-28", isDueThisWeek: true, priority: 2 },
    { id: "overdue", title: "Overdue copy", project: { id: "brightline", name: "Brightline Dental" }, dueDate: "2026-08-20", isOverdue: true, priority: 0 },
    { id: "undated", title: "No due date", project: { id: "atlas", name: "Atlas Mechanical" }, isAgentReady: true, priority: 5 },
  ], today);

  assert.deepEqual(items.map((item) => item.id), ["later", "overdue"]);
  assert.deepEqual(groupTodayItemsByProject(items).map((section) => [section.title, section.items.map((item) => item.id)]), [
    ["Brightline Dental", ["overdue"]],
    ["Juniper Home Co.", ["later"]],
  ]);
});

test("workspace bindings use database and record identities without fixed business nouns", () => {
  const binding = workspaceBinding({
    providerId: "orbitos",
    project: { id: "project-1", name: "Genova Studio", database: { id: "database-project", slug: "client" } },
    item: { id: "task-1", title: "Monthly SEO", database: { id: "database-task", slug: "work" } },
  });
  assert.deepEqual(binding, {
    providerId: "orbitos",
    focus: { databaseId: "database-task", databaseSlug: "work", recordId: "task-1", title: "Monthly SEO" },
    context: [{ databaseId: "database-project", databaseSlug: "client", recordId: "project-1", title: "Genova Studio" }],
  });
  assert.match(workspaceBindingInstruction(binding), /Keep every read and write scoped to this binding/);
  assert.match(workspaceBindingInstruction(binding), /read the live database schema/);
});

test("workspace bindings attach the local workspace MCP server", async () => {
  await withLocalProvider(async (provider) => {
    const registry = createWorkspaceProviderRegistry({ providers: [provider] });

    const definition = await registry.mcpDefinitionForBinding({ providerId: "local" });

    assert.equal(definition.transport, "stdio");
    assert.match(definition.args.join(" "), /local-mcp-server\.mjs --db .+workspace\.sqlite/);
    assert.equal(definition.displayName, "Outpost workspace");
  });
});

test("agents receive local workspace capability context without keyword routing", async () => {
  const connected = await createWorkspaceProviderRegistry({ providers: [fakeProvider()] }).agentContext();
  assert.equal(connected.connected, true);
  assert.equal(connected.mcpDefinition.id, "fake:workspace");
  assert.match(connected.instructions, /Decide from the user's meaning/);
  assert.match(connected.instructions, /Answer general or conceptual questions directly/);
  assert.match(connected.instructions, /action=delete/);
  assert.match(connected.instructions, /instead of looking for a noun-specific tool/);
  assert.match(connected.instructions, /local SQLite/);

  const disconnected = await createWorkspaceProviderRegistry({ providers: [fakeProvider({ connected: false })] }).agentContext();
  assert.equal(disconnected.connected, false);
  assert.equal(disconnected.mcpDefinition, null);
  assert.match(disconnected.instructions, /local Outpost workspace is unavailable/);
});

test("an unavailable workspace provider does not block a general agent run", async () => {
  const provider = fakeProvider({
    mcpDefinition: async () => {
      throw new Error("database is locked");
    },
  });
  const context = await createWorkspaceProviderRegistry({ providers: [provider] }).agentContext();

  assert.equal(context.connected, false);
  assert.equal(context.workspaceUnreachable, true);
  assert.equal(context.mcpDefinition, null);
  assert.match(context.instructions, /local Outpost workspace is unavailable/);
});

test("workspace provider status can be invalidated immediately", async () => {
  let connected = false;
  const registry = createWorkspaceProviderRegistry({
    providers: [fakeProvider({ status: async () => ({ id: "fake", configured: true, connected }) })],
    now: () => 1_000,
  });

  assert.equal((await registry.agentContext()).connected, false);
  connected = true;
  assert.equal((await registry.agentContext()).connected, false);

  registry.invalidateStatus();

  const context = await registry.agentContext();
  assert.equal(context.connected, true);
  assert.equal(context.mcpDefinition.id, "fake:workspace");
});

test("Electron main uses the local SQLite workspace provider without Outpost account sign-in", async () => {
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(main, /createLocalSqliteWorkspaceProvider\(/);
  assert.doesNotMatch(main, /outpost:sign-in-account/);
  assert.doesNotMatch(main, /createOrbitOsWorkspaceProvider/);
});

test("agent runs attach connected local workspace tools without server-managed Google or Slack MCPs", async () => {
  const [main, app] = await Promise.all([
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  ]);

  assert.match(main, /workspaceProviderRegistry\.agentContext\(request\.workspaceBinding[,)]/);
  assert.match(main, /workspaceMcpDefinition \? \[workspaceMcpDefinition\] : \[\]/);
  assert.doesNotMatch(main, /workspaceContext\.googleMcpDefinition/);
  assert.doesNotMatch(main, /workspaceContext\.slackMcpDefinition/);
  assert.doesNotMatch(app, /agentPluginCatalog\.find\([^\n]+orbitos/);
});

test("the workspace provider MCP definition is marked as workspace-managed", async () => {
  await withLocalProvider(async (provider) => {
    const context = await createWorkspaceProviderRegistry({ providers: [provider] }).agentContext();
    assert.equal(context.connected, true);
    assert.equal(context.mcpDefinition.workspaceProvider, true);
    assert.equal(context.mcpDefinition.managed, true);
  });
});

test("a stale Electron renderer falls back to the local workspace API", async () => {
  const savedWindow = globalThis.window;
  const savedFetch = globalThis.fetch;
  globalThis.window = {
    location: { protocol: "http:" },
    outpost: {
      workspaceProviderStatus: async () => {
        throw new Error("Error invoking remote method 'outpost:workspace-provider-status': No handler registered for 'outpost:workspace-provider-status'");
      },
    },
  };
  globalThis.fetch = async (path) => Response.json({ providers: [{ id: "orbitos", connected: false }], path });

  try {
    const result = await getWorkspaceProviderStatus();
    assert.equal(result.providers[0].id, "orbitos");
  } finally {
    globalThis.window = savedWindow;
    globalThis.fetch = savedFetch;
  }
});

test("a packaged stale Electron renderer asks for a restart without exposing IPC details", async () => {
  const savedWindow = globalThis.window;
  globalThis.window = {
    location: { protocol: "file:" },
    outpost: {
      workspaceProviderStatus: async () => {
        throw new Error("No handler registered for 'outpost:workspace-provider-status'");
      },
    },
  };

  try {
    await assert.rejects(getWorkspaceProviderStatus(), /^Error: Restart Outpost to finish loading workspace support\.$/);
  } finally {
    globalThis.window = savedWindow;
  }
});

test("workspace skill edits and deletes use the renderer bridge", async () => {
  const savedWindow = globalThis.window;
  const calls = [];
  globalThis.window = {
    location: { protocol: "file:" },
    outpost: {
      saveWorkspaceSkill: async (request) => { calls.push(["save", request]); return { skill: { id: "skill-1" } }; },
      deleteWorkspaceSkill: async (request) => { calls.push(["delete", request]); return { skill: { id: "skill-1" } }; },
    },
  };

  try {
    await saveWorkspaceSkill("orbitos", { name: "weekly-update", replace: true });
    await deleteWorkspaceSkill("orbitos", "skill-1", 4);
    assert.deepEqual(calls, [
      ["save", { providerId: "orbitos", attributes: { name: "weekly-update", replace: true } }],
      ["delete", { providerId: "orbitos", skillId: "skill-1", revision: 4 }],
    ]);
  } finally {
    globalThis.window = savedWindow;
  }
});

test("workspace skill mutations are exposed in packaged and development runtimes", async () => {
  const [preload, main, development] = await Promise.all([
    readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8"),
  ]);

  assert.match(preload, /saveWorkspaceSkill:.*outpost:save-workspace-skill/);
  assert.match(preload, /deleteWorkspaceSkill:.*outpost:delete-workspace-skill/);
  assert.match(main, /outpost:save-workspace-skill.*workspaceProviderRegistry\.saveWorkspaceSkill/);
  assert.match(main, /outpost:delete-workspace-skill.*workspaceProviderRegistry\.deleteWorkspaceSkill/);
  assert.match(development, /request\.method === "POST".*\/api\/workspace-provider\/skills/);
  assert.match(development, /request\.method === "DELETE" && workspaceSkillMatch/);
});

test("normalizeWorkspaceCanvasPlacement requires a project and a document identity", () => {
  assert.equal(normalizeWorkspaceCanvasPlacement(null), null);
  assert.equal(normalizeWorkspaceCanvasPlacement({}), null);
  assert.equal(normalizeWorkspaceCanvasPlacement({ document: { id: "document-1" } }), null);
  assert.equal(normalizeWorkspaceCanvasPlacement({ project: { id: "project-1", name: "Genova Studio" } }), null);

  const placement = normalizeWorkspaceCanvasPlacement({
    canvas_id: "canvas-1",
    project: { id: "project-1", name: "Genova Studio", database: { id: "database-project", slug: "client", name: "Client" } },
    document: { id: "document-1", title: "Q3 Report", url: "https://orbit.app/a/q3-report", revision: 2 },
  }, "orbitos");

  assert.deepEqual(placement, {
    canvasId: "canvas-1",
    project: {
      id: "project-1",
      providerId: "orbitos",
      name: "Genova Studio",
      database: { id: "database-project", slug: "client", name: "Client", pluralName: "Client", templateKey: "", icon: "", description: "", color: "", navigationEnabled: true, recordsCount: 0 },
      initials: "",
      status: "active",
      health: "healthy",
      website: "",
      primaryContact: null,
      services: [],
      openTaskCount: 0,
      lastActivityAt: "",
      lastActivityLabel: "",
    },
    document: { id: "document-1", title: "Q3 Report", url: "https://orbit.app/a/q3-report", revision: 2 },
  });
});

test("normalizeWorkspaceModule keeps published-canvas url and kind fields on records", () => {
  const module = normalizeWorkspaceModule({
    database: {
      id: "database-document",
      slug: "document",
      name: "Document",
      plural_name: "Documents",
      capabilities: [{ name: "rich_document", config: { content_property: "body" } }],
    },
    records: [
      { id: "record-1", title: "Q3 Report", url: "https://orbit.app/a/q3-report", kind: "Published canvas", revision: 1 },
      { id: "record-2", title: "Untitled draft" },
      { title: "Missing id is dropped" },
    ],
  });

  assert.equal(module.database.pluralName, "Documents");
  assert.deepEqual(module.database.capabilities, [{ name: "rich_document", config: { content_property: "body" } }]);
  assert.equal(module.records.length, 2);
  assert.deepEqual(
    module.records.map((record) => ({ id: record.id, title: record.title, url: record.url, kind: record.kind })),
    [
      { id: "record-1", title: "Q3 Report", url: "https://orbit.app/a/q3-report", kind: "Published canvas" },
      { id: "record-2", title: "Untitled draft", url: "", kind: "" },
    ],
  );
  assert.equal(normalizeWorkspaceModule({ records: [] }), null);
});

test("the workspace provider registry delegates canvas placement to the first connected provider", async () => {
  const placement = {
    canvas_id: "canvas-1",
    project: { id: "project-1", name: "Genova Studio" },
    document: { id: "document-1", title: "Q3 Report", revision: 1 },
  };
  const calls = [];
  const connectedRegistry = createWorkspaceProviderRegistry({
    providers: [fakeProvider({
      getCanvasPlacement: async (canvasId) => {
        calls.push(["get", canvasId]);
        return { placement: null };
      },
      placeCanvasInProject: async (projectId, canvasId) => {
        calls.push(["place", projectId, canvasId]);
        return { placement };
      },
    })],
  });

  assert.deepEqual(await connectedRegistry.getCanvasPlacement("canvas-1"), { placement: null });
  const placed = await connectedRegistry.placeCanvasInProject("project-1", "canvas-1");
  assert.equal(placed.placement.project.name, "Genova Studio");
  assert.deepEqual(calls, [["get", "canvas-1"], ["place", "project-1", "canvas-1"]]);

  const disconnectedRegistry = createWorkspaceProviderRegistry({ providers: [fakeProvider({ connected: false })] });
  assert.deepEqual(await disconnectedRegistry.getCanvasPlacement("canvas-1"), { placement: null });
  await assert.rejects(
    disconnectedRegistry.placeCanvasInProject("project-1", "canvas-1"),
    /Local workspace provider is unavailable\./,
  );
});

test("the renderer client posts placement requests and falls back to the local API", async () => {
  const savedWindow = globalThis.window;
  const savedFetch = globalThis.fetch;
  const desktopCalls = [];
  globalThis.window = {
    location: { protocol: "http:" },
    outpost: {
      getCanvasPlacement: async (canvasId) => {
        desktopCalls.push(["getCanvasPlacement", canvasId]);
        return { placement: null };
      },
    },
  };
  globalThis.fetch = async (path, options) => {
    desktopCalls.push(["fetch", path, options?.method]);
    return Response.json({ placement: { canvasId: "canvas-1", project: { id: "project-1" } } });
  };

  try {
    const viaDesktop = await getCanvasPlacement("canvas-1");
    assert.equal(viaDesktop.placement, null);
    assert.deepEqual(desktopCalls.pop(), ["getCanvasPlacement", "canvas-1"]);

    globalThis.window.outpost = {};
    const viaLocal = await placeCanvasInProject("project-1", "canvas-1");
    assert.equal(viaLocal.placement.canvasId, "canvas-1");
    const [, path, method] = desktopCalls.pop();
    assert.equal(path, "/api/workspace-provider/projects/project-1/canvases");
    assert.equal(method, "POST");
  } finally {
    globalThis.window = savedWindow;
    globalThis.fetch = savedFetch;
  }
});

test("canvas placement renderer helpers label and scope Project refreshes", () => {
  assert.equal(canvasProjectControlLabel(null, false), "Add to Project");
  assert.equal(canvasProjectControlLabel(null, true), "Adding…");
  const placement = { project: { id: "project-1", providerId: "orbitos", name: "Genova Studio" } };
  assert.equal(canvasProjectControlLabel(placement, false), "Genova Studio");
  assert.equal(canvasProjectControlLabel(placement, true), "Moving…");

  assert.equal(canvasProjectControlActionLabel("Q3 Report", null), "Add Q3 Report to a Project");
  assert.equal(canvasProjectControlActionLabel("Q3 Report", placement), "Move Q3 Report to a different Project");

  const other = { project: { id: "project-2", providerId: "orbitos", name: "Blue Harbor" } };
  assert.deepEqual(
    canvasPlacementProjectsToRefresh(placement, other).map((project) => project.id),
    ["project-1", "project-2"],
  );
  assert.deepEqual(canvasPlacementProjectsToRefresh(null, placement).map((project) => project.id), ["project-1"]);
  assert.deepEqual(canvasPlacementProjectsToRefresh(placement, placement).map((project) => project.id), ["project-1"]);
  assert.deepEqual(canvasPlacementProjectsToRefresh(null, null), []);
});

test("project spaces show every Todo once without legacy Service groups", () => {
  const work = { id: "db-work", slug: "work", name: "Work item", pluralName: "Work" };
  const support = { id: "db-support", slug: "support", name: "Support request", pluralName: "Support" };
  const services = { id: "db-service", slug: "service", templateKey: "agency.service", name: "Service", pluralName: "Services" };
  const spaces = projectSpaces({
    tasks: [
      { id: "1", title: "Ads audit", service: { name: "Google Ads" }, database: work },
      { id: "2", title: "Keyword map", service: { name: "Google Ads" }, database: work },
      { id: "3", title: "Intake follow-up", database: work },
    ],
    modules: [
      { database: support, records: [{ id: "s1", title: "Form is down" }] },
      { database: services, records: [{ id: "svc1", title: "Google Ads" }] },
    ],
  });

  assert.deepEqual(spaces.map((space) => ({ id: space.id, title: space.title, count: space.count, kind: space.kind })), [
    { id: "database:db-work", title: "Todos", count: 3, kind: "database" },
    { id: "database:db-support", title: "Support", count: 1, kind: "database" },
  ]);
  assert.equal(spaces[0].persistent, true);
  assert.equal(spaces[0].icon, "check");
  assert.equal(spaces[1].icon, "mail");
  assert.deepEqual(spaces[0].items.map((item) => item.id), ["1", "2", "3"]);
  assert.equal(projectWorkSections([{ id: "4", title: "Ungrouped" }], "Todos")[0].title, "Todos");
});

test("legacy Services and saved Work group pins do not create project lists", () => {
  const work = { id: "db-work", slug: "work", name: "Work item", pluralName: "Work" };
  const support = { id: "db-support", slug: "support", name: "Support request", pluralName: "Support" };
  const services = { id: "db-service", slug: "service", templateKey: "agency.service", name: "Service", pluralName: "Services" };
  const project = { id: "db-client", slug: "client", templateKey: "agency.client", name: "Project", pluralName: "Projects" };
  const spaces = projectSpaces({
    tasks: [],
    modules: [
      { database: services, records: [{ id: "svc1", title: "Local SEO" }] },
    ],
  }, { taskDatabase: work });

  assert.deepEqual(spaces.map((space) => ({ id: space.id, title: space.title, count: space.count, kind: space.kind })), [
    { id: "database:db-work", title: "Todos", count: 0, kind: "database" },
  ]);
  assert.deepEqual(
    nestableProjectDatabases({
      projectDatabase: project,
      taskDatabase: work,
      databases: [project, services, work, support],
    }).map((database) => database.pluralName),
    ["Work", "Support"],
  );
  assert.deepEqual(
    mergeProjectSpaces(spaces, [{ id: "database:db-support", kind: "database", title: "Support", count: 0, items: [], database: support }]).map((space) => space.id),
    ["database:db-work", "database:db-support"],
  );
  assert.deepEqual(mergeProjectSpaces(spaces, [{ id: "work:Local SEO", kind: "work", title: "Local SEO", serviceRecordId: "svc1" }, { id: "work:Other Todos", title: "Other Todos" }]), spaces);
});

test("project space pins rename, style, archive, and hide nested rows", () => {
  const work = { id: "db-work", slug: "work", name: "Work item", pluralName: "Work" };
  const support = { id: "db-support", slug: "support-request", name: "Support request", pluralName: "Support" };
  const live = [
    { id: "database:db-custom", kind: "database", title: "SEO", count: 1, items: [], database: { ...work, id: "db-custom", slug: "custom" } },
    { id: "database:db-support", kind: "database", title: "Support", count: 1, items: [], database: support },
  ];

  const styled = mergeProjectSpaces(live, [
    { id: "database:db-custom", title: "Search", color: "#a8c8e8", icon: "chart" },
    { id: "database:db-support", archived: true },
  ]);
  assert.deepEqual(styled.map((space) => ({ id: space.id, title: space.title, icon: space.icon, color: space.color })), [
    { id: "database:db-custom", title: "Search", icon: "chart", color: "#a8c8e8" },
  ]);

  const hidden = mergeProjectSpaces(live, [{ id: "database:db-support", hidden: true }]);
  assert.deepEqual(hidden.map((space) => space.id), ["database:db-custom"]);
});

test("project space mutations update the sidebar immediately and can roll back", () => {
  const projectKey = "orbitos:project-1";
  const space = { id: "database:db-custom", kind: "database", title: "SEO" };
  const created = upsertProjectSpacePin({}, projectKey, space);

  assert.equal(projectSpacePin(created, projectKey, space)?.title, "SEO");
  assert.deepEqual(mergeProjectSpaces([], created[projectKey]).map((item) => item.title), ["SEO"]);

  const hidden = upsertProjectSpacePin(created, projectKey, space, { hidden: true });
  assert.deepEqual(mergeProjectSpaces([space], hidden[projectKey]), []);

  const restored = restoreProjectSpacePin(hidden, projectKey, space, projectSpacePin(created, projectKey, space));
  assert.deepEqual(mergeProjectSpaces([space], restored[projectKey]).map((item) => item.title), ["SEO"]);

  const rolledBackCreate = restoreProjectSpacePin(created, projectKey, space, null);
  assert.equal(rolledBackCreate[projectKey], undefined);
});

test("space actions only update local labels and visibility while agent runs refresh projects", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const calls = [];
  const draft = { name: " Research ", project: { id: "project-1" }, space: { id: "database:custom" } };
  for (const [name, end, bindings] of [
    ["submitRenameSpace", "function applySpaceAppearance", { spaceRenameDraft: draft, setSpaceRenameDraft: (value) => calls.push(["close", value]) }],
    ["confirmDeleteSpace", "function openSpaceContextMenu", { spaceDeleteDraft: draft, setSpaceDeleteDraft: (value) => calls.push(["close", value]), isPersistentProjectSpace: () => false, leaveSpaceIfFocused: (...args) => calls.push(["leave", ...args]) }],
  ]) {
    const start = app.indexOf(`function ${name}()`);
    const source = app.slice(start, app.indexOf(end, start));
    const dependencies = { ...bindings, upsertProjectSpacePin: (...args) => calls.push(["pin", ...args]) };
    new Function(...Object.keys(dependencies), `${source}; return ${name};`)(...Object.values(dependencies))();
  }
  assert.deepEqual(calls, [
    ["pin", draft.project, draft.space, { title: "Research" }], ["close", null],
    ["pin", draft.project, draft.space, { hidden: true, archived: false }], ["leave", draft.project, draft.space.id], ["close", null],
  ]);
  assert.doesNotMatch(app, /submitWorkGroup|serviceModuleForSpace|serviceDatabase|workGroupDraft/);
  assert.match(app, /event\.type === "run\.completed"\) \{\s+refreshWorkspaceProviders\(\);/);
});

test("Todos, Documents, Canvases, and Forms stay on every Project and cannot be archived or deleted", () => {
  const work = { id: "db-work", slug: "work", name: "Work item", pluralName: "Work", templateKey: "agency.work" };
  const docs = { id: "db-docs", slug: "document", name: "Document", pluralName: "Documents" };
  const forms = { id: "db-forms", slug: "form", name: "Form", pluralName: "Forms" };
  const catalog = { taskDatabase: work, databases: [work, docs, forms] };
  const spaces = projectSpaces({
    tasks: [],
    modules: [{
      database: docs,
      records: [
        { id: "doc-1", title: "Project brief", kind: "Brief" },
        { id: "doc-2", title: "Content plan", kind: "Linked resource", url: "https://docs.example.com/content-plan" },
        { id: "canvas-1", title: "Quarterly report", kind: "Published canvas", url: "https://example.com/a/quarterly-report" },
      ],
    }],
  }, catalog);

  assert.deepEqual(spaces.map((space) => ({ id: space.id, title: space.title, count: space.count, persistent: space.persistent, icon: space.icon })), [
    { id: "database:db-work", title: "Todos", count: 0, persistent: true, icon: "check" },
    { id: "database:db-docs", title: "Documents", count: 2, persistent: true, icon: "file" },
    { id: "canvases:db-docs", title: "Canvases", count: 1, persistent: true, icon: "stack" },
    { id: "database:db-forms", title: "Forms", count: 0, persistent: true, icon: "clipboard" },
  ]);
  assert.deepEqual(spaces[1].items.map((record) => record.id), ["doc-1", "doc-2"]);
  assert.deepEqual(spaces[2].items.map((record) => record.id), ["canvas-1"]);

  const kept = mergeProjectSpaces(spaces, [
    { id: "database:db-docs", archived: true },
    { id: "canvases:db-docs", archived: true, hidden: true },
    { id: "database:db-forms", hidden: true },
  ]);
  assert.deepEqual(kept.map((space) => space.title), ["Todos", "Documents", "Canvases", "Forms"]);
  assert.equal(projectSpaces(null, catalog).length, 4);
});

test("Projects is the parent page and nested Databases open from inside it", async () => {
  const [app, ui, styles, databases, palette] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/WorkspaceDatabases.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/CommandPalette.jsx", import.meta.url), "utf8"),
  ]);

  assert.match(app, /kind === "projects"/);
  assert.match(app, /<ProjectsWorkspace/);
  assert.match(app, /<ProjectWorkspace/);
  assert.match(app, /<DatabaseWorkspace/);
  assert.match(app, /workspace-project-space/);
  assert.match(app, /expandedProjectKeys/);
  assert.match(app, /expandedProjectKeys: normalizeExpandedProjectKeys\(saved\?\.expandedProjectKeys\)/);
  assert.match(app, /useState\(\(\) => startup\.snapshot\?\.expandedProjectKeys \|\| \[\]\)/);
  assert.match(app, /setExpandedProjectKeys\(snapshot\.expandedProjectKeys\)/);
  assert.match(app, /codebaseOrder: normalizeItemOrder\(saved\?\.codebaseOrder\)/);
  assert.match(app, /projectOrder: normalizeItemOrder\(saved\?\.projectOrder\)/);
  assert.match(app, /beginOrderedSidebarDrag/);
  assert.match(app, /reorderItemOrder/);
  assert.match(app, /collapsedSectionIds, expandedProjectKeys, pinnedProjectSpaces/);
  assert.match(app, /spaceId/);
  assert.match(app, /projectSpaces\(/);
  assert.match(app, /bot-list__heading-create/);
  assert.match(app, /openCreateProject/);
  assert.match(app, /openSpaceContextMenu/);
  assert.match(app, /spaceContextMenu/);
  assert.match(app, /openProjectContextMenu/);
  assert.match(app, /projectContextMenu/);
  assert.match(app, /beginRenameProject/);
  assert.match(app, /archiveWorkspaceProject/);
  assert.match(app, /beginDeleteProject/);
  assert.match(app, /archivedProjectKeys/);
  assert.match(app, /label: "Create new item"/);
  assert.match(app, /label: "Color and icon"/);
  assert.match(app, /beginRenameSpace/);
  assert.match(app, /archiveProjectSpace/);
  assert.match(app, /beginDeleteSpace/);
  assert.match(app, /isPersistentProjectSpace/);
  assert.doesNotMatch(app, /id: "open", label: "Open"/);
  assert.doesNotMatch(app, /workspace-project-row__create/);
  assert.doesNotMatch(app, /workspace-project-row__health/);
  assert.match(styles, /\.workspace-project-row \{[^}]*grid-template-columns: 14px minmax\(0, 1fr\);/s);
  assert.doesNotMatch(app, /beginNewSpace/);
  assert.doesNotMatch(app, /workGroupDraft/);
  assert.doesNotMatch(app, /title="New space"/);
  assert.doesNotMatch(app, /addNestedDatabase/);
  assert.doesNotMatch(app, /workspace-project-create-menu/);
  assert.doesNotMatch(app, /sidebar-databases/);
  assert.doesNotMatch(app, /<DatabaseCatalog/);
  assert.doesNotMatch(app, /aria-label="Databases"/);
  assert.doesNotMatch(app, /label: "List"/);
  assert.doesNotMatch(app, /label: "Folder"/);
  assert.doesNotMatch(app, /Whiteboard/);
  assert.match(ui, /export function ProjectsWorkspace/);
  assert.match(ui, /data: requiredSelectDefaults\(projectDatabase\)/);
  assert.match(ui, /from "\.\/projectSpaces"/);
  assert.match(ui, /projectWorkSections/);
  assert.match(ui, /titleVariant="space"/);
  assert.match(ui, /is-space/);
  assert.match(ui, /RecordModal/);
  assert.match(ui, /openProjectRecord/);
  assert.match(ui, /New \{singular\}/);
  assert.doesNotMatch(ui, /onCreateSpace/);
  assert.match(ui, /onProjectContextMenu/);
  assert.doesNotMatch(ui, /New space/);
  assert.doesNotMatch(ui, /nestableProjectDatabases/);
  assert.doesNotMatch(ui, /onAddNestedDatabase/);
  assert.doesNotMatch(ui, /workspace-project-create-menu/);
  assert.doesNotMatch(ui, /: "Item"/);
  assert.doesNotMatch(ui, /New Item/);
  assert.match(ui, /pinnedSpaces/);
  assert.match(ui, /parentTitle=\{focused \? project.name/);
  assert.match(ui, /focused.database\?\.pluralName \|\| focused.title/);
  assert.doesNotMatch(ui, /No \{workPlural\} in \{focused.title\} yet/);
  assert.match(ui, /canvasesFocused/);
  assert.match(ui, /focused\?\.kind === "canvases"/);
  assert.match(ui, /onOpenCanvas\?\.\(record\)/);
  assert.match(ui, /No Canvases in this project yet/);
  assert.match(ui, /title=\{space\.title\}/);
  assert.match(app, /spaceContextMenu\.space\.kind !== "canvases"/);
  assert.match(app, /Related Work, Documents, Canvases, and Forms stay/);
  assert.doesNotMatch(ui, /detail=\{focused \? project.name/);
  assert.doesNotMatch(ui, /variant="text" onClick=\{closeCreate\}>Cancel/);
  assert.match(databases, /<Button onClick=\{onClose\}>Cancel<\/Button>/);
  assert.match(styles, /workspace-database-popup__footer \{ display: flex/);
  assert.doesNotMatch(styles, /\.workspace-database-popup__footer \{[^}]*border-top/);
  assert.doesNotMatch(styles, /\.workspace-database-editor__activity \{[^}]*border-left/);
  assert.doesNotMatch(styles, /\.workspace-database-editor__activity-head \{[^}]*border-bottom/);
  assert.match(styles, /\.workspace-database-editor__activity-head \{ min-height: 56px;/);
  assert.match(styles, /\.workspace-database-popup > \.popup__close \{ top: 11px;/);
  assert.match(databases, /\{footer\}\n\s*<\/aside>/);
  assert.match(databases, /\{activitySection \? null : footer\}/);
  assert.doesNotMatch(styles, /workspace-project-row__create/);
  assert.match(styles, /workspace-provider-crumb/);
  assert.doesNotMatch(ui, /onOpenSpace/);
  assert.doesNotMatch(ui, /workspace-provider-section__open/);
  assert.doesNotMatch(ui, /New Database/);
  assert.doesNotMatch(ui, /workspace-project-index__databases/);
  assert.doesNotMatch(ui, /Whiteboard/);
  assert.match(databases, /Back to Projects/);
  assert.match(databases, /workspace-provider-crumb/);
  assert.match(databases, /backTitle = "Projects"/);
  assert.match(databases, /<Hash size=\{16\} weight="bold" \/>/);
  assert.doesNotMatch(databases, /database\?\.description \? <span>\{database.description\}/);
  assert.match(databases, /\{ id: "general", label: "General" \}/);
  assert.match(databases, /\{ id: "properties", label: "Properties" \}/);
  assert.match(databases, /\{ id: "layout", label: "Layout" \}/);
  assert.match(databases, /\{ id: "relations", label: "Relations" \}/);
  assert.match(databases, /\{ id: "agent", label: "Agent" \}/);
  assert.doesNotMatch(databases, /label: "Views"/);
  assert.doesNotMatch(databases, /Automations/);
  assert.match(styles, /workspace-project-index/);
  assert.match(styles, /workspace-project-space/);
  assert.match(styles, /bot-list__heading-create/);
  assert.match(styles, /is-space/);
  assert.doesNotMatch(styles, /workspace-project-index__new-database/);
  assert.match(palette, /\.\.\.pages\.map\(\(page\) => \(\{ id: `page:\$\{page\.id\}`, kind: "page"/, "Projects opens from the palette with the other pages");
  assert.doesNotMatch(palette, /Open the Databases catalog/);
});

test("Projects nest related Databases under the parent Project", async () => {
  const [app, ui, styles, databases, spaces, input, select] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/WorkspaceDatabases.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/projectSpaces.js", import.meta.url), "utf8"),
    readFile(new URL("../src/Input.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/CustomSelect.jsx", import.meta.url), "utf8"),
  ]);

  assert.match(ui, /pluralName \|\| "Work"/);
  assert.match(ui, /projectWorkSections/);
  assert.doesNotMatch(ui, /isServiceDatabase/);
  assert.match(ui, /showProject=\{false\}/);
  assert.match(spaces, /agency\.service/);
  assert.match(ui, /openProjectRecord/);
  assert.match(ui, /getDatabaseRecord/);
  assert.match(ui, /recordsAsWorkspaceItems/);
  assert.match(ui, /database=\{module.database\}/);
  assert.doesNotMatch(ui, /titleLabel=\{module.database.name/);
  assert.match(ui, /onRun=\{onRun\}/);
  assert.match(ui, /work on this row/);
  assert.doesNotMatch(ui, /workspace-project-module__row/);
  assert.match(ui, /onOpenRecord=\{openProjectRecord\}/);
  assert.doesNotMatch(ui, /workspace-project-intro/);
  assert.doesNotMatch(ui, /workspace-project-health/);
  assert.doesNotMatch(ui, /Open \{workPlural\}/);
  assert.doesNotMatch(ui, />Tasks</);
  assert.doesNotMatch(ui, /Open tasks/);
  assert.doesNotMatch(ui, /No open tasks/);
  assert.doesNotMatch(ui, /\|\| "Task"/);
  assert.doesNotMatch(ui, /Workspace project/);
  assert.doesNotMatch(ui, /database\?\.name \|\| "Project"/);
  assert.doesNotMatch(ui, /<dt>Services<\/dt>/);
  assert.doesNotMatch(styles, /workspace-project-board/);
  assert.doesNotMatch(styles, /workspace-project-intro/);
  assert.match(styles, /is-nested/);
  assert.doesNotMatch(app, /openWorkspaceDatabase\(\{ \.\.\.database, providerId: selectedWorkspaceProject/);
  assert.match(app, /recordId: record\?\.id/);
  assert.match(app, /recordId=\{workspaceView\.recordId\}/);
  assert.match(databases, /recordId = ""/);
  assert.match(databases, /catalogDatabase/);
  assert.match(databases, /workspace-database-row__open/);
  assert.match(databases, /kind="short"/);
  assert.match(databases, /kind="long"/);
  assert.match(databases, /kind="title"/);
  assert.match(databases, /kind="date"/);
  assert.match(input, /ow-date__menu/);
  assert.match(styles, /\.ow-date__menu/);
  assert.match(databases, /isRecordEditorLayoutSection/);
  assert.doesNotMatch(databases, /Add related/);
  assert.doesNotMatch(databases, /onRelate=/);
  assert.doesNotMatch(databases, /is-relations/);
  assert.match(styles, /\.ow-input--short/);
  assert.match(styles, /\.ow-input--long/);
  assert.match(styles, /\.ow-input \{[^}]*border: 0/);
  assert.match(styles, /\.workspace-database-prop\.is-select \.custom-select__trigger strong,[^}]*width: max-content/);
  assert.match(databases, /isPriorityProperty/);
  assert.match(databases, /editorPersistentProperties/);
  assert.doesNotMatch(databases, /isAssigneeProperty/);
  assert.match(databases, /editorDescriptionProperty/);
  assert.match(databases, /Add description…/);
  assert.match(databases, /TextT size=\{14\} \/>\s*Description/);
  assert.doesNotMatch(databases, /Show empty properties/);
  assert.match(databases, /PRIORITY_ORDER = \["urgent", "high", "normal", "low"\]/);
  assert.match(databases, /icon: priority \? "flag"/);
  assert.match(select, /OptionIcon/);
  assert.match(select, /createPortal/);
  assert.match(select, /is-portaled/);
  assert.match(select, /function filterSelectOptions/);
  assert.match(select, /MagnifyingGlass/);
  assert.match(select, /kind="search"/);
  assert.match(select, /custom-select__search/);
  assert.match(styles, /\.custom-select__menu\.is-portaled/);
  assert.match(styles, /\.custom-select__search/);
  assert.match(styles, /\.custom-select__options \{[^}]*overflow-y: auto/);
  assert.match(styles, /\.custom-select__trigger:focus-visible \{ outline: none; \}/);
  assert.match(styles, /\.custom-select__menu button:focus-visible/);
  assert.match(styles, /\.popup-surface button:focus-visible/);
  assert.doesNotMatch(styles, /custom-select__trigger:hover, \.custom-select\.is-open \.custom-select__trigger \{ border-color/);
  assert.match(styles, /\.custom-select__menu \{[^}]*max-height: 300px/);
  assert.match(styles, /\.ow-flag\.is-danger/);
  assert.match(databases, /Assign \$\{record.title\}/);
  assert.doesNotMatch(styles, /workspace-project-module__row/);
});

test("creating a project Todo closes the modal after saving and refreshing", async () => {
  const source = await readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8");
  const projectSource = source.slice(source.indexOf("export function ProjectWorkspace("));
  const saveSource = projectSource.slice(projectSource.indexOf("  async function saveRecord("), projectSource.indexOf("  async function deleteRecord("));
  const calls = [];
  const editor = { record: { id: "todo-1", title: "New Todo", data: {} } };
  const bindings = {
    modal: { creating: true, database: { id: "todos", name: "Todo" }, space: null },
    project: { providerId: "orbitos", id: "project-1" },
    setModalBusy: () => {},
    setModalError: (error) => { if (error) calls.push("error"); },
    createDatabaseRecord: async () => { calls.push("save"); return { record: editor.record, openRecord: editor }; },
    relateCreatedRecord: async () => { calls.push("relate"); },
    onRefresh: () => { calls.push("refresh"); },
    setModal: () => { calls.push("open"); },
    closeModal: () => { calls.push("close"); },
    isFormBuilderDatabase: () => false,
    isMarkdownDocumentDatabase: () => false,
  };
  const makeSave = () => new Function(...Object.keys(bindings), `${saveSource}; return saveRecord;`)(...Object.values(bindings));
  await makeSave()({ title: "New Todo", data: {} });
  assert.deepEqual(calls, ["save", "relate", "refresh", "close"]);

  calls.length = 0;
  bindings.createDatabaseRecord = async () => { throw new Error("Save failed"); };
  assert.deepEqual(await makeSave()({ title: "New Todo", data: {} }), { error: "Save failed" });
  assert.deepEqual(calls, ["error"]);

  calls.length = 0;
  bindings.createDatabaseRecord = async () => ({ record: editor.record, openRecord: editor });
  bindings.isFormBuilderDatabase = () => true;
  await makeSave()({ title: "New Form", data: {} });
  assert.deepEqual(calls, ["relate", "refresh", "open"]);
});


test("creating a project Todo links only the Project despite legacy Service relations", async () => {
  const source = await readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8");
  const start = source.indexOf("async function relateCreatedRecord(");
  const flow = source.slice(start, source.indexOf("\n}\n", start) + 3);
  const calls = [];
  const relate = new Function("relateDatabaseRecord", `${flow}; return relateCreatedRecord;`)(async (...args) => calls.push(args));
  const project = { id: "project-1", database: { id: "projects", slug: "client" } };
  const editor = { relationTypes: [
    { id: "todo-service", targetDatabase: { templateKey: "agency.service", slug: "service" }, records: [{ id: "service-1", title: "SEO" }] },
    { id: "todo-project", targetDatabase: project.database },
  ] };
  await relate("orbit", { slug: "work" }, { id: "todo-1" }, editor, project, { kind: "work", title: "SEO" });
  assert.deepEqual(calls, [["orbit", "work", "todo-1", { relationTypeId: "todo-project", targetRecordId: "project-1" }]]);
  const tasks = [{ id: "linked", service: { name: "SEO" } }, { id: "unlinked" }];
  assert.deepEqual(projectWorkSections(tasks, "Todos"), [{ title: "Todos", items: tasks }]);
  assert.deepEqual(projectWorkSections([], "Todos"), []);
});

test("agentContext attaches no Google or Slack MCP servers", async () => {
  const context = await createWorkspaceProviderRegistry({ providers: [fakeProvider()] }).agentContext();
  assert.equal(context.connected, true);
  assert.equal("googleMcpDefinition" in context, false);
  assert.equal("slackMcpDefinition" in context, false);
});

test("workspace skill loading falls back to the last good copy when the server is unreachable", async () => {
  let online = true;
  const errors = [];
  const plugin = { id: "orbitos:workspace-skills", skills: [{ id: "skill-1" }] };
  const load = createWorkspaceSkillLoader({}, {
    load: async (_registry, { includeInstructions }) => {
      if (!online) throw new TypeError("fetch failed");
      return [{ ...plugin, includeInstructions }];
    },
    onError: (error) => errors.push(error.message),
  });

  online = false;
  assert.deepEqual(await load({ includeInstructions: true }), []);
  online = true;
  const loaded = await load({ includeInstructions: true });
  online = false;
  assert.deepEqual(await load({ includeInstructions: true }), loaded);
  assert.deepEqual(await load(), []);
  assert.deepEqual(errors, ["fetch failed", "fetch failed", "fetch failed"]);
});

test("runs fetch a workspace skill's body only when its revision changed", async () => {
  const listed = [
    { id: "a", providerId: "orbitos", name: "alpha", description: "Alpha", file: { id: "fa", path: "SKILL.md", revision: 1 } },
    { id: "b", providerId: "orbitos", name: "beta", description: "Beta", file: { id: "fb", path: "SKILL.md", revision: 4 } },
  ];
  const fetched = [];
  const registry = {
    listWorkspaceSkills: async () => ({ skills: listed }),
    getWorkspaceSkill: async ({ skillId }) => {
      fetched.push(skillId);
      const summary = listed.find((skill) => skill.id === skillId);
      return { skill: { ...summary, file: { ...summary.file, content: `---\nname: ${summary.name}\ndescription: ${summary.description}\n---\nRevision ${summary.file.revision}` } } };
    },
  };
  const load = createWorkspaceSkillLoader(registry);
  const body = (plugins, id) => plugins[0].skillInstructions.find((skill) => skill.id === id).instructions;

  const first = await load({ includeInstructions: true });
  assert.deepEqual(fetched.sort(), ["a", "b"]);
  assert.match(body(first, "a"), /Revision 1/);

  const second = await load({ includeInstructions: true });
  assert.equal(fetched.length, 2, "unchanged skills come from the cache");
  assert.match(body(second, "b"), /Revision 4/);

  listed[0] = { ...listed[0], file: { ...listed[0].file, revision: 2 } };
  const third = await load({ includeInstructions: true });
  assert.deepEqual(fetched, ["a", "b", "a"]);
  assert.match(body(third, "a"), /Revision 2/);
});

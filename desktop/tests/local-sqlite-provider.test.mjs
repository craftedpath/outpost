import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createLocalSqliteWorkspaceProvider, LOCAL_MCP_SERVER_PATH, LOCAL_PROVIDER_ID } from "../electron/workspace-providers/local-sqlite.mjs";

test("local SQLite provider seeds defaults and supports full workspace lifecycle", async () => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-local-sqlite-"));
  const dbPath = join(dir, "workspace.sqlite");
  const provider = createLocalSqliteWorkspaceProvider({ dbPath });
  try {
    const status = await provider.status();
    assert.equal(status.id, LOCAL_PROVIDER_ID);
    assert.equal(status.connected, true);
    assert.equal(status.configured, true);

    const catalog = await provider.workspace();
    assert.equal(catalog.projectDatabase.slug, "client");
    assert.equal(catalog.taskDatabase.slug, "work");
    assert.ok(catalog.databases.length >= 6);

    const { record: project } = await provider.createRecord("client", {
      title: "Acme Corp",
      data: { status: "Active", health: "On track" },
    });
    const { record: todo } = await provider.createRecord("work", {
      title: "Ship local SQLite",
      data: { status: "Ready", priority: "High" },
    });
    const relTypes = (await provider.getDatabase("client")).database.relations;
    const workRel = relTypes.find((r) => r.slug === "client-work");
    assert.ok(workRel);
    await provider.relateRecord("client", project.id, { relationTypeId: workRel.id, targetRecordId: todo.id });

    const projects = await provider.listProjects();
    assert.equal(projects.length, 1);
    assert.equal(projects[0].openTaskCount, 1);

    const detail = await provider.getProject(project.id);
    assert.equal(detail.tasks.length, 1);
    assert.equal(detail.tasks[0].data.priority, "High");

    const today = await provider.listToday();
    assert.equal(today.items.length, 1);
    assert.equal(today.items[0].project.id, project.id);

    const mits = await provider.setMit(todo.id, 1);
    assert.equal(mits.items.length, 1);
    const doneMits = await provider.completeMit(todo.id, true);
    assert.equal(doneMits.summary.completed, 1);

    // Memory (workspace + per-record)
    await provider.saveWorkspaceMemory({
      name: "style-rule",
      description: "Plain prose",
      type: "feedback",
      content: "Keep replies concise.",
      pinned: true,
    });
    await provider.saveWorkspaceMemory({
      recordId: project.id,
      name: "acme-notes",
      description: "Acme notes",
      type: "project",
      content: "Primary repo is acme/app.",
    });
    const mem = await provider.getWorkspaceMemory({ recordIds: [project.id] });
    assert.match(mem.memory.memory, /Always follow:/);
    assert.match(mem.memory.memory, /Keep replies concise\./);
    assert.equal(mem.recordMemories.length, 1);
    assert.equal(mem.recordMemories[0].recordId, project.id);

    // Skills and learning proposals
    const savedSkill = await provider.saveWorkspaceSkill({
      name: "daily-standup",
      description: "Summarize open todos",
      instructions: "Read todos and list blockers.",
      always_apply: false,
    });
    assert.equal(savedSkill.created, true);
    const skillsList = await provider.listWorkspaceSkills();
    assert.equal(skillsList.skills.length, 1);
    const proposal = await provider.createLearningProposal({
      kind: "skill_edit",
      skill_id: savedSkill.skill.id,
      skill_name: "daily-standup",
      proposed_content: "---\nname: daily-standup\ndescription: \"Summarize open todos\"\n---\n\nRead todos and list blockers first.\n",
    });
    const reviewed = await provider.reviewLearningProposal(proposal.proposal.id, "approved");
    assert.equal(reviewed.proposal.status, "approved");
    const updatedSkill = await provider.getWorkspaceSkill(savedSkill.skill.id);
    assert.match(updatedSkill.skill.file.content, /blockers first/);

    // Canvas placement
    const placed = await provider.placeCanvasInProject(project.id, "canvas-1", { title: "Q4 Report" });
    assert.equal(placed.placement.project.id, project.id);
    assert.equal(placed.placement.document.title, "Q4 Report");
    const archivedDocs = await provider.archiveCanvasDocuments("canvas-1");
    assert.equal(archivedDocs.archived.length, 1);
  } finally {
    provider.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("local stdio MCP server exposes orbitos tools against SQLite", async () => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-local-mcp-"));
  const dbPath = join(dir, "workspace.sqlite");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [LOCAL_MCP_SERVER_PATH, "--db", dbPath],
  });
  const client = new Client({ name: "orbit-test", version: "1.0.0" });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const expected of [
      "outpost-status",
      "outpost-describe-workspace",
      "outpost-query-records",
      "outpost-records",
      "outpost-relations",
      "outpost-actions",
      "outpost-memory",
    ]) {
      assert.ok(names.includes(expected), `missing tool ${expected}`);
    }

    const statusRes = await client.callTool({ name: "outpost-status", arguments: {} });
    const counts = JSON.parse(statusRes.content[0].text);
    assert.equal(counts.database, "sqlite");
    assert.equal(counts.environment, "local");

    const createRes = await client.callTool({
      name: "outpost-records",
      arguments: { action: "create", object_type: "work", title: "Test via MCP", data: { status: "Ready" } },
    });
    const created = JSON.parse(createRes.content[0].text);
    assert.equal(created.record.title, "Test via MCP");

    const memCreate = await client.callTool({
      name: "outpost-memory",
      arguments: { action: "create", name: "mcp-fact", description: "Fact from MCP", type: "reference", content: "Stored locally." },
    });
    assert.ok(JSON.parse(memCreate.content[0].text).entry.id);

    const memRead = await client.callTool({
      name: "outpost-memory",
      arguments: { action: "read", name: "mcp-fact" },
    });
    assert.equal(JSON.parse(memRead.content[0].text).entry.content, "Stored locally.");
  } finally {
    await client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Today keeps completed Todos until local midnight even when UTC has rolled over", async (t) => {
  const previousZone = process.env.TZ;
  const provider = createLocalSqliteWorkspaceProvider({ dbPath: ":memory:" });
  try {
    process.env.TZ = "America/New_York";
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-01-01T04:59:59Z") });
    await provider.createRecord("work", { title: "Finished", data: { status: "Done" } });
    const evening = await provider.listToday();
    assert.equal(evening.date, "2026-12-31");
    assert.deepEqual(evening.items.map(item => item.title), ["Finished"]);
    assert.equal(evening.summary.open, 0);

    t.mock.timers.tick(1000);
    const midnight = await provider.listToday();
    assert.equal(midnight.date, "2027-01-01");
    assert.equal(midnight.summary.total, 0);
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
    provider.close();
  }
});

test("Today counts open Todos that are overdue, due today and due this week", async () => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-local-today-"));
  const provider = createLocalSqliteWorkspaceProvider({ dbPath: join(dir, "workspace.sqlite") });
  const day = (offset) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  };
  try {
    const add = (title, due_date, status = "Ready") => provider.createRecord("work", { title, data: { status, due_date } });
    await add("Late", day(-1));
    await add("Now", day(0));
    await add("Soon", day(2));
    await add("Later", day(20));
    await add("No date", "");
    await add("Finished today", day(0), "Done");
    const { summary } = await provider.listToday();
    assert.deepEqual(summary, { total: 6, open: 5, overdue: 1, due_today: 1, due_this_week: 2 });
  } finally {
    provider.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

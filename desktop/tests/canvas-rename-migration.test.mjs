import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { migrateCanvasSupportFiles, migrateStateValue, migrateWorkspaceStateDirectory } from "../electron/canvas-rename-migration.mjs";

async function withDir(run) {
  const dir = await mkdtemp(join(tmpdir(), "orbit-canvas-rename-"));
  try { await run(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

const oldCard = {
  id: "message-1",
  author: "artifact",
  text: "An artifact about artifacts stays as the user wrote it.",
  artifact: { id: "report", title: "Report", kind: "canvas", canvas: { id: "report-file", fileName: "report-file.canvas.tsx", revision: 2 } },
  work: { items: [{ id: "artifact-message-1", type: "artifact", messageId: "message-1", startedAt: 5 }] },
  activities: [{ tool: "present_artifact" }, { tool: "mcp__orbit__get_artifact" }, { tool: "mcp__marketing_tool__artifacts_list" }, { skill: "present-artifact" }],
};

test("saved chat cards, work items, panes and tool history move to canvas names", () => {
  const migrated = migrateStateValue({ messages: [oldCard], codePanes: { "thread-1": { tab: "artifact", artifactId: "message-1" } }, columnWidths: { artifactInspector: 480 } });
  const [card] = migrated.messages;
  assert.equal(card.author, "canvas");
  assert.equal(card.artifact, undefined);
  assert.deepEqual(card.canvas, { id: "report", title: "Report", kind: "canvas", file: { id: "report-file", fileName: "report-file.canvas.tsx", revision: 2 } });
  assert.equal(card.text, oldCard.text, "message text is never rewritten");
  assert.deepEqual(card.work.items, [{ id: "canvas-message-1", type: "canvas", messageId: "message-1", startedAt: 5 }]);
  assert.deepEqual(card.activities.map((item) => item.tool || item.skill), ["present_canvas", "mcp__orbit__get_canvas", "mcp__marketing_tool__artifacts_list", "present-canvas"], "another MCP's artifacts tools keep their names");
  assert.deepEqual(migrated.codePanes["thread-1"], { tab: "canvas", canvasId: "message-1" });
  assert.deepEqual(migrated.columnWidths, { canvasInspector: 480 });
});

test("a file id saved beside the old card id becomes fileId", () => {
  assert.deepEqual(migrateStateValue({ artifactId: "report", canvasId: "report-file" }), { canvasId: "report", fileId: "report-file" });
});

test("the chat-state folder is rewritten once, including JSON-lines chunks", async () => {
  await withDir(async (dir) => {
    await writeFile(join(dir, "chunk-a.json"), JSON.stringify({ value: { messages: [oldCard] } }));
    await writeFile(join(dir, "chunk-a.jsonl"), `${JSON.stringify({ op: "append", message: oldCard })}\n${JSON.stringify({ op: "noop" })}\n`);
    await writeFile(join(dir, "chunk-b.json"), JSON.stringify({ value: { messages: [{ id: "m", text: "hi" }] } }));
    assert.deepEqual(await migrateWorkspaceStateDirectory(dir), { migrated: 2, failed: 0 });
    const chunk = JSON.parse(await readFile(join(dir, "chunk-a.json"), "utf8"));
    assert.equal(chunk.value.messages[0].canvas.file.id, "report-file");
    const lines = (await readFile(join(dir, "chunk-a.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(lines[0].message.author, "canvas");
    assert.deepEqual(lines[1], { op: "noop" });
    await writeFile(join(dir, "chunk-c.json"), JSON.stringify({ value: { messages: [oldCard] } }));
    assert.deepEqual(await migrateWorkspaceStateDirectory(dir), { migrated: 0 }, "the marker stops a second pass");
  });
});

test("a chunk that cannot be read is retried on the next launch", async () => {
  await withDir(async (dir) => {
    await writeFile(join(dir, "chunk-bad.json"), "{ artifact");
    assert.equal((await migrateWorkspaceStateDirectory(dir)).failed, 1);
    assert.equal(existsSync(join(dir, ".canvas-rename-v1")), false);
  });
});

test("publications, canvas sources and the user's plugin skills switch to canvas names", async () => {
  await withDir(async (dir) => {
    const userData = join(dir, "userData");
    const pluginsDir = join(dir, "plugins");
    await mkdir(join(userData, "canvases", "report.canvas.versions"), { recursive: true });
    await mkdir(join(pluginsDir, "reports", "skills", "weekly"), { recursive: true });
    await writeFile(join(userData, "artifact-publications.json"), JSON.stringify({ version: 1, publisherId: "p", artifacts: { report: { artifactId: "report", live: true } } }));
    await writeFile(join(userData, "canvases", "report.canvas.tsx"), `import { H1 } from "orbit/artifact";\nexport default () => <H1>Report</H1>;\n`);
    await writeFile(join(userData, "canvases", "report.canvas.versions", "1.canvas.tsx"), `import { H1 } from 'orbit/artifact';\n`);
    await writeFile(join(userData, "canvases", "orbit-artifact.d.ts"), "declare module 'orbit/artifact' {}");
    await writeFile(join(userData, "canvases", "tsconfig.json"), JSON.stringify({ compilerOptions: { paths: { "orbit/artifact": ["./orbit-artifact.d.ts"] } } }));
    await writeFile(join(pluginsDir, "reports", "skills", "weekly", "SKILL.md"), "Call present_artifact, then publish_artifact. Read the present-artifact skill. Our artifacts_list MCP tool stays.\n");
    migrateCanvasSupportFiles({ userData, pluginsDir });
    assert.equal(existsSync(join(userData, "artifact-publications.json")), false);
    assert.deepEqual(JSON.parse(await readFile(join(userData, "canvas-publications.json"), "utf8")), { version: 1, publisherId: "p", canvases: { report: { canvasId: "report", live: true } } });
    assert.match(await readFile(join(userData, "canvases", "report.canvas.tsx"), "utf8"), /from "orbit\/canvas"/);
    assert.match(await readFile(join(userData, "canvases", "report.canvas.versions", "1.canvas.tsx"), "utf8"), /from 'orbit\/canvas'/);
    assert.equal(existsSync(join(userData, "canvases", "orbit-artifact.d.ts")), false);
    assert.deepEqual(JSON.parse(await readFile(join(userData, "canvases", "tsconfig.json"), "utf8")).compilerOptions.paths, { "orbit/canvas": ["./orbit-canvas.d.ts"] });
    assert.equal(await readFile(join(pluginsDir, "reports", "skills", "weekly", "SKILL.md"), "utf8"), "Call present_canvas, then publish_canvas. Read the present-canvas skill. Our artifacts_list MCP tool stays.\n");
    assert.equal(existsSync(join(userData, ".canvas-rename-v1")), true);
  });
});

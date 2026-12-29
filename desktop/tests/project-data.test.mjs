import test from "node:test";
import assert from "node:assert/strict";
import { createDataSession, dataRequest } from "../electron/workspace-providers/project-data.mjs";
import { createWorkspaceToolSession } from "../electron/workspace/workspace-runtime.mjs";
import { scheduledThreadRun, normalizeRoutine } from "../src/routineSchedule.js";
import { normalizeWorkspaceProjectDetail } from "../electron/workspace-providers/contract.mjs";

test("only a server that provides summaries enables Project data", () => {
  const project = { id: "a", name: "Alpha" };
  assert.equal(normalizeWorkspaceProjectDetail({ project }).scopedDatabases, undefined);
  assert.deepEqual(normalizeWorkspaceProjectDetail({ project, scoped_databases: [] }).scopedDatabases, []);
});

test("a tracking schedule retains scope and only the host holds the credential", async () => {
  const owner = { id: "folder", kind: "codebase", workspace: "/tmp/test" };
  const project = { id: "project-a", providerId: "orbit", name: "A" };
  const routine = normalizeRoutine({ id: "r", name: "Scan", tracking: true, prompt: "Read" });
  const { message } = scheduledThreadRun(owner, routine, { id: "m", threadId: "t", project });
  const calls = [];
  const send = (args, token) =>
    dataRequest(
      async (path, options) => {
        calls.push({ path, ...options });
        if (path.endsWith("/runs"))
          return { token: "private", settings: { limit: 4 }, bindings: [{ database_id: "one", access: "edit" }] };
        return { revision: 2 };
      },
      args,
      token,
    );
  const session = createDataSession({ runId: "run", scheduledRun: message.scheduledRun }, send);
  await session.start();
  await session.start();
  const runtime = createWorkspaceToolSession({ dataSession: session });
  const read = await runtime.executeTool("routine_data_read", { routine_id: "other" });
  assert.doesNotMatch(read.text, /private/);
  assert.equal(JSON.parse(read.text).settings.limit, 4);
  assert.equal(calls.length, 2);
  assert.match(calls[1].path, /routines\/r\/data\/checkpoint$/);
  await runtime.executeTool("project_data", {
    project: "wrong",
    action: "patch",
    database: "one",
    row: "two",
    body: { revision: 2, data: { n: 7 } },
  });
  assert.match(calls[2].path, /projects\/project-a\/databases\/one\/records\/two$/);
  assert.equal(calls[2].headers["X-Orbit-Grant"], "private");
  await assert.rejects(runtime.executeTool("project_data", { action: "create" }));
  await assert.rejects(session.configure("r", {}));
  await assert.rejects(session.rows({ action: "schema", database: "../escape" }));
  await runtime.executeTool("routine_checkpoint_save", { state: { cursor: 2 }, revision: 2, summary: "done" });
  assert.equal(calls[3].method, "PUT");
  await session.close();
  assert.equal(calls[4].method, "DELETE");
});

test("interactive setup saves a scoped profile before creating the schedule", async () => {
  const events = [];
  const calls = [];
  const dataSession = createDataSession({}, async (args) => calls.push(args));
  const runtime = createWorkspaceToolSession({
    dataSession,
    teammates: [{ id: "agent", name: "Outpost" }],
    requestedByBotId: "agent",
    projects: [{ id: "p", providerId: "orbit", name: "Studio" }],
    onEvent: (e) => events.push(e),
  });
  await runtime.executeTool("create_routine", {
    name: "Report",
    instruction: "Read",
    when: "hourly",
    project: "Studio",
    data_profile: { revision: 0, scope_record_id: "wrong", bindings: [], settings: {}, setting_definitions: [] },
  });
  assert.equal(calls[0].body.scope_record_id, "p");
  assert.equal(events[0].routine.tracking, true);
  assert.equal(calls[0].routine, events[0].routine.id);
});

test("a missing grant never falls through to an interactive request", async () => {
  const calls = [];
  const session = createDataSession(
    { runId: "run", scheduledRun: { tracking: { id: "r", project: "p" } } },
    async ({ action }) => {
      calls.push(action);
      return {};
    },
  );
  await assert.rejects(session.start(), /authorize/);
  await assert.rejects(session.rows({ action: "query", database: "db" }));
  assert.deepEqual(calls, ["start"]);
});

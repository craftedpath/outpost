import test from "node:test";
import assert from "node:assert/strict";
import { FOLDER_COLORS, applyGroupChanges, newGroupName, normalizeFolderColor } from "../src/folderOrganization.js";
import { runningFolderColor, runningFolderHex } from "../src/runningFolderColor.js";
import { workspaceSessionFromRequest } from "../electron/workspace/workspace-runtime.mjs";

const ids = () => { let next = 1; return () => `new-${next++}`; };

test("group changes delete, rename, then move, and repeat without harm", () => {
  const state = { groups: [{ id: "a", name: "Work" }, { id: "b", name: "Old" }], assignments: { one: "a", two: "b" } };
  const change = {
    deleteGroups: ["old"],
    renameGroups: [{ from: "Work", to: "Clients" }],
    folders: [{ codebaseId: "two", group: "Games" }, { codebaseId: "three", group: "games" }, { codebaseId: "one", group: "" }, { codebaseId: "four", color: "red" }],
  };
  const next = applyGroupChanges(state, change, ids());
  assert.deepEqual(next, { groups: [{ id: "a", name: "Clients" }, { id: "new-1", name: "Games" }], assignments: { two: "new-1", three: "new-1" } });
  assert.deepEqual(applyGroupChanges(next, change, ids()), next);
  assert.deepEqual(state.assignments, { one: "a", two: "b" }, "the state passed in is not changed");
  assert.deepEqual(applyGroupChanges({ groups: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }, { renameGroups: [{ from: "A", to: "b" }] }, ids()).groups.map((group) => group.name), ["A", "B"], "a rename never makes two groups with one name");
  assert.equal(newGroupName([{ id: "x", name: "New group" }]), "New group 2");
});

test("a chosen color replaces the automatic one on the desktop and the phone", () => {
  const folder = { kind: "codebase", id: "one", workspace: "/one", name: "App" };
  const chosen = FOLDER_COLORS.map(({ id }) => ({ ...folder, folderColor: id }));
  assert.equal(new Set(chosen.map(runningFolderColor)).size, 7);
  assert.equal(new Set(chosen.map(runningFolderHex)).size, 7);
  assert.equal(runningFolderColor({ ...folder, folderColor: "red" }), "color-mix(in srgb, var(--danger) 68%, var(--ink))");
  for (const folderColor of ["", undefined, "gold"]) assert.equal(runningFolderColor({ ...folder, folderColor }), runningFolderColor(folder));
  assert.equal(normalizeFolderColor(" Teal "), "teal");
});

test("organize_folders sorts and colors folders in one call and reports the result", async () => {
  const events = [];
  const runtime = workspaceSessionFromRequest({
    teamworkEnabled: false,
    teammates: [{ id: "outpost", name: "Outpost" }],
    codebases: [
      { id: "f1", name: "Yari", workspace: "/games/yari" },
      { id: "f2", name: "Vigil", workspace: "/games/vigil", folderColor: "blue" },
      { id: "f3", name: "Site", workspace: "/web/site" },
    ],
    folderGroups: { groups: [{ id: "g1", name: "Web" }, { id: "g2", name: "Stale" }], assignments: { f3: "g1" } },
  }, (event) => events.push(event));
  const listed = async () => JSON.parse((await runtime.executeTool("list_teammates", {})).text);
  assert.deepEqual((await listed()).folder_groups, ["Web", "Stale"]);
  assert.deepEqual((await listed()).codebases, [
    { id: "f1", name: "Yari", folder: "/games/yari" },
    { id: "f2", name: "Vigil", folder: "/games/vigil", color: "blue" },
    { id: "f3", name: "Site", folder: "/web/site", group: "Web" },
  ]);

  const result = await runtime.executeTool("organize_folders", {
    folders: [{ folder: "Yari", group: "Games", color: "violet" }, { folder: "/games/vigil", group: "Games", color: "automatic" }],
    rename_groups: [{ group: "web", name: "Sites" }],
    delete_groups: ["Stale"],
  });
  assert.deepEqual(JSON.parse(result.text).groups, [{ name: "Sites", folders: ["Site"] }, { name: "Games", folders: ["Yari", "Vigil"] }]);
  assert.equal(result.activity.label, "Organized folders");
  assert.deepEqual(events, [{
    type: "workspace.folders.organized",
    change: {
      deleteGroups: ["Stale"],
      renameGroups: [{ from: "Web", to: "Sites" }],
      folders: [{ codebaseId: "f1", group: "Games", color: "violet" }, { codebaseId: "f2", group: "Games", color: "" }],
    },
  }]);
  assert.deepEqual((await listed()).codebases[1], { id: "f2", name: "Vigil", folder: "/games/vigil", group: "Games" });

  await assert.rejects(() => runtime.executeTool("organize_folders", { folders: [{ folder: "Yari", group: "Other" }, { folder: "Missing", group: "Other" }] }), /No codebase named/);
  await assert.rejects(() => runtime.executeTool("organize_folders", { folders: [{ folder: "Yari", color: "gold" }] }), /not a folder color/);
  await assert.rejects(() => runtime.executeTool("organize_folders", { folders: [{ folder: "Yari" }] }), /a group or a color/);
  await assert.rejects(() => runtime.executeTool("organize_folders", { delete_groups: ["Nope"] }), /Groups: Sites, Games/);
  await assert.rejects(() => runtime.executeTool("organize_folders", { rename_groups: [{ group: "Games", name: "sites" }] }), /already exists/);
  await assert.rejects(() => runtime.executeTool("organize_folders", {}), /at least one/);
  assert.equal(events.length, 1, "a rejected call changes nothing");
  assert.deepEqual((await listed()).folder_groups, ["Sites", "Games"]);
});

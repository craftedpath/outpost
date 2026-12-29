import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, readlink, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { migrateOutpostHome, outpostHomePath, savedIdPath } from "../electron/outpost-home.mjs";
import { isOutpostWorktreePath, outpostWorktreesDir } from "../electron/code/worktrees.mjs";
import { discoverFederatedPlugins } from "../electron/plugins/federated-sources.mjs";
import { normalizeAllowedSkillIds } from "../electron/plugins/skill-access.mjs";
import { loadSkillFromLibrary } from "../electron/workspace/skill-library.mjs";
import { currentToolName, currentToolText } from "../src/appIdentity.js";
import { withStandingGrants } from "../electron/ai/tool-policy.mjs";
import { matchToolRule } from "../src/toolPolicyTable.js";
import { workToolPresentation } from "../src/workTranscript.js";

const MANIFEST = JSON.stringify({ $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json", name: "acme", version: "1.0.0", description: "Acme" });
const SKILL = "---\nname: report\ndescription: Weekly report\n---\nCall orbitos-query-records, then load_skill with orbit-routines. See ~/.orbit/plugins/acme.\n";

async function formerHome(t) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "outpost-home-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  const skill = join(home, ".orbit", "plugins", "acme", "skills", "report");
  await mkdir(skill, { recursive: true });
  await writeFile(join(home, ".orbit", "plugins", "acme", "plugin.json"), MANIFEST);
  await writeFile(join(skill, "SKILL.md"), SKILL);
  await mkdir(join(home, ".orbit", "backups"));
  await writeFile(join(home, ".orbit", "backups", "note.txt"), "kept");
  await mkdir(join(home, ".orbit", "worktrees", "app-1", "fix"), { recursive: true });
  return home;
}

async function acmePlugin(home) {
  const { plugins } = await discoverFederatedPlugins({ home, workspace: home, fresh: true });
  return plugins.filter((plugin) => plugin.name === "acme");
}

test("the home folder moves once, old paths still open, and worktrees stay put", async (t) => {
  const home = await formerHome(t);
  assert.equal(outpostHomePath(home, "plugins"), join(home, ".orbit", "plugins"), "an unmoved folder is still used");
  const [before] = await acmePlugin(home);
  const warnings = [];
  const result = migrateOutpostHome({ home, warn: (...parts) => warnings.push(parts.join(" ")) });
  assert.deepEqual(result.moved.sort(), ["backups", "plugins"]);
  assert.equal(outpostHomePath(home, "plugins"), join(home, ".outpost", "plugins"));
  assert.equal(await readlink(join(home, ".orbit", "plugins")), join(home, ".outpost", "plugins"));
  assert.equal(await readFile(join(home, ".orbit", "backups", "note.txt"), "utf8"), "kept");
  assert.ok((await lstat(join(home, ".orbit", "worktrees"))).isDirectory(), "worktrees are not moved or linked");
  const [after, ...extra] = await acmePlugin(home);
  assert.equal(extra.length, 0, "the link does not list a plugin twice");
  assert.equal(after.id, before.id, "sign-ins and schedules saved under the plugin's id still match");
  assert.equal(after.root, join(home, ".outpost", "plugins", "acme"));
  assert.match(await readFile(join(home, ".outpost", "plugins", "acme", "skills", "report", "SKILL.md"), "utf8"), /Call outpost-query-records, then load_skill with outpost-routines\. See ~\/\.outpost\/plugins\/acme\./);
  assert.deepEqual(migrateOutpostHome({ home }), { moved: [], kept: [] }, "a second launch changes nothing");
  assert.deepEqual(warnings, []);
});

test("the move never overwrites a folder that already exists", async (t) => {
  const home = await formerHome(t);
  await mkdir(join(home, ".outpost", "backups"), { recursive: true });
  const { moved, kept } = migrateOutpostHome({ home, warn() {} });
  assert.deepEqual([moved, kept], [["plugins"], ["backups"]]);
  assert.equal(await readFile(join(home, ".orbit", "backups", "note.txt"), "utf8"), "kept");
});

test("a new install creates nothing under the former name", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "outpost-home-new-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  assert.deepEqual(migrateOutpostHome({ home }), { moved: [], kept: [] });
  assert.equal(outpostHomePath(home, "plugins"), join(home, ".outpost", "plugins"));
  await assert.rejects(lstat(join(home, ".orbit")));
});

test("worktrees made before the move still belong to Outpost", () => {
  const dir = outpostWorktreesDir("/Users/me");
  assert.equal(dir, "/Users/me/.outpost/worktrees");
  assert.equal(isOutpostWorktreePath("/Users/me/.outpost/worktrees/app-1/fix", dir), true);
  assert.equal(isOutpostWorktreePath("/Users/me/.orbit/worktrees/app-1/fix", dir), true);
  assert.equal(isOutpostWorktreePath("/Users/me/.orbit/plugins/app-1/fix", dir), false);
  assert.equal(isOutpostWorktreePath("/Users/me/code/worktrees/app-1/fix", dir), false);
});

test("names saved before the rename still resolve", () => {
  assert.equal(currentToolName("mcp__orbitos__orbitos-records"), "mcp__outpost_data__outpost-records");
  assert.equal(currentToolName("mcp__orbit__browser_open"), "mcp__outpost__browser_open");
  assert.equal(currentToolName("mcp__marketing_tool__mail_list"), "mcp__marketing_tool__mail_list");
  assert.equal(currentToolText("orbit-browser-test and orbit/canvas"), "orbit-browser-test and orbit/canvas");
  assert.equal(savedIdPath("/App/.outpost/skills/outpost-coding"), "/App/.orbit/skills/orbit-coding");
  assert.deepEqual(normalizeAllowedSkillIds(["orbit:skill:/App/.orbit/skills/orbit-coding:orbit-coding"]), ["orbit:skill:/App/.orbit/skills/orbit-coding:outpost-coding"]);
  assert.equal(loadSkillFromLibrary([{ name: "outpost-routines", instructions: "x" }], "orbit-routines").name, "outpost-routines");
  const rules = [{ tool: "mcp__orbitos__orbitos-records", decision: "deny" }, { server: "orbitos", decision: "ask" }];
  assert.equal(matchToolRule(rules, { toolName: "mcp__outpost_data__outpost-records" }).decision, "deny", "a saved Block rule keeps blocking");
  assert.equal(matchToolRule(rules, { toolName: "mcp__outpost_data__outpost-memory", servers: ["outpost_data"] }).decision, "ask");
  const saved = withStandingGrants(new Set(), ["tool|orbitos:workspace:orbitos-relations|external|create"]);
  assert.ok(saved.has("tool|orbitos:workspace:outpost-relations|external|create"), "a saved Always allow still applies");
  const row = (label) => workToolPresentation({ type: "tool", label, detail: "Using connected tool" });
  assert.deepEqual(row("mcp__outpost_data__outpost-query-records"), row("mcp__orbitos__orbitos-query-records"), "old and new activity read the same");
});

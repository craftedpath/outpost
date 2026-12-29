import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AGENT_PLUGIN_SCHEMA, loadAgentPlugin, parseSkillDocument } from "../electron/plugins/agent-plugins.mjs";
import { discoverFederatedPlugins } from "../electron/plugins/federated-sources.mjs";
import {
  createPluginAuthor,
  normalizeAuthoredPlugin,
  normalizeAuthoredSkill,
  serializeSkillDocument,
} from "../electron/plugins/skill-authoring.mjs";

test("serializes a skill document the loader can parse", () => {
  const source = serializeSkillDocument({
    name: "invoice-followup",
    description: "Draft reminders: use when an invoice is overdue.",
    instructions: "Check aging, then write a short reminder.",
    alwaysApply: true,
  });
  const loaded = parseSkillDocument(source, "invoice-followup");
  assert.equal(loaded.name, "invoice-followup");
  assert.match(loaded.description, /overdue/);
  assert.equal(loaded.alwaysApply, true);
  assert.match(source, /always-apply: true/);
});

test("rejects invalid skill and plugin payloads", () => {
  assert.throws(() => normalizeAuthoredSkill({ name: "", description: "X", instructions: "Y" }), /skill name/);
  assert.throws(() => normalizeAuthoredSkill({ name: "ok", description: "", instructions: "Y" }), /description/);
  assert.throws(() => normalizeAuthoredSkill({ name: "ok", description: "Does X. Use when Y.", instructions: "" }), /instructions/);
  assert.throws(() => normalizeAuthoredPlugin({ name: "Bad_Name", description: "Ops", skills: [{ name: "a", description: "Does A. Use when needed.", instructions: "Go." }] }), /plugin name/);
  assert.throws(() => normalizeAuthoredPlugin({ name: "ops", description: "Ops", skills: [] }), /at least one skill/);
});

test("writes only plugin packages under ~/.orbit", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-skill-home-"));
  const author = createPluginAuthor({ home });
  assert.equal(author.saveSkill, undefined);
  assert.equal(author.deleteSkill, undefined);

  const plugin = await author.savePlugin({
    name: "mail.ops",
    description: "Outbound mail skills.",
    skills: [{
      name: "subject-lines",
      description: "Write subject lines. Use when drafting email.",
      instructions: "Keep subjects under 7 words.",
    }],
  });
  const loaded = await loadAgentPlugin(plugin.root);
  assert.equal(loaded.name, "mail.ops");
  assert.equal(loaded.skills[0].name, "subject-lines");
  assert.equal(JSON.parse(await readFile(join(plugin.root, "plugin.json"), "utf8")).$schema, AGENT_PLUGIN_SCHEMA);

  const discovered = await discoverFederatedPlugins({ home, workspace: home, fresh: true });
  assert.ok(discovered.plugins.some((item) => item.kind !== "skill" && item.name === "mail.ops"));
});

test("does not own standalone Outpost skills", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-skill-delete-"));
  const author = createPluginAuthor({ home });
  assert.equal(author.ownsSkill, undefined);
  assert.equal(author.ownsPlugin({ root: join(home, ".orbit", "plugins", "mail.ops") }), true);
});

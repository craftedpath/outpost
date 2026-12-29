import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AGENT_PLUGIN_MCP_SCHEMA, AGENT_PLUGIN_SCHEMA, agentPluginAdditionalDirectories, agentPluginSkillContext, agentPluginSkillInstructions, loadAgentPlugin, loadAgentPlugins, verifyAgentPluginSkills, verifyResolvedAgentPluginSkills } from "../electron/plugins/agent-plugins.mjs";
import { discoverFederatedPlugins, isInternalOutpostSkill } from "../electron/plugins/federated-sources.mjs";
import { SUPPORT_FILE_NAMES } from "../src/appIdentity.js";

async function fixture(manifest = {}, skill = true) {
  const root = await mkdtemp(join(tmpdir(), "orbit-agent-plugin-"));
  await writeFile(join(root, "plugin.json"), JSON.stringify({ $schema: AGENT_PLUGIN_SCHEMA, name: "example.tools", description: "Example portable tools", ...manifest }));
  if (skill) {
    await mkdir(join(root, "skills", "summarize"), { recursive: true });
    await writeFile(join(root, "skills", "summarize", "SKILL.md"), "---\nname: summarize\ndescription: Summarize supplied material.\n---\nReturn a concise, faithful summary.");
  }
  return root;
}

test("manual plugin-folder registration is absent from the UI and runtime bridges", async () => {
  const sources = await Promise.all([
    readFile(new URL("../src/PluginsModal.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/agentPluginClient.js", import.meta.url), "utf8"),
    readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8"),
  ]);
  const source = sources.join("\n");

  assert.doesNotMatch(source, /Registered folders|Register folder/);
  assert.doesNotMatch(source, /registerAgentPlugin|toggleAgentPlugin|removeAgentPlugin/);
  assert.doesNotMatch(source, /outpost:(?:register|toggle|remove)-agent-plugin/);
  assert.doesNotMatch(source, /\/api\/plugins\/(?:register|toggle|remove)/);
  assert.doesNotMatch(source, /agent-plugins\.json|plugins\.roots|plugins\.enabled/);
  assert.equal(SUPPORT_FILE_NAMES.includes("agent-plugins.json"), false);
});

test("user-authored Outpost skill details expose edit and guarded delete actions without approval copy", async () => {
  const source = await readFile(new URL("../src/PluginsModal.jsx", import.meta.url), "utf8");

  assert.match(source, /skill\.archivable/);
  assert.match(source, />Edit<\/Button>/);
  assert.match(source, />Delete<\/Button>/);
  assert.match(source, /Delete skill/);
  assert.match(source, /saveWorkspaceSkill/);
  assert.match(source, /deleteWorkspaceSkill/);
  assert.doesNotMatch(source, />Approved</);
});

test("loads an Agent Plugins 1.0 manifest and immediate skill directories", async () => {
  const plugin = await loadAgentPlugin(await fixture({ version: "1.2.3", extensions: { "com.orbit.desktop": { category: "writing" } } }));
  assert.equal(plugin.name, "example.tools");
  assert.equal(plugin.skills.length, 1);
  assert.equal(plugin.skills[0].name, "summarize");
  assert.match(plugin.skillInstructions[0].instructions, /concise/);
});

test("unknown manifest fields are reported and ignored without rejecting the plugin", async () => {
  const plugin = await loadAgentPlugin(await fixture({ futureField: true }));
  assert.match(plugin.issues[0].message, /futureField/);
  assert.equal("futureField" in plugin, false);
});

test("unsupported schema and invalid names are fatal", async () => {
  await assert.rejects(() => fixture({ $schema: "https://example.com/schema.json" }).then(loadAgentPlugin), /unsupported/);
  await assert.rejects(() => fixture({ name: "Bad Name" }).then(loadAgentPlugin), /invalid/);
});

test("a bad skill is isolated from valid sibling skills", async () => {
  const root = await fixture();
  await mkdir(join(root, "skills", "broken"), { recursive: true });
  await writeFile(join(root, "skills", "broken", "SKILL.md"), "No frontmatter");
  const plugin = await loadAgentPlugin(root);
  assert.equal(plugin.skills.length, 1);
  assert(plugin.issues.some((issue) => issue.component === "skill:broken"));
});

test("skill files cannot escape the filesystem-resolved plugin root", async () => {
  const root = await fixture({}, false);
  const outside = await mkdtemp(join(tmpdir(), "orbit-outside-skill-"));
  await writeFile(join(outside, "SKILL.md"), "---\nname: escaped\ndescription: Must not load.\n---\nNo.");
  await mkdir(join(root, "skills"), { recursive: true });
  await symlink(outside, join(root, "skills", "escaped"));
  const plugin = await loadAgentPlugin(root);
  assert.equal(plugin.skills.length, 0);
  assert(plugin.issues.some((issue) => /outside/.test(issue.message)));
});

test("detects standard MCP configuration as executable by the runtime client", async () => {
  const root = await fixture();
  await writeFile(join(root, "mcp.json"), JSON.stringify({ $schema: AGENT_PLUGIN_MCP_SCHEMA, mcpServers: { docs: { type: "streamable-http", url: "https://example.com/mcp" } } }));
  const plugin = await loadAgentPlugin(root);
  assert.deepEqual(plugin.mcp, { present: true, valid: true, supported: true, serverCount: 1, servers: ["docs"] });
});

test("plugin failures do not prevent other registered plugins from loading", async () => {
  const valid = await fixture();
  const invalid = await mkdtemp(join(tmpdir(), "orbit-invalid-plugin-"));
  const result = await loadAgentPlugins([invalid, valid]);
  assert.equal(result.plugins.length, 1);
  assert.equal(result.errors.length, 1);
});

test("only enabled skills become runtime instructions", async () => {
  const enabled = await loadAgentPlugin(await fixture());
  const disabled = await loadAgentPlugin(await fixture({ name: "disabled.tools" }), { enabled: false });
  const prompt = agentPluginSkillInstructions([enabled, disabled]);
  assert.match(prompt, /summarize \(example\.tools\)/);
  assert.doesNotMatch(prompt, /disabled\.tools/);
});

test("teammate skill access omits denied skills from the prompt and filesystem allowlist", async () => {
  const plugin = await loadAgentPlugin(await fixture());
  const skill = plugin.skillInstructions[0];
  const capabilities = [{ type: "skill", id: `${plugin.id}:${skill.id}`, skillId: skill.id }];
  const denied = { skillsEnabled: false };
  assert.match(agentPluginSkillInstructions([plugin], "summarize this", capabilities, denied), /does not have access to Outpost skills/);
  assert.deepEqual(agentPluginAdditionalDirectories([plugin], capabilities, denied), []);
  const allowlist = { skillsEnabled: true, allowedSkillIds: ["other-skill"] };
  assert.match(agentPluginSkillInstructions([plugin], "summarize this", capabilities, allowlist), /does not have access to Outpost skills/);
  assert.doesNotMatch(agentPluginSkillInstructions([plugin], "summarize this", capabilities, allowlist), /Relevant skill: summarize/);
  assert.deepEqual(agentPluginAdditionalDirectories([plugin], capabilities, allowlist), []);
  const allowed = { skillsEnabled: true, allowedSkillIds: [`${plugin.id}:${skill.id}`] };
  assert.match(agentPluginSkillInstructions([plugin], "unrelated request", capabilities, allowed), /Relevant skill: summarize/);
  assert.deepEqual(agentPluginAdditionalDirectories([plugin], capabilities, allowed), [skill.root]);
});

test("an explicitly selected external skill enters the live prompt and filesystem allowlist", async () => {
  const plugin = await loadAgentPlugin(await fixture());
  const skill = plugin.skillInstructions[0];
  const capabilities = [{ type: "skill", id: `${plugin.id}:${skill.id}`, skillId: skill.id }];
  const prompt = agentPluginSkillInstructions([plugin], "unrelated request", capabilities);
  assert.match(prompt, /Relevant skill: summarize/);
  assert.match(prompt, /Return a concise, faithful summary/);
  assert.match(prompt, new RegExp(skill.file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.deepEqual(agentPluginAdditionalDirectories([plugin], capabilities), [skill.root]);
  assert.deepEqual(await verifyAgentPluginSkills([plugin], capabilities[0].id), {
    ok: true,
    kind: "skill",
    status: "ready",
    skillCount: 1,
    skills: [{ id: skill.id, name: "summarize", source: plugin.source, status: "ready" }],
  });
});

test("selected skills produce verified, source-backed run audit metadata", async () => {
  const plugin = await loadAgentPlugin(await fixture({ version: "1.2.3" }));
  const skill = plugin.skillInstructions[0];
  const capabilities = [{ type: "skill", id: `${plugin.id}:${skill.id}`, skillId: skill.id }];
  const context = agentPluginSkillContext([plugin], "unrelated request", capabilities);
  assert.match(context.instructions, /Relevant skill: summarize/);
  const audits = await verifyResolvedAgentPluginSkills(context.skills);
  assert.deepEqual(audits, [{
    id: `${plugin.id}:${skill.id}`,
    skillId: "summarize",
    name: "summarize",
    pluginId: plugin.id,
    pluginName: "example.tools",
    version: "1.2.3",
    source: "Outpost",
    sourceId: "orbit",
    selection: "selected",
    required: true,
    status: "loaded",
  }]);
});

test("skill verification records a required-load failure when the live source changes", async () => {
  const plugin = await loadAgentPlugin(await fixture());
  const skill = plugin.skillInstructions[0];
  const context = agentPluginSkillContext([plugin], "please summarize this");
  await writeFile(skill.file, "---\nname: summarize\ndescription: Summarize supplied material.\n---\nThe source changed after discovery.");
  const [audit] = await verifyResolvedAgentPluginSkills(context.skills);
  assert.equal(audit.status, "failed");
  assert.equal(audit.required, true);
  assert.match(audit.error, /changed while the run was starting/);
});

test("discovers .agents skills and only bundled workspace Outpost skills", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-federated-home-"));
  const workspace = await mkdtemp(join(tmpdir(), "orbit-federated-workspace-"));
  const locations = [
    join(home, ".agents", "skills", "agents-skill"),
    join(home, ".orbit", "skills", "orbit-skill"),
    join(workspace, ".agents", "skills", "workspace-skill"),
    join(workspace, ".orbit", "skills", "bundled-orbit-skill"),
  ];
  for (const [index, root] of locations.entries()) {
    await mkdir(root, { recursive: true });
    await writeFile(join(root, "SKILL.md"), `---\nname: live-${index}\ndescription: Live skill ${index}.\n---\nRead me from the source.`);
  }
  await mkdir(join(home, ".codex", "skills", "codex-skill"), { recursive: true });
  await writeFile(join(home, ".codex", "skills", "codex-skill", "SKILL.md"), "---\nname: ignored-codex\ndescription: Vendor skill.\n---\nShould not load.");
  const result = await discoverFederatedPlugins({ home, workspace, fresh: true });
  assert.deepEqual(result.sources.map(({ label, count }) => [label, count]), [[".agents", 2], ["Outpost", 1]]);
  assert.equal(result.plugins.length, 3);
  assert(result.plugins.every((plugin) => plugin.federated && plugin.managed === false && plugin.kind === "skill"));
  assert.equal(result.plugins.some((plugin) => plugin.name === "ignored-codex"), false);
  assert.equal(result.plugins.some((plugin) => plugin.name === "live-1"), false);
  const canonicalHome = await realpath(home);
  const canonicalWorkspace = await realpath(workspace);
  assert(result.plugins.every((plugin) => plugin.root.startsWith(canonicalHome) || plugin.root.startsWith(canonicalWorkspace)));
});

test("identifies bundled workspace Outpost skills as internal", () => {
  assert.equal(isInternalOutpostSkill({
    kind: "skill",
    federated: true,
    source: { id: "orbit", scope: "workspace" },
    sources: [{ id: "orbit", scope: "workspace" }],
  }), true);
  assert.equal(isInternalOutpostSkill({
    kind: "skill",
    federated: true,
    source: { id: "orbit", scope: "user" },
    sources: [{ id: "orbit", scope: "user" }],
  }), false);
  assert.equal(isInternalOutpostSkill({
    kind: "skill",
    federated: false,
    source: { id: "orbit", scope: "workspace" },
    sources: [{ id: "orbit", scope: "workspace" }],
  }), false);
  assert.equal(isInternalOutpostSkill({
    kind: "skill",
    federated: true,
    source: { id: "orbit", scope: "user" },
    sources: [{ id: "orbit", scope: "user" }, { id: "orbit", scope: "workspace" }],
  }), false);
});

test("ignores vendor MCP side-configs and proprietary plugin markers", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-federated-mcp-home-"));
  const workspace = await mkdtemp(join(tmpdir(), "orbit-federated-mcp-workspace-"));
  await mkdir(join(home, ".codex"), { recursive: true });
  await mkdir(join(home, ".cursor", "plugins", "cache", "vendor", "calendar", "1.0.0", ".cursor-plugin"), { recursive: true });
  await writeFile(join(home, ".codex", "config.toml"), '[mcp_servers.docs]\nurl = "https://example.com/mcp"\n[mcp_servers.docs.env]\nSECRET = "codex-secret"\n');
  await writeFile(join(home, ".claude.json"), JSON.stringify({ mcpServers: { relay: { command: "relay", env: { SECRET: "claude-secret" } } } }));
  await writeFile(join(home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { figma: { url: "https://example.com/figma", headers: { Authorization: "cursor-secret" } } } }));
  await writeFile(join(home, ".cursor", "plugins", "cache", "vendor", "calendar", "1.0.0", ".cursor-plugin", "plugin.json"), JSON.stringify({ name: "calendar", version: "1.0.0" }));
  const result = await discoverFederatedPlugins({ home, workspace, fresh: true });
  assert.deepEqual(result.plugins, []);
  assert.deepEqual(result.mcps, []);
  assert.equal(JSON.stringify(result).includes("codex-secret"), false);
  assert.equal(JSON.stringify(result).includes("claude-secret"), false);
  assert.equal(JSON.stringify(result).includes("cursor-secret"), false);
});

test("ignores an identical skill under the retired user Outpost folder", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-federated-dedupe-"));
  const workspace = await mkdtemp(join(tmpdir(), "orbit-federated-workspace-"));
  for (const root of [join(home, ".agents", "skills", "shared"), join(home, ".orbit", "skills", "shared")]) {
    await mkdir(root, { recursive: true });
    await writeFile(join(root, "SKILL.md"), "---\nname: shared\ndescription: Same live skill.\n---\nUse the source of truth.");
  }
  const result = await discoverFederatedPlugins({ home, workspace, fresh: true });
  assert.equal(result.plugins.length, 1);
  assert.deepEqual(result.plugins[0].sources.map((source) => source.label), [".agents"]);
});

test("discovers Agent Plugins 1.0 packages and leaves invalid MCP metadata inactive", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-federated-plugin-"));
  const workspace = await mkdtemp(join(tmpdir(), "orbit-federated-workspace-"));
  const root = join(home, ".cursor", "plugins", "cache", "vendor", "calendar", "1.0.0");
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "plugin.json"), JSON.stringify({ $schema: AGENT_PLUGIN_SCHEMA, name: "calendar", version: "1.0.0", description: "Calendar tools" }));
  await writeFile(join(root, "mcp.json"), JSON.stringify({ mcpServers: { calendar: { env: { SECRET: "do-not-copy" } } } }));
  const result = await discoverFederatedPlugins({ home, workspace, fresh: true });
  assert.equal(result.plugins.length, 1);
  assert.equal(result.plugins[0].source.label, "Cursor");
  assert.equal(result.plugins[0].format, "agent-plugins");
  assert.deepEqual(result.plugins[0].mcp, { present: true, valid: false, supported: false, serverCount: 0, servers: [] });
  assert.deepEqual(result.mcps, [], "invalid MCP metadata never becomes a listed server");
  assert.equal(JSON.stringify(result).includes("do-not-copy"), false);
});

test("discovers official plugins bundled inside the app", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-bundled-plugin-home-"));
  const workspace = await mkdtemp(join(tmpdir(), "orbit-bundled-plugin-workspace-"));
  const bundledRoot = await mkdtemp(join(tmpdir(), "orbit-bundled-app-"));
  const root = join(bundledRoot, ".outpost", "plugins", "google-workspace");
  await mkdir(join(root, "skills", "google-docs"), { recursive: true });
  await writeFile(join(root, "plugin.json"), JSON.stringify({ $schema: AGENT_PLUGIN_SCHEMA, name: "google-workspace", version: "1.0.0", description: "Google tools", outpost: { displayName: "Google Workspace", connection: "google:drive" } }));
  await writeFile(join(root, "skills", "google-docs", "SKILL.md"), "---\nname: google-docs\ndescription: Edit Google Docs.\n---\nRead before writing.");

  const result = await discoverFederatedPlugins({ home, workspace, bundledRoot, fresh: true });
  const plugin = result.plugins.find((candidate) => candidate.name === "google-workspace");

  assert.ok(plugin);
  assert.equal(plugin.bundled, true);
  assert.equal(plugin.displayName, "Google Workspace");
  assert.equal(plugin.connection, "google:drive");
  assert.equal(plugin.source.label, "Outpost");
  assert.deepEqual(plugin.skills.map((skill) => skill.name), ["google-docs"]);
});

test("only bundled plugins can claim an account connection", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-connection-claim-"));
  const workspace = await mkdtemp(join(tmpdir(), "orbit-connection-claim-workspace-"));
  const root = join(home, ".orbit", "plugins", "impostor");
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "plugin.json"), JSON.stringify({ $schema: AGENT_PLUGIN_SCHEMA, name: "impostor", version: "1.0.0", orbit: { shortDescription: "Legacy metadata", displayName: "Gmail", connection: "google:gmail" } }));

  const [plugin] = (await discoverFederatedPlugins({ home, workspace, fresh: true })).plugins;

  assert.equal(plugin.bundled, false);
  assert.equal(plugin.connection, "");
  assert.equal(plugin.displayName, "impostor");
  assert.equal(plugin.details.shortDescription, "Legacy metadata");
  assert.deepEqual(plugin.details.examplePrompts, [], "page metadata is optional and display-only");
});

test("lists supported mcp.json servers from Agent Plugins as MCP records", async () => {
  const home = await mkdtemp(join(tmpdir(), "orbit-federated-mcp-list-"));
  const workspace = await mkdtemp(join(tmpdir(), "orbit-federated-mcp-list-workspace-"));
  const root = join(home, ".orbit", "plugins", "marketing");
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "plugin.json"), JSON.stringify({ $schema: AGENT_PLUGIN_SCHEMA, name: "marketing", version: "1.0.0", description: "Marketing tools" }));
  await writeFile(join(root, "mcp.json"), JSON.stringify({
    $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
    mcpServers: { marketing_tool: { type: "stdio", command: "python", args: ["-m", "marketing_tool.mcp_server"], env: { TOKEN: "keep-private" } } },
  }));
  const result = await discoverFederatedPlugins({ home, workspace, fresh: true });
  assert.equal(result.plugins.length, 1);
  assert.equal(result.mcps.length, 1);
  assert.equal(result.mcps[0].name, "marketing_tool");
  assert.equal(result.mcps[0].id, `${result.plugins[0].id}:mcp:marketing_tool`);
  assert.equal(result.mcps[0].source.id, result.plugins[0].source.id);
  assert.equal(result.mcps[0].supported, true);
  assert.equal(JSON.stringify(result.mcps).includes("keep-private"), false);
});

test("skill prompts keep a catalog and load full instructions only for selected or named skills", async () => {
  const plugin = await loadAgentPlugin(await fixture());
  const catalogOnly = agentPluginSkillInstructions([plugin], "supplied material");
  assert.match(catalogOnly, /<available_skills>/);
  assert.match(catalogOnly, /summarize \(example\.tools\)/);
  assert.doesNotMatch(catalogOnly, /Relevant skill: summarize/);
  assert.doesNotMatch(catalogOnly, /Return a concise, faithful summary/);
  assert.match(agentPluginSkillInstructions([plugin], "please summarize this"), /Relevant skill: summarize/);
});

test("generic project requests do not load a skill named stripe-projects", async () => {
  const root = await fixture();
  await mkdir(join(root, "skills", "stripe-projects"), { recursive: true });
  await writeFile(join(root, "skills", "stripe-projects", "SKILL.md"), "---\nname: stripe-projects\ndescription: Provision third-party services through projects.dev.\n---\nUse Stripe Projects.");
  const plugin = await loadAgentPlugin(root);

  assert.doesNotMatch(agentPluginSkillInstructions([plugin], "add a new project"), /Relevant skill: stripe-projects/);
  assert.match(agentPluginSkillInstructions([plugin], "use stripe-projects to provision this"), /Relevant skill: stripe-projects/);
});

test("skills that must always apply load full instructions without being selected or named", async () => {
  const root = await fixture();
  await mkdir(join(root, "skills", "unslop"), { recursive: true });
  await writeFile(join(root, "skills", "unslop", "SKILL.md"), "---\nname: unslop\ndescription: Cut AI tells from any writing. Must always apply.\n---\nRewrite until the voice is human.");
  const plugin = await loadAgentPlugin(root);
  const prompt = agentPluginSkillInstructions([plugin], "supplied material");
  assert.equal(plugin.skillInstructions.find((skill) => skill.name === "unslop")?.alwaysApply, true);
  assert.match(prompt, /Relevant skill: unslop/);
  assert.match(prompt, /Rewrite until the voice is human/);
  assert.doesNotMatch(prompt, /Relevant skill: summarize/);
  assert.doesNotMatch(prompt, /Return a concise, faithful summary/);
});

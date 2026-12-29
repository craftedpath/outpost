import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  applySkillEdits,
  assertEditedSkillDocument,
  createSkillEditor,
  normalizeSkillEvidence,
  skillContentHash,
  workspaceInstructionsFrom,
} from "../electron/learning/skill-edits.mjs";
import { createSkillUsageTracker } from "../electron/learning/skill-usage.mjs";
import { createWorkspaceToolSession } from "../electron/workspace/workspace-runtime.mjs";
import { appendLearningProposals, learningProposalMessage, updateLearningProposal } from "../src/learningProposal.js";

const REPORT_SKILL = "---\nname: gsc-report\ndescription: Builds a search report.\n---\n\n# GSC report\n\nCompare the last 90 days with the prior 90.\nLead with clicks.\n";

async function pluginSkill(content = REPORT_SKILL, name = "gsc-report") {
  const home = await mkdtemp(join(tmpdir(), "orbit-skill-edits-"));
  const pluginsRoot = join(home, ".orbit", "plugins");
  const root = join(pluginsRoot, "acme", "skills", name);
  await mkdir(root, { recursive: true });
  const file = join(root, "SKILL.md");
  await writeFile(file, content);
  await chmod(file, 0o644);
  return { home, pluginsRoot, file, entry: { name, file, sourceLabel: "Outpost", pluginName: "acme" } };
}

test("targeted edits replace exactly one span and refuse ambiguous or missing text", () => {
  const next = applySkillEdits(REPORT_SKILL, [{ old_text: "Lead with clicks.", new_text: "Lead with clicks, then impressions." }]);
  assert.match(next, /Lead with clicks, then impressions\.\n$/);
  assert.match(next, /Compare the last 90 days/);
  assert.throws(() => applySkillEdits(REPORT_SKILL, [{ old_text: "Lead with revenue.", new_text: "x" }]), /was not found/);
  assert.throws(() => applySkillEdits("a\na\n", [{ old_text: "a", new_text: "b" }]), /matches 2 places/);
  assert.throws(() => applySkillEdits(REPORT_SKILL, [{ old_text: "Lead", new_text: "Lead" }]), /does not change anything/);
  assert.throws(() => applySkillEdits(REPORT_SKILL, []), /at least one edit/);
  assert.equal(applySkillEdits("$1 cost", [{ old_text: "$1", new_text: "$$2" }]), "$$2 cost", "replacement text is literal");
  const stacked = applySkillEdits(REPORT_SKILL, [
    { old_text: "Lead with clicks.", new_text: "Lead with clicks." + "\nName the top query." },
    { old_text: "Name the top query.", new_text: "Name the top three queries." },
  ]);
  assert.match(stacked, /Name the top three queries\./, "later edits see earlier ones");
});

test("edited documents keep their name and workspace bodies drop Outpost's generated heading", () => {
  assert.throws(() => assertEditedSkillDocument(REPORT_SKILL.replace("name: gsc-report", "name: other"), "gsc-report"), /cannot rename/);
  assert.throws(() => assertEditedSkillDocument("no frontmatter", "gsc-report"), /frontmatter/);
  const workspace = "---\nname: ads-reporting\ndescription: \"Builds \\\"ads\\\" reports.\"\n---\n\n# Ads Reporting\n\nGroup by campaign.\n";
  const parsed = assertEditedSkillDocument(workspace, "ads-reporting");
  assert.equal(parsed.description, "Builds \"ads\" reports.");
  assert.equal(workspaceInstructionsFrom(parsed, "ads-reporting"), "Group by campaign.");
  assert.equal(workspaceInstructionsFrom({ instructions: "# Different\n\nKeep." }, "ads-reporting"), "# Different\n\nKeep.");
});

test("evidence must quote the conversation", () => {
  const corpus = "User: Actually, lead with impressions from now on.";
  assert.deepEqual(normalizeSkillEvidence([{ type: "preference", excerpt: "lead with  impressions" }], corpus), [
    { type: "preference", source: "user", excerpt: "lead with  impressions" },
  ]);
  assert.throws(() => normalizeSkillEvidence([{ type: "correction", excerpt: "never said" }], corpus), /quote the conversation/);
  assert.throws(() => normalizeSkillEvidence([], corpus), /at least one line/);
});

test("only Outpost workspace skills and the user's own plugin skills are editable", async () => {
  const { pluginsRoot, entry } = await pluginSkill();
  const editor = createSkillEditor({ pluginsRoot });
  assert.equal((await editor.target(entry)).kind, "local");
  assert.equal((await editor.target({ name: "ads", serverBacked: true, archivable: true, workspaceSkillId: "sop-1", providerId: "orbitos" })).kind, "workspace");
  assert.match((await editor.target({ name: "canvas", serverBacked: true, archivable: false, workspaceSkillId: "sop-2", providerId: "orbitos" })).reason, /bundled/);
  const outside = await mkdtemp(join(tmpdir(), "orbit-agents-skill-"));
  await writeFile(join(outside, "SKILL.md"), REPORT_SKILL);
  const external = await editor.target({ name: "wrangler", file: join(outside, "SKILL.md"), sourceLabel: ".agents" });
  assert.equal(external.kind, "");
  assert.match(external.reason, /comes from \.agents and is read-only/);
});

test("local plugin proposals stack, approve in place, and refuse a file that changed", async () => {
  let id = 0;
  const { pluginsRoot, file, entry } = await pluginSkill();
  const editor = createSkillEditor({ pluginsRoot, makeId: () => `id-${++id}`, now: () => new Date("2026-10-16T12:00:00Z") });
  const evidence = [{ type: "preference", source: "user", excerpt: "lead with impressions" }];

  const first = await editor.propose({
    entry,
    edits: [{ old_text: "Lead with clicks.", new_text: "Lead with impressions." }],
    summary: "Lead with impressions.",
    rationale: "The user prefers impressions first.",
    evidence,
    source: { runId: "run-1", botId: "orbit", botName: "Outpost" },
  });
  assert.equal(first.provider_id, "local");
  assert.equal(first.status, "pending");
  assert.equal(first.source.run_id, "run-1");
  assert.equal(first.skill.plugin, "acme", "local proposals name their plugin for the card breadcrumb");
  assert.equal(first.file.base_hash, skillContentHash(REPORT_SKILL));
  assert.equal(await readFile(file, "utf8"), REPORT_SKILL, "proposing never writes");

  const second = await editor.propose({
    entry,
    edits: [{ old_text: "Lead with impressions.", new_text: "Lead with impressions, then clicks." }],
    summary: "Then clicks.",
    rationale: "A later correction in the same thread.",
    evidence,
    source: { runId: "run-2" },
  });
  assert.equal(second.id, first.id, "a later correction refines the pending card");
  assert.equal(second.refined, true);
  assert.equal(second.original_content, REPORT_SKILL);
  assert.match(second.proposed_content, /Lead with impressions, then clicks\./);

  const approved = await editor.reviewLocalProposal(second, "approve");
  assert.equal(approved.status, "approved");
  assert.equal(await readFile(file, "utf8"), second.proposed_content);
  assert.equal((await stat(file)).mode & 0o777, 0o644, "file permissions survive the rewrite");

  const third = await editor.propose({
    entry,
    edits: [{ old_text: "Compare the last 90 days", new_text: "Compare the last 30 days" }],
    summary: "Use 30 days.",
    rationale: "Shorter window.",
    evidence,
  });
  assert.notEqual(third.id, first.id);
  await writeFile(file, `${await readFile(file, "utf8")}\nEdited by hand.\n`);
  assert.equal((await editor.reviewLocalProposal(third, "approve")).status, "stale");
  assert.equal((await editor.reviewLocalProposal({ ...third }, "reject")).status, "rejected");
  await assert.rejects(() => editor.reviewLocalProposal({ ...third, file: { ...third.file, path: "/etc/SKILL.md" } }, "approve"), /own plugins/);
});

test("explicit local updates write immediately and report the diff", async () => {
  const { pluginsRoot, file, entry } = await pluginSkill();
  const editor = createSkillEditor({ pluginsRoot });
  const saved = await editor.apply({ entry, edits: [{ old_text: "Lead with clicks.", new_text: "Lead with conversions." }] });
  assert.equal(saved.name, "gsc-report");
  assert.equal(saved.changes.original_content, REPORT_SKILL);
  assert.match(await readFile(file, "utf8"), /Lead with conversions\./);
  await assert.rejects(() => editor.apply({ entry, edits: [{ old_text: "name: gsc-report", new_text: "name: renamed" }] }), /cannot rename/);
});

test("workspace proposals edit the pending draft and explicit updates save through the skill author", async () => {
  const published = "---\nname: ads-reporting\ndescription: \"Builds ads reports.\"\n---\n\n# Ads Reporting\n\nGroup by campaign.\n";
  const pendingDraft = published.replace("Group by campaign.", "Group by campaign.\nSkip paused campaigns.");
  const calls = [];
  const registry = {
    async getWorkspaceSkill(request) {
      calls.push(["read", request]);
      return { skill: { id: "sop-1", file: { id: "file-1", revision: 4, content: published } } };
    },
    async listLearningProposals() {
      return { proposals: [{ id: "proposal-9", proposal_type: "revision", skill: { id: "sop-1" }, base_revision: 4, proposed_content: pendingDraft }] };
    },
    async createLearningProposal(request) {
      calls.push(["propose", request]);
      return { proposal: { id: "proposal-9", status: "pending", proposed_content: request.attributes.proposed_content } };
    },
  };
  const saves = [];
  const skillAuthor = { async saveSkill(args, options) { saves.push([args, options]); return { name: args.name, changes: null }; } };
  const editor = createSkillEditor({ registry, skillAuthor });
  const entry = { name: "ads-reporting", serverBacked: true, archivable: true, workspaceSkillId: "sop-1", providerId: "orbitos" };

  const proposal = await editor.propose({
    entry,
    edits: [{ old_text: "Skip paused campaigns.", new_text: "Skip paused and removed campaigns." }],
    summary: "Skip removed campaigns too.",
    rationale: "Correction.",
    evidence: [{ type: "correction", source: "user", excerpt: "skip removed ones too" }],
    source: { runId: "run-7", botId: "orbit", botName: "Outpost" },
  });
  const attributes = calls.find(([kind]) => kind === "propose")[1].attributes;
  assert.equal(attributes.pending_proposal_id, "proposal-9");
  assert.equal(attributes.base_revision, 4);
  assert.equal(attributes.source_run_id, "run-7");
  assert.match(attributes.proposed_content, /Skip paused and removed campaigns\./);
  assert.equal(proposal.refined, true);

  await assert.rejects(() => editor.propose({
    entry,
    edits: [{ old_text: "Text only in some other draft.", new_text: "x" }],
    summary: "s",
    rationale: "r",
    evidence: [],
  }), /pending proposal already changes this skill/);

  await editor.apply({ entry, edits: [{ old_text: "Group by campaign.", new_text: "Group by campaign, then ad group." }] });
  const [args, options] = saves[0];
  assert.deepEqual(args, { name: "ads-reporting", description: "Builds ads reports.", instructions: "Group by campaign, then ad group.", always_apply: false });
  assert.equal(options.replace, true);
  assert.equal(options.existingSkill, entry);
});

test("skill usage tracking finds the skills a run actually used", () => {
  const tracker = createSkillUsageTracker({
    skillLibrary: [
      { name: "gsc-report", root: "/plugins/acme/skills/gsc-report", file: "/plugins/acme/skills/gsc-report/SKILL.md" },
      { name: "ads-reporting", serverBacked: true },
      { name: "canvas" },
      { name: "unslop", alwaysApply: true },
    ],
    skillAudits: [
      { name: "canvas", status: "loaded", selection: "named" },
      { name: "unslop", status: "loaded", selection: "always" },
    ],
  });
  tracker.observe({ type: "activity", activity: { label: "Read", filePath: "/plugins/acme/skills/gsc-report/SKILL.md", status: "completed" } });
  tracker.observe({ type: "activity", activity: { label: "Read", filePath: "/Users/me/Library/Orbit/claude-code/workspace-skills/ads-reporting/SKILL.md" } });
  tracker.observe({ type: "activity", activity: { label: "Loaded skill", detail: "unslop" } });
  tracker.observe({ type: "activity", activity: { label: "Loaded skill", detail: "missing", status: "failed" } });
  assert.deepEqual(tracker.usedSkills(), ["canvas", "gsc-report", "ads-reporting"]);
  assert.equal(tracker.editedSkill(), false);
  tracker.observe({ type: "workspace.learning.proposal.created", proposal: { id: "p" } });
  assert.equal(tracker.editedSkill(), true);
});

test("edit_skill proposes in the run's thread, saves explicit requests, and refuses read-only skills", async () => {
  const { pluginsRoot, file, entry } = await pluginSkill();
  const events = [];
  const editor = createSkillEditor({ pluginsRoot });
  const session = createWorkspaceToolSession({
    teammates: [{ id: "orbit", name: "Outpost", workspaceRole: "primary" }],
    requestedByBotId: "orbit",
    runId: "run-42",
    userPrompt: "Actually, lead with impressions from now on.",
    conversationText: "Here is the report. It leads with clicks.",
    skillCatalog: [entry, { name: "wrangler", file: "/Users/me/.agents/skills/wrangler/SKILL.md", sourceLabel: ".agents" }],
    skillEditor: editor,
    teamworkEnabled: false,
    onEvent: (event) => events.push(event),
  });

  await session.executeTool("review_skill_feedback", {
    name: "gsc-report", feedback_scope: "reusable", skill_scope: "general", fits_skill: true,
    section: "Lead with clicks.", applicability: "The user wants the same metric order for future search reports.",
    reason: "A lasting preference for this reporting procedure.",
    evidence: [{ type: "preference", excerpt: "lead with impressions from now on" }],
  });
  const proposed = await session.executeTool("edit_skill", {
    name: "gsc-report",
    mode: "propose",
    edits: [{ old_text: "Lead with clicks.", new_text: "Lead with impressions." }],
    summary: "Lead with impressions.",
    rationale: "The user prefers impressions first.",
    evidence: [{ type: "preference", excerpt: "lead with impressions from now on" }],
  });
  assert.equal(JSON.parse(proposed.text).status, "pending_user_review");
  assert.equal(proposed.activity.label, "Proposed skill update");
  const proposalEvent = events.find((event) => event.type === "workspace.learning.proposal.created");
  assert.equal(proposalEvent.proposal.source.run_id, "run-42");
  assert.equal(proposalEvent.proposal.source.teammate_name, "Outpost");
  assert.equal(await readFile(file, "utf8"), REPORT_SKILL);

  await assert.rejects(() => session.executeTool("edit_skill", {
    name: "gsc-report",
    mode: "propose",
    edits: [{ old_text: "Lead with clicks.", new_text: "x" }],
    summary: "s",
    rationale: "r",
    evidence: [{ type: "correction", excerpt: "words nobody said" }],
  }), /quote the conversation/);

  const applied = await session.executeTool("edit_skill", {
    name: "gsc-report",
    mode: "apply",
    edits: [{ old_text: "Compare the last 90 days", new_text: "Compare the last 28 days" }],
    summary: "Use 28 days.",
  });
  assert.equal(applied.activity.label, "Updated skill");
  assert.match(await readFile(file, "utf8"), /last 28 days/);
  const saved = events.find((event) => event.type === "workspace.skill.updated");
  assert.equal(saved.name, "gsc-report");
  assert.match(saved.changes.proposed_content, /last 28 days/);

  await assert.rejects(() => session.executeTool("edit_skill", {
    name: "wrangler",
    mode: "apply",
    edits: [{ old_text: "a", new_text: "b" }],
    summary: "s",
  }), /read-only/);
  await assert.rejects(() => session.executeTool("edit_skill", { name: "nope", mode: "apply", edits: [{ old_text: "a", new_text: "b" }], summary: "s" }), /Available skills: gsc-report, wrangler/);
});

test("skill proposals land in the thread whose run produced them, even when it is parked", () => {
  const proposal = { id: "p-1", status: "pending", source: { run_id: "run-old", teammate_id: "orbit" }, skill: { name: "gsc-report" } };
  const conversations = [{
    id: "orbit",
    messages: [{ id: "m-new", author: "user", text: "Another topic", runId: "run-new" }],
    runId: "run-new",
    previousChats: [{ id: "parked-1", messages: [{ id: "m-old", author: "user", text: "Lead with impressions", runId: "run-old" }] }],
  }];

  const placed = appendLearningProposals(conversations, [proposal]);
  assert.equal(placed[0].messages.length, 1, "the live chat the user moved to stays untouched");
  assert.deepEqual(placed[0].previousChats[0].messages.map((message) => message.id), ["m-old", "learning-proposal-p-1"]);

  const again = appendLearningProposals(placed, [{ ...proposal, summary: "Refined" }]);
  assert.equal(again[0].previousChats[0].messages.length, 2, "the same proposal is updated, not duplicated");
  assert.equal(again[0].previousChats[0].messages[1].proposal.summary, "Refined");

  const moved = appendLearningProposals(again, [{ ...proposal, source: { run_id: "run-new" } }]);
  assert.deepEqual(moved[0].previousChats[0].messages.map((message) => message.id), ["m-old"], "a refinement from a later run moves the card");
  assert.deepEqual(moved[0].messages.map((message) => message.id), ["m-new", "learning-proposal-p-1"]);

  const reviewed = updateLearningProposal(placed, { ...proposal, status: "approved" });
  assert.equal(reviewed[0].previousChats[0].messages[1].proposal.status, "approved");

  const fallback = appendLearningProposals([{ id: "code", kind: "codebase", messages: [] }, { id: "orbit", messages: [] }], [{ id: "p-2", source: { run_id: "gone" } }], { fallback: (conversation) => conversation.kind !== "codebase" });
  assert.equal(fallback[1].messages[0].id, "learning-proposal-p-2");
  assert.equal(learningProposalMessage({ id: "p-3" }).author, "learning-proposal");
});

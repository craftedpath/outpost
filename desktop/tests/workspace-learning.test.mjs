import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildRunInstructions } from "../electron/ai/outpost-harness.mjs";
import { reviewCompletedRun } from "../electron/learning/learning-reviewer.mjs";
import { createLearningReviewRuntime, learningAcknowledgementInstruction, learningReviewPrompt, shouldReviewWorkspaceLearning, SKILL_EDIT_INSTRUCTIONS, SKILL_SCOPE_INSTRUCTIONS } from "../electron/learning/workspace-learning.mjs";
import { appendSkillSaveMessage, findPendingLearningProposal, learningProposalOutcomeText } from "../src/learningProposal.js";
import { createSkillFeedbackReview } from "../electron/learning/skill-feedback.mjs";
import { createSkillUsageTracker } from "../electron/learning/skill-usage.mjs";
import { createWorkspaceToolSession } from "../electron/workspace/workspace-runtime.mjs";

test("learning review runs after an explicit durable instruction or a correction to prior work", () => {
  assert.equal(shouldReviewWorkspaceLearning({ prompt: "Remember this for future reports." }), true);
  assert.equal(shouldReviewWorkspaceLearning({ prompt: "Every time you do this, make sure you include a fun joke at the start." }), true);
  assert.equal(shouldReviewWorkspaceLearning({ prompt: "Going forward, put the account owner on every weekly update." }), true);
  assert.equal(shouldReviewWorkspaceLearning({ prompt: "Whenever a blocker appears, name the responsible person." }), true);
  assert.equal(shouldReviewWorkspaceLearning({ prompt: "Never mind, leave the report alone." }), false);
  assert.equal(shouldReviewWorkspaceLearning({
    prompt: "Actually, always use the last completed week.",
    messages: [{ author: "bot", text: "I used the current week." }],
  }), true);
  assert.equal(shouldReviewWorkspaceLearning({ prompt: "Thanks, that works." }), false);
  assert.equal(shouldReviewWorkspaceLearning({ prompt: "Remember this.", routine: true }), false);
});

test("skill use alone never triggers learning review", () => {
  const messages = [{ author: "bot", text: "Here is the GSC report." }];
  assert.equal(shouldReviewWorkspaceLearning({ prompt: "Put impressions first.", messages, usedSkills: ["gsc-report"] }), false);
  for (const prompt of ["Thanks, that works.", "What does that number mean?", "For Northwind, remove the denomination question.", "Never mind, leave it alone."]) {
    assert.equal(shouldReviewWorkspaceLearning({ prompt, messages, usedSkills: ["conversion-loop"] }), false);
  }
  assert.equal(shouldReviewWorkspaceLearning({ prompt: "Actually, compare equal-age cohorts.", messages, usedSkills: ["conversion-loop"] }), true);
  assert.equal(shouldReviewWorkspaceLearning({ prompt: "Put impressions first.", messages, usedSkills: [] }), false);
  assert.equal(shouldReviewWorkspaceLearning({ prompt: "Build the GSC report.", usedSkills: ["gsc-report"] }), false);
  assert.equal(shouldReviewWorkspaceLearning({ prompt: "Update the skill with that." }), true);
});

test("learning review prompt starts from the skills the run used and asks for targeted edits", () => {
  const prompt = learningReviewPrompt({
    prompt: "Actually, use the prior completed week.",
    messages: [{ author: "bot", text: "I used this week." }],
    finalResponse: "Updated the report.",
    botName: "Mara",
    usedSkills: ["weekly-report"],
  });

  assert.match(prompt, /checker pass/i);
  assert.match(prompt, /Skills this run used: weekly-report/);
  assert.match(prompt, /pending proposal for the same skill is an editable draft/i);
  assert.match(prompt, /old_text is copied exactly/);
  assert.match(prompt, /focused new Outpost workspace skill/i);
  assert.match(prompt, /Actually, use the prior completed week/);
  assert.match(learningReviewPrompt({ prompt: "x" }), /did not use a skill/);

  const long = learningReviewPrompt({ prompt: "x", messages: Array.from({ length: 30 }, (_, index) => ({ author: "user", text: `message ${index}` })) });
  assert.doesNotMatch(long, /message 9\b/);
  assert.match(long, /message 10\b/);
  assert.match(long, /message 29\b/);
});

test("skill learning checks scope instead of treating a used skill as the lesson's owner", async () => {
  const prompt = learningReviewPrompt({
    prompt: "Check scraper coverage before claiming savings.",
    finalResponse: "20 scraper tests passed.",
    usedSkills: ["performance-optimization"],
  });
  const acknowledgement = learningAcknowledgementInstruction({ prompt: "From now on, check scraper coverage." });
  for (const instruction of [SKILL_EDIT_INSTRUCTIONS, acknowledgement, prompt]) {
    assert.ok(instruction.includes(SKILL_SCOPE_INSTRUCTIONS));
    assert.match(instruction, /description, triggers, and instructions/);
    assert.match(instruction, /Do not add project-, vendor-, or task-specific procedures to a general skill/);
    assert.match(instruction, /If scope fit is uncertain, make no proposal/);
  }
  assert.match(prompt, /candidates to inspect, not automatic destinations/);
  assert.doesNotMatch(prompt, /lesson most likely belongs|prefer editing it/);
  assert.match(prompt, /passing tests alone do not justify a skill update/);
  assert.match(prompt, /scraper coverage checklist does not belong in a general performance-optimization skill/);
  assert.match(prompt, /verify equivalent behavior before claiming a performance gain/);
  assert.match(prompt, /rationale, identify the existing instruction or section/);

  const authoring = await readFile(new URL("../.outpost/skills/outpost-skill-authoring/SKILL.md", import.meta.url), "utf8");
  assert.match(authoring, /Keep inferred lessons within the skill's scope/);
  assert.match(authoring, /Check scope again when refining a pending draft/);
  assert.match(authoring, /Explicit requests to change a named skill still use `mode=apply`/);
});

test("durable feedback asks for scope assessment, not an automatic edit", () => {
  const instruction = learningAcknowledgementInstruction({ prompt: "Every time you do this, include a pun." });
  assert.match(instruction, /review_skill_feedback/);
  assert.match(instruction, /no_update/);
  assert.match(instruction, /Explicit requests.*mode=apply directly/);
  assert.equal(learningAcknowledgementInstruction({ prompt: "Thanks." }), "");
  assert.match(SKILL_EDIT_INSTRUCTIONS, /Only an eligible result permits edit_skill mode=propose/);
  assert.match(SKILL_EDIT_INSTRUCTIONS, /Removing a project name does not make it general/);
  for (const mode of ["work", "code"]) {
    assert.ok(buildRunInstructions({ request: { mode, prompt: "hi" } }).includes(SKILL_EDIT_INSTRUCTIONS), `${mode} runs carry the skill edit instructions`);
  }
});

test("pending learning proposals use the shared decision queue and resolve to compact history", () => {
  const pending = { id: "message-1", author: "learning-proposal", proposal: { id: "proposal-1", status: "pending", summary: "Use two opening jokes." } };
  const messages = [{ id: "reply-1", author: "bot", text: "Done." }, pending];

  assert.equal(findPendingLearningProposal(messages), pending);
  assert.equal(findPendingLearningProposal([{ ...pending, proposal: { ...pending.proposal, status: "approved" } }]), null);
  assert.equal(learningProposalOutcomeText({ ...pending.proposal, status: "approved" }), "Skill updated");
  assert.equal(learningProposalOutcomeText({ ...pending.proposal, status: "rejected" }), "Skill update skipped");
});

test("confirmed skill saves persist once in chat and preserve separate revisions", () => {
  const bot = { id: "analyst", messages: [{ id: "request", author: "user", text: "Update skill" }] };
  const event = { type: "workspace.skill.updated", runId: "run-1", name: "ads-reporting", skills: [{ id: "skill-1", file: { revision: 3 } }], changes: { original_content: "Before", proposed_content: "After" } };
  const saved = appendSkillSaveMessage(bot, event);
  assert.equal(saved.messages.length, 2);
  assert.equal(saved.messages[1].author, "skill-save");
  assert.equal(saved.messages[1].updated, true);
  assert.equal(saved.messages[1].skillName, "ads-reporting");
  const restored = JSON.parse(JSON.stringify(saved));
  assert.deepEqual(restored.messages[1].changes, event.changes);
  assert.equal(appendSkillSaveMessage(restored, event), restored);
  assert.equal(appendSkillSaveMessage(saved, { ...event, skills: [{ id: "skill-1", file: { revision: 4 } }] }).messages.length, 3);
  assert.equal(appendSkillSaveMessage(bot, { ...event, type: "workspace.skill.failed" }), bot);
  assert.equal(appendSkillSaveMessage(bot, { ...event, type: "workspace.plugin.created" }), bot);
  assert.equal(appendSkillSaveMessage(bot, { ...event, type: "workspace.skill.created", replaced: true }).messages[1].updated, true);
  assert.equal(appendSkillSaveMessage(bot, { ...event, type: "workspace.skill.created" }).messages[1].updated, false);
});

test("saved skill notices render a keyboard-accessible attached diff disclosure", async () => {
  const { build } = await import("esbuild");
  const { createRequire } = await import("node:module");
  const { runInNewContext } = await import("node:vm");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const bundle = await build({
    entryPoints: [new URL("../src/LearningProposalMessage.jsx", import.meta.url).pathname],
    bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic",
    mainFields: ["module", "main"], external: ["react", "react/*"],
  });
  const module = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url) });
  const markup = renderToStaticMarkup(createElement(module.exports.SkillSaveEvent, { message: { updated: true, skillName: "ads-reporting" } }));
  assert.match(markup, /<button[^>]+aria-expanded="false"[^>]+aria-controls=/);
  assert.match(markup, /role="region" aria-label="Saved skill changes"/);
  assert.match(markup, /aria-label="Skill updated: ads-reporting"/);
  assert.match(markup, /skill-save-event__name">ads-reporting/);
  assert.match(markup, /inline-event__caret/);
  assert.match(markup, /width="12" height="12"/);
  const diff = renderToStaticMarkup(createElement(module.exports.LearningProposalReview, { proposal: { original_content: "Same\nOld\nKeep", proposed_content: "Same\nNew\nKeep" } }));
  assert.match(diff, /is-removed[^>]*>− Old/);
  assert.match(diff, /is-added[^>]*>\+ New/);
  assert.doesNotMatch(diff, /Same|Keep/);
});

test("skill update review shows a capped diff with an in-place expand control", async () => {
  const [component, styles] = await Promise.all([
    readFile(new URL("../src/LearningProposalMessage.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(component, /<details|<summary/);
  assert.doesNotMatch(component, />Exact changes</);
  assert.match(component, /aria-expanded=\{expanded\}/);
  assert.match(component, /aria-label=\{expanded \? "Collapse exact changes" : "Expand exact changes"\}/);
  assert.match(component, /ArrowsInSimple/);
  assert.match(component, /ArrowsOutSimple/);
  assert.match(styles, /\.learning-proposal-review__diff-lines \{ max-height: 84px;/);
  assert.match(styles, /\.learning-proposal-review\.is-expanded \.learning-proposal-review__diff-lines \{ max-height: min\(42vh, 360px\);/);
  assert.match(styles, /overflow-wrap: anywhere; white-space: pre-wrap;/);
});

test("learning review runtime lists editable skills, edits one, and proposes at most once", async () => {
  const calls = [];
  const proposals = [];
  const skillEditor = {
    async target(entry) {
      return entry.name === "wrangler" ? { kind: "", reason: "read-only" } : { kind: entry.serverBacked ? "workspace" : "local", name: entry.name };
    },
    async read(entry) {
      calls.push(["read", entry.name]);
      return { name: entry.name, kind: "local", content: "---\nname: weekly-report\n---\nUse this week." };
    },
    async propose(request) {
      calls.push(["propose", request]);
      return { id: "proposal-1", status: "pending", summary: request.summary, skill: { name: request.entry.name } };
    },
  };
  const registry = {
    async listLearningProposals(request) {
      calls.push(["pending", request]);
      return { proposals: [{ id: "proposal-0", skill: { name: "ads" }, summary: "Earlier", proposed_content: "draft" }] };
    },
  };
  const runtime = createLearningReviewRuntime({
    registry,
    providerId: "orbitos",
    skillEditor,
    skillCatalog: [
      { name: "ads", serverBacked: true, description: "Ads" },
      { name: "weekly-report", description: "Weekly" },
      { name: "wrangler", description: "External" },
    ],
    usedSkills: ["weekly-report"],
    source: { prompt: "Use the prior completed week. Use this every week.", runId: "run-1", botId: "bot-1", botName: "Mara", evidenceText: "Use the prior completed week. Use this every week." },
    onProposal: (value) => proposals.push(value),
  });

  const listed = JSON.parse((await runtime.executeTool("list_skills")).text).skills;
  assert.deepEqual(listed.map((skill) => [skill.name, skill.used_in_this_run]), [["weekly-report", true], ["ads", false]]);
  assert.match((await runtime.executeTool("read_skill", { name: "weekly-report" })).text, /Use this week/);
  assert.match((await runtime.executeTool("list_pending_skill_proposals")).text, /proposal-0/);

  await assert.rejects(() => runtime.executeTool("propose_skill_edit", {
    name: "weekly-report",
    edits: [{ old_text: "Use this week.", new_text: "Use the prior completed week." }],
    summary: "Invented.",
    rationale: "No evidence.",
    evidence: [{ type: "preference", source: "user", excerpt: "The user never said this." }],
  }), /quote the conversation exactly/i);

  await runtime.executeTool("review_skill_feedback", {
    name: "weekly-report", feedback_scope: "reusable", skill_scope: "general", fits_skill: true,
    section: "Use this week.", applicability: "Completed periods avoid partial-week comparisons in every weekly report.",
    reason: "The correction applies across weekly reports.",
    evidence: [{ type: "correction", excerpt: "Use the prior completed week." }],
  });
  const result = JSON.parse((await runtime.executeTool("propose_skill_edit", {
    name: "weekly-report",
    edits: [{ old_text: "Use this week.", new_text: "Use the prior completed week." }],
    summary: "Use the completed week.",
    rationale: "The user corrected the reporting period.",
    evidence: [{ type: "correction", source: "user", excerpt: "Use the prior completed week." }],
  })).text);
  assert.equal(result.status, "pending_user_review");
  const proposeCall = calls.find(([kind]) => kind === "propose")[1];
  assert.equal(proposeCall.entry.name, "weekly-report");
  assert.deepEqual(proposeCall.edits, [{ oldText: "Use this week.", newText: "Use the prior completed week." }]);
  assert.equal(proposeCall.source.runId, "run-1");
  assert.equal(proposals.length, 1);

  await assert.rejects(() => runtime.executeTool("propose_new_skill", {
    proposed_skill: { name: "weekly-reporting", title: "Weekly reporting", description: "Prepares weekly reports." },
    summary: "Create a weekly reporting skill.",
    rationale: "A second proposal.",
    proposed_content: "---\nname: weekly-reporting\ndescription: Weekly.\n---\n\n# Weekly reporting",
    evidence: [{ type: "preference", source: "user", excerpt: "Use this every week." }],
  }), /at most one change/);
  assert.equal(runtime.tools.length, 6);
});

test("the reviewer must read the exact target skill successfully before proposing", async () => {
  const proposals = [];
  let unavailable = true;
  const runtime = createLearningReviewRuntime({
    skillCatalog: [{ name: "performance-optimization" }, { name: "scraper-checks" }],
    skillEditor: {
      async read(entry) {
        if (entry.name === "scraper-checks" && unavailable) throw new Error("Read failed");
        return { name: entry.name, content: "Verify coverage." };
      },
      async propose(request) {
        proposals.push(request);
        return { id: "proposal-1", skill: { name: request.entry.name } };
      },
    },
    usedSkills: ["performance-optimization", "scraper-checks"],
    source: { prompt: "Always verify coverage.", evidenceText: "Always verify coverage." },
  });
  const edit = {
    name: "scraper-checks",
    edits: [{ old_text: "Verify coverage.", new_text: "Verify coverage before claiming savings." }],
    summary: "Verify coverage before claiming savings.",
    rationale: "The existing coverage check needs an explicit completion condition.",
    evidence: [{ type: "preference", source: "user", excerpt: "Always verify coverage." }],
  };
  await assert.rejects(() => runtime.executeTool("propose_skill_edit", edit), /Call read_skill/);
  await runtime.executeTool("read_skill", { name: "performance-optimization" });
  await runtime.executeTool("list_pending_skill_proposals");
  await assert.rejects(() => runtime.executeTool("propose_skill_edit", edit), /Call read_skill/);
  await assert.rejects(() => runtime.executeTool("read_skill", { name: "scraper-checks" }), /Read failed/);
  await assert.rejects(() => runtime.executeTool("propose_skill_edit", edit), /Call read_skill/);
  assert.equal(proposals.length, 0);

  unavailable = false;
  await runtime.executeTool("read_skill", { name: "scraper-checks" });
  await assert.rejects(() => runtime.executeTool("propose_skill_edit", edit), /review_skill_feedback first/);
  await runtime.executeTool("review_skill_feedback", {
    name: "scraper-checks", feedback_scope: "reusable", skill_scope: "specific", fits_skill: true,
    section: "Verify coverage.", applicability: "Coverage is part of this scraper-checking procedure.", reason: "The existing coverage check needs a completion condition.",
    evidence: [{ type: "preference", excerpt: "Always verify coverage." }],
  });
  await runtime.executeTool("propose_skill_edit", edit);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].entry.name, "scraper-checks");
});

test("new skill proposals go to the workspace with quoted evidence", async () => {
  const calls = [];
  const runtime = createLearningReviewRuntime({
    registry: { async createLearningProposal(request) { calls.push(request); return { proposal: { id: "proposal-3" } }; } },
    providerId: "orbitos",
    skillEditor: { async target() { return { kind: "" }; } },
    source: { prompt: "Use this every week.", runId: "run-2", botId: "bot-1", botName: "Mara", evidenceText: "Use this every week." },
  });
  await runtime.executeTool("review_skill_feedback", {
    name: "weekly-reporting", feedback_scope: "reusable", skill_scope: "new", fits_skill: true,
    applicability: "The confirmed weekly procedure can be reused across reporting tasks.", reason: "No current skill owns it.",
    evidence: [{ type: "preference", excerpt: "Use this every week." }],
  });
  await runtime.executeTool("propose_new_skill", {
    proposed_skill: { name: "weekly-reporting", title: "Weekly reporting", description: "Prepares weekly reports." },
    summary: "Create a weekly reporting skill.",
    rationale: "No current skill owns the confirmed procedure.",
    proposed_content: "---\nname: weekly-reporting\ndescription: Weekly.\n---\n\n# Weekly reporting",
    evidence: [{ type: "preference", source: "user", excerpt: "Use this every week." }],
  });
  assert.equal(calls[0].attributes.proposal_type, "creation");
  assert.equal(calls[0].attributes.source_run_id, "run-2");
  assert.equal(calls[0].attributes.proposed_skill.name, "weekly-reporting");
});

test("the post-run review is skipped when the run already handled the skill change", async () => {
  let ran = false;
  const runAgent = async () => { ran = true; };
  const request = { prompt: "From now on, lead with impressions.", runId: "run-3" };
  assert.deepEqual(await reviewCompletedRun({ request, editedSkill: true, skillEditor: {}, runAgent }), { reviewed: false, reason: "handled-in-run" });
  assert.equal(ran, false);
  assert.deepEqual(await reviewCompletedRun({ request: { prompt: "Thanks." }, skillEditor: {}, runAgent }), { reviewed: false, reason: "no-signal" });
  const reviewed = await reviewCompletedRun({
    request: { ...request, skillCatalog: [] },
    usedSkills: ["gsc-report"],
    skillEditor: { async target() { return { kind: "" }; } },
    aiRuntime: { providerId: "openai", model: "gpt" },
    runAgent: async (options) => {
      ran = true;
      assert.match(options.request.prompt, /Skills this run used: gsc-report/);
      assert.equal(options.workspaceRuntime.tools.length, 6);
    },
  });
  assert.deepEqual(reviewed, { reviewed: true });
  assert.equal(ran, true);
});

const feedbackCases = [
  { prompt: "For Northwind, don't ask users their denomination.", feedback: "project", skill: "general", name: "conversion-loop", eligible: false },
  { prompt: "Always use this headline for Northwind.", feedback: "project", skill: "general", name: "conversion-loop", eligible: false },
  { prompt: "Never ask Northwind users their denomination.", feedback: "project", skill: "general", name: "conversion-loop", eligible: false },
  { prompt: "Compare conversion cohorts with equal time since signup.", feedback: "reusable", skill: "general", name: "conversion-loop", eligible: true },
  { prompt: "Keep Northwind image ads in the approved silhouette style.", feedback: "project", skill: "specific", name: "northwind-meta-image-ads", eligible: true },
  { prompt: "Move the heading for this version only.", feedback: "task", skill: "general", name: "conversion-loop", eligible: false },
  { prompt: "Maybe we should do this differently.", feedback: "unclear", skill: "general", name: "conversion-loop", eligible: false },
  { prompt: "Keep Northwind image ads in the approved silhouette style.", feedback: "project", skill: "specific", name: "other-project-ads", fits: false, eligible: false },
  { prompt: "Compare conversion cohorts with equal time since signup.", feedback: "reusable", skill: "general", name: "conversion-loop", fits: false, eligible: false },
];

for (const route of ["working agent", "fallback reviewer"]) {
  for (const sample of feedbackCases) {
    test(`${route} scope gate: ${sample.prompt} ${sample.name} ${sample.fits !== false ? "candidate" : "does not fit"}`, async () => {
      let proposals = 0;
      const skillEditor = {
        async read(entry) { return { name: entry.name, content: "---\nname: " + entry.name + "\n---\nInspect the existing procedure." }; },
        async propose(request) {
          proposals += 1;
          return { id: "proposal-test", skill: { name: request.entry.name }, summary: request.summary };
        },
      };
      const tracker = createSkillUsageTracker();
      const catalog = [{ name: sample.name }];
      const runtime = route === "working agent"
        ? createWorkspaceToolSession({
          userPrompt: sample.prompt, skillCatalog: catalog, skillEditor, teamworkEnabled: false,
          onEvent: (event) => tracker.observe(event),
        })
        : createLearningReviewRuntime({
          skillCatalog: catalog, skillEditor, source: { prompt: sample.prompt, evidenceText: sample.prompt },
        });
      if (route === "fallback reviewer") await runtime.executeTool("read_skill", { name: sample.name });
      const evidence = [{ type: "correction", excerpt: sample.prompt }];
      const proposalArgs = {
        name: sample.name, mode: "propose", summary: "Improve the procedure.", rationale: "The feedback fits the existing purpose.", evidence,
        edits: [{ old_text: "Inspect the existing procedure.", new_text: "Inspect the existing procedure before completing the task." }],
      };
      const proposalTool = route === "working agent" ? "edit_skill" : "propose_skill_edit";
      await assert.rejects(() => runtime.executeTool(proposalTool, proposalArgs), /review_skill_feedback first/);
      const result = JSON.parse((await runtime.executeTool("review_skill_feedback", {
        name: sample.name, feedback_scope: sample.feedback, skill_scope: sample.skill,
        fits_skill: sample.fits !== false,
        section: "Inspect the existing procedure.",
        applicability: sample.skill === "specific"
          ? "This existing project skill owns the approved visual style for its repeated ad work."
          : "Equal-age comparisons are useful across the conversion funnels this skill covers.",
        reason: "Classify the original feedback, not a rewrite with the project name removed.", evidence,
      })).text);
      assert.equal(result.status, sample.eligible ? "eligible" : "no_update");
      if (sample.eligible) {
        await runtime.executeTool(proposalTool, proposalArgs);
        assert.equal(proposals, 1);
      } else {
        await assert.rejects(() => runtime.executeTool(proposalTool, proposalArgs), /no_update is final/);
        assert.equal(proposals, 0);
        if (route === "working agent") {
          assert.equal(tracker.learningHandled(), true);
          assert.equal(tracker.editedSkill(), false);
          const reviewed = await reviewCompletedRun({
            request: { prompt: sample.prompt }, learningHandled: tracker.learningHandled(),
            skillEditor, runAgent: async () => { assert.fail("No-update must stop the fallback."); },
          });
          assert.deepEqual(reviewed, { reviewed: false, reason: "handled-in-run" });
        }
      }
    });
  }
}

test("scope decisions require current-turn evidence, a real section, applicability and a stable target", async () => {
  const prompt = "Compare conversion cohorts with equal time since signup.";
  const earlier = "Always use this headline for Northwind.";
  let content = "Compare signup cohorts.";
  const review = createSkillFeedbackReview({ prompt, conversationText: earlier, readSkill: async () => ({ content }) });
  const args = {
    name: "conversion-loop", feedback_scope: "reusable", skill_scope: "general", fits_skill: true,
    section: content, applicability: "Every funnel comparison needs equal observation time.", reason: "A general analytical correction.",
    evidence: [{ type: "correction", excerpt: prompt }],
  };
  await assert.rejects(() => review.review({ ...args, evidence: [{ type: "preference", excerpt: earlier }] }), /current user request/);
  await assert.rejects(() => review.review({ ...args, section: "Invented section." }), /existing instruction/);
  await assert.rejects(() => review.review({ ...args, applicability: "" }), /other tasks/);
  await review.review(args);
  await assert.rejects(() => review.assertProposal("other-skill", args.evidence), /exact skill/);
  await assert.rejects(() => review.assertProposal(args.name, [{ type: "preference", excerpt: earlier }]), /same evidence/);
  content = "A revised procedure.";
  await assert.rejects(() => review.assertProposal(args.name, args.evidence), /changed after scope review/);
});

test("no matching owner and ambiguous feedback produce a final no-update without reading a skill", async () => {
  const prompt = "Never ask Northwind users their denomination.";
  const review = createSkillFeedbackReview({ prompt, readSkill: async () => { assert.fail("No target needs no skill read."); } });
  const result = await review.review({
    feedback_scope: "project", skill_scope: "none", fits_skill: false,
    reason: "This is a project product decision, not a reusable procedure owned by a skill.",
    evidence: [{ type: "preference", excerpt: prompt }],
  });
  assert.equal(result.status, "no_update");
  await assert.rejects(() => review.review({}), /Do not reconsider/);
});

test("new skills cannot be manufactured to retain project-specific feedback", async () => {
  const prompt = "Always use this headline for Northwind.";
  let creations = 0;
  const runtime = createLearningReviewRuntime({
    providerId: "orbitos", skillEditor: {},
    registry: { async createLearningProposal() { creations += 1; } },
    source: { prompt, evidenceText: prompt },
  });
  await runtime.executeTool("review_skill_feedback", {
    name: "northwind-headline", feedback_scope: "project", skill_scope: "new", fits_skill: true,
    reason: "A lasting decision for this project.", evidence: [{ type: "preference", excerpt: prompt }],
  });
  await assert.rejects(() => runtime.executeTool("propose_new_skill", {
    proposed_skill: { name: "northwind-headline" }, evidence: [{ type: "preference", excerpt: prompt }],
  }), /no_update is final/);
  assert.equal(creations, 0);
});

test("explicit skill edits still save directly without an inferred-feedback review", async () => {
  let saved = 0;
  const tracker = createSkillUsageTracker();
  const runtime = createWorkspaceToolSession({
    userPrompt: "Update conversion-loop to require equal-age signup cohorts.",
    skillCatalog: [{ name: "conversion-loop" }], teamworkEnabled: false,
    skillEditor: { async apply() { saved += 1; return { name: "conversion-loop" }; } },
    onEvent: (event) => tracker.observe(event),
  });
  await runtime.executeTool("edit_skill", {
    name: "conversion-loop", mode: "apply", summary: "Compare equal-age cohorts.",
    edits: [{ old_text: "Compare cohorts.", new_text: "Compare equal-age cohorts." }],
  });
  assert.equal(saved, 1);
  assert.equal(tracker.editedSkill(), true);
  assert.equal(tracker.learningHandled(), true);
});

test("a simultaneous eligible assessment cannot overwrite a final no-update", async () => {
  const prompt = "Always compare cohorts. For this project keep the headline.";
  let finishRead;
  const read = new Promise((resolve) => { finishRead = resolve; });
  const review = createSkillFeedbackReview({ prompt, readSkill: () => read });
  const pending = review.review({
    name: "conversion-loop", feedback_scope: "reusable", skill_scope: "general", fits_skill: true,
    reason: "Compare cohorts across tasks.", section: "Compare cohorts.", applicability: "A shared comparison procedure.",
    evidence: [{ type: "preference", excerpt: "Always compare cohorts." }],
  });
  const settled = await review.review({
    feedback_scope: "task", skill_scope: "none", fits_skill: false, reason: "Only a task adjustment is needed.",
    evidence: [{ type: "preference", excerpt: "For this project keep the headline." }],
  });
  assert.equal(settled.status, "no_update");
  finishRead({ content: "Compare cohorts." });
  await assert.rejects(() => pending, /Do not reconsider/);
});

test("packaged and browser development runs both carry no-update decisions to fallback review", async () => {
  const [main, dev] = await Promise.all([
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(main, /if \(skillUsage\?\.learningHandled\(\)\) return/);
  assert.match(main, /learningHandled: Boolean\(skillUsage\?\.learningHandled\(\)\)/);
  assert.match(dev, /skillUsage\.observe\(event\)/);
  assert.match(dev, /learningHandled: result\.learning\?\.handled === true/);
  assert.match(dev, /createSkillEditor\(\{ registry: workspaceProviderRegistry, skillAuthor: workspaceSkillAuthor \}\)/);
});

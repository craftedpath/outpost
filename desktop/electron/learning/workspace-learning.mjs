import { normalizeSkillEdits, normalizeSkillEvidence } from "./skill-edit-rules.mjs";
import { createSkillFeedbackReview, SKILL_FEEDBACK_TOOL } from "./skill-feedback.mjs";

const string = { type: "string" };

function object(properties, required = []) {
  return { type: "object", properties, required, additionalProperties: false };
}

function tool(name, description, parameters) {
  return { type: "function", name, description, parameters };
}

const EVIDENCE = {
  type: "array",
  minItems: 1,
  maxItems: 8,
  items: object({
    type: { type: "string", enum: ["correction", "outcome", "preference"] },
    source: { type: "string", enum: ["user", "teammate", "run"] },
    excerpt: { ...string, minLength: 1, maxLength: 1000 },
  }, ["type", "source", "excerpt"]),
};

export const LEARNING_REVIEW_TOOLS = [
  SKILL_FEEDBACK_TOOL,
  tool("list_skills", "List the skills this reviewer can change: Outpost workspace skills and skills in the user's own plugins. Skills the run used are marked used_in_this_run and listed first.", object({})),
  tool("read_skill", "Read one skill's current SKILL.md. Required before proposing an edit. Check its description, triggers, and instructions to decide whether the lesson belongs there.", object({
    name: { ...string, minLength: 1 },
  }, ["name"])),
  tool("list_pending_skill_proposals", "List workspace skill changes still awaiting the user's review. propose_skill_edit stacks onto a pending proposal for the same skill automatically.", object({})),
  tool("propose_skill_edit", "Requires an eligible review_skill_feedback result for this exact skill and evidence. Propose small targeted edits to one existing skill. Each old_text must be copied exactly from the current skill (or from its pending draft) and match one place. The user approves the change in the chat where it came up.", object({
    name: { ...string, minLength: 1 },
    edits: {
      type: "array",
      minItems: 1,
      maxItems: 20,
      items: object({ old_text: { ...string, minLength: 1 }, new_text: string }, ["old_text", "new_text"]),
    },
    summary: { ...string, minLength: 1, maxLength: 160 },
    rationale: { ...string, minLength: 1, maxLength: 2000, description: "Explain the reusable lesson and why it fits this skill's existing scope, citing the relevant instruction or section. Using a skill in the run does not establish scope fit." },
    evidence: EVIDENCE,
  }, ["name", "edits", "summary", "rationale", "evidence"])),
  tool("propose_new_skill", "Requires an eligible review_skill_feedback result with skill_scope=new and reusable feedback for this exact name and evidence. Propose one focused new Outpost workspace skill when no existing skill owns a narrow durable procedure. proposed_content is the complete SKILL.md with frontmatter name and description.", object({
    proposed_skill: object({
      name: { ...string, minLength: 1, maxLength: 64 },
      title: { ...string, minLength: 1, maxLength: 120 },
      description: { ...string, minLength: 1, maxLength: 1000 },
    }, ["name", "title", "description"]),
    summary: { ...string, minLength: 1, maxLength: 160 },
    rationale: { ...string, minLength: 1, maxLength: 2000 },
    proposed_content: { ...string, minLength: 1, maxLength: 100000 },
    evidence: EVIDENCE,
  }, ["proposed_skill", "summary", "rationale", "proposed_content", "evidence"])),
];

/**
 * The run agent's own standing instruction: skills change in the thread where
 * the lesson came up, through edit_skill, not in a later or separate thread.
 */
export const SKILL_SCOPE_INSTRUCTIONS = "Before proposing a skill edit, check the current skill's description, triggers, and instructions. Using a skill in a run does not mean it owns every lesson from that run. Keep the edit within its existing purpose and level of generality. Do not add project-, vendor-, or task-specific procedures to a general skill, or broaden its scope to make a lesson fit. Generalize only when the evidence supports a useful rule for that skill's other tasks. Otherwise use an existing narrower skill that actually owns the procedure, or skip the proposal. Do not create a new skill just to retain an out-of-scope detail. If scope fit is uncertain, make no proposal.";

export const SKILL_EDIT_INSTRUCTIONS = "Skill updates are optional, not a goal of the task. Do not review ordinary questions, thanks, or task adjustments merely because a skill was used. When feedback may teach a lasting procedure, read the target skill and call review_skill_feedback before drafting any edit. Classify the original feedback as task, project, reusable, or unclear, and the skill as general or specific. Lasting project feedback is not a general lesson, even when it says always or never. Removing a project name does not make it general. Project feedback may fit an existing specific skill that owns that project or procedure. If nothing fits, record no_update with review_skill_feedback and continue the user's work; that decision stops the fallback reviewer. Only an eligible result permits edit_skill mode=propose in this same turn, with the same evidence and small exact-text edits. Say briefly what you proposed, never that it was saved. When the user explicitly asks to change a skill, use edit_skill mode=apply without an inferred-feedback review and confirm only after it succeeds. Bundled and external skills are read-only. " + SKILL_SCOPE_INSTRUCTIONS;

const EXPLICIT_LEARNING_SIGNAL = /\b(?:remember this|remember that|from now on|going forward|in (?:the )?future|for future|every time|each time|any time|whenever|always\b|never\s+(?!mind\b)|learn from this|save this (?:as|to)|update (?:the |our |this |that )?(?:sop|procedure|skill)|add (?:this|that) to (?:the |our |this |that )?(?:sop|procedure|skill))\b/i;
const CORRECTION_SIGNAL = /(?:^|[.!?]\s+)(?:no[,.:\s]|actually[,.:\s]|instead[,.:\s]|don['’]t\s|do not\s|never\s|always\s|you should have\s|that(?:'s| is) (?:wrong|incorrect))/i;
const TRANSCRIPT_MESSAGES = 20;
const TRANSCRIPT_MESSAGE_CHARS = 4_000;

/**
 * Whether a finished run deserves a learning review. Explicit lasting
 * instructions qualify for scope assessment, and corrections qualify after an
 * agent reply. Skill use alone is not feedback and must never trigger review.
 */
export function shouldReviewWorkspaceLearning({ prompt = "", messages = [], routine = false, internalRelay = false, handoff = false } = {}) {
  if (routine || internalRelay || handoff) return false;
  const current = String(prompt || "").trim();
  if (!current || /^never mind\b/i.test(current)) return false;
  if (EXPLICIT_LEARNING_SIGNAL.test(current)) return true;
  const hasPriorTeammateReply = (Array.isArray(messages) ? messages : []).some((message) => message?.author === "bot" && String(message.text || "").trim());
  if (!hasPriorTeammateReply) return false;
  return CORRECTION_SIGNAL.test(current);
}

export function learningAcknowledgementInstruction(request = {}) {
  if (!shouldReviewWorkspaceLearning({
    prompt: request.prompt,
    messages: request.messages,
    routine: Boolean(request.routine),
    internalRelay: Boolean(request.internalRelay),
    handoff: Boolean(request.handoff || request.groupChatId),
  })) return "";

  return "Feedback is not automatically a skill lesson. Before drafting an inferred update, read the skill and call review_skill_feedback to decide scope. Task-only, project-to-general, and unclear feedback need no update. Record no_update when nothing fits so the fallback does not try again. Explicit requests to change a named skill still use edit_skill mode=apply directly. " + SKILL_SCOPE_INSTRUCTIONS;
}

function transcript(messages = []) {
  return (Array.isArray(messages) ? messages : [])
    .filter((message) => ["user", "bot"].includes(message?.author) && String(message.text || "").trim())
    .slice(-TRANSCRIPT_MESSAGES)
    .map((message) => {
      const body = String(message.text);
      const clipped = body.length > TRANSCRIPT_MESSAGE_CHARS ? `${body.slice(0, TRANSCRIPT_MESSAGE_CHARS)} […]` : body;
      return `${message.author === "user" ? "User" : "Teammate"}: ${clipped}`;
    })
    .join("\n");
}

export function learningReviewPrompt({ prompt = "", messages = [], finalResponse = "", botName = "Teammate", usedSkills = [] } = {}) {
  const context = transcript(messages);
  const used = (Array.isArray(usedSkills) ? usedSkills : []).filter(Boolean);

  return [
    `Decide whether the current feedback to ${botName} warrants any skill change. No update is a normal successful result.`,
    "This is a checker pass after the run; the teammate that did the work did not change any skill.",
    used.length
      ? `Skills this run used: ${used.join(", ")}. These are candidates to inspect, not automatic destinations for the lesson. Read the current skill before deciding whether to edit it.`
      : "This run did not use a skill. Call list_skills to find one that owns the lesson.",
    "Propose at most one change, and only when the conversation shows a reusable correction, an explicit lasting preference, or a verified outcome that supports a reusable lesson within the skill's scope. A successful task or passing tests alone do not justify a skill update. Do not propose one-off task details, guesses, personal facts, secrets, or something the skill already says.",
    SKILL_SCOPE_INSTRUCTIONS,
    "Before drafting an edit, call review_skill_feedback with the original feedback's scope, the skill's scope, an exact existing instruction, and why the lesson applies to its other tasks. Use evidence from the current user request, not just earlier turns. Project-specific feedback cannot update a general skill; always and never do not establish generality. Removing project names does not justify a broader rule. Record no_update when the feedback is task-only, unclear, already covered, or has no appropriate owner, then stop. Only an eligible result permits a proposal for that exact target with the same evidence. For an independently reusable new procedure use skill_scope=new, not as a way to retain project details.",
    "In the rationale, identify the existing instruction or section the lesson improves and explain why it fits the skill's other tasks. For example, a scraper coverage checklist does not belong in a general performance-optimization skill. A supported rule to verify equivalent behavior before claiming a performance gain may fit, without scraper fixtures, vendor names, or project commands.",
    "Use propose_skill_edit with small edits whose old_text is copied exactly from the current skill; keep frontmatter and unrelated instructions intact. A pending proposal for the same skill is an editable draft: your edits stack onto it, and a later correction overrides conflicting earlier wording. Only when no skill owns a narrow durable procedure, propose one focused new Outpost workspace skill with propose_new_skill, whose proposed_content is the complete SKILL.md. Never create broad catch-all skills.",
    "Evidence excerpts must quote the conversation below exactly. If the evidence is insufficient, finish without proposing.",
    context ? `Conversation:\n${context}` : "",
    `Current request:\n${prompt}`,
    finalResponse ? `Completed response:\n${finalResponse}` : "",
  ].filter(Boolean).join("\n\n");
}

export function createLearningReviewRuntime({
  registry,
  providerId = "",
  skillEditor,
  skillCatalog = [],
  usedSkills = [],
  source,
  onProposal = () => {},
} = {}) {
  if (!skillEditor) throw new Error("A skill editor is required.");
  const used = new Set(Array.isArray(usedSkills) ? usedSkills : []);
  const catalog = (Array.isArray(skillCatalog) ? skillCatalog : []).filter((entry) => entry?.name);
  const readSkills = new Set();
  const feedbackReview = createSkillFeedbackReview({
    prompt: source?.prompt || "",
    conversationText: source?.evidenceText || "",
    readSkill: (name) => {
      if (!readSkills.has(name)) throw new Error("Call read_skill for this skill first, then check whether the lesson fits its existing scope.");
      return skillEditor.read(entryFor(name));
    },
  });
  let proposed = false;

  function entryFor(name) {
    const wanted = String(name || "").trim();
    const entry = catalog.find((item) => item.name === wanted);
    if (!entry) throw new Error(`No skill named “${wanted}”. Call list_skills first.`);
    return entry;
  }

  function evidenceFrom(args) {
    return normalizeSkillEvidence(args.evidence, source?.evidenceText || "", { defaultSource: "user" });
  }

  function publish(proposal) {
    proposed = true;
    onProposal(proposal);
    return { text: JSON.stringify({ status: "pending_user_review", proposal: { id: proposal.id, skill: proposal.skill?.name, summary: proposal.summary } }, null, 2) };
  }

  function assertFirstProposal() {
    if (proposed) throw new Error("Propose at most one change per run.");
  }

  return {
    tools: LEARNING_REVIEW_TOOLS,
    async executeTool(name, args = {}) {
      if (name === "review_skill_feedback") {
        return { text: JSON.stringify(await feedbackReview.review(args), null, 2) };
      }
      if (name === "list_skills") {
        const listed = [];
        for (const entry of catalog) {
          const target = await skillEditor.target(entry);
          if (!target.kind) continue;
          listed.push({ name: entry.name, kind: target.kind, description: entry.description || "", used_in_this_run: used.has(entry.name) });
        }
        listed.sort((a, b) => Number(b.used_in_this_run) - Number(a.used_in_this_run));
        return { text: JSON.stringify({ skills: listed }, null, 2) };
      }
      if (name === "read_skill") {
        const entry = entryFor(args.name);
        const current = await skillEditor.read(entry);
        readSkills.add(entry.name);
        return { text: JSON.stringify({ name: current.name, kind: current.kind, revision: current.revision || null, content: current.content }, null, 2) };
      }
      if (name === "list_pending_skill_proposals") {
        if (!providerId || !registry?.listLearningProposals) return { text: JSON.stringify({ proposals: [] }) };
        const { proposals = [] } = await registry.listLearningProposals({ providerId, status: "pending" });
        return {
          text: JSON.stringify({
            proposals: proposals.map((proposal) => ({
              id: proposal.id,
              skill: proposal.skill?.name || proposal.skill?.title || null,
              summary: proposal.summary,
              proposed_content: proposal.proposed_content,
            })),
          }, null, 2),
        };
      }
      if (name === "propose_skill_edit") {
        assertFirstProposal();
        const entry = entryFor(args.name);
        if (!readSkills.has(entry.name)) throw new Error("Call read_skill for this skill first, then check whether the lesson fits its existing scope. A catalog entry or pending draft is not enough.");
        const evidence = evidenceFrom(args);
        await feedbackReview.assertProposal(entry.name, evidence);
        const proposal = await skillEditor.propose({
          entry,
          edits: normalizeSkillEdits(args.edits),
          summary: args.summary,
          rationale: args.rationale,
          evidence,
          source,
        });
        return publish(proposal);
      }
      if (name === "propose_new_skill") {
        assertFirstProposal();
        if (!providerId || !registry?.createLearningProposal) throw new Error("New skills need a connected Outpost workspace.");
        const evidence = evidenceFrom(args);
        await feedbackReview.assertProposal(args.proposed_skill?.name, evidence, { creation: true });
        const result = await registry.createLearningProposal({
          providerId,
          attributes: {
            proposal_type: "creation",
            proposed_skill: args.proposed_skill,
            source_run_id: source.runId,
            source_teammate_id: source.botId || null,
            source_teammate_name: source.botName || null,
            summary: args.summary,
            rationale: args.rationale,
            proposed_content: args.proposed_content,
            evidence,
          },
        });
        return publish(result.proposal);
      }
      throw new Error(`Learning review tool “${name}” is unavailable.`);
    },
  };
}

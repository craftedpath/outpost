import { normalizeSkillEvidence } from "./skill-edit-rules.mjs";
import { EFFECT } from "../../src/toolPolicyTable.js";

const string = { type: "string" };
const object = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });

/** Shared by the working agent and the fallback reviewer. This records a decision, not a skill edit. */
export const SKILL_FEEDBACK_TOOL = {
  type: "function",
  name: "review_skill_feedback",
  policy: { effect: EFFECT.WorkspaceRead },
  description: "Before drafting an inferred skill change, classify the feedback and its fit to the skill's existing scope. Read the target skill first. Project feedback cannot update a general skill. A no_update result is final for this run and stops fallback review. Do not call for ordinary questions or thanks. Explicit user-requested edits use edit_skill mode=apply without this review.",
  parameters: object({
    feedback_scope: { type: "string", enum: ["task", "project", "reusable", "unclear"], description: "Scope of the original feedback, not a generalized rewrite of it. Always or never does not make project feedback reusable across projects." },
    name: { ...string, maxLength: 120, description: "Exact target skill name. Omit when no skill fits." },
    skill_scope: { type: "string", enum: ["general", "specific", "new", "none"], description: "Infer from the current description and instructions, not the skill name. new is only for an independently reusable new procedure, never to retain project details." },
    fits_skill: { type: "boolean", description: "Whether this feedback belongs in the target's existing purpose and scope. False when already covered or unsupported." },
    section: { ...string, maxLength: 2000, description: "Exact existing instruction the lesson improves. Required for an eligible existing skill." },
    applicability: { ...string, maxLength: 2000, description: "Why the lesson applies to the skill's other tasks. For a specific skill explain why it owns this project or procedure. Removing project names is not evidence of generality." },
    reason: { ...string, minLength: 1, maxLength: 2000 },
    evidence: {
      type: "array", minItems: 1, maxItems: 8,
      items: object({
        type: { type: "string", enum: ["correction", "preference", "outcome"] },
        excerpt: { ...string, minLength: 1, maxLength: 1000, description: "Exact conversation quote. At least one quote must come from the current user request." },
      }, ["type", "excerpt"]),
    },
  }, ["feedback_scope", "skill_scope", "fits_skill", "reason", "evidence"]),
};

const text = (value) => typeof value === "string" ? value.trim() : "";
const comparable = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();

/** Models judge meaning; the runtime enforces the recorded scope, evidence, target and current revision. */
export function createSkillFeedbackReview({ prompt = "", conversationText = "", readSkill, onDecision = () => {} } = {}) {
  let decision = null;
  let reviewedContent = "";

  return {
    async review(args = {}) {
      if (decision?.status === "no_update") throw new Error("No skill update is needed for this run. Do not reconsider it.");
      const feedbackScope = text(args.feedback_scope);
      const skillScope = text(args.skill_scope);
      if (!["task", "project", "reusable", "unclear"].includes(feedbackScope)) throw new Error("Classify feedback_scope as task, project, reusable, or unclear.");
      if (!["general", "specific", "new", "none"].includes(skillScope)) throw new Error("Classify skill_scope as general, specific, new, or none.");
      if (typeof args.fits_skill !== "boolean") throw new Error("State whether the feedback fits the skill.");
      const reason = text(args.reason);
      if (!reason) throw new Error("Explain the scope decision.");
      const evidence = normalizeSkillEvidence(args.evidence, [prompt, conversationText].join("\n"));
      if (!evidence.some((item) => comparable(prompt).includes(comparable(item.excerpt)))) {
        throw new Error("Support the decision with a quote from the current user request, not just earlier turns.");
      }
      const name = text(args.name);
      const section = text(args.section);
      const applicability = text(args.applicability);
      const eligible = args.fits_skill && Boolean(name)
        && (feedbackScope === "reusable" || (feedbackScope === "project" && skillScope === "specific"))
        && skillScope !== "none"
        && (skillScope !== "new" || feedbackScope === "reusable");
      let content = "";
      if (eligible) {
        if (!applicability) throw new Error("Explain why this feedback applies to the skill's other tasks.");
        if (skillScope !== "new") {
          content = String((await readSkill(name)).content || "");
          if (!section || !content.includes(section)) throw new Error("Quote an existing instruction from the current skill in section. Read the skill before deciding scope.");
        }
      }
      if (decision?.status === "no_update") throw new Error("No skill update is needed for this run. Do not reconsider it.");
      decision = {
        status: eligible ? "eligible" : "no_update",
        name: name || null,
        feedback_scope: feedbackScope,
        skill_scope: skillScope,
        reason,
        section,
        applicability,
        evidence,
      };
      reviewedContent = content;
      onDecision(decision);
      return decision;
    },
    async assertProposal(name, evidence, { creation = false } = {}) {
      if (decision?.status !== "eligible" || decision.name !== name || (decision.skill_scope === "new") !== creation) {
        throw new Error("Call review_skill_feedback first. Only feedback eligible for this exact skill may become a proposal; no_update is final for this run.");
      }
      const reviewedDecision = decision;
      const normalized = normalizeSkillEvidence(evidence, [prompt, conversationText].join("\n"));
      const reviewedQuotes = new Set(decision.evidence.map((item) => comparable(item.excerpt)));
      const proposalQuotes = new Set(normalized.map((item) => comparable(item.excerpt)));
      if (proposalQuotes.size !== reviewedQuotes.size || [...proposalQuotes].some((quote) => !reviewedQuotes.has(quote))) {
        throw new Error("Use the same evidence that passed review_skill_feedback. Review different feedback before proposing it.");
      }
      if (!creation && String((await readSkill(name)).content || "") !== reviewedContent) {
        throw new Error("The skill changed after scope review. Read it and review_skill_feedback again.");
      }
      if (decision !== reviewedDecision) throw new Error("The scope decision changed before the proposal. Review the current decision first.");
      return decision;
    },
  };
}

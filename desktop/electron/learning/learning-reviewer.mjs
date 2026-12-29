import { createLearningReviewRuntime, learningReviewPrompt, shouldReviewWorkspaceLearning } from "./workspace-learning.mjs";

/**
 * The post-run learning check. It is a fallback: the agent doing the work is
 * told to propose skill changes in its own turn, so when that run already
 * saved or proposed one, this review does not run.
 */
export async function reviewCompletedRun({
  request,
  finalResponse,
  aiRuntime,
  registry,
  skillEditor,
  usedSkills = [],
  editedSkill = false,
  learningHandled = false,
  workingDirectory,
  onProposal,
  runAgent,
} = {}) {
  if (editedSkill || learningHandled) return { reviewed: false, reason: "handled-in-run" };
  if (!shouldReviewWorkspaceLearning({
    prompt: request?.prompt,
    messages: request?.messages,
    routine: Boolean(request?.routine),
    internalRelay: Boolean(request?.internalRelay),
    handoff: Boolean(request?.handoff || request?.groupChatId),
    usedSkills,
  })) return { reviewed: false, reason: "no-signal" };
  if (!skillEditor) return { reviewed: false, reason: "no-editor" };
  if (typeof runAgent !== "function") return { reviewed: false, reason: "no-runtime" };

  const runtime = createLearningReviewRuntime({
    registry,
    providerId: request.workspaceProviderId || "",
    skillEditor,
    skillCatalog: request.skillCatalog || [],
    usedSkills,
    source: {
      prompt: request.prompt,
      runId: request.runId,
      botId: request.conversationId || request.botId,
      botName: request.botName,
      evidenceText: [
        request.prompt,
        finalResponse,
        ...(request.messages || []).map((message) => message?.text || ""),
      ].join("\n"),
    },
    onProposal,
  });
  const prompt = learningReviewPrompt({
    prompt: request.prompt,
    messages: request.messages,
    finalResponse,
    botName: request.botName,
    usedSkills,
  });
  const instructions = "You are Outpost's quiet learning reviewer. No update is the default. Classify feedback scope with review_skill_feedback before drafting any change. Never turn a project decision into a general rule. Skills change only through explicit, evidence-backed proposals the user approves. Do not narrate the review to the user.";

  await runAgent({
    request: {
      prompt,
      providerId: aiRuntime.providerId,
      model: aiRuntime.model || request.model,
      permissionMode: "full",
    },
    workingDirectory,
    workspaceRuntime: runtime,
    systemPrompt: instructions,
    includeBuiltins: false,
    persistSession: false,
  });

  return { reviewed: true };
}

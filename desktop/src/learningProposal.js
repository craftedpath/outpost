import { parkedThreadForRun, updateRunThread } from "./runThreads.js";

export function findPendingLearningProposal(messages = []) {
  return (messages || []).find((message) => (
    message?.author === "learning-proposal" && message.proposal?.status === "pending"
  )) || null;
}

export function learningProposalOutcomeText(proposal = {}) {
  if (proposal.status === "approved") return "Skill updated";
  if (proposal.status === "rejected") return "Skill update skipped";
  if (proposal.status === "stale") return "Skill update needs review";
  return "Skill update";
}

export function learningProposalMessage(proposal) {
  return {
    id: `learning-proposal-${proposal.id}`,
    author: "learning-proposal",
    proposal,
    text: "Skill update",
    time: "Now",
    createdAt: proposal.created_at || undefined,
  };
}

function threadHasRun(thread, runId) {
  if (!runId || !thread) return false;
  if (thread.runId === runId || thread.activityRunId === runId) return true;
  const streamId = `stream-${runId}`;
  return (thread.messages || []).some((message) => message?.runId === runId || message?.id === streamId);
}

function threadHasMessage(thread, messageId) {
  return (thread?.messages || []).some((message) => message?.id === messageId);
}

function conversationHasMessage(conversation, messageId) {
  return threadHasMessage(conversation, messageId) || (conversation?.previousChats || []).some((thread) => threadHasMessage(thread, messageId));
}

/** The conversation whose live or parked thread ran `runId`. */
export function conversationWithRun(conversations = [], runId = "") {
  if (!runId) return null;
  return conversations.find((conversation) => (
    threadHasRun(conversation, runId) || (conversation.previousChats || []).some((thread) => threadHasRun(thread, runId))
  )) || null;
}

function mapThreadMessages(conversation, mapMessages) {
  const messages = mapMessages(conversation.messages || []);
  const previousChats = Array.isArray(conversation.previousChats)
    ? conversation.previousChats.map((thread) => {
      const next = mapMessages(thread.messages || []);
      return next === thread.messages ? thread : { ...thread, messages: next };
    })
    : conversation.previousChats;
  if (messages === conversation.messages && previousChats === conversation.previousChats) return conversation;
  return { ...conversation, messages, ...(previousChats ? { previousChats } : {}) };
}

/** Replaces the stored proposal wherever its message sits, live or parked. */
export function updateLearningProposal(conversations = [], proposal = {}) {
  if (!proposal?.id) return conversations;
  const messageId = `learning-proposal-${proposal.id}`;
  return conversations.map((conversation) => mapThreadMessages(conversation, (messages) => (
    messages.some((message) => message?.id === messageId)
      ? messages.map((message) => (message?.id === messageId ? { ...message, proposal } : message))
      : messages
  )));
}

function withoutMessage(conversation, messageId) {
  return mapThreadMessages(conversation, (messages) => (
    messages.some((message) => message?.id === messageId) ? messages.filter((message) => message?.id !== messageId) : messages
  ));
}

/**
 * Places each skill proposal in the thread whose run produced it, so the user
 * reviews the change next to the conversation that prompted it, even when that
 * thread is parked. A proposal refined by a later run moves to that run's
 * thread. Proposals with no matching run (loaded at startup for an older chat)
 * fall back to the source conversation, then to any conversation `fallback` accepts.
 */
export function appendLearningProposals(conversations = [], proposals = [], { fallback = () => true } = {}) {
  return proposals.reduce((current, proposal) => {
    if (!proposal?.id) return current;
    const messageId = `learning-proposal-${proposal.id}`;
    const runId = proposal.source?.run_id || "";
    const owner = conversationWithRun(current, runId);
    const exists = current.some((conversation) => conversationHasMessage(conversation, messageId));

    if (owner) {
      const ownerThread = parkedThreadForRun(owner, runId) || owner;
      if (exists && threadHasMessage(ownerThread, messageId)) return updateLearningProposal(current, proposal);
      const cleared = exists ? current.map((conversation) => withoutMessage(conversation, messageId)) : current;
      return cleared.map((conversation) => (conversation.id === owner.id
        ? updateRunThread(conversation, runId, (thread) => ({ ...thread, messages: [...(thread.messages || []), learningProposalMessage(proposal)] }))
        : conversation));
    }

    if (exists) return updateLearningProposal(current, proposal);
    const sourceId = proposal.source?.teammate_id;
    const target = current.find((conversation) => conversation.id === sourceId && fallback(conversation))
      || current.find((conversation) => fallback(conversation));
    if (!target) return current;
    return current.map((conversation) => (conversation.id === target.id
      ? { ...conversation, messages: [...(conversation.messages || []), learningProposalMessage(proposal)] }
      : conversation));
  }, conversations);
}

export function appendSkillSaveMessage(bot, event) {
  if (!["workspace.skill.created", "workspace.skill.updated"].includes(event?.type) || !event.name) return bot;
  const skill = event.skills?.[0];
  const updated = event.type === "workspace.skill.updated" || event.replaced === true;
  const id = `skill-save-${event.runId || ""}-${skill?.id || event.name}-${skill?.file?.revision || (updated ? "updated" : "created")}`;
  if ((bot.messages || []).some((message) => message.id === id)) return bot;
  return {
    ...bot,
    messages: [...(bot.messages || []), {
      id,
      author: "skill-save",
      runId: event.runId,
      skillName: event.name,
      updated,
      revision: skill?.file?.revision || null,
      changes: typeof event.changes?.original_content === "string" && typeof event.changes?.proposed_content === "string"
        ? { original_content: event.changes.original_content, proposed_content: event.changes.proposed_content }
        : null,
      createdAt: new Date().toISOString(),
    }],
  };
}

import { chatQuotePrompt } from "./chatQuotes.js";
import { workspaceBindingInstruction } from "../electron/workspace-providers/contract.mjs";
import { isRunningStatus } from "./chatArchive.js";
import { findPendingChoice } from "./choicePrompt.js";
import { attachmentImages, attachmentPromptBlock } from "./composerAttachments.js";
import { editQueuedMessageText, expandComposerMentionText } from "./composerEntities.js";
import { isGroupConversation } from "./groupChatUtils.js";
import { findPendingMcpInstall } from "./mcpInstall.js";
import { findPendingSecretRequest } from "./secretRequest.js";

/**
 * The run prompt for a user message: the mention-expanded text followed by the
 * context blocks the composer adds. Edits rebuild it from the stored message.
 */
export function userMessagePrompt({ text = "", mentions = [], capabilities = [], workspaceBinding = null, attachments = [], quotes = [], invocations = [], planMode = false } = {}) {
  const contextBlocks = [
    workspaceBindingInstruction(workspaceBinding),
    attachments.length ? attachmentPromptBlock(attachments) : "",
    chatQuotePrompt(quotes),
    invocations.length ? `Requested capabilities and context:\n${invocations.map((item) => `- ${item.prompt}`).join("\n")}` : "",
    capabilities.length ? capabilities.map((capability) => capability.type === "skill"
      ? `Use the explicitly selected "${capability.name}" skill for this request.`
      : capability.type === "mcp"
        ? `Use the explicitly selected "${capability.name}" MCP server for this request.`
        : `Use the explicitly selected "${capability.name}" plugin for this request${capability.skillNames?.length ? ` through its available skills: ${capability.skillNames.join(", ")}` : ""}.`).join("\n") : "",
    planMode ? "Plan mode is enabled. Briefly plan the work before taking action, then execute the plan." : "",
  ].filter(Boolean);
  const spoken = expandComposerMentionText(text, mentions);
  return contextBlocks.length ? `${spoken}\n\n${contextBlocks.join("\n\n")}` : spoken;
}

/** The latest user message in a one-on-one chat with no decision waiting, which is the only one Edit rewrites. */
export function lastEditableUserMessageId(conversation) {
  if (!conversation || isGroupConversation(conversation)) return null;
  const messages = conversation.messages || [];
  if (findPendingChoice(messages) || findPendingMcpInstall(messages) || findPendingSecretRequest(messages)) return null;
  const message = messages.findLast((entry) => entry?.author === "user");
  return message?.id && String(message.text || "").trim() && !message.steerPending ? message.id : null;
}

/** The message Edit can rewrite right now. A working chat has to stop first. */
export function editableUserMessageId(conversation) {
  return conversation && !isRunningStatus(conversation.status) ? lastEditableUserMessageId(conversation) : null;
}

/**
 * Each edit keeps the path it replaced: the edited message, every message after
 * it, and the session that path ran in. The live path's slot in `list` is null.
 */
function pathSnapshot(conversation, index) {
  const [head, ...rest] = conversation.messages.slice(index);
  const { editVersions: _versions, ...message } = head;
  return {
    messages: [message, ...rest],
    threadId: conversation.threadId || null,
    activityRunId: conversation.activityRunId || null,
    activities: conversation.activities || [],
  };
}

export function messageVersions(message) {
  const versions = message?.editVersions;
  if (!Array.isArray(versions?.list) || versions.list.length < 2) return null;
  return { count: versions.list.length, index: versions.active };
}

/**
 * Shows another version of an edited message, like the arrows under an edited
 * prompt in ChatGPT or Claude. The current path is saved into the version list
 * and the chosen one comes back with its own replies and session.
 */
export function switchMessageVersion(conversation, messageId, target) {
  if (!conversation || isRunningStatus(conversation.status)) return conversation;
  const index = (conversation.messages || []).findIndex((message) => message.id === messageId);
  const versions = conversation.messages[index]?.editVersions;
  const chosen = versions?.list?.[target];
  if (!chosen || target === versions.active) return conversation;
  const list = versions.list.with(versions.active, pathSnapshot(conversation, index)).with(target, null);
  const [head, ...rest] = chosen.messages;
  return {
    ...conversation,
    messages: [...conversation.messages.slice(0, index), { ...head, editVersions: { list, active: target } }, ...rest],
    threadId: chosen.threadId || null,
    activityRunId: chosen.activityRunId || null,
    activities: chosen.activities || [],
  };
}

/** File checkpoints of the runs an edit of this message replaces, oldest first. */
export function replacedFileCheckpoints(conversation, messageId) {
  const messages = conversation?.messages || [];
  const index = messages.findIndex((message) => message.id === messageId);
  if (index < 0) return [];
  return messages.slice(index + 1).map((message) => message.work?.fileCheckpoint).filter(Boolean);
}

/**
 * Cuts the chat back to just before the edited message and builds the message to
 * send in its place. The replaced path is kept as a version. The run starts a
 * new session: forked from the reply right before the edit when that run
 * completed with a checkpoint, otherwise seeded from the visible transcript.
 * The original session file is never rewritten. Returns null when the message
 * cannot be edited or the new text is empty.
 */
export function rewindForEdit(conversation, messageId, nextText, { id, planMode = false } = {}) {
  const text = String(nextText ?? "").trim();
  if (!id || !text || messageId !== editableUserMessageId(conversation)) return null;
  const messages = conversation.messages;
  const index = messages.findIndex((message) => message.id === messageId);
  const original = messages[index];
  const attachments = original.attachments || [];
  const base = {
    id,
    text: original.text,
    time: "Now",
    mentions: original.mentions || [],
    capabilities: original.capabilities || [],
    workspaceBinding: original.workspaceBinding || null,
    attachments,
    ...(original.quotes?.length ? { quotes: original.quotes } : {}),
    images: original.images?.length ? original.images : attachmentImages(attachments),
  };
  const previous = original.editVersions?.list?.length ? original.editVersions : { list: [null], active: 0 };
  const list = [...previous.list.with(previous.active, pathSnapshot(conversation, index)), null];
  const kept = messages.slice(0, index);
  const previousRun = kept.findLast((message) => message.work);
  return {
    conversation: { ...conversation, messages: kept, threadId: null },
    message: {
      ...editQueuedMessageText({ ...base, prompt: userMessagePrompt({ ...base, planMode }) }, text),
      editVersions: { list, active: list.length - 1 },
      rewind: { checkpoint: previousRun?.work?.sessionCheckpoint || null },
    },
  };
}

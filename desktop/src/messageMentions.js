import { isWorkConversation } from "./codebases.js";
import { explicitGroupReplyMentions } from "./groupChatUtils.js";

function storedMentions(message = {}) {
  return [...(message.inlineMentions || [])]
    .filter((mention) => Number.isInteger(mention.start) && Number.isInteger(mention.end) && mention.end > mention.start)
    .sort((left, right) => left.start - right.start);
}

function workConversationMentions(mentions = [], bots = []) {
  return mentions.filter((mention) => {
    const bot = bots.find((candidate) => candidate.id === mention.id);
    return !bot || isWorkConversation(bot);
  });
}

/**
 * User composer chips and group-workroom @replies stay as badges.
 * Direct Work/Code replies stay prose: never infer a teammate, codebase, or plugin chip from the text.
 */
export function resolveInlineMentions(message = {}, bots = []) {
  const stored = storedMentions(message);
  if (message.author === "user" || message.detectMentions === false) return stored;
  const workMentions = workConversationMentions(stored, bots);
  if (workMentions.length) return workMentions;
  if (message.detectMentions === "explicit") {
    return explicitGroupReplyMentions(
      message.text,
      message.botId,
      bots.filter(isWorkConversation),
    );
  }
  return [];
}

/**
 * Mention rendering only reads a bot's identity, name, and conversation kind.
 * Streaming updates replace the `bots` array on every token, so memoized
 * messages compare those fields instead of array identity.
 */
export function sameMentionBots(previous = [], next = []) {
  if (previous === next) return true;
  if (!Array.isArray(previous) || !Array.isArray(next) || previous.length !== next.length) return false;
  return previous.every((bot, index) => {
    const other = next[index];
    return bot === other || (
      bot?.id === other?.id
      && bot?.name === other?.name
      && bot?.kind === other?.kind
      && bot?.workspace === other?.workspace
      && Array.isArray(bot?.participantIds) === Array.isArray(other?.participantIds)
    );
  });
}

export function composerChipEntities(message = {}) {
  if (message.author !== "user") return { mentions: [], capabilities: [] };
  return {
    mentions: message.mentions || [],
    capabilities: message.capabilities || [],
  };
}

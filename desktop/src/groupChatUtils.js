import { expandComposerMentionText } from "./composerEntities.js";

export function isGroupConversation(conversation) {
  return conversation?.kind === "group" && Array.isArray(conversation.participantIds);
}

export function groupKey(participantIds = []) {
  return [...new Set(participantIds)].sort().join(":");
}

export function groupName(participants = []) {
  const names = participants.map((participant) => participant.name).filter(Boolean);
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

export function findTeamWorkroom(conversations, participantIds) {
  const key = groupKey(participantIds);
  return conversations.find((conversation) => isGroupConversation(conversation) && groupKey(conversation.participantIds) === key) || null;
}

export function createTeamWorkroom(participants, id, name = "Team workroom") {
  const requestedName = String(name || "").trim();
  return {
    id,
    kind: "group",
    workroom: true,
    project: false,
    participantIds: participants.map((participant) => participant.id),
    name: requestedName || groupName(participants),
    nameSource: requestedName ? "custom" : "participants",
    title: "Team workroom",
    role: "A private coordination room for multiple teammates.",
    color: participants[0]?.color || "#f4c7a8",
    shape: participants[0]?.shape || "round",
    status: "idle",
    threadFinished: false,
    lastReadMessageId: null,
    holdUnread: false,
    notifications: false,
    workspace: "",
    threadId: null,
    messages: [],
    messageQueue: [],
    queuePaused: false,
    activities: [],
    activityRunId: null,
    previousChats: [],
    chatArchives: [],
    chatTitle: "",
    chatTitleSource: "",
    routines: [],
    pendingGroupTaskIds: [],
    groupTurn: null,
  };
}

export function groupParticipants(group, conversations) {
  if (!isGroupConversation(group)) return [];
  return group.participantIds.map((id) => conversations.find((conversation) => conversation.id === id)).filter(Boolean);
}

export function orderedGroupParticipants(group, conversations, mentions = []) {
  const participants = groupParticipants(group, conversations);
  const participantIds = new Set(participants.map((participant) => participant.id));
  const mentionedIds = mentions
    .map((mention) => mention?.id)
    .filter((id, index, ids) => participantIds.has(id) && ids.indexOf(id) === index);
  const priority = new Map(mentionedIds.map((id, index) => [id, index]));
  return [...participants].sort((left, right) => {
    const leftPriority = priority.has(left.id) ? priority.get(left.id) : mentionedIds.length + participants.indexOf(left);
    const rightPriority = priority.has(right.id) ? priority.get(right.id) : mentionedIds.length + participants.indexOf(right);
    return leftPriority - rightPriority;
  });
}

function transcriptLine(message) {
  const text = String(message?.text || "").trim();
  if (message?.author === "error") return "";
  if (message.author === "user") {
    const spoken = expandComposerMentionText(text, message.mentions).trim();
    return spoken ? `User: ${spoken}` : "";
  }
  if (!text) return "";
  return `${message.botName || "Teammate"}: ${text}`;
}

export function groupReplyAsksTeammate(text, speakerId, participants = []) {
  const mention = findGroupReplyMentions(text, speakerId, participants)[0];
  if (!mention) return null;
  const asked = /[?？]/.test(text) || /\b(?:can you|could you|would you|please|need from you|what would you|what do you need)\b/i.test(text);
  return asked ? mention : null;
}

export function advanceGroupTurn({
  remainingParticipantIds = [],
  lastText = "",
  speakerId,
  participants = [],
  followUpsUsed = 0,
  followUpLimit = 1,
} = {}) {
  const asked = groupReplyAsksTeammate(lastText, speakerId, participants);
  let remaining = remainingParticipantIds.filter((id) => id && id !== speakerId);
  if (asked && remaining.includes(asked.id)) {
    remaining = [asked.id, ...remaining.filter((id) => id !== asked.id)];
  }
  if (remaining.length) {
    const nextId = remaining[0];
    return {
      nextId,
      remainingIds: remaining.slice(1),
      followUpsUsed,
      phase: asked?.id === nextId ? "answer" : "open",
    };
  }
  if (asked && asked.id !== speakerId && followUpsUsed < followUpLimit) {
    return { nextId: asked.id, remainingIds: [], followUpsUsed: followUpsUsed + 1, phase: "close" };
  }
  return { nextId: null, remainingIds: [], followUpsUsed, phase: "done" };
}

function groupCoordination(phase, replies) {
  return phase === "close"
    ? "A teammate asked you a question. Answer it with a decision or the missing fact. Do not ask a new question or keep the round going."
    : phase === "answer"
      ? "A teammate just asked you something. Answer them directly, add only what they still need, and tag them with @Name. Do not start a new debate."
      : replies.length
        ? "Build on the useful parts of the earlier replies, add your own perspective or specialty, and tag at least one teammate whose reply you are building on using @Name. If they asked you a question, answer it first. Do not repeat what they already said."
        : "If the user asked you to involve another teammate, @them and do that now. If you need something from a teammate to proceed, ask them one concrete question. Otherwise answer the user from your own role. Do not speak for the others.";
}

export function buildGroupParticipantPrompt({ userPrompt, participants, participant, replies = [], conversationMessages = [], phase = "open" }) {
  const roster = participants.map((candidate) => candidate.name).filter(Boolean).join(", ");
  const transcript = conversationMessages.map(transcriptLine).filter(Boolean).slice(-12);
  const priorReplies = replies
    .filter((reply) => reply?.text)
    .map((reply) => `- ${reply.participantName || "Teammate"}: ${reply.text}`);
  const context = [
    transcript.length ? `Recent group conversation:\n${transcript.join("\n")}` : "",
    priorReplies.length ? `Teammate replies in this round:\n${priorReplies.join("\n")}` : "",
  ].filter(Boolean).join("\n\n");

  return [
    String(userPrompt || "").trim(),
    context,
    `You are ${participant.name}, working in a private Outpost team workroom with ${roster}.`,
    groupCoordination(phase, replies),
    "Take one concise workroom turn. Do not speak for the other teammates, invent their views, or continue the round after your reply. Do not use emoji.",
  ].filter(Boolean).join("\n\n");
}

function escapedPattern(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentionAliases(participant, participants = []) {
  const full = String(participant?.name || "").trim();
  if (!full) return [];
  const names = [full];
  const first = full.split(/\s+/)[0];
  if (first && first.length > 2) {
    const clashes = participants.filter((item) => String(item?.name || "").trim().split(/\s+/)[0].toLowerCase() === first.toLowerCase());
    if (clashes.length === 1) names.push(first);
  }
  return [...new Set(names)];
}

export function findGroupReplyMentions(text, speakerId, participants = []) {
  const matches = [];
  for (const participant of participants) {
    if (!participant?.name || participant.id === speakerId) continue;
    for (const name of mentionAliases(participant, participants)) {
      const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_])(@?${escapedPattern(name)})(?=$|[^\\p{L}\\p{N}_])`, "giu");
      let match;
      while ((match = pattern.exec(text))) {
        const start = match.index + match[1].length;
        matches.push({
          id: participant.id,
          name: participant.name,
          start,
          end: start + match[2].length,
        });
      }
    }
  }
  return matches
    .sort((left, right) => left.start - right.start || right.end - left.end)
    .reduce((accepted, mention) => {
      const previous = accepted.at(-1);
      if (!previous || mention.start >= previous.end) accepted.push(mention);
      return accepted;
    }, []);
}

export function explicitGroupReplyMentions(text, speakerId, participants = []) {
  const source = String(text || "");
  return findGroupReplyMentions(source, speakerId, participants).filter((mention) => source.slice(mention.start, mention.end).startsWith("@"));
}

export function ensureGroupReplyMention(text, speakerId, participants = [], priorReplies = []) {
  const normalizedText = String(text || "").trim();
  const inlineMentions = findGroupReplyMentions(normalizedText, speakerId, participants);
  if (!normalizedText || inlineMentions.length || !priorReplies.length) return { text: normalizedText, inlineMentions };

  const priorParticipantIds = [...priorReplies].reverse().map((reply) => reply?.participantId);
  const referencedTeammate = priorParticipantIds
    .map((id) => participants.find((participant) => participant.id === id && participant.id !== speakerId))
    .find(Boolean);
  if (!referencedTeammate) return { text: normalizedText, inlineMentions };

  const taggedText = `@${referencedTeammate.name} ${normalizedText}`;
  return {
    text: taggedText,
    inlineMentions: findGroupReplyMentions(taggedText, speakerId, participants),
  };
}

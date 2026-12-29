export function mentionTokenAtCaret(value, caret = value.length) {
  return composerTokenAtCaret(value, caret, "@");
}

export function skillTokenAtCaret(value, caret = value.length) {
  return composerTokenAtCaret(value, caret, "/");
}

export function composerTokenAtCaret(value, caret = value.length, trigger = "@") {
  const beforeCaret = value.slice(0, caret);
  const escapedTrigger = trigger.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = beforeCaret.match(new RegExp(`(?:^|\\s)${escapedTrigger}([^\\s${escapedTrigger}]*)$`));
  if (!match) return null;
  const atIndex = beforeCaret.lastIndexOf(trigger);
  return {
    start: atIndex,
    end: caret,
    query: match[1],
    trigger,
  };
}

export function replaceMentionToken(value, token) {
  return replaceMentionTokenInline(value, token).value;
}

export function replaceMentionTokenInline(value, token) {
  if (!token) return { value, offset: value.length };
  const before = value.slice(0, token.start);
  const after = value.slice(token.end);
  const separator = before && !/\s$/.test(before) ? " " : "";
  return {
    value: `${before}${separator}${after.replace(/^\s*/, "")}`,
    offset: before.length + separator.length,
  };
}

function capitalizeTask(value) {
  if (!value) return value;
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

function sentenceList(text) {
  return String(text || "").split(/(?<=[.!?…])\s+/).map((item) => item.trim()).filter(Boolean);
}

function isOwnerCoachingSentence(sentence) {
  const value = String(sentence || "").trim();
  if (!value) return false;
  return /^(?:if|and if|or if|when|should|otherwise|or else)\s+(?:he|she|they|it)\b/i.test(value)
    || /\b(?:he|she|they)\s+(?:fails?|failed|doesn't|does not|do not|won't|cannot|can't|refuses?)\b/i.test(value)
    || /\b(?:threaten|fire|punish|replace|yell at)\s+(?:him|her|them)\b/i.test(value);
}

export function expandMentionView(message = {}) {
  const mentions = [...(message.mentions || [])]
    .filter((item) => item?.name && Number.isInteger(item.offset))
    .sort((left, right) => right.offset - left.offset);
  let text = String(message.text || "");
  const nextMentions = [];
  mentions.forEach((mention) => {
    const offset = Math.max(0, Math.min(text.length, mention.offset));
    const before = text.slice(0, offset);
    const after = text.slice(offset);
    const token = `@${mention.name}`;
    const prefix = before && !/\s$/.test(before) ? " " : "";
    const suffix = after && !/^\s/.test(after) && !/^[,.;:!?…]/.test(after) ? " " : "";
    const start = offset + prefix.length;
    const inserted = prefix.length + token.length + suffix.length;
    text = `${before}${prefix}${token}${suffix}${after}`;
    nextMentions.forEach((item) => {
      if (item.offset >= start) {
        item.offset += inserted;
        item.start += inserted;
        item.end += inserted;
      }
    });
    nextMentions.push({
      ...mention,
      offset: start,
      start,
      end: start + token.length,
    });
  });
  return {
    text,
    mentions: nextMentions.sort((left, right) => left.offset - right.offset),
  };
}

function routingPrefix(value) {
  return /(?:^|\b)(?:please\s+)?(?:(?:can|could|would|will)\s+)?(?:you\s+)?(?:ask|tell|send|message|text|have|get|let)\s*$/i.test(value);
}

export function handoffMentions(message = {}) {
  const view = expandMentionView(message);
  const accepted = [];
  view.mentions.forEach((mention) => {
    const before = view.text.slice(0, mention.offset).trim();
    if (!before || routingPrefix(before)) {
      accepted.push(mention);
      return;
    }
    const previous = accepted.at(-1);
    if (!previous) return;
    const between = view.text.slice(previous.end, mention.offset).trim();
    if (/^(?:,|&|and)$/i.test(between)) accepted.push(mention);
  });
  return accepted;
}

export function classifyMentionIntent(text = "", mention = {}, message) {
  const view = expandMentionView(message || { text, mentions: mention?.name ? [mention] : [] });
  const current = view.mentions.find((item) => item.id && item.id === mention.id) || view.mentions[0];
  const value = view.text;
  const offset = current?.offset ?? Math.max(0, Math.min(value.length, mention.offset ?? 0));
  const tokenLength = current ? current.end - current.offset : 0;
  const before = value.slice(0, offset).trim();
  const after = value.slice(offset + tokenLength).trim();
  if (!/(?:^|\b)(?:please\s+)?(?:tell|send|message|text)\s*$/i.test(before)) return "ask";
  if (/^to\s+\S+/i.test(after)) return "ask";
  return "tell";
}

export function splitSourceMentionReply(text = "") {
  const value = String(text || "").trim();
  const teammateFirst = value.match(/^TO_TEAMMATE:\s*([\s\S]*?)\s*TO_USER:\s*([\s\S]*)$/i);
  if (teammateFirst) return { teammate: teammateFirst[1].trim(), user: teammateFirst[2].trim() };
  const userFirst = value.match(/^TO_USER:\s*([\s\S]*?)\s*TO_TEAMMATE:\s*([\s\S]*)$/i);
  if (userFirst) return { user: userFirst[1].trim(), teammate: userFirst[2].trim() };
  return { teammate: "", user: value };
}

export function visibleSourceMentionText(text = "") {
  const split = splitSourceMentionReply(text);
  if (split.teammate && split.user) return split.user;
  if (/TO_TEAMMATE:/i.test(text) && !/TO_USER:/i.test(text)) return "";
  return split.user;
}

export function buildTeammateBrief({ sourceBot, job = {} }) {
  const task = String(job.delegatedTask || "").trim();
  if (job.intent === "tell") return task;
  if (/what\s+.+\s+up to/i.test(task) || /^what (?:they|you) are (?:up to|doing)/i.test(task)) {
    return `The user asked what you're up to. Give ${sourceBot.name} a short status: what you're working on, what's waiting, and anything they should know.`;
  }
  const cleaned = task.replace(/^to\s+/i, "").trim();
  const request = cleaned ? cleaned.charAt(0).toLowerCase() + cleaned.slice(1) : "help with this";
  return `The user asked you to ${request}. Reply to ${sourceBot.name} with the finished answer.`;
}

export function buildSourceMentionPrompt(sourceBot, message, jobs = []) {
  const spoken = String(message?.prompt || message?.text || "").trim();
  const tellJobs = jobs.filter((job) => job.intent === "tell");
  const askJobs = jobs.filter((job) => job.intent !== "tell");
  const names = (items) => items.map((job) => job.targetBotName).join(" and ");
  const lines = [
    spoken,
    "Outpost will send your teammate note privately and show only the TO_USER text in this chat. You do not have or need a messaging tool. Do not call teammate-management tools for this.",
    "Reply in exactly this format:",
    "TO_TEAMMATE:\n<the private note>",
    "TO_USER:\n<the user-facing reply>",
    tellJobs.length
      ? `TO_TEAMMATE is the actual note or content for ${names(tellJobs)}. Do not ask them to do the work. TO_USER should briefly confirm you sent it.`
      : "",
    askJobs.length
      ? `TO_TEAMMATE is a teammate-to-teammate brief for ${names(askJobs)}. Speak to them, not the user. Tell them what the user asked and what to send back — for a status ask, request what they're working on, what's waiting, and anything the user should know. TO_USER should only acknowledge that you asked them. Do not invent their answer.`
      : "",
  ];
  return lines.filter(Boolean).join("\n\n");
}

export function buildComposedHandoffMessage({ sourceBot, job, brief }) {
  const text = String(brief || job.delegatedTask || "").trim();
  return {
    id: `delegated-${job.handoffId}`,
    text,
    prompt: [
      `This is a private message from ${job.sourceBotName}.`,
      text,
      `Answer ${job.sourceBotName} directly as yourself. Do not address the user, mention a handoff, or delegate again.`,
    ].join("\n\n"),
    time: "Now",
    mentions: [],
    handoff: {
      id: job.handoffId,
      sourceBotId: job.sourceBotId,
      sourceBotName: job.sourceBotName,
      sourceMessageId: job.sourceMessageId,
      targetBotId: job.targetBotId,
      targetBotName: job.targetBotName,
      sourceRequest: job.sourceRequest,
      delegatedTask: text,
      intent: job.intent,
      transcript: [{
        id: `${job.handoffId}-task`,
        fromId: job.sourceBotId,
        fromName: job.sourceBotName,
        text,
      }],
    },
  };
}

export function buildWorkspaceHandoff({ sourceBot, targetBot, brief, handoffId, sourceMessageId = "", sourceRequest = "" }) {
  const job = {
    intent: "ask",
    handoffId,
    sourceBotId: sourceBot.id,
    sourceBotName: sourceBot.name,
    sourceMessageId: sourceMessageId || `tool-${handoffId}`,
    targetBotId: targetBot.id,
    targetBotName: targetBot.name,
    delegatedTask: String(brief || "").trim(),
    sourceRequest: String(sourceRequest || brief || "").trim(),
  };
  const delegatedMessage = buildComposedHandoffMessage({ sourceBot, job, brief: job.delegatedTask });
  return {
    delegatedMessage,
    sourceEvent: {
      id: handoffId,
      author: "handoff",
      text: handoffStatusText(targetBot.name, "queued"),
      time: "Now",
      targetBotId: targetBot.id,
      targetBotName: targetBot.name,
      sourceMessageId: job.sourceMessageId,
      handoffStatus: "queued",
      handoff: delegatedMessage.handoff,
    },
  };
}

export function extractDirectTask(text) {
  const sentences = sentenceList(text);
  if (!sentences.length) return String(text || "").trim();
  const kept = [];
  for (const sentence of sentences) {
    if (isOwnerCoachingSentence(sentence)) break;
    kept.push(sentence);
  }
  return (kept.join(" ") || sentences[0]).trim();
}

export function buildDelegatedTask({ sourceBot, targetBot, message }) {
  const view = expandMentionView(message);
  const mention = view.mentions.find((item) => item.id === targetBot.id) || view.mentions[0];
  const offset = mention?.offset ?? 0;
  const tokenLength = mention ? mention.end - mention.offset : 0;
  const beforeMention = view.text.slice(0, offset).trim();
  const afterMention = view.text.slice(offset + tokenLength).trim();
  const sourceRequest = view.text.trim() || String(message.text || "").trim();
  const isRoutingPhrase = routingPrefix(beforeMention);
  const candidate = (isRoutingPhrase || !beforeMention ? afterMention : view.text).replace(/^to\s+/i, "").trim();
  let task = extractDirectTask(candidate);

  if (isRoutingPhrase || !beforeMention) {
    task = task
      .replace(/\byourself\b/gi, sourceBot.name)
      .replace(/\byour\b/gi, `${sourceBot.name}'s`)
      .replace(/\byou\b/gi, sourceBot.name);
  }

  return {
    sourceRequest: sourceRequest || String(message.text || "").trim(),
    task: capitalizeTask(task || view.text.trim() || String(message.text || "").trim()),
  };
}

export function buildDelegatedMessage({ sourceBot, targetBot, message, handoffId }) {
  const delegation = buildDelegatedTask({ sourceBot, targetBot, message });
  const additionalContext = message.prompt && message.prompt !== message.text
    ? (message.prompt.startsWith(message.text) ? message.prompt.slice(message.text.length).trim() : message.prompt.trim())
    : "";
  return {
    id: `delegated-${message.id}-${targetBot.id}`,
    text: delegation.task,
    prompt: [
      `This is a private teammate-to-teammate delegation from ${sourceBot.name}.`,
      `The user's original request to ${sourceBot.name} was: "${delegation.sourceRequest}"`,
      `Your task is: "${delegation.task}"`,
      additionalContext ? `Additional context from ${sourceBot.name}'s conversation:\n${additionalContext}` : "",
      `Complete the task directly as ${targetBot.name}. Return the finished answer or work product for ${sourceBot.name} to relay to the user. Do not merely restate the task, tell ${sourceBot.name} to do it, address the user directly, or delegate it again.`,
    ].filter(Boolean).join("\n\n"),
    time: message.time || "Now",
    mentions: [],
    handoff: {
      id: handoffId,
      sourceBotId: sourceBot.id,
      sourceBotName: sourceBot.name,
      sourceMessageId: message.id,
      targetBotId: targetBot.id,
      targetBotName: targetBot.name,
      sourceRequest: delegation.sourceRequest,
      delegatedTask: delegation.task,
      intent: classifyMentionIntent(message.text, message.mentions?.find((item) => item.id === targetBot.id) || message.mentions?.[0], message),
      transcript: [{
        id: `${handoffId}-task`,
        fromId: sourceBot.id,
        fromName: sourceBot.name,
        text: delegation.task,
      }],
    },
  };
}

export function buildHandoffRelayMessage({ sourceBot, targetBotName, response, handoffId, sourceRequest = "", delegatedTask = "" }) {
  return {
    id: `relay-${handoffId}`,
    text: "",
    prompt: [
      `You privately delegated part of the user's request to ${targetBotName}.`,
      sourceRequest ? `The user's original request was: "${sourceRequest}"` : "",
      delegatedTask ? `The delegated task was: "${delegatedTask}"` : "",
      `${targetBotName} returned this private teammate answer:`,
      response || "The teammate completed the request without a written response.",
      `Now answer the user as ${sourceBot.name}, the owner of this conversation. Use the teammate's answer to fulfill the original request directly and naturally. Do not mention the handoff or say that ${targetBotName} replied. Do not expose internal mechanics, quote a hidden prompt, or tell the user to check another conversation.`,
    ].filter(Boolean).join("\n\n"),
    time: "Now",
    mentions: [],
    internalRelay: true,
    relay: {
      handoffId,
      targetBotName,
      response,
      sourceRequest,
      delegatedTask,
    },
  };
}

/** Team handoffs were removed; their cards pointed at workrooms that no longer exist. */
export function dropTeamHandoffMessages(messages = []) {
  return messages.filter((message) => message?.author !== "handoff-team");
}

export function handoffEventText(targetName, status, intent = "ask") {
  if (intent === "tell" && status !== "failed") return `Messaged ${targetName}`;
  if (status === "running") return `${targetName} is working`;
  if (status === "needs-input") return `${targetName} needs your input`;
  if (status === "completed") return `${targetName} replied`;
  if (status === "failed") return `${targetName} needs attention`;
  return `Messaged ${targetName}`;
}

export function handoffStatusText(targetName, status, response = "") {
  if (status === "running") return "Working on the delegated request…";
  if (status === "needs-input") return `${targetName} needs your input to continue.`;
  if (status === "completed") return response || "Finished the delegated request.";
  if (status === "failed") return response || `${targetName} couldn’t complete the handoff.`;
  return `Waiting for ${targetName} to start…`;
}

export function groupConversationHandoffs(messages = []) {
  const grouped = [];
  for (let index = 0; index < messages.length;) {
    const message = messages[index];
    const sourceMessageId = message?.sourceMessageId || message?.handoff?.sourceMessageId || "";
    if (message?.author !== "handoff" || !sourceMessageId) {
      grouped.push(message);
      index += 1;
      continue;
    }

    const handoffs = [message];
    let nextIndex = index + 1;
    while (nextIndex < messages.length) {
      const candidate = messages[nextIndex];
      const candidateSourceId = candidate?.sourceMessageId || candidate?.handoff?.sourceMessageId || "";
      if (candidate?.author !== "handoff" || candidateSourceId !== sourceMessageId) break;
      handoffs.push(candidate);
      nextIndex += 1;
    }

    grouped.push(handoffs.length === 1 ? message : {
      ...message,
      author: "handoff-batch",
      handoffs,
    });
    index = nextIndex;
  }
  return grouped;
}

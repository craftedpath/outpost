import { replaceMentionTokenInline } from "./mentionUtils.js";

export function sortComposerEntities(entities = []) {
  return [...entities].sort((left, right) => (left.offset - right.offset) || String(left.id || "").localeCompare(String(right.id || "")));
}

export function composerEntityIds(entities = []) {
  return new Set(entities.map((entity) => entity.id).filter(Boolean));
}

export function composerSegments(draft, entities = []) {
  const text = String(draft || "");
  const sorted = sortComposerEntities(entities).filter((entity) => Number.isInteger(entity.offset) && entity.offset >= 0 && entity.offset <= text.length);
  const segments = [];
  let cursor = 0;
  sorted.forEach((entity, index) => {
    const offset = Math.max(cursor, Math.min(text.length, entity.offset));
    segments.push({
      type: "text",
      key: `text-${index}-${cursor}`,
      start: cursor,
      end: offset,
      value: text.slice(cursor, offset),
      tail: false,
      afterEntity: index > 0,
    });
    segments.push({
      type: "entity",
      key: entity.key || `entity-${entity.id}-${index}`,
      entity,
      start: offset,
    });
    cursor = offset;
  });
  segments.push({
    type: "text",
    key: "text-tail",
    start: cursor,
    end: text.length,
    value: text.slice(cursor),
    tail: true,
    afterEntity: sorted.length > 0,
  });
  return segments;
}

export function insertComposerEntity(draft, entities, token, entity) {
  const replacement = replaceMentionTokenInline(draft, token);
  const removed = String(draft || "").length - replacement.value.length;
  const nextEntities = sortComposerEntities(entities).map((item) => (
    item.offset > token.start ? { ...item, offset: Math.max(replacement.offset, item.offset - removed) } : item
  ));
  nextEntities.push({ ...entity, offset: replacement.offset });
  return { draft: replacement.value, entities: sortComposerEntities(nextEntities) };
}

export function shiftComposerEntities(entities, at, delta, { afterEntity = false } = {}) {
  if (!delta) return entities;
  return entities.map((entity) => {
    if (entity.offset > at) return { ...entity, offset: entity.offset + delta };
    if (!afterEntity && entity.offset === at) return { ...entity, offset: entity.offset + delta };
    return entity;
  });
}

export function entitiesFromQueuedMessage(message) {
  const mentions = (message?.mentions || []).map((item, index) => ({
    key: `queued-bot-${item.id}-${index}`,
    kind: "bot",
    id: item.id,
    name: item.name,
    offset: item.offset ?? 0,
    bot: item,
  }));
  const capabilities = (message?.capabilities || []).map((item, index) => ({
    key: `queued-cap-${item.id}-${index}`,
    kind: item.type || item.kind,
    id: item.id,
    name: item.name,
    offset: item.offset ?? 0,
    skillId: item.skillId,
    pluginName: item.pluginName,
    skillNames: item.skillNames,
  }));
  return sortComposerEntities([...mentions, ...capabilities]);
}

export function expandComposerMentionText(text, mentions = []) {
  let next = String(text || "");
  [...mentions]
    .filter((mention) => mention?.name && Number.isInteger(mention.offset))
    .sort((left, right) => right.offset - left.offset)
    .forEach((mention) => {
      const offset = Math.max(0, Math.min(next.length, mention.offset));
      const before = next.slice(0, offset);
      const after = next.slice(offset);
      const token = `@${mention.name}`;
      const prefix = before && !/\s$/.test(before) ? " " : "";
      const suffix = after && !/^\s/.test(after) && !/^[,.;:!?…]/.test(after) ? " " : "";
      next = `${before}${prefix}${token}${suffix}${after}`;
    });
  return next;
}

function clampEntityOffsets(entities, length) {
  return (entities || []).map((entity) => Number.isInteger(entity?.offset) ? { ...entity, offset: Math.min(entity.offset, length) } : entity);
}

/**
 * Rewrites a queued message's text and keeps its run prompt in step: the prompt is the
 * mention-expanded text followed by context blocks, so the edit swaps only that lead.
 * Returns null when the prompt is not derived from the text (routine runs, for example).
 */
export function editQueuedMessageText(message, nextText) {
  const text = String(nextText ?? "").trim();
  if (!message || typeof message.prompt !== "string") return message ? { ...message, text } : null;
  const previousSpoken = expandComposerMentionText(message.text, message.mentions);
  if (!message.prompt.startsWith(previousSpoken)) return null;
  const mentions = clampEntityOffsets(message.mentions, text.length);
  const capabilities = clampEntityOffsets(message.capabilities, text.length);
  const contextSuffix = message.prompt.slice(previousSpoken.length);
  return {
    ...message,
    text,
    ...(message.mentions ? { mentions } : {}),
    ...(message.capabilities ? { capabilities } : {}),
    prompt: `${expandComposerMentionText(text, mentions)}${contextSuffix}`,
  };
}

export function canEditQueuedMessageText(message) {
  return editQueuedMessageText(message, message?.text) !== null;
}

export function spokenComposerMessage(message) {
  const spoken = expandComposerMentionText(message?.text, message?.mentions);
  if (!message?.prompt || message.prompt === message.text) return spoken;
  if (message.text && message.prompt.startsWith(message.text)) return `${spoken}${message.prompt.slice(message.text.length)}`;
  return message.prompt;
}

export function serializeComposerEntities(entities, prompt, leadingTrim = 0) {
  const mentions = [];
  const capabilities = [];
  for (const entity of sortComposerEntities(entities)) {
    const offset = Math.max(0, Math.min(prompt.length, (entity.offset ?? 0) - leadingTrim));
    if (entity.kind === "bot") {
      mentions.push({ type: "bot", id: entity.id, name: entity.name, offset });
      continue;
    }
    capabilities.push({
      type: entity.kind,
      id: entity.id,
      name: entity.name,
      offset,
      skillId: entity.skillId,
      pluginName: entity.pluginName,
      skillNames: entity.skillNames,
      connection: entity.connection,
    });
  }
  return { mentions, capabilities };
}

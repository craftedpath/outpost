import { isGroupConversation } from "./groupChatUtils.js";

export const UNASSIGNED_SECTION_ID = "";
export const AGENT_LIST_GROUP_KEY = "agent";
export const TEAM_WORKROOM_GROUP_KEY = "team-workroom";

export function normalizeSectionId(value) {
  return String(value || "").trim();
}

export function normalizeSections(saved = []) {
  const seen = new Set();
  return (Array.isArray(saved) ? saved : []).flatMap((section) => {
    const id = normalizeSectionId(section?.id);
    const name = String(section?.name || "").trim();
    if (!id || !name || seen.has(id)) return [];
    seen.add(id);
    return [{ id, name }];
  });
}

export function uniqueSectionName(sections = [], requested = "New section") {
  const base = String(requested || "").trim() || "New section";
  const taken = new Set(sections.map((section) => section.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let index = 2;
  while (taken.has(`${base} ${index}`.toLowerCase())) index += 1;
  return `${base} ${index}`;
}

export function createSidebarSection(sections = [], { id, name = "New section" } = {}) {
  const nextName = uniqueSectionName(sections, name);
  return {
    id: normalizeSectionId(id) || `section-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name: nextName,
  };
}

export function renameSidebarSection(sections = [], sectionId, name) {
  const nextName = String(name || "").trim();
  if (!nextName) return sections;
  return sections.map((section) => section.id === sectionId ? { ...section, name: uniqueSectionName(sections.filter((item) => item.id !== sectionId), nextName) } : section);
}

export function moveSidebarSection(sections = [], sectionId, direction) {
  const id = normalizeSectionId(sectionId);
  const index = sections.findIndex((section) => section.id === id);
  const delta = direction === "up" ? -1 : direction === "down" ? 1 : 0;
  const nextIndex = index + delta;
  if (index < 0 || !delta || nextIndex < 0 || nextIndex >= sections.length) return sections;
  const next = [...sections];
  const [section] = next.splice(index, 1);
  next.splice(nextIndex, 0, section);
  return next;
}

export function deleteSidebarSection(sections = [], bots = [], sectionId) {
  const id = normalizeSectionId(sectionId);
  if (!id) return { sections, bots };
  return {
    sections: sections.filter((section) => section.id !== id),
    bots: bots.map((bot) => normalizeSectionId(bot.sectionId) === id ? { ...bot, sectionId: UNASSIGNED_SECTION_ID } : bot),
  };
}

export function groupBotsBySection(bots = [], sections = []) {
  const known = new Set(sections.map((section) => section.id));
  const buckets = new Map(sections.map((section) => [section.id, []]));
  const unassigned = [];
  for (const bot of bots) {
    const sectionId = normalizeSectionId(bot.sectionId);
    if (sectionId && known.has(sectionId)) buckets.get(sectionId).push(bot);
    else unassigned.push(bot);
  }
  return {
    groups: sections.map((section) => ({ section, bots: buckets.get(section.id) || [] })),
    unassigned,
  };
}

export function moveBotToSection(bots = [], botId, sectionId) {
  const nextId = normalizeSectionId(sectionId);
  return bots.map((bot) => bot.id === botId ? { ...bot, sectionId: nextId } : bot);
}

export function sidebarBotGroupKey(bot, sections = []) {
  if (isGroupConversation(bot)) return TEAM_WORKROOM_GROUP_KEY;
  if (!sections.length) return AGENT_LIST_GROUP_KEY;
  const id = normalizeSectionId(bot?.sectionId);
  return id && sections.some((section) => section.id === id) ? id : UNASSIGNED_SECTION_ID;
}

function sameSidebarOrder(left = [], right = []) {
  return left.length === right.length && left.every((bot, index) => (
    bot.id === right[index].id
    && normalizeSectionId(bot.sectionId) === normalizeSectionId(right[index].sectionId)
  ));
}

export function reorderSidebarBots(bots = [], draggedId, targetId, placement = "before", { sections = [] } = {}) {
  if (!draggedId || !targetId || draggedId === targetId) return bots;
  const from = bots.findIndex((bot) => bot.id === draggedId);
  const to = bots.findIndex((bot) => bot.id === targetId);
  if (from < 0 || to < 0) return bots;

  const dragged = bots[from];
  const target = bots[to];
  const sourceGroup = sidebarBotGroupKey(dragged, sections);
  const targetGroup = sidebarBotGroupKey(target, sections);
  if (sourceGroup === TEAM_WORKROOM_GROUP_KEY || targetGroup === TEAM_WORKROOM_GROUP_KEY) {
    if (sourceGroup !== targetGroup) return bots;
  } else if (sourceGroup === AGENT_LIST_GROUP_KEY || targetGroup === AGENT_LIST_GROUP_KEY) {
    if (sourceGroup !== targetGroup) return bots;
  }

  const next = [...bots];
  const [removed] = next.splice(from, 1);
  const moved = sourceGroup === targetGroup || sourceGroup === TEAM_WORKROOM_GROUP_KEY || sourceGroup === AGENT_LIST_GROUP_KEY
    ? removed
    : { ...removed, sectionId: targetGroup };
  const insertAt = next.findIndex((bot) => bot.id === targetId);
  if (insertAt < 0) return bots;
  next.splice(placement === "after" ? insertAt + 1 : insertAt, 0, moved);
  return sameSidebarOrder(bots, next) ? bots : next;
}

export function appendBotToSidebarGroup(bots = [], botId, groupKey, sections = []) {
  const dragged = bots.find((bot) => bot.id === botId);
  if (!dragged) return bots;
  const sourceGroup = sidebarBotGroupKey(dragged, sections);
  if (groupKey === TEAM_WORKROOM_GROUP_KEY || sourceGroup === TEAM_WORKROOM_GROUP_KEY) {
    if (sourceGroup !== groupKey) return bots;
  } else if (sourceGroup === AGENT_LIST_GROUP_KEY || groupKey === AGENT_LIST_GROUP_KEY) {
    if (sourceGroup !== groupKey) return bots;
  } else if (sourceGroup !== groupKey) {
    bots = moveBotToSection(bots, botId, groupKey);
  }

  const peers = bots.filter((bot) => bot.id !== botId && sidebarBotGroupKey(bot, sections) === groupKey);
  const last = peers.at(-1);
  if (!last) return bots;
  return reorderSidebarBots(bots, botId, last.id, "after", { sections });
}

const UNASSIGNED_ALIASES = new Set(["", "unassigned", "none"]);

export function resolveTeammateSection(sections = [], requested) {
  const raw = String(requested ?? "").trim();
  if (!raw || UNASSIGNED_ALIASES.has(raw.toLowerCase())) {
    return { sectionId: UNASSIGNED_SECTION_ID, section: null, created: null };
  }
  const normalized = raw.toLowerCase();
  const existing = sections.find((section) => section.id === raw || section.name.toLowerCase() === normalized);
  if (existing) return { sectionId: existing.id, section: existing, created: null };
  const created = createSidebarSection(sections, { name: raw });
  return { sectionId: created.id, section: created, created };
}

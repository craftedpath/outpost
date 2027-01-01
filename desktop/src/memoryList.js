import { formatSidebarTimestamp } from "./messageTime.js";

export const MEMORY_TYPES = [
  { value: "project", label: "Project" },
  { value: "reference", label: "Reference" },
  { value: "feedback", label: "Feedback" },
  { value: "user", label: "About you" },
];

const CHANGED_BY = { user: "You", agent: "Outpost in a chat", extraction: "Outpost after a chat", consolidation: "Outpost while tidying" };

export function memoryEntryMeta(entry) {
  const type = MEMORY_TYPES.find((option) => option.value === entry.type)?.label || "Project";
  return [
    entry.pinned ? "Always loaded" : "",
    type,
    entry.expiresOn ? `Until ${entry.expiresOn}` : "",
    entry.updatedAt ? formatSidebarTimestamp(entry.updatedAt) : "",
  ].filter(Boolean).join(" · ");
}

/** Every word must appear in the entry's name, description or type. */
export function filterMemoryEntries(entries, query) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return entries;
  return entries.filter((entry) => {
    const searched = `${entry.name} ${entry.description} ${memoryEntryMeta(entry)}`.toLowerCase();
    return words.every((word) => searched.includes(word));
  });
}

/** What a version is listed as: how long it lasted, then what replaced it and who did. */
export function memoryVersionLabel(version) {
  return {
    title: `Until ${formatSidebarTimestamp(version.replacedAt)}`,
    detail: `${version.reason || "Edited"} · ${CHANGED_BY[version.replacedBy] || "Outpost"}`,
  };
}

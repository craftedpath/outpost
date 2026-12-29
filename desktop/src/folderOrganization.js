/**
 * Folder groups and colors, as the sidebar and the agent's organize_folders
 * tool both change them. This module has no imports so the renderer and the
 * main process share one rule.
 */

/** Colors a folder can wear, in the order runningFolderColor.js lists their tones. */
export const FOLDER_COLORS = [
  { id: "pink", name: "Pink" },
  { id: "green", name: "Green" },
  { id: "blue", name: "Blue" },
  { id: "red", name: "Red" },
  { id: "sage", name: "Sage" },
  { id: "violet", name: "Violet" },
  { id: "teal", name: "Teal" },
];

export const GROUP_NAME_LIMIT = 40;

/** A chosen color id, or "" for the automatic color. */
export function normalizeFolderColor(value) {
  const id = String(value || "").trim().toLowerCase();
  return FOLDER_COLORS.some((color) => color.id === id) ? id : "";
}

export function normalizeGroupName(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, GROUP_NAME_LIMIT).trim();
}

export function findFolderGroup(groups = [], name = "") {
  const wanted = String(name || "").replace(/\s+/g, " ").trim().toLowerCase();
  return wanted ? groups.find((group) => group.name.toLowerCase() === wanted) || null : null;
}

/** "New group", then "New group 2", so two groups never start with one name. */
export function newGroupName(groups = []) {
  for (let count = 1; ; count += 1) {
    const name = count === 1 ? "New group" : `New group ${count}`;
    if (!findFolderGroup(groups, name)) return name;
  }
}

/**
 * Apply one set of group changes: deletes, then renames, then moves. A move
 * into a group that does not exist creates it, and a group of "" takes the
 * folder out. Changes name groups rather than ids, so applying them again, or
 * over changes the user made meanwhile, only touches what they name.
 *
 * @param {{ groups: Array<{id: string, name: string}>, assignments: Record<string, string> }} state
 * @param {{ deleteGroups?: string[], renameGroups?: Array<{from: string, to: string}>, folders?: Array<{codebaseId: string, group?: string}> }} change
 * @param {() => string} makeGroupId
 */
export function applyGroupChanges({ groups = [], assignments = {} } = {}, change = {}, makeGroupId) {
  let nextGroups = groups.slice();
  const nextAssignments = { ...assignments };
  for (const name of change.deleteGroups || []) {
    const group = findFolderGroup(nextGroups, name);
    if (!group) continue;
    nextGroups = nextGroups.filter((item) => item.id !== group.id);
    for (const [folderId, groupId] of Object.entries(nextAssignments)) if (groupId === group.id) delete nextAssignments[folderId];
  }
  for (const { from, to } of change.renameGroups || []) {
    const group = findFolderGroup(nextGroups, from);
    const name = normalizeGroupName(to);
    const taken = findFolderGroup(nextGroups, name);
    if (group && name && (!taken || taken.id === group.id)) nextGroups = nextGroups.map((item) => (item.id === group.id ? { ...item, name } : item));
  }
  for (const { codebaseId, group: wanted } of change.folders || []) {
    if (wanted === undefined) continue;
    const name = normalizeGroupName(wanted);
    if (!name) {
      delete nextAssignments[codebaseId];
      continue;
    }
    let group = findFolderGroup(nextGroups, name);
    if (!group) {
      group = { id: makeGroupId(), name };
      nextGroups = [...nextGroups, group];
    }
    nextAssignments[codebaseId] = group.id;
  }
  return { groups: nextGroups, assignments: nextAssignments };
}

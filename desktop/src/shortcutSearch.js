/**
 * Filter shortcut groups by title, detail, group name, or spoken key name.
 *
 * @param {{id: string, label: string, shortcuts: {title: string, detail?: string, keys: string[], alternateKeys?: string[]}[]}[]} groups
 * @param {string} query
 * @param {Record<string, string>} keyNames Spoken names for key ids, such as `mod` to "Command".
 */
export function filterShortcutGroups(groups, query, keyNames = {}) {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return groups;
  const matches = (item) => [item.title, item.detail, ...[...item.keys, ...(item.alternateKeys || [])].map((key) => keyNames[key] || key)]
    .some((part) => String(part || "").toLowerCase().includes(needle));
  return groups
    .map((group) => ({ ...group, shortcuts: group.label.toLowerCase().includes(needle) ? group.shortcuts : group.shortcuts.filter(matches) }))
    .filter((group) => group.shortcuts.length);
}

// The service supplies a chat-scoped id. A local rename changes only the display
// name, so future opens with the same task key still join the renamed group.
export function browserGroupName(value) {
  return typeof value === "string" ? Array.from(value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim()).slice(0, 32).join("") : "";
}

export function normalizeBrowserGroups(groups, tabs) {
  if (!Array.isArray(groups) || !groups.length) return [];
  const available = new Set(tabs.filter(tab => tab === "browser" || tab.startsWith("browser:")));
  const result = [];
  for (const group of groups) {
    const name = browserGroupName(group?.name);
    if (!group?.id || !name || !Array.isArray(group.tabs)) continue;
    const members = group.tabs.filter(tab => available.delete(tab));
    if (members.length) result.push({ ...group, name, tabs: members });
  }
  return result;
}

export function groupBrowserTabs(pane, tabs, group) {
  const groups = pane.browserGroups || [];
  const existing = groups.find(item => item.id === group.id);
  const updated = groups.map(item => item === existing
    ? { ...item, tabs: [...new Set([...item.tabs, ...tabs])] }
    : { ...item, tabs: item.tabs.filter(tab => !tabs.includes(tab)) });
  if (!existing) {
    const colors = [0, 1, 2, 3];
    const color = colors.find(n => !groups.some(item => item.color === n)) ?? groups.length % colors.length;
    updated.push({ ...group, color, tabs, collapsed: Boolean(pane.inspectorOpen && !tabs.includes(pane.activeTab)) });
  }
  return normalizeBrowserGroups(updated, pane.tabs);
}

// Keep a lone, unnamed browser tab looking like an ordinary tab.
export function visibleBrowserGroups(groups = []) {
  return groups.filter(group => !group.automatic || group.tabs.length > 1);
}

// A group occupies its first member's slot. Keep runs of ordinary tabs on
// either side separate so adding a tab at the end never moves it past a group.
export function browserTabSections(tabs, groups) {
  const owners = new Map();
  for (const group of visibleBrowserGroups(groups)) {
    const section = { group, tabs: [] };
    for (const tab of group.tabs) owners.set(tab, section);
  }
  const sections = [];
  for (const tab of tabs) {
    const owner = owners.get(tab);
    if (owner) {
      if (!owner.tabs.length) sections.push(owner);
      owner.tabs.push(tab);
    } else {
      if (!sections.length || sections.at(-1).group) sections.push({ tabs: [] });
      sections.at(-1).tabs.push(tab);
    }
  }
  return sections;
}

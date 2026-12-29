/** Every page the sidebar can list, in the order a new workspace shows them. `shown` pages are rows; the rest are under More. */
const DEFAULT_SIDEBAR_PAGES = [
  { id: "today", shown: true },
  { id: "log", shown: true },
  { id: "routines", shown: true },
  { id: "plugins", shown: true },
  { id: "projects", shown: false },
  { id: "canvases", shown: false },
  { id: "images", shown: false },
];

/** Keeps the saved order, drops unknown and repeated pages, and adds pages the save has never seen. */
export function normalizeSidebarPages(value) {
  const known = new Set(DEFAULT_SIDEBAR_PAGES.map(({ id }) => id));
  const saved = [];
  for (const entry of Array.isArray(value) ? value : []) {
    if (!known.delete(entry?.id)) continue;
    saved.push({ id: entry.id, shown: entry.shown === true });
  }
  if (!saved.length) return DEFAULT_SIDEBAR_PAGES.map((entry) => ({ ...entry }));
  // Upgrade the old default without moving anyone's customized rows.
  const previous = DEFAULT_SIDEBAR_PAGES.filter(({ id }) => id !== "log");
  if (saved.length === previous.length && saved.every(({ id, shown }, i) => id === previous[i].id && shown === previous[i].shown)) return normalizeSidebarPages();
  // A page added in a later version starts under More, so it never changes rows someone chose.
  return [...saved, ...[...known].map((id) => ({ id, shown: false }))];
}

export function toggleSidebarPage(layout, id) {
  return layout.map((entry) => (entry.id === id ? { ...entry, shown: !entry.shown } : entry));
}

export function moveSidebarPage(layout, from, to) {
  const target = Math.max(0, Math.min(layout.length - 1, to));
  if (from === target || !layout[from]) return layout;
  const next = [...layout];
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved);
  return next;
}

/**
 * Rows for a searchable menu. The checked row comes first and the rest keep the
 * caller's order. While searching, only pinned items with a `queryLabel` stay,
 * so "New Project…" can offer to create what was typed.
 */
export function menuPickRows(items = [], query = "") {
  const text = String(query || "").trim();
  const needle = text.toLowerCase();
  const list = items.filter((item) => !item.pinned && item.label.toLowerCase().includes(needle));
  const pinned = items.filter((item) => item.pinned);
  return {
    options: [...list.filter((item) => item.checked), ...list.filter((item) => !item.checked)],
    actions: text
      ? pinned.filter((item) => item.queryLabel).map((item) => ({ ...item, label: item.queryLabel(text) }))
      : pinned,
  };
}

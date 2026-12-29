export function normalizeItemOrder(value = []) {
  return [...new Set((Array.isArray(value) ? value : [])
    .map((id) => String(id ?? "").trim())
    .filter(Boolean))];
}

export function orderItemsById(items = [], order = [], getId = (item) => item?.id) {
  const ranks = new Map(normalizeItemOrder(order).map((id, index) => [id, index]));

  return items.slice().sort((left, right) => {
    const leftRank = ranks.get(String(getId(left) ?? "").trim());
    const rightRank = ranks.get(String(getId(right) ?? "").trim());

    if (leftRank == null && rightRank == null) return 0;
    if (leftRank == null) return 1;
    if (rightRank == null) return -1;
    return leftRank - rightRank;
  });
}

export function reorderItemOrder(items = [], order = [], draggedId, targetId, placement = "before", getId = (item) => item?.id) {
  const ids = orderItemsById(items, order, getId)
    .map((item) => String(getId(item) ?? "").trim())
    .filter(Boolean);
  const dragged = String(draggedId ?? "").trim();
  const target = String(targetId ?? "").trim();
  const from = ids.indexOf(dragged);

  if (from < 0 || dragged === target) return ids;

  ids.splice(from, 1);
  if (!target) {
    ids.push(dragged);
    return ids;
  }

  const targetIndex = ids.indexOf(target);
  if (targetIndex < 0) return [...ids, dragged];
  ids.splice(placement === "after" ? targetIndex + 1 : targetIndex, 0, dragged);
  return ids;
}

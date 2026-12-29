/** Preserve document order and parent relationships from Chromium's accessibility tree. */
export function accessibilitySnapshot(
  nodes,
  { references = true, maxLines = 600, refFor = null } = {},
) {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const visited = new Set();
  const refs = new Map();
  const lines = [];
  const visit = (node, depth = 0, parentName = "") => {
    if (!node || visited.has(node.nodeId) || lines.length >= maxLines) return;
    visited.add(node.nodeId);
    const role = node.role?.value || "";
    const name = String(node.name?.value || "").slice(0, 500);
    const children = (node.childIds || [])
      .map((id) => byId.get(id))
      .filter(Boolean);
    if (role === "InlineTextBox") return;
    const skip =
      node.ignored ||
      (["generic", "none", "paragraph", "LabelText", "MenuListPopup"].includes(
        role,
      ) &&
        !name) ||
      (role === "StaticText" && name === parentName);
    if (!skip) {
      const ref = !references || !node.backendDOMNodeId
        ? ""
        : refFor ? refFor(node.backendDOMNodeId) : `e${refs.size + 1}`;
      if (ref) refs.set(ref, node.backendDOMNodeId);
      const properties = (node.properties || [])
        .filter(
          (p) =>
            [
              "disabled",
              "checked",
              "expanded",
              "selected",
              "required",
            ].includes(p.name) &&
            (p.value?.value !== false ||
              ["checked", "expanded"].includes(p.name)),
        )
        .map((p) => `${p.name}=${p.value?.value}`)
        .join(" ");
      const protectedValue = (node.properties || []).some(
        (p) => p.name === "protected" && p.value?.value,
      );
      const value =
        !protectedValue && node.value?.value != null
          ? ` value=${JSON.stringify(String(node.value.value).slice(0, 300))}`
          : "";
      const destination =
        role === "link"
          ? node.properties?.find((property) => property.name === "url")?.value
              ?.value
          : null;
      const url = destination
        ? ` url=${JSON.stringify(String(destination).slice(0, 2000))}`
        : "";
      lines.push(
        `${"  ".repeat(depth)}${ref ? `[${ref}] ` : ""}${role}${name ? ` ${JSON.stringify(name)}` : ""}${properties ? ` ${properties}` : ""}${value}${url}`,
      );
    }
    for (const child of children)
      visit(child, depth + (skip ? 0 : 1), skip ? parentName : name);
  };
  for (const node of nodes) if (!byId.has(node.parentId)) visit(node);
  for (const node of nodes) if (!visited.has(node.nodeId)) visit(node);
  if (lines.length >= maxLines)
    lines.push("Snapshot truncated. Use a focused observation.");
  return { lines, refs };
}

/**
 * Hands out element references that stay the same for a DOM node until its
 * document is replaced, so indexes from an earlier observation remain valid
 * and diffs between observations line up by element.
 */
export function createRefRegistry() {
  const byNode = new Map();
  const byRef = new Map();
  let documentId = null;
  return {
    get documentId() {
      return documentId;
    },
    /** Returns true when the registry was reset for a new document. */
    useDocument(id) {
      if (id === documentId) return false;
      documentId = id;
      byNode.clear();
      byRef.clear();
      return true;
    },
    refFor(backendNodeId) {
      let ref = byNode.get(backendNodeId);
      if (!ref) {
        ref = `e${byNode.size + 1}`;
        byNode.set(backendNodeId, ref);
        byRef.set(ref, backendNodeId);
      }
      return ref;
    },
    resolve(ref) {
      return byRef.get(ref);
    },
    clear() {
      documentId = null;
      byNode.clear();
      byRef.clear();
    },
  };
}

const referencePattern = /^\s*\[(e\d+)\] /;

/**
 * Describes what changed between two snapshots of the same document. Lines with
 * element references are matched by reference; other lines by their text.
 * Returns null when a full snapshot would be shorter or clearer.
 */
export function snapshotDiff(previousLines, nextLines) {
  const keyed = (lines) => {
    const map = new Map();
    const seen = new Map();
    for (const line of lines) {
      const ref = line.match(referencePattern)?.[1];
      const text = line.trim();
      let key = ref;
      if (!key) {
        const count = (seen.get(text) || 0) + 1;
        seen.set(text, count);
        key = `${text}#${count}`;
      }
      map.set(key, text);
    }
    return map;
  };
  const before = keyed(previousLines);
  const after = keyed(nextLines);
  const removed = [];
  const added = [];
  const changed = [];
  for (const [key, text] of before) {
    if (!after.has(key)) removed.push(text);
    else if (after.get(key) !== text) changed.push(after.get(key));
  }
  for (const [key, text] of after) if (!before.has(key)) added.push(text);
  const total = removed.length + added.length + changed.length;
  if (!total) return { unchanged: true, lines: ["No accessibility changes since the last observation."] };
  if (total > nextLines.length * 0.6) return null;
  const lines = ["Changes since the last observation:"];
  for (const text of removed) lines.push(`- ${text}`);
  for (const text of changed) lines.push(`~ ${text}`);
  for (const text of added) lines.push(`+ ${text}`);
  return { unchanged: false, lines };
}

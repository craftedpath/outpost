export const COLUMN_DEFAULTS = {
  sidebar: 245,
  inspector: 336,
  inspectorCompact: 300,
  canvasInspector: 480,
  canvasInspectorCompact: 400,
};

export const COLUMN_MIN = {
  sidebar: 200,
  inspector: 280,
  canvasInspector: 360,
  workspace: 325,
};

export const COLUMN_MAX = {
  sidebar: 480,
  inspector: 520,
  canvasInspector: Number.POSITIVE_INFINITY,
};

export const COMPACT_LAYOUT_WIDTH = 1180;

export function defaultColumnWidth(column, { compact = false, canvas = false } = {}) {
  if (column === "sidebar") return COLUMN_DEFAULTS.sidebar;
  if (column === "inspector" && canvas) {
    return compact ? COLUMN_DEFAULTS.canvasInspectorCompact : COLUMN_DEFAULTS.canvasInspector;
  }
  return compact ? COLUMN_DEFAULTS.inspectorCompact : COLUMN_DEFAULTS.inspector;
}

export function columnMinWidth(column, { canvas = false } = {}) {
  if (column === "sidebar") return COLUMN_MIN.sidebar;
  return canvas ? COLUMN_MIN.canvasInspector : COLUMN_MIN.inspector;
}

export function columnMaxWidth(column, { canvas = false } = {}) {
  if (column === "sidebar") return COLUMN_MAX.sidebar;
  return canvas ? COLUMN_MAX.canvasInspector : COLUMN_MAX.inspector;
}

/** The widest a column can be while the workspace keeps its minimum width. */
export function widestColumnWidth(column, {
  canvas = false,
  viewportWidth = 1440,
  otherFixed = 0,
} = {}) {
  const min = columnMinWidth(column, { canvas });
  const available = Number(viewportWidth) - COLUMN_MIN.workspace - Number(otherFixed || 0);
  return Math.round(Math.max(min, Math.min(columnMaxWidth(column, { canvas }), available)));
}

export function clampColumnWidth(width, {
  column,
  canvas = false,
  viewportWidth = 1440,
  otherFixed = 0,
} = {}) {
  const min = columnMinWidth(column, { canvas });
  const max = widestColumnWidth(column, { canvas, viewportWidth, otherFixed });
  const next = Number(width);
  if (!Number.isFinite(next)) return min;
  return Math.round(Math.min(max, Math.max(min, next)));
}

export function columnWidthFromPointer({
  startWidth,
  startX,
  clientX,
  direction = 1,
  column,
  canvas = false,
  viewportWidth,
  otherFixed = 0,
}) {
  return clampColumnWidth(startWidth + (clientX - startX) * direction, {
    column,
    canvas,
    viewportWidth,
    otherFixed,
  });
}

/**
 * Dragging the sidebar edge past its minimum width collapses the sidebar
 * instead of pinning it at the minimum. Dragging back out reopens it.
 */
export function sidebarCollapsesFromPointer({ startWidth, startX, clientX }) {
  return startWidth + (clientX - startX) < COLUMN_MIN.sidebar;
}

export function resolveColumnWidth(stored, column, options = {}) {
  if (Number.isFinite(stored)) {
    return clampColumnWidth(stored, { column, ...options });
  }
  return defaultColumnWidth(column, options);
}

export function clearColumnWidth(widths = {}, key) {
  if (!widths || !(key in widths)) return widths;
  const next = { ...widths };
  delete next[key];
  return next;
}

/**
 * Which columns step aside so the chat keeps its minimum width on a narrow
 * window. Nothing closes: the caller hides the column until there is room again.
 * The sidebar yields first unless the user just asked for it (`keep: "sidebar"`),
 * in which case the side panel yields first. Pass 0 for a column that is not shown.
 *
 * @param {{ available: number, sidebar?: number, panel?: number, keep?: "panel" | "sidebar", workspaceMin?: number }} layout
 * @returns {{ hideSidebar: boolean, hidePanel: boolean }}
 */
export function responsiveCollapse({ available, sidebar = 0, panel = 0, keep = "panel", workspaceMin = COLUMN_MIN.workspace }) {
  const fits = (sidebarWidth, panelWidth) => Number(available) - sidebarWidth - panelWidth >= workspaceMin;
  if (fits(sidebar, panel)) return { hideSidebar: false, hidePanel: false };
  const yieldsFirst = keep === "sidebar" && panel > 0 ? "panel" : sidebar > 0 ? "sidebar" : "panel";
  if (yieldsFirst === "sidebar" && fits(0, panel)) return { hideSidebar: true, hidePanel: false };
  if (yieldsFirst === "panel" && fits(sidebar, 0)) return { hideSidebar: false, hidePanel: true };
  return { hideSidebar: sidebar > 0, hidePanel: panel > 0 };
}

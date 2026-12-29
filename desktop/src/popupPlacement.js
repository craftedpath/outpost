const POPUP_GAP = 6;
const VIEWPORT_PADDING = 8;
const EDGE_COMFORT = 24;

function clamp(value, minimum, maximum) {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

const SIDE_GAP = 12;

/**
 * `left-start` opens beside the trigger, top-aligned with it, for a trigger
 * inside a panel the menu should not cover. It flips right when the left has
 * no room. The gap clears the trigger's surrounding card padding.
 */
function sidePopupPosition(triggerRect, popupRect, { width, height, maxHeight }) {
  const popupWidth = Math.min(popupRect?.width || triggerRect.width, Math.max(0, width - VIEWPORT_PADDING * 2));
  const availableHeight = Math.max(0, height - VIEWPORT_PADDING * 2);
  const renderedHeight = Math.min(popupRect?.height || 0, maxHeight, availableHeight);
  const roomLeft = triggerRect.left - SIDE_GAP - VIEWPORT_PADDING;
  const opensLeft = roomLeft >= popupWidth || roomLeft >= width - triggerRect.right - SIDE_GAP - VIEWPORT_PADDING;
  const preferredLeft = opensLeft ? triggerRect.left - SIDE_GAP - popupWidth : triggerRect.right + SIDE_GAP;
  const left = clamp(preferredLeft, VIEWPORT_PADDING, width - popupWidth - VIEWPORT_PADDING);
  const top = clamp(triggerRect.top - 4, VIEWPORT_PADDING, height - renderedHeight - VIEWPORT_PADDING);
  return {
    position: "fixed",
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    width: `${Math.round(popupWidth)}px`,
    right: "auto",
    bottom: "auto",
    maxHeight: `${Math.floor(Math.min(availableHeight, maxHeight))}px`,
    overflowY: "auto",
    overscrollBehavior: "contain",
    transformOrigin: `top ${opensLeft ? "right" : "left"}`,
  };
}

export function smartPopupPosition(triggerRect, popupRect, {
  placement = "top-end",
  viewportWidth,
  viewportHeight,
  maxHeight = Number.POSITIVE_INFINITY,
} = {}) {
  const width = Number(viewportWidth) || 0;
  const height = Number(viewportHeight) || 0;
  if (placement === "left-start") return sidePopupPosition(triggerRect, popupRect, { width, height, maxHeight });
  const popupWidth = Math.min(popupRect?.width || triggerRect.width, Math.max(0, width - VIEWPORT_PADDING * 2));
  const popupHeight = Math.min(popupRect?.height || 0, maxHeight);
  const spaceBelow = Math.max(0, height - triggerRect.bottom - POPUP_GAP - VIEWPORT_PADDING);
  const spaceAbove = Math.max(0, triggerRect.top - POPUP_GAP - VIEWPORT_PADDING);
  let opensDown = placement.startsWith("bottom");
  const preferredSpace = opensDown ? spaceBelow : spaceAbove;
  const alternateSpace = opensDown ? spaceAbove : spaceBelow;
  const preferredIsTight = preferredSpace < popupHeight + EDGE_COMFORT;
  if (preferredIsTight && alternateSpace > preferredSpace) opensDown = !opensDown;

  const availableHeight = opensDown ? spaceBelow : spaceAbove;
  const renderedHeight = Math.min(popupHeight, availableHeight);
  const preferredLeft = placement.endsWith("end")
    ? triggerRect.right - popupWidth
    : triggerRect.left;
  const left = clamp(preferredLeft, VIEWPORT_PADDING, width - popupWidth - VIEWPORT_PADDING);
  const top = opensDown
    ? clamp(triggerRect.bottom + POPUP_GAP, VIEWPORT_PADDING, height - renderedHeight - VIEWPORT_PADDING)
    : clamp(triggerRect.top - POPUP_GAP - renderedHeight, VIEWPORT_PADDING, height - renderedHeight - VIEWPORT_PADDING);

  return {
    position: "fixed",
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    width: `${Math.round(popupWidth)}px`,
    right: "auto",
    bottom: "auto",
    maxHeight: `${Math.floor(Math.min(availableHeight, maxHeight))}px`,
    overflowY: "auto",
    overscrollBehavior: "contain",
    transformOrigin: `${opensDown ? "top" : "bottom"} ${placement.endsWith("end") ? "right" : "left"}`,
  };
}

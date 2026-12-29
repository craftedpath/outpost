import { AppWindow, ArrowSquareOut, ArrowUUpLeft, ChatText, Code, Copy, CopySimple, FolderOpen } from "@phosphor-icons/react";

/** Icons for the path menu items built by `inlineCodeMenuItems`, keyed by item id. */
export const INLINE_CODE_MENU_ICONS = {
  open: ArrowSquareOut,
  "open-in-outpost": Code,
  reveal: FolderOpen,
  "open-in": AppWindow,
  "copy-path": CopySimple,
  "copy-relative-path": CopySimple,
  copy: Copy,
  "add-to-message": ChatText,
  discard: ArrowUUpLeft,
};

/** Editor rows have per-app ids, so they share the app window icon. */
export function inlineCodeMenuIcon(item) {
  return item.action === "editor" ? AppWindow : INLINE_CODE_MENU_ICONS[item.id];
}

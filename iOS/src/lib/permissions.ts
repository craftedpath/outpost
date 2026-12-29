import type { ToolMode } from "./types";

/** The desktop composer's permission modes (desktop/src/ComposerPermissionsPicker.jsx). */
export const TOOL_MODES: { value: ToolMode; label: string; detail: string }[] = [
  { value: "request", label: "Ask for approval", detail: "Always ask to edit files and use the internet" },
  { value: "review", label: "Approve for me", detail: "Only ask for actions that look unsafe" },
  { value: "full", label: "Full access", detail: "Unrestricted access to files and the internet" },
];

export function toolModeOption(mode: ToolMode | undefined) {
  return TOOL_MODES.find((option) => option.value === mode) || TOOL_MODES[1];
}

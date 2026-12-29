import { DotsThree, Globe, TerminalWindow } from "@phosphor-icons/react";
import { PopupMenu } from "./PopupMenu";

/**
 * Compact overflow for the codebase header. When the workspace column is
 * narrow the inline Browser and Terminal controls collapse into this 3-dot
 * menu, and the Git button moves to the strip above the composer. The Run
 * control stays in the header at every width.
 */
export function CodeHeaderOverflowMenu({
  browserOpen = false,
  browserLive = false,
  onToggleBrowser,
  terminalOpen = false,
  terminalLive = false,
  onToggleTerminal,
}) {
  const liveSuffix = (live, open) => (live && !open ? " · Live" : "");
  return (
    <PopupMenu
      label="Code actions"
      portal
      placement="bottom-end"
      surfaceClassName="code-header-overflow__surface"
      items={[
        {
          id: "browser",
          label: `${browserOpen ? "Close browser" : "Open browser"}${liveSuffix(browserLive, browserOpen)}`,
          icon: Globe,
          onSelect: onToggleBrowser,
        },
        {
          id: "terminal",
          label: `${terminalOpen ? "Close terminal" : "Open terminal"}${liveSuffix(terminalLive, terminalOpen)}`,
          icon: TerminalWindow,
          onSelect: onToggleTerminal,
        },
      ]}
      trigger={(props) => (
        <button
          {...props}
          type="button"
          className="icon-button code-header-overflow__trigger"
          aria-label="More code actions"
          title="More actions"
        >
          <DotsThree size={16} weight="bold" aria-hidden="true" />
        </button>
      )}
    />
  );
}

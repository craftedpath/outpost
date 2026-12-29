import { GearSix } from "@phosphor-icons/react";
import { ProcessMenu } from "./ProcessMenu";
import { SidebarUpdateButton } from "./SidebarUpdateButton";

/**
 * The row at the foot of the sidebar, in every place, page and Settings:
 * Settings on the left, filling the row and styled like the page rows, then
 * the update button when there is one and processes at the right.
 */
export function SidebarFoot({ codebase = "", update, onInstallUpdate, settingsOpen, onOpenSettings }) {
  return (
    <div className="sidebar-foot">
      <button
        type="button"
        className={`sidebar-pages__item${settingsOpen ? " is-active" : ""}`}
        onClick={onOpenSettings}
        aria-current={settingsOpen ? "page" : undefined}
      >
        <GearSix size={16} weight={settingsOpen ? "fill" : "regular"} aria-hidden="true" />
        <span>Settings</span>
      </button>
      <SidebarUpdateButton update={update} onInstall={onInstallUpdate} />
      <ProcessMenu codebase={codebase} />
    </div>
  );
}

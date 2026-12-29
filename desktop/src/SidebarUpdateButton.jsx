import { ArrowsClockwise, DownloadSimple } from "@phosphor-icons/react";
import { updateButtonLabel, updateDownloadLabel, updateDownloadPercent } from "./appUpdate.js";

/**
 * The app update control in the sidebar's foot, left of processes. While an
 * update downloads it is a muted, non-interactive tile whose outline fills with
 * progress; once the download is ready it becomes the accent restart button.
 */
export function SidebarUpdateButton({ update, onInstall }) {
  if (update?.status === "downloading") return <SidebarUpdateProgress version={update.version} percent={update.percent} />;
  if (update?.status !== "ready" && update?.status !== "relaunch") return null;
  const label = updateButtonLabel(update.version, update.status);
  return (
    <div className="sidebar-foot__update">
      <button type="button" className="sidebar-foot__update-button" onClick={onInstall} aria-label={label} title={label}>
        <ArrowsClockwise size={14} weight="bold" />
      </button>
    </div>
  );
}

function SidebarUpdateProgress({ version, percent }) {
  const value = updateDownloadPercent(percent);
  const label = updateDownloadLabel(version, value);
  return (
    <div className="sidebar-foot__update">
      <div
        className={`sidebar-foot__update-progress${value === null ? " is-indeterminate" : ""}`}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value ?? undefined}
        title={label}
      >
        <svg className="sidebar-foot__update-ring" viewBox="0 0 24 24" aria-hidden="true">
          <rect className="sidebar-foot__update-track" x="0.75" y="0.75" width="22.5" height="22.5" rx="6.25" pathLength="100" />
          <rect
            className="sidebar-foot__update-fill"
            x="0.75"
            y="0.75"
            width="22.5"
            height="22.5"
            rx="6.25"
            pathLength="100"
            style={value === null ? undefined : { strokeDasharray: `${value} 100` }}
          />
        </svg>
        <DownloadSimple size={14} />
      </div>
    </div>
  );
}

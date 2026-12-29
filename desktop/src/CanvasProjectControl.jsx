import { useEffect, useId, useState } from "react";
import { FolderSimple, FolderSimplePlus } from "@phosphor-icons/react";
import { getCanvasPlacement } from "./workspaceProviderClient";
import { PopupMenu } from "./PopupMenu";
import { canvasProjectControlActionLabel, canvasProjectControlLabel } from "./canvasPlacement";

export function CanvasProjectControl({
  title = "Canvas",
  isPublished = false,
  fileId,
  placement,
  setPlacements,
  disabled: locked = false,
  projects = [],
  state = "idle",
  error: operationError = "",
  onSelectProject,
}) {
  const errorId = useId();
  const [loadError, setLoadError] = useState("");
  // A published preview may never have been opened in the inspector. Cache
  // even an empty result so moving between the two views doesn't refetch it.
  const needsPlacement = Boolean(fileId && isPublished && placement === undefined);
  useEffect(() => {
    if (!needsPlacement) return;
    let cancelled = false;
    setLoadError("");
    getCanvasPlacement(fileId).then(({ placement: result }) => {
      if (!cancelled) setPlacements((current) => fileId in current ? current : { ...current, [fileId]: result || null });
    }).catch((error) => {
      if (!cancelled) setLoadError(error?.message || "Project placement is unavailable.");
    });
    return () => { cancelled = true; };
  }, [fileId, needsPlacement, setPlacements]);
  const error = operationError || (needsPlacement ? loadError : "");
  const isBusy = state === "loading" || state === "placing" || (needsPlacement && !loadError);
  const hasPlacement = Boolean(placement?.project);
  const label = canvasProjectControlLabel(placement, isBusy);
  const actionLabel = canvasProjectControlActionLabel(title, placement);
  const otherProjects = projects.filter((project) => !hasPlacement
    || project.providerId !== placement.project.providerId
    || project.id !== placement.project.id);
  const disabled = locked || !isPublished || isBusy || !otherProjects.length;
  const statusTitle = error
    || (!isPublished ? `Publish ${title} to add it to a Project` : !otherProjects.length ? "No other Projects available" : actionLabel);

  return (
    <span className="canvas-project">
      <PopupMenu
        label={actionLabel}
        portal
        placement="bottom-start"
        surfaceClassName="canvas-project__popup"
        items={otherProjects.map((project) => ({
          id: `${project.providerId}:${project.id}`,
          label: project.name,
          icon: FolderSimple,
          onSelect: () => onSelectProject(project),
        }))}
        trigger={(triggerProps) => (
          <button
            type="button"
            {...triggerProps}
            className={`ow-button ow-button--secondary ow-button--sm canvas-project__button${state === "error" ? " is-error" : ""}${hasPlacement ? " has-placement" : ""}`}
            disabled={disabled}
            aria-busy={isBusy || undefined}
            aria-label={actionLabel}
            aria-describedby={error ? errorId : undefined}
            title={statusTitle}
          >
            <FolderSimplePlus size={14} weight="bold" aria-hidden="true" />
            <span>{label}</span>
          </button>
        )}
      />
      {error ? <span id={errorId} className="canvas-project__error" role="alert">{error}</span> : null}
    </span>
  );
}

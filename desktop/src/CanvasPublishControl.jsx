import { Check, LinkSimple, UploadSimple } from "@phosphor-icons/react";
import { Button } from "./Button";

export function CanvasPublishControl({
  title = "Canvas",
  publication,
  state = "idle",
  error = "",
  copied = false,
  disabled = false,
  onPublish,
  onCopy,
  onUnpublish,
}) {
  const isLive = Boolean(publication?.live);
  const isBusy = state === "publishing" || state === "unpublishing";
  const busyLabel = isLive ? "Unpublishing…" : "Publishing…";

  if (!isLive || isBusy) {
    const actionLabel = isBusy
      ? (isLive ? `Unpublishing ${title}` : `Publishing ${title}`)
      : state === "error"
        ? `Retry publishing ${title}`
        : `Publish ${title}`;
    return (
      <Button
        variant="secondary"
        size="sm"
        className={`canvas-publish__button${state === "error" ? " is-error" : ""}`}
        disabled={isBusy || disabled}
        onClick={onPublish}
        aria-busy={isBusy || undefined}
        aria-label={actionLabel}
        title={error || actionLabel}
      >
        {!isBusy ? <UploadSimple size={14} weight="bold" aria-hidden="true" /> : null}
        {isBusy ? busyLabel : "Publish"}
      </Button>
    );
  }

  const copyLabel = copied ? `Copied link for ${title}` : `Copy link for ${title}`;
  return (
    <span className="canvas-publish__published" aria-label={`${title} is published`}>
      <Button
        variant="ghost"
        size="sm"
        className="canvas-publish__state"
        disabled={disabled}
        onClick={onUnpublish}
        aria-label={`Unpublish ${title}`}
        title={error || `Unpublish ${title}`}
      >
        <span className="canvas-publish__status" aria-hidden="true" />
        Published
      </Button>
      <button
        type="button"
        className={`canvas-publish__link${copied ? " is-copied" : ""}`}
        onClick={onCopy}
        aria-label={copyLabel}
        title={copyLabel}
      >
        <span data-state="idle"><LinkSimple size={12} weight="bold" /></span>
        <span data-state="copied" aria-hidden={!copied}><Check size={12} weight="bold" /></span>
      </button>
    </span>
  );
}

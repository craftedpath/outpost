import { Button } from "./Button";
import { Toast } from "./Toast";

export function ArchiveToast({ title, remainingMs, durationMs, onUndo, label = "Chat closed" }) {
  const seconds = Math.max(1, Math.ceil(remainingMs / 1000));
  const progress = Math.max(0, Math.min(1, remainingMs / durationMs));
  return (
    <Toast className="archive-toast" title={label} detail={title}>
      <Button
        variant="secondary"
        size="sm"
        className="archive-toast__undo"
        onClick={onUndo}
        aria-label={`Undo close, ${seconds} seconds remaining`}
      >
        Undo
        <span className="archive-toast__count" style={{ "--progress": progress }} aria-hidden="true">{seconds}</span>
      </Button>
    </Toast>
  );
}

import { useEffect } from "react";
import { Button } from "./Button";
import { MotionBackdrop } from "./Motion";
import { PopupSurface } from "./PopupSurface";

const SHOWN = 6;

/**
 * Asks before a merge deletes a cloud machine that still has files Git
 * ignores, or one that could not be checked for them (`problem`).
 */
export function CloudMergeWarning({ base, files = [], problem = "", onCancel, onMerge }) {
  useEffect(() => {
    const escape = (event) => { if (event.key === "Escape") onCancel(); };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [onCancel]);

  const one = files.length === 1;
  return (
    <MotionBackdrop className="modal-backdrop teammate-delete-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <PopupSurface variant="modal" as="section" className="teammate-delete-dialog section-delete-dialog cloud-merge-warning" role="alertdialog" aria-modal="true" aria-labelledby="cloud-merge-title" aria-describedby="cloud-merge-body">
        <div>
          <h2 id="cloud-merge-title">{problem ? "Merge without checking for ignored files?" : `Merge without ${one ? "this file" : `these ${files.length} files`}?`}</h2>
          <p id="cloud-merge-body">
            {problem
              ? `Merging deletes this thread's cloud machine, and any files there that Git ignores. Outpost could not check for them: ${problem}`
              : `Git ignores ${one ? "it, so it" : "them, so they"} won't reach ${base}. Merging deletes the cloud machine and ${one ? "this file" : "these files"} with it. To keep ${one ? "it" : "any"}, cancel and ask the agent to commit ${one ? "it" : "them"}.`}
          </p>
          {files.length > 0 && (
            <ul className="cloud-merge-warning__files">
              {files.slice(0, SHOWN).map((file) => <li key={file} title={file}>{file}</li>)}
              {files.length > SHOWN && <li>{files.length - SHOWN} more</li>}
            </ul>
          )}
        </div>
        <div className="teammate-delete-dialog__actions">
          <Button onClick={onCancel} autoFocus>Cancel</Button>
          <Button variant="danger" onClick={onMerge}>Merge and delete</Button>
        </div>
      </PopupSurface>
    </MotionBackdrop>
  );
}

import { useState } from "react";
import { Button } from "./Button";
import { MemoryEntries } from "./MemoryEntries";
import { Popup } from "./Popup";

export function RecordMemoryDialog({ providerId, recordId, title, onClose, onSaved }) {
  // The entry form has its own Cancel and Save, so the dialog's Close row steps aside while it is open.
  const [editing, setEditing] = useState(false);
  return (
    <Popup open title={`${title} agent memory`} className="record-memory-dialog" onClose={() => onClose?.()} showTitle>
      <div className="record-memory-dialog__body">
        <p className="record-memory-dialog__note">Outpost reads these in threads linked to {title}. Keep sheets, accounts, and project decisions here.</p>
        <MemoryEntries providerId={providerId} recordId={recordId} onChanged={onSaved} onEditingChange={setEditing} />
      </div>
      {editing ? null : (
        <footer className="workspace-database-popup__footer">
          <Button onClick={onClose}>Close</Button>
        </footer>
      )}
    </Popup>
  );
}

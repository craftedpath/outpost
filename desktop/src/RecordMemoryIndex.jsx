import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "./Button";
import { RecordMemoryDialog } from "./RecordMemoryDialog";
import { getWorkspaceMemory } from "./workspaceProviderClient";

/** The rows (Projects and the like) that have their own memory; each opens that row's entries. */
export function RecordMemoryIndex({ connected = true }) {
  const [records, setRecords] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);
  const triggers = useRef({});
  const mounted = useRef(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const result = await getWorkspaceMemory();
      if (!mounted.current) return;
      setRecords(result?.recordMemoryIndex || []);
      setLoaded(true);
    } catch (loadError) {
      if (mounted.current) setError(loadError.message || "Project memory could not open.");
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    if (connected) load();
    return () => { mounted.current = false; };
  }, [connected, load]);

  if (!connected) return null;

  return (
    <div className="memory-entries">
      {loaded && !records.length ? <p className="memory-entries__empty">No Project has its own memory yet. Ask Outpost to remember something for a Project, or use Agent memory on its page.</p> : null}
      {records.length ? (
        <ul className="memory-entries__list">
          {records.map((record) => (
            <li key={record.recordId}>
              <button
                type="button"
                ref={(node) => { triggers.current[record.recordId] = node; }}
                className="memory-entries__row"
                onClick={() => setOpen(record)}
              >
                <span className="memory-entries__description">{record.title || "Untitled"}</span>
                <span className="memory-entries__meta">{record.database}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="workspace-database-error" role="alert">{error}</p> : null}
      {error ? <Button variant="text" onClick={load}>Try again</Button> : null}
      {open ? (
        <RecordMemoryDialog
          key={open.recordId}
          recordId={open.recordId}
          title={open.title || "Untitled"}
          onClose={() => {
            const trigger = triggers.current[open.recordId];
            setOpen(null);
            load();
            trigger?.focus();
          }}
        />
      ) : null}
    </div>
  );
}

import { useEffect, useState } from "react";
import { Button } from "./Button";
import { Input, Field } from "./Input";
import { CustomSelect } from "./CustomSelect";
import { DataInput, options } from "./ProjectData";
import { routineProject, routineOwnerKind } from "./routineSchedule";

const accessOptions = [
  { value: "", label: "No access" },
  { value: "read", label: "Read" },
  { value: "edit", label: "Edit rows" },
];
const call = (args) => window.outpost.projectData(args);
export function RoutineData({ routine, owner, onChange, resolveDataRun }) {
  const project = routineProject(owner, routine)?.id || null;
  const folder = !project && routineOwnerKind(owner) === "codebase" ? owner.id : null;
  const [open, setOpen] = useState(!!routine.tracking);
  const [snapshot, setSnapshot] = useState(null);
  const [sources, setSources] = useState([]);
  const [bindings, setBindings] = useState([]);
  const [defs, setDefs] = useState([]);
  const [values, setValues] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [retry, setRetry] = useState(0);
  const [preview, setPreview] = useState(null);
  const profile = snapshot?.profile;
  const checkpoint = snapshot?.checkpoint;
  const openRun = resolveDataRun?.(checkpoint?.last_run_id);
  const moved = profile && (profile.scope_record_id !== project || profile.folder_id !== folder);
  const send = (action, body) => call({ routine: routine.id, action, body });
  useEffect(() => {
    if (!open) return;
    let live = true;
    setSnapshot(null);
    setError("");
    setPreview(null);
    setNote("");
    Promise.all([send("profile"), project ? call({ action: "list", project }) : { databases: [] }])
      .then(([data, list]) => {
        if (!live) return;
        const current = data.profile;
        setSnapshot(data);
        setSources(list.databases);
        setBindings(current?.scope_record_id === project ? current.bindings : []);
        setDefs(current?.setting_definitions || []);
        setValues(current?.settings || {});
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [routine.id, project, folder, open, retry]);
  async function perform(fn) {
    setError("");
    setNote("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function save() {
    if (
      moved &&
      !window.confirm(
        "Reset progress and replace database access for this schedule? Existing rows will stay in their original Project.",
      )
    )
      return;
    perform(async () => {
      const settings = Object.fromEntries(defs.map((d) => [d.key, values[d.key]]));
      let data;
      try {
        data = await send("configure", {
          revision: profile?.revision || 0,
          name: routine.name || "New schedule",
          scope_record_id: project,
          folder_id: folder,
          bindings,
          settings,
          setting_definitions: defs,
          ...(moved ? { reset_progress: true, checkpoint_revision: checkpoint.revision } : {}),
        });
      } catch (error) {
        if (!profile) onChange({ enabled: false });
        throw error;
      }
      setSnapshot(data);
      onChange({ tracking: true });
      setNote("Saved for the next run.");
    });
  }
  function change(key, patch) {
    setDefs(defs.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  }
  function reset() {
    if (
      !window.confirm(
        "Reset progress? The next run will start from the beginning. Settings and rows will stay intact.",
      )
    )
      return;
    perform(async () => {
      const cp = await send("reset", { revision: checkpoint.revision });
      setSnapshot({ ...snapshot, checkpoint: cp });
      setNote("Progress reset.");
    });
  }
  if (!open) return <Button onClick={() => setOpen(true)}>Set up tracking</Button>;
  return (
    <div className="project-data">
      {snapshot && (
        <>
          {profile?.suspended_at && !moved && (
            <p role="alert">Tracking is paused. Review access and save to resume.</p>
          )}
          {moved && <p role="alert">This schedule moved. Review access and reset progress before its next run.</p>}
          {sources.length > 0 ? (
            <strong>Project databases</strong>
          ) : (
            <small>
              {project
                ? "Create a database in your Project to share rows."
                : "Choose a Project to share rows between schedules."}
            </small>
          )}
          {sources.map((d) => {
            const access = bindings.find((b) => b.database_id === d.id)?.access || "";
            return (
              <div className="data-tools" key={d.id}>
                <span>
                  {d.plural_name}
                  {d.deleted_at ? " · Archived" : ""}
                </span>
                {d.deleted_at ? (
                  access && (
                    <Button onClick={() => setBindings(bindings.filter((b) => b.database_id !== d.id))}>
                      Remove access
                    </Button>
                  )
                ) : (
                  <CustomSelect
                    variant="plain"
                    label={d.plural_name + " access"}
                    options={accessOptions}
                    value={access}
                    onChange={(v) => {
                      setBindings([
                        ...bindings.filter((b) => b.database_id !== d.id),
                        ...(v ? [{ database_id: d.id, access: v }] : []),
                      ]);
                      setPreview(null);
                    }}
                  />
                )}
                {access && !d.deleted_at && (
                  <Button
                    variant="text"
                    onClick={() =>
                      perform(async () => {
                        const result = await call({ action: "query", project, database: d.id, body: { limit: 5 } });
                        setPreview({ id: d.id, titles: result.records.map((r) => r.title) });
                      })
                    }
                  >
                    Preview rows
                  </Button>
                )}
                {preview?.id === d.id && <small>{preview.titles.join(", ") || "No rows yet."}</small>}
              </div>
            );
          })}
          <strong>Settings</strong>
          {defs.map((d, i) => (
            <div key={d.key} className="data-property">
              <div className="data-tools">
                <Input
                  aria-label="Setting name"
                  placeholder="Setting name, including units"
                  value={d.label}
                  onChange={(e) => change(d.key, { label: e.target.value })}
                />
                <CustomSelect
                  variant="plain"
                  label="Setting type"
                  value={d.type}
                  options={options(["text", "integer", "boolean", "select"])}
                  onChange={(type) => {
                    setDefs(defs.map((x) => (x === d ? { key: d.key, label: d.label, type } : x)));
                    setValues({ ...values, [d.key]: type === "boolean" ? false : type === "integer" ? 0 : "" });
                  }}
                />
                <Button variant="text" onClick={() => setDefs(defs.filter((_, index) => i !== index))}>
                  Remove
                </Button>
              </div>
              {d.type === "select" && (
                <Input
                  aria-label="Choices"
                  placeholder="Choices, separated by commas"
                  defaultValue={d.options?.join(", ")}
                  onChange={(e) =>
                    change(d.key, {
                      options: e.target.value
                        .split(",")
                        .map((v) => v.trim())
                        .filter(Boolean),
                    })
                  }
                />
              )}
              {d.type === "integer" && (
                <div className="data-tools">
                  {["min", "max"].map((k) => (
                    <Input
                      key={k}
                      aria-label={k}
                      type="number"
                      placeholder={k}
                      value={d[k] ?? ""}
                      onChange={(e) => change(d.key, { [k]: e.target.value ? Number(e.target.value) : null })}
                    />
                  ))}
                </div>
              )}
              {d.default != null && <small>Default value {String(d.default)}</small>}
              <Field label="Value">
                <DataInput
                  property={{ ...d, name: d.label || "Setting" }}
                  value={values[d.key]}
                  onChange={(v) => setValues({ ...values, [d.key]: v })}
                />
              </Field>
            </div>
          ))}
          <div className="data-tools">
            <Button
              onClick={() =>
                setDefs([
                  ...defs,
                  { label: "", key: "setting_" + crypto.randomUUID().replaceAll("-", ""), type: "text" },
                ])
              }
            >
              Add setting
            </Button>
            <Button variant="primary" disabled={busy || !routine.name.trim()} onClick={save}>
              {moved ? "Reset and save" : "Save tracking"}
            </Button>
          </div>
          {checkpoint && (
            <>
              <strong>Progress</strong>
              <small>
                {checkpoint.summary || "No saved progress."}{" "}
                {checkpoint.updated_at && new Date(checkpoint.updated_at).toLocaleString()}
              </small>
              <div className="data-tools">
                <Button variant="text" disabled={busy} onClick={() => setRetry(retry + 1)}>
                  Reload
                </Button>
                {openRun && (
                  <Button variant="text" onClick={openRun}>
                    Open run
                  </Button>
                )}
                {checkpoint.summary && (
                  <Button disabled={busy} onClick={reset}>
                    Reset progress
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}
      {error && (
        <p role="alert">
          {error} <Button onClick={() => setRetry(retry + 1)}>Reload</Button>
        </p>
      )}
      {note && <small role="status">{note}</small>}
    </div>
  );
}

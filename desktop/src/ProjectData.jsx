import { useEffect, useState } from "react";
import { Plus, X } from "@phosphor-icons/react";
import { APP_NAME, currentAppName } from "./appIdentity";
import { Button } from "./Button";
import { Input, Field } from "./Input";
import { Popup } from "./Popup";
import { CustomSelect } from "./CustomSelect";

export const options = (values) =>
  values.map((value) => ({
    value,
    label: String(value)
      .replaceAll("_", " ")
      .replace(/^./, (c) => c.toUpperCase()),
  }));
const types = ["text", "long_text", "number", "currency", "date", "datetime", "select", "boolean", "email", "url"];
const blankProperty = () => ({ name: "", type: "text", required: false, choices: "" });
const choices = (text) => [
  ...new Set(
    text
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean),
  ),
];
const readable = (v) => (v == null ? "" : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v));
const lastSelected = new Map();

export function DataInput({ property: p, value, onChange }) {
  if (p.type === "select" || p.type === "boolean") {
    const values = p.type === "boolean" ? [true, false] : p.config?.options || p.options || [];
    return (
      <CustomSelect
        variant="plain"
        label={p.name}
        value={value ?? ""}
        options={[{ value: "", label: "Choose…" }, ...values.map((v) => ({ value: v, label: readable(v) }))]}
        onChange={(v) => onChange(v === "" ? null : v)}
      />
    );
  }
  const numeric = ["number", "currency", "integer"].includes(p.type);
  const dateTime = p.type === "datetime";
  const date = dateTime && value ? new Date(value) : null;
  const local =
    date && !isNaN(date)
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      : value;
  return (
    <Input
      aria-label={p.name}
      kind={p.type === "long_text" ? "long" : "short"}
      type={
        numeric ? "number" : dateTime ? "datetime-local" : ["date", "email", "url"].includes(p.type) ? p.type : "text"
      }
      value={local ?? ""}
      min={p.min}
      max={p.max}
      onChange={(e) => {
        const v = e.target.value;
        onChange(!v ? null : numeric ? Number(v) : dateTime ? new Date(v).toISOString() : v);
      }}
    />
  );
}

function NewDatabase({ save, busy }) {
  const [name, setName] = useState("");
  const [plural, setPlural] = useState("");
  const [props, setProps] = useState([]);
  function change(i, patch) {
    setProps(props.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  }
  const identity = props.find((p) => p.identity);
  return (
    <>
      <div className="data-tools">
        <Field label="Singular">
          <Input autoFocus value={name} placeholder="Creator" onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Plural">
          <Input value={plural} placeholder="Creators" onChange={(e) => setPlural(e.target.value)} />
        </Field>
      </div>
      <small>Every row has a title. Add the properties you want to track.</small>
      {props.map((p, i) => (
        <div key={i} className="data-property">
          <div className="data-tools">
            <Input
              aria-label="Property name"
              placeholder="Property name"
              value={p.name}
              onChange={(e) => change(i, { name: e.target.value })}
            />
            <CustomSelect
              variant="plain"
              label="Property type"
              value={p.type}
              options={options(types)}
              onChange={(type) => change(i, { type, identity: false })}
            />
            <label>
              <input
                type="checkbox"
                checked={p.required}
                disabled={!!p.identity}
                onChange={(e) => change(i, { required: e.target.checked })}
              />{" "}
              Required
            </label>
            <button
              className="icon-button"
              aria-label="Remove property"
              onClick={() => setProps(props.filter((_, j) => j !== i))}
            >
              <X size={14} />
            </button>
          </div>
          {p.type === "select" && (
            <Input
              placeholder="Choices, separated by commas"
              aria-label="Choices"
              value={p.choices}
              onChange={(e) => change(i, { choices: e.target.value })}
            />
          )}
        </div>
      ))}
      <Button variant="text" onClick={() => setProps([...props, blankProperty()])}>
        <Plus size={14} /> Add property
      </Button>
      {props.some((p) => p.type === "text" && p.name) && (
        <div className="data-tools">
          Prevent duplicates by
          <CustomSelect
            variant="plain"
            label="Prevent duplicates by"
            value={String(props.indexOf(identity))}
            options={[
              { value: "-1", label: "None" },
              ...props.flatMap((p, i) => (p.type === "text" && p.name ? [{ value: String(i), label: p.name }] : [])),
            ]}
            onChange={(v) =>
              setProps(
                props.map((p, i) => ({ ...p, identity: i === Number(v), required: i === Number(v) || p.required })),
              )
            }
          />
          {identity && (
            <CustomSelect
              variant="plain"
              label="Matching rule"
              value={identity.normalization || "trim"}
              options={[
                { value: "trim", label: "Exact, trim spaces" },
                { value: "casefold", label: "Ignore case" },
                { value: "handle", label: "Ignore case and @" },
              ]}
              onChange={(normalization) => change(props.indexOf(identity), { normalization })}
            />
          )}
        </div>
      )}
      {identity && (
        <small>
          {identity.name} is required.{" "}
          {identity.normalization === "handle"
            ? "@Studio and studio match."
            : identity.normalization === "casefold"
              ? "Studio and studio match."
              : "Studio and studio are distinct."}
        </small>
      )}
      <Button
        variant="primary"
        disabled={
          busy ||
          !name.trim() ||
          !plural.trim() ||
          props.some((p) => !p.name.trim() || (p.type === "select" && !choices(p.choices).length))
        }
        onClick={() =>
          save({
            name,
            plural_name: plural,
            properties: props.map(({ choices: text, ...p }) => ({
              ...p,
              options: p.type === "select" ? choices(text) : [],
            })),
          })
        }
      >
        Create database
      </Button>
    </>
  );
}

function RowEditor({ draft, setDraft, schema, save, busy, open, resolveDataRun }) {
  const { record, events, original } = draft;
  const archived = !!record.archived_at;
  const set = (change) => setDraft({ ...draft, record: { ...record, ...change } });
  return (
    <>
      <Field label="Title">
        <Input disabled={archived} autoFocus value={record.title} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      {schema.layout.map((section) =>
        section.type === "properties" ? (
          section.keys.map((key) => {
            const p = schema.properties.find((prop) => prop.key === key);
            return p ? (
              <Field key={key} label={p.name + (p.required ? " *" : "")}>
                {archived ? (
                  <span>{readable(record.data[key]) || "Empty"}</span>
                ) : (
                  <DataInput
                    property={p}
                    value={record.data[key]}
                    onChange={(v) => set({ data: { ...record.data, [key]: v } })}
                  />
                )}
              </Field>
            ) : null;
          })
        ) : section.type === "activity" && events.length ? (
          <details key="activity">
            <summary>Activity</summary>
            {events.map((e, i) => {
              const openRun = resolveDataRun?.(e.payload.run_id);
              return (
                <p key={i}>
                  {e.payload.routine_name || currentAppName(e.payload.actor) || APP_NAME} · {new Date(e.created_at).toLocaleString()}
                  <br />
                  {e.event_type.replace("record.", "").replace("_row", "")}{" "}
                  {e.payload.changed_keys
                    ?.map((k) => (k === "$title" ? "Title" : schema.properties.find((p) => p.key === k)?.name))
                    .join(", ")}
                  {openRun && (
                    <Button variant="text" onClick={openRun}>
                      Open run
                    </Button>
                  )}
                </p>
              );
            })}
          </details>
        ) : null,
      )}
      <div className="data-tools">
        {!archived && (
          <Button
            variant="primary"
            disabled={busy || !record.title.trim()}
            onClick={() =>
              save(record.id ? "patch" : "insert", {
                title: record.title,
                revision: record.revision,
                data: Object.fromEntries(Object.entries(record.data).filter(([k, v]) => v !== original?.data[k])),
              })
            }
          >
            Save
          </Button>
        )}
        {record.id && (
          <Button
            disabled={busy}
            onClick={() => save(archived ? "restore_row" : "archive_row", { revision: record.revision })}
          >
            {archived ? "Restore" : "Archive"}
          </Button>
        )}
        {record.id && !archived && (
          <Button variant="text" disabled={busy} onClick={() => open(record.id, true)}>
            Compare latest
          </Button>
        )}
      </div>
    </>
  );
}

function RowList({ schema, call, open, version }) {
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState([]);
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [cursors, setCursors] = useState([]);
  const cursor = cursors.at(-1) || null;
  const props = schema.properties;
  useEffect(() => {
    let live = true;
    setPage(null);
    setError("");
    const timer = setTimeout(
      () =>
        call("query", { search, filters, archived, cursor })
          .then((r) => {
            if (live) setPage(r);
          })
          .catch((e) => {
            if (live) setError(e.message);
          }),
      180,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [search, filters, archived, cursor, retry, version]);
  function filter(next) {
    setFilters(next);
    setCursors([]);
  }
  return (
    <>
      <div className="data-tools">
        <Input
          kind="search"
          aria-label="Search titles"
          placeholder={"Search " + schema.plural_name}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setCursors([]);
          }}
        />
        {props.length > 0 && (
          <Button onClick={() => filter([...filters, { key: props[0].key, operator: "not_empty" }])}>
            Add filter
          </Button>
        )}
        <Button
          onClick={() => {
            setArchived(!archived);
            setCursors([]);
          }}
        >
          {archived ? "Show active" : "Show archived"}
        </Button>
        {(filters.length > 0 || search) && (
          <Button
            variant="text"
            onClick={() => {
              setSearch("");
              filter([]);
            }}
          >
            Clear filters
          </Button>
        )}
      </div>
      {filters.map((f, i) => {
        const p = props.find((p) => p.key === f.key);
        const change = (patch) => filter(filters.map((o, j) => (i === j ? { ...o, ...patch } : o)));
        const ops = [
          "equals",
          "empty",
          "not_empty",
          ...(["date", "datetime", "number", "currency"].includes(p.type) ? ["lt", "lte", "gt", "gte"] : []),
        ];
        return (
          <div key={i} className="data-tools">
            <CustomSelect
              variant="plain"
              label="Filter property"
              options={props.map((p) => ({ label: p.name, value: p.key }))}
              value={f.key}
              onChange={(key) => change({ key, operator: "not_empty", value: null })}
            />
            <CustomSelect
              variant="plain"
              label="Comparison"
              value={f.operator}
              options={ops.map((value) => ({
                value,
                label: {
                  lt: "Less than",
                  lte: "At most",
                  gt: "Greater than",
                  gte: "At least",
                  equals: "Equals",
                  empty: "Is empty",
                  not_empty: "Has a value",
                }[value],
              }))}
              onChange={(operator) => change({ operator })}
            />
            {!f.operator.endsWith("empty") && (
              <DataInput property={p} value={f.value} onChange={(value) => change({ value })} />
            )}
            <button
              className="icon-button"
              aria-label="Remove filter"
              onClick={() => filter(filters.filter((_, j) => j !== i))}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
      {error ? (
        <p role="alert">
          {error} <Button onClick={() => setRetry(retry + 1)}>Retry</Button>
        </p>
      ) : !page ? (
        <small>Loading…</small>
      ) : (
        <>
          {page.records.length ? (
            <div className="data-table">
              <table>
                <thead>
                  <tr>
                    <th>{schema.name}</th>
                    {props.map((p) => (
                      <th key={p.key}>{p.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {page.records.map((r) => (
                    <tr key={r.id} onClick={() => open(r.id)}>
                      <td>
                        <button>{r.title}</button>
                      </td>
                      {props.map((p) => (
                        <td key={p.key}>
                          {p.type === "datetime" && r.data[p.key]
                            ? new Date(r.data[p.key]).toLocaleString()
                            : readable(r.data[p.key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>
              {search || filters.length
                ? "No matches."
                : archived
                  ? "Nothing archived."
                  : "No " + schema.plural_name + " yet."}
            </p>
          )}
          <div className="data-tools">
            {cursor && <Button onClick={() => setCursors(cursors.slice(0, -1))}>Previous</Button>}
            {page.next_cursor && <Button onClick={() => setCursors([...cursors, page.next_cursor])}>Next</Button>}
          </div>
        </>
      )}
    </>
  );
}

export function ProjectData({ project, initialCreate, onRefresh, resolveDataRun }) {
  const [items, setItems] = useState([]);
  const [id, setId] = useState(lastSelected.get(project) || "");
  const [schema, setSchema] = useState(null);
  const [modal, setModal] = useState(initialCreate ? "create" : "");
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const active = items.filter((d) => !d.deleted_at);
  const call = (action, body, database = id, row) =>
    window.outpost.projectData({ action, body, project, database, row });
  useEffect(() => {
    let live = true;
    if (schema?.id !== id) setSchema(null);
    call("list")
      .then(async ({ databases }) => {
        if (!live) return;
        setItems(databases);
        const available = databases.filter((d) => !d.deleted_at);
        const selected = available.find((d) => d.id === id) || available[0];
        if (!selected) {
          setId("");
          return;
        }
        if (id !== selected.id) {
          setId(selected.id);
          return;
        }
        lastSelected.set(project, id);
        const result = await call("schema");
        if (live) setSchema(result.database);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [id, version]);
  async function perform(fn) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function refresh() {
    setVersion((v) => v + 1);
    onRefresh();
  }
  function close() {
    setModal("");
    setError("");
    setDraft(null);
  }
  function open(row, compare = false) {
    perform(async () => {
      const result = await call("show", {}, id, row);
      if (compare) {
        const changed = schema.properties
          .filter((p) => draft.original.data[p.key] !== result.record.data[p.key])
          .map((p) => p.name);
        if (draft.original.title !== result.record.title) changed.push("Title");
        if (!changed.length && result.record.revision === draft.original.revision) {
          setError("You have the latest version.");
          return;
        }
        if (!window.confirm("Changed fields: " + changed.join(", ") + ". Reapply your edits to the latest version?"))
          return;
        const edits = Object.entries(draft.record.data).filter(([k, v]) => draft.original.data[k] !== v);
        const latest = result.record;
        result.record = {
          ...latest,
          title: draft.original.title === draft.record.title ? latest.title : draft.record.title,
          data: { ...latest.data, ...Object.fromEntries(edits) },
        };
        result.original = latest;
      }
      setDraft({ ...result, original: result.original || result.record });
      setModal("row");
    });
  }
  const message = error && <p role="alert">{error}</p>;
  return (
    <div className="project-data">
      <div className="data-tools">
        {active.length > 0 && (
          <CustomSelect
            variant="plain"
            label="Database"
            value={id}
            options={active.map((d) => ({ value: d.id, label: d.plural_name + " · " + d.records_count }))}
            onChange={(v) => {
              setId(v);
              setError("");
            }}
          />
        )}
        {schema && (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => {
              setDraft({ record: { title: "", data: {} }, events: [] });
              setModal("row");
            }}
          >
            <Plus size={14} />
            New {schema.name}
          </Button>
        )}
        <Button onClick={() => setModal("create")}>New database</Button>
        <Button variant="text" onClick={() => setModal("manage")}>
          Manage databases
        </Button>
      </div>
      {!modal && error && (
        <div>
          {message}
          <Button
            onClick={() => {
              setError("");
              refresh();
            }}
          >
            Retry
          </Button>
        </div>
      )}
      {schema && <RowList key={id} {...{ schema, call, open, version }} />}
      <Popup
        open={!!modal}
        title={modal === "create" ? "New database" : modal === "manage" ? "Manage databases" : schema?.name || "Row"}
        className="data-dialog"
        showTitle
        onClose={() => {
          if (!busy) close();
        }}
      >
        {modal === "create" && (
          <NewDatabase
            busy={busy}
            save={(body) =>
              perform(async () => {
                const r = await call("create", body);
                setId(r.database.id);
                close();
                refresh();
              })
            }
          />
        )}
        {modal === "manage" &&
          items.map((d) => (
            <div key={d.id} className="data-tools">
              <strong>{d.plural_name}</strong>
              <small>{d.routines.join(", ")}</small>
              <Button
                disabled={busy}
                onClick={() =>
                  perform(async () => {
                    if (
                      !d.deleted_at &&
                      !window.confirm(
                        "Archive " + d.plural_name + "? Linked schedules will stop until you restore or rebind them.",
                      )
                    )
                      return;
                    await call(d.deleted_at ? "restore" : "archive", {}, d.id);
                    close();
                    refresh();
                  })
                }
              >
                {d.deleted_at ? "Restore" : "Archive"}
              </Button>
            </div>
          ))}
        {modal === "row" && draft && schema && (
          <RowEditor
            {...{ schema, draft, setDraft, open, busy, resolveDataRun }}
            save={(action, body) =>
              perform(async () => {
                const result = await call(action, body, id, draft.record.id);
                if (result.conflict) {
                  setDraft({ ...draft, duplicate: result.conflict.existing_id });
                  setError(result.conflict.message);
                  return;
                }
                close();
                refresh();
              })
            }
          />
        )}
        {modal && message}
        {draft?.duplicate && (
          <Button disabled={busy} onClick={() => open(draft.duplicate)}>
            Open existing {schema.name}
          </Button>
        )}
      </Popup>
    </div>
  );
}

import { APP_NAME, currentAppName } from "./appIdentity";
import { AppHeader } from "./AppHeader";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CalendarBlank,
  CaretDown,
  CaretUp,
  CheckSquare,
  Circle,
  Clock,
  CurrencyDollar,
  Database,
  EnvelopeSimple,
  Flag,
  GearSix,
  Hash,
  LinkSimple,
  ListChecks,
  Plus,
  TextT,
  Trash,
  User,
} from "@phosphor-icons/react";
import { MotionToggle } from "./Motion";
import { Button } from "./Button";
import { CustomSelect } from "./CustomSelect";
import { Field, Input } from "./Input";
import { FormBuilderPage } from "./FormBuilderPage";
import { Popup } from "./Popup";
import { SectionHeading } from "./SectionHeading";
import { selectTone } from "./propertyTone";
import {
  addDatabaseProperty,
  createDatabase,
  createDatabaseRecord,
  createRelationType,
  deleteDatabaseRecord,
  getDatabaseRecord,
  listDatabaseRecords,
  publishDatabaseRecordForm,
  unpublishDatabaseRecordForm,
  updateDatabase,
  updateDatabaseLayout,
  updateDatabaseRecord,
  updateDatabaseRecordFormDestinations,
} from "./workspaceProviderClient";

const SETTINGS_TABS = [
  { id: "general", label: "General" },
  { id: "properties", label: "Properties" },
  { id: "layout", label: "Layout" },
  { id: "relations", label: "Relations" },
  { id: "agent", label: "Agent" },
];

const GENERAL_CAPABILITIES = ["public_submission", "form_builder", "publishable"];
const LAYOUT_CAPABILITIES = ["rich_document", "file_attachments", "commentable"];
const AGENT_CAPABILITIES = ["agent_executable", "published_canvases", "agent_memory"];

const PROPERTY_TYPE_LABELS = {
  text: "Text",
  long_text: "Long text",
  number: "Number",
  currency: "Currency",
  date: "Date",
  datetime: "Date and time",
  boolean: "Boolean",
  select: "Select",
  multi_select: "Multi-select",
  email: "Email",
  url: "URL",
  user: "User",
};

const CAPABILITY_LABELS = {
  public_submission: "Public access",
  form_builder: "Form submissions",
  publishable: "Publishing",
  rich_document: "Rich document",
  file_attachments: "File attachments",
  commentable: "Comments",
  agent_executable: "Agents can run this",
  published_canvases: "Published canvases",
  agent_memory: "Agent memory",
};

const CAPABILITY_DETAILS = {
  agent_memory: "Each row keeps its own notes, such as sheets and accounts, that the agent reads in every thread for that row.",
};

function capabilityNames(database) {
  return (database?.capabilities || []).map((capability) => capability.name || capability).filter(Boolean);
}

function layoutSectionTitle(section) {
  if (!section) return "";
  if (section.type === "relations" && /page/i.test(section.title || "")) return "Related";
  return section.title || "";
}

function isRecordEditorLayoutSection(section) {
  return section?.type && section.type !== "relations";
}

function propertyText(property) {
  return `${property?.key || ""} ${property?.name || ""}`;
}

function isStatusProperty(property) {
  return /status/i.test(propertyText(property));
}

function isPriorityProperty(property) {
  return /priority/i.test(propertyText(property));
}

function isDueProperty(property) {
  return /due/i.test(propertyText(property)) || property?.type === "date" || property?.type === "datetime";
}

function isDescriptionProperty(property) {
  return property?.type === "long_text" && /description|body|instructions/i.test(propertyText(property));
}

function editorPersistentProperties(properties) {
  const list = Array.isArray(properties) ? properties : [];
  const used = new Set();
  const pick = (match) => {
    const found = list.find((property) => !used.has(property.key) && match(property));
    if (found) {
      used.add(found.key);
    }
    return found;
  };
  return [pick(isStatusProperty), pick(isPriorityProperty), pick(isDueProperty)].filter(Boolean);
}

/** The long-text property a database keeps its rows' agent memory in. The agent maintains it, so editors leave it out. */
function agentMemoryPropertyKey(database) {
  const binding = (database?.capabilities || []).find((capability) => capability?.name === "agent_memory");
  return binding?.config?.memory_property || "";
}

function editorDescriptionProperty(properties, persistent, excludedKey = "") {
  const used = new Set([...(persistent || []).map((property) => property.key), excludedKey].filter(Boolean));
  const list = (Array.isArray(properties) ? properties : []).filter((property) => property.type === "long_text" && !used.has(property.key));
  return list.find((property) => isDescriptionProperty(property)) || list[0] || null;
}

const PRIORITY_ORDER = ["urgent", "high", "normal", "low"];

function selectOptions(property) {
  const options = Array.isArray(property.config?.options) ? [...property.config.options] : [];
  if (!isPriorityProperty(property)) {
    return options;
  }
  return options.sort((left, right) => {
    const leftRank = PRIORITY_ORDER.indexOf(String(left).toLowerCase());
    const rightRank = PRIORITY_ORDER.indexOf(String(right).toLowerCase());
    return (leftRank === -1 ? 99 : leftRank) - (rightRank === -1 ? 99 : rightRank);
  });
}

function PropertyIcon({ property }) {
  const key = `${property.key} ${property.name}`.toLowerCase();
  const Icon = property.type === "date" || key.includes("due")
    ? CalendarBlank
    : property.type === "datetime"
      ? Clock
      : property.type === "user" || key.includes("assign")
        ? User
        : property.type === "email"
          ? EnvelopeSimple
          : property.type === "url"
            ? LinkSimple
            : property.type === "currency"
              ? CurrencyDollar
              : property.type === "number"
                ? Hash
                : property.type === "boolean"
                  ? CheckSquare
                  : property.type === "multi_select"
                    ? ListChecks
                    : key.includes("priority")
                      ? Flag
                      : property.type === "select" || key.includes("status")
                        ? Circle
                        : TextT;
  return <Icon size={14} />;
}

function describeEvent(event, singular) {
  const actor = currentAppName(event.actor) || APP_NAME;
  if (event.type === "record.created") return `${actor} created this ${singular}`;
  if (event.type === "record.updated") return `${actor} updated this ${singular}`;
  if (event.type === "record.archived") return `${actor} deleted this ${singular}`;
  return `${actor} ${String(event.type || "").replaceAll(".", " ")}`.trim();
}

function eventTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function displayValue(property, data) {
  const value = data?.[property.key];
  if (Array.isArray(value)) return value.filter(Boolean).join(", ") || "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (value == null || value === "") return "—";
  return String(value);
}

function listColumns(database) {
  const viewColumns = database?.views?.[0]?.columns;
  const keys = Array.isArray(viewColumns) && viewColumns.length
    ? viewColumns.map((column) => (typeof column === "string" ? column : column?.key)).filter(Boolean)
    : (database?.properties || []).slice(0, 4).map((property) => property.key);
  return (database?.properties || []).filter((property) => keys.includes(property.key));
}

function PropertyLabel({ property, appearance }) {
  if (appearance === "field") return <span>{property.name}</span>;
  if (appearance === "body") {
    return (
      <span className="workspace-database-prop__label">
        <TextT size={14} />
        Description
      </span>
    );
  }
  return (
    <span className="workspace-database-prop__label">
      <PropertyIcon property={property} />
      {property.name}
    </span>
  );
}

function PropertyField({ property, value, onChange, appearance = "field" }) {
  const options = selectOptions(property);
  const compact = appearance === "compact";
  const body = appearance === "body";
  const priority = isPriorityProperty(property);
  const fieldClass = compact
    ? `workspace-database-prop is-${property.type}${priority ? " is-priority" : ""} is-${selectTone(value)}`
    : body
      ? "workspace-database-editor__body"
      : appearance === "block"
        ? "workspace-database-field workspace-database-block"
        : "workspace-database-field";
  if (property.type === "boolean") {
    return (
      <label className={fieldClass}>
        <PropertyLabel property={property} appearance={appearance} />
        <MotionToggle
          type="button"
          className={`toggle${value ? " is-on" : ""}`}
          aria-pressed={Boolean(value)}
          onClick={() => onChange(!value)}
        >
          <span />
        </MotionToggle>
      </label>
    );
  }
  if (property.type === "select") {
    return (
      <div className={fieldClass}>
        {compact ? <PropertyLabel property={property} appearance={appearance} /> : null}
        <CustomSelect
          label={property.name}
          variant={compact ? "plain" : "default"}
          value={value || ""}
          options={[{ value: "", label: compact ? "Empty" : "Choose…", tone: "empty" }, ...options.map((option) => ({ value: option, label: option, tone: selectTone(option), icon: priority ? "flag" : "" }))]}
          onChange={onChange}
        />
      </div>
    );
  }
  if (property.type === "multi_select") {
    const selected = Array.isArray(value) ? value : [];
    return (
      <fieldset className={fieldClass}>
        <PropertyLabel property={property} appearance={appearance} />
        <div className="workspace-database-checks">
          {options.map((option) => (
            <label key={option} className="workspace-database-check">
              <input
                type="checkbox"
                checked={selected.includes(option)}
                onChange={(event) => onChange(event.target.checked ? [...selected, option] : selected.filter((item) => item !== option))}
              />
              {option}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  if (property.type === "long_text") {
    return (
      <label className={fieldClass}>
        <PropertyLabel property={property} appearance={appearance} />
        <Input
          kind="long"
          size={body ? "lg" : "sm"}
          value={value || ""}
          onChange={(event) => onChange(event.target.value)}
          rows={body ? 4 : 3}
          placeholder={body ? "Add description…" : compact ? "Empty" : ""}
          aria-label={body ? "Description" : property.name}
        />
      </label>
    );
  }
  if (property.type === "date") {
    return (
      <div className={fieldClass}>
        <PropertyLabel property={property} appearance={appearance} />
        <Input
          kind="date"
          size={compact ? "sm" : "md"}
          value={value || ""}
          onChange={(event) => onChange(event.target.value)}
          placeholder={compact ? "Empty" : ""}
          aria-label={property.name}
        />
      </div>
    );
  }
  const inputType = property.type === "number" || property.type === "currency"
    ? "number"
    : property.type === "datetime"
      ? "datetime-local"
      : property.type === "email"
        ? "email"
        : property.type === "url"
          ? "url"
          : "text";
  return (
    <label className={fieldClass}>
      <PropertyLabel property={property} appearance={appearance} />
      <Input
        kind="short"
        size={compact ? "sm" : "md"}
        type={inputType}
        value={value || ""}
        onChange={(event) => onChange(event.target.value)}
        placeholder={compact ? "Empty" : ""}
      />
    </label>
  );
}

export function RecordModal({
  open,
  database,
  editor,
  creating,
  busy,
  error,
  onClose,
  onSave,
  onDelete,
  providerId = database?.providerId || "orbitos",
}) {
  const [title, setTitle] = useState("");
  const [data, setData] = useState({});
  const [activity, setActivity] = useState({ events: [], nextPage: null });
  const [activityBusy, setActivityBusy] = useState(false);
  const [activityError, setActivityError] = useState("");
  const activityRequestRef = useRef(0);

  useEffect(() => {
    setTitle(editor?.record?.title || "");
    setData(editor?.record?.data || {});
    activityRequestRef.current += 1;
    setActivity({ events: editor?.events || [], nextPage: editor?.eventsNextPage || null });
    setActivityBusy(false);
    setActivityError("");
  }, [editor, open, creating]);

  async function loadMoreActivity() {
    const request = ++activityRequestRef.current;
    setActivityBusy(true);
    setActivityError("");
    try {
      const result = await getDatabaseRecord(providerId, database.slug || database.id, editor.record.id, { events_page: activity.nextPage });
      if (request === activityRequestRef.current) setActivity((current) => ({ events: [...current.events, ...result.activity.events], nextPage: result.activity.nextPage }));
    } catch (caught) {
      if (request === activityRequestRef.current) setActivityError(caught.message || "Could not load activity.");
    } finally {
      if (request === activityRequestRef.current) setActivityBusy(false);
    }
  }

  const persistentProperties = editorPersistentProperties(database?.properties);
  const descriptionProperty = editorDescriptionProperty(database?.properties, persistentProperties, agentMemoryPropertyKey(database));
  const savedLayout = Array.isArray(database?.layout) && database.layout.length
    ? database.layout
    : [{ type: "properties", title: "Properties", keys: [] }];
  const layout = savedLayout.filter((section) => {
    if (!isRecordEditorLayoutSection(section)) return false;
    if (section.type === "properties") return persistentProperties.length || descriptionProperty;
    if (section.type === "activity") return true;
    if (section.type === "agent_actions") return capabilityNames(database).includes("agent_executable");
    return false;
  });
  const mainLayout = layout.filter((section) => section.type !== "activity" && section.type !== "agent_actions");
  const activitySection = layout.find((section) => section.type === "activity");
  const singular = database?.name || "row";
  const plural = database?.pluralName || "rows";

  function updateProperty(key, value) {
    setData((current) => ({ ...current, [key]: value }));
  }

  function renderSection(section) {
    if (section.type === "properties") {
      return (
        <>
          {persistentProperties.length ? (
            <div className="workspace-database-props">
              {persistentProperties.map((property) => (
                <PropertyField
                  key={property.key}
                  property={property}
                  value={data[property.key]}
                  appearance="compact"
                  onChange={(value) => updateProperty(property.key, value)}
                />
              ))}
            </div>
          ) : null}
          {descriptionProperty ? (
            <PropertyField
              property={descriptionProperty}
              value={data[descriptionProperty.key]}
              appearance="body"
              onChange={(value) => updateProperty(descriptionProperty.key, value)}
            />
          ) : null}
        </>
      );
    }
    return null;
  }

  const footer = (
    <footer className="workspace-database-popup__footer">
      {!creating && onDelete && (
        <button type="button" className="icon-button workspace-database-popup__delete" disabled={busy} onClick={onDelete} aria-label={`Delete ${singular}`}>
          <Trash size={16} />
        </button>
      )}
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={busy || !title.trim()} onClick={() => onSave({ title: title.trim(), data })}>
        {creating ? `Create ${singular}` : "Save"}
      </Button>
    </footer>
  );

  return (
    <Popup open={open} title={creating ? `New ${singular}` : (title || singular)} className="workspace-database-popup" onClose={onClose}>
      <div className={`workspace-database-editor${activitySection ? "" : " is-single"}`}>
        <div className="workspace-database-editor__main">
          <p className="workspace-database-editor__crumb">
            <span>{plural}</span>
            <span aria-hidden="true">/</span>
            <span>{title.trim() || (creating ? `New ${singular}` : singular)}</span>
          </p>
          <Input
            kind="title"
            className="workspace-database-editor__title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={singular}
            aria-label={singular}
            autoFocus
          />
          {mainLayout.map((section) => (
            <section key={section.type} className={`workspace-database-section is-${section.type}`}>
              {section.type !== "properties" ? <SectionHeading>{layoutSectionTitle(section)}</SectionHeading> : null}
              {renderSection(section)}
            </section>
          ))}
          {error && <p className="workspace-database-error">{error}</p>}
        </div>
        {activitySection ? (
          <aside className="workspace-database-editor__activity" aria-label={layoutSectionTitle(activitySection) || "Activity"}>
            <div className="workspace-database-editor__activity-head">
              <SectionHeading>{layoutSectionTitle(activitySection) || "Activity"}</SectionHeading>
            </div>
            <div className="workspace-database-editor__activity-list">
              {activity.events.length
                ? (
                  <ol className="workspace-database-activity-feed">
                    {activity.events.map((event) => (
                      <li className="workspace-database-event" key={event.id}>
                        <span className="workspace-database-event__dot" aria-hidden="true" />
                        <strong>{describeEvent(event, singular)}</strong>
                        {eventTime(event.createdAt) ? <time dateTime={event.createdAt}>{eventTime(event.createdAt)}</time> : null}
                      </li>
                    ))}
                  </ol>
                )
                : <p className="workspace-database-note">No activity yet.</p>}
              {activity.nextPage && <Button disabled={activityBusy} onClick={loadMoreActivity}>{activityBusy ? "Loading…" : "Load more activity"}</Button>}
              {activityError && <p className="workspace-database-error">{activityError}</p>}
            </div>
            {footer}
          </aside>
        ) : null}
      </div>
      {activitySection ? null : footer}
    </Popup>
  );
}

function SettingsModal({ open, database, databases, providerId, busy, error, onClose, onUpdated }) {
  const [tab, setTab] = useState("general");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [navigationEnabled, setNavigationEnabled] = useState(true);
  const [enabledCapabilities, setEnabledCapabilities] = useState([]);
  const [propertyName, setPropertyName] = useState("");
  const [propertyType, setPropertyType] = useState("text");
  const [propertyOptions, setPropertyOptions] = useState("");
  const [propertyRequired, setPropertyRequired] = useState(false);
  const [layout, setLayout] = useState([]);
  const [relationName, setRelationName] = useState("");
  const [relationInverse, setRelationInverse] = useState("");
  const [relationTarget, setRelationTarget] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    if (!open || !database) return;
    setTab("general");
    setName(database.pluralName || database.name || "");
    setDescription(database.description || "");
    setNavigationEnabled(database.navigationEnabled !== false);
    setEnabledCapabilities(capabilityNames(database));
    setLayout((database.layout || []).filter(isRecordEditorLayoutSection));
    setRelationTarget(databases.find((item) => item.slug !== database.slug)?.slug || "");
    setSaveError("");
  }, [database, databases, open]);

  function toggleCapability(nameValue) {
    setEnabledCapabilities((current) => current.includes(nameValue) ? current.filter((item) => item !== nameValue) : [...current, nameValue]);
  }

  async function persistCapabilities() {
    return updateDatabase(providerId, database.slug, {
      database_name: name,
      description,
      navigation_enabled: navigationEnabled,
      icon: database.icon || "circle",
      capabilities: enabledCapabilities,
    });
  }

  async function run(task) {
    setSaving(true);
    setSaveError("");
    try {
      await task();
    } catch (caught) {
      setSaveError(caught.message || "Could not save those settings.");
    } finally {
      setSaving(false);
    }
  }

  async function saveGeneral() {
    await run(async () => {
      const payload = await persistCapabilities();
      onUpdated(payload.database);
    });
  }

  async function addProperty() {
    await run(async () => {
      const options = propertyOptions.split("\n").map((option) => option.trim()).filter(Boolean);
      const payload = await addDatabaseProperty(providerId, database.slug, {
        name: propertyName,
        type: propertyType,
        required: propertyRequired,
        options,
      });
      setPropertyName("");
      setPropertyOptions("");
      setPropertyRequired(false);
      onUpdated(payload.database);
    });
  }

  async function saveLayout() {
    await run(async () => {
      await persistCapabilities();
      const payload = await updateDatabaseLayout(providerId, database.slug, layout.map((section) => ({
        ...section,
        title: layoutSectionTitle(section),
      })));
      onUpdated(payload.database);
    });
  }

  async function addRelation() {
    await run(async () => {
      const payload = await createRelationType(providerId, database.slug, {
        target_database: relationTarget,
        name: relationName,
        inverse_name: relationInverse,
      });
      setRelationName("");
      setRelationInverse("");
      onUpdated(payload.database);
    });
  }

  function moveSection(index, direction) {
    setLayout((current) => {
      const next = [...current];
      const target = index + direction;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function addSection(section) {
    setLayout((current) => current.some((item) => item.type === section.type) ? current : [...current, { ...section, title: layoutSectionTitle(section), keys: section.type === "properties" ? (database.properties || []).map((property) => property.key) : [] }]);
  }

  function removeSection(type) {
    setLayout((current) => current.filter((section) => section.type !== type));
  }

  const available = (database?.availableLayoutSections || []).filter((section) => isRecordEditorLayoutSection(section) && !layout.some((item) => item.type === section.type));
  const catalog = database?.capabilityCatalog || Object.keys(CAPABILITY_LABELS);

  return (
    <Popup open={open} title={`${database?.pluralName || "Database"} settings`} className="workspace-database-settings" onClose={onClose}>
      <aside className="workspace-database-settings__nav">
        <div className="workspace-database-settings__brand"><strong>Settings</strong></div>
        <nav>
          {SETTINGS_TABS.map((item) => (
            <button key={item.id} type="button" className={tab === item.id ? "is-selected" : ""} onClick={() => setTab(item.id)}>
              {item.label}
            </button>
          ))}
        </nav>
      </aside>
      <div className="workspace-database-settings__body">
        {tab === "general" && (
          <>
            <Field label="Database name"><Input kind="short" value={name} onChange={(event) => setName(event.target.value)} /></Field>
            <Field label="Description"><Input kind="long" value={description} onChange={(event) => setDescription(event.target.value)} rows={3} /></Field>
            <div className="app-setting-row">
              <span><strong>Show in navigation</strong><small>Keep this Database available in Outpost.</small></span>
              <MotionToggle type="button" className={`toggle${navigationEnabled ? " is-on" : ""}`} aria-pressed={navigationEnabled} onClick={() => setNavigationEnabled((current) => !current)}><span /></MotionToggle>
            </div>
            {catalog.filter((item) => GENERAL_CAPABILITIES.includes(item)).map((item) => (
              <div className="app-setting-row" key={item}>
                <span><strong>{CAPABILITY_LABELS[item] || item}</strong></span>
                <MotionToggle type="button" className={`toggle${enabledCapabilities.includes(item) ? " is-on" : ""}`} aria-pressed={enabledCapabilities.includes(item)} onClick={() => toggleCapability(item)}><span /></MotionToggle>
              </div>
            ))}
            <Button variant="primary" disabled={saving || busy || !name.trim()} onClick={saveGeneral}>Save</Button>
          </>
        )}
        {tab === "properties" && (
          <>
            {(database.properties || []).map((property) => (
              <div className="workspace-database-property" key={property.id || property.key}>
                <strong>{property.name}</strong>
                <span>{PROPERTY_TYPE_LABELS[property.type] || property.type}</span>
              </div>
            ))}
            <SectionHeading>Add property</SectionHeading>
            <Field label="Name"><Input kind="short" value={propertyName} onChange={(event) => setPropertyName(event.target.value)} /></Field>
            <CustomSelect
              label="Type"
              value={propertyType}
              options={(database.propertyTypes || Object.keys(PROPERTY_TYPE_LABELS)).map((type) => ({ value: type, label: PROPERTY_TYPE_LABELS[type] || type }))}
              onChange={setPropertyType}
            />
            {(propertyType === "select" || propertyType === "multi_select") && (
              <Field label="Options"><Input kind="long" value={propertyOptions} onChange={(event) => setPropertyOptions(event.target.value)} rows={4} /></Field>
            )}
            <div className="app-setting-row">
              <span><strong>Required</strong></span>
              <MotionToggle type="button" className={`toggle${propertyRequired ? " is-on" : ""}`} aria-pressed={propertyRequired} onClick={() => setPropertyRequired((current) => !current)}><span /></MotionToggle>
            </div>
            <Button variant="primary" disabled={saving || busy || !propertyName.trim()} onClick={addProperty}>Add property</Button>
          </>
        )}
        {tab === "layout" && (
          <>
            <SectionHeading>Active sections</SectionHeading>
            <div className="workspace-database-layout-active">
              {layout.map((section, index) => (
                <div className="workspace-database-layout-row" key={section.type}>
                  <strong>{layoutSectionTitle(section)}</strong>
                  <span>
                    <button type="button" className="icon-button" disabled={index === 0} aria-label="Move up" onClick={() => moveSection(index, -1)}><CaretUp size={14} /></button>
                    <button type="button" className="icon-button" disabled={index === layout.length - 1} aria-label="Move down" onClick={() => moveSection(index, 1)}><CaretDown size={14} /></button>
                    <button type="button" className="icon-button" aria-label="Remove section" onClick={() => removeSection(section.type)}><Trash size={14} /></button>
                  </span>
                </div>
              ))}
            </div>
            {available.length ? (
              <>
                <SectionHeading>Available sections</SectionHeading>
                <div className="workspace-database-layout-grid">
                  {available.map((section) => (
                    <button type="button" key={section.type} onClick={() => addSection(section)}>{layoutSectionTitle(section)}</button>
                  ))}
                </div>
              </>
            ) : null}
            {catalog.filter((item) => LAYOUT_CAPABILITIES.includes(item)).map((item) => (
              <div className="app-setting-row" key={item}>
                <span><strong>{CAPABILITY_LABELS[item] || item}</strong></span>
                <MotionToggle type="button" className={`toggle${enabledCapabilities.includes(item) ? " is-on" : ""}`} aria-pressed={enabledCapabilities.includes(item)} onClick={() => toggleCapability(item)}><span /></MotionToggle>
              </div>
            ))}
            <Button variant="primary" disabled={saving || busy} onClick={saveLayout}>Save layout</Button>
          </>
        )}
        {tab === "relations" && (
          <>
            {(database.relations || []).map((relation) => (
              <div className="workspace-database-property" key={relation.id}>
                <strong>{relation.name}</strong>
                <span>{relation.relatedDatabase?.pluralName || relation.targetDatabase?.pluralName || relation.inverseName || "Related"}</span>
              </div>
            ))}
            <SectionHeading>Add relation</SectionHeading>
            <Field label="Name"><Input kind="short" value={relationName} onChange={(event) => setRelationName(event.target.value)} /></Field>
            <Field label="Inverse name"><Input kind="short" value={relationInverse} onChange={(event) => setRelationInverse(event.target.value)} /></Field>
            <CustomSelect
              label="Related database"
              value={relationTarget}
              options={databases.filter((item) => item.slug !== database.slug).map((item) => ({ value: item.slug, label: item.pluralName || item.name }))}
              onChange={setRelationTarget}
            />
            <Button variant="primary" disabled={saving || busy || !relationName.trim() || !relationInverse.trim() || !relationTarget} onClick={addRelation}>Add relation</Button>
          </>
        )}
        {tab === "agent" && catalog.filter((item) => AGENT_CAPABILITIES.includes(item)).map((item) => (
          <div className="app-setting-row" key={item}>
            <span><strong>{CAPABILITY_LABELS[item] || item}</strong>{CAPABILITY_DETAILS[item] && <small>{CAPABILITY_DETAILS[item]}</small>}</span>
            <MotionToggle type="button" className={`toggle${enabledCapabilities.includes(item) ? " is-on" : ""}`} aria-pressed={enabledCapabilities.includes(item)} onClick={() => toggleCapability(item)}><span /></MotionToggle>
          </div>
        ))}
        {tab === "agent" && <Button variant="primary" disabled={saving || busy} onClick={saveGeneral}>Save</Button>}
        {(saveError || error) && <p className="workspace-database-error">{saveError || error}</p>}
      </div>
    </Popup>
  );
}

export function DatabaseCatalog({ workspaces = [], sidebarToggle = null, error = "", onOpen, onCreated, onRefresh }) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState("");
  const databases = workspaces.flatMap((workspace) => (workspace.databases || []).map((database) => ({ ...database, providerId: workspace.providerId || database.providerId })));
  const providerId = workspaces[0]?.providerId || databases[0]?.providerId || "";

  async function submit() {
    setBusy(true);
    setCreateError("");
    try {
      const payload = await createDatabase(providerId, { name, description });
      setCreating(false);
      setName("");
      setDescription("");
      onCreated?.(payload.database, providerId);
    } catch (caught) {
      setCreateError(caught.message || "Could not create that Database.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="workspace-provider-page">
      <AppHeader className="workspace-header workspace-provider-header">
        {sidebarToggle}
        <div className="workspace-header__identity workspace-provider-header__identity">
          <span className="workspace-provider-header__icon" aria-hidden="true"><Database size={16} /></span>
          <strong>Databases</strong>
        </div>
        <Button variant="text" onClick={() => setCreating(true)}>New Database</Button>
      </AppHeader>
      <div className="workspace-provider-scroll">
        {error ? <p className="workspace-database-error">{error}</p> : null}
        {!databases.length && !error ? (
          <div className="workspace-provider-empty">
            <Database size={24} aria-hidden="true" />
            <strong>No Databases yet</strong>
            <p>Create a Database to start tracking rows in your local Outpost workspace.</p>
            <Button onClick={() => setCreating(true)}>New Database</Button>
          </div>
        ) : (
          <div className="workspace-database-catalog">
            {databases.map((database) => (
              <button type="button" key={`${database.providerId}:${database.id}`} className="workspace-database-card" onClick={() => onOpen(database)}>
                <strong>{database.pluralName || database.name}</strong>
                <span>{database.recordsCount === 1 ? `1 ${database.name}` : `${database.recordsCount || 0} ${database.pluralName || "rows"}`}</span>
                {database.description ? <small>{database.description}</small> : null}
              </button>
            ))}
          </div>
        )}
      </div>
      <Popup open={creating} title="New Database" className="workspace-database-create" showTitle onClose={() => setCreating(false)}>
        <div className="workspace-database-popup__body">
          <Field label="Name"><Input kind="short" value={name} onChange={(event) => setName(event.target.value)} autoFocus /></Field>
          <Field label="Description"><Input kind="long" value={description} onChange={(event) => setDescription(event.target.value)} rows={3} /></Field>
          {createError && <p className="workspace-database-error">{createError}</p>}
        </div>
        <footer className="workspace-database-popup__footer">
          <Button onClick={() => setCreating(false)}>Cancel</Button>
          <Button variant="primary" disabled={busy || !name.trim()} onClick={submit}>Create Database</Button>
        </footer>
      </Popup>
    </div>
  );
}

export function DatabaseWorkspace({
  providerId,
  databaseId,
  recordId = "",
  databases = [],
  sidebarToggle = null,
  onBack,
  onBackLabel = "Back to Projects",
  backTitle = "Projects",
  projectId = "",
  onRun,
  onRefreshCatalog,
}) {
  const [page, setPage] = useState(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState({ open: false, creating: false, editor: null });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [publishState, setPublishState] = useState("idle");
  const [publishError, setPublishError] = useState("");
  const catalogDatabase = databases.find((item) => item.slug === databaseId || item.id === databaseId) || null;
  const database = page?.database || catalogDatabase;
  const isFormDatabase = capabilityNames(database).includes("form_builder");

  async function load(nextSearch = search, nextRecordId = "") {
    setLoading(true);
    setError("");
    try {
      const payload = await listDatabaseRecords(providerId, databaseId, nextSearch);
      setPage(payload);
      if (nextRecordId) {
        try {
          const record = await getDatabaseRecord(providerId, databaseId, nextRecordId);
          setModal({ open: true, creating: false, editor: record.openRecord });
        } catch (caught) {
          setError(caught.message || `That ${payload.database?.name || "row"} could not open.`);
        }
      }
    } catch (caught) {
      setError(caught.message || "This Database could not load.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load("", recordId);
  }, [providerId, databaseId, recordId]);

  const columns = useMemo(() => listColumns(database), [database]);
  const singular = database?.name || "row";
  const plural = database?.pluralName || "rows";

  async function openRecord(record) {
    setBusy(true);
    setError("");
    try {
      const payload = await getDatabaseRecord(providerId, databaseId, record.id);
      setModal({ open: true, creating: false, editor: payload.openRecord });
    } catch (caught) {
      setError(caught.message || `That ${singular} could not open.`);
    } finally {
      setBusy(false);
    }
  }

  async function saveRecord({ title, data }, destinations = []) {
    setBusy(true);
    setError("");
    try {
      if (modal.creating) {
        const payload = await createDatabaseRecord(providerId, databaseId, { title, data });
        if (isFormDatabase && payload.openRecord) {
          let openRecord = payload.openRecord;
          setModal({ open: true, creating: false, editor: openRecord });

          if (destinations.length) {
            const routed = await updateDatabaseRecordFormDestinations(providerId, databaseId, payload.record.id, destinations);
            openRecord = routed.openRecord || openRecord;
            setModal({ open: true, creating: false, editor: openRecord });
          }
        } else {
          setModal({ open: false, creating: false, editor: null });
        }
      } else {
        const saved = await updateDatabaseRecord(providerId, databaseId, modal.editor.record.id, {
          title,
          data,
          revision: modal.editor.record.revision,
        });
        if (isFormDatabase) {
          setModal((current) => ({ ...current, editor: saved.openRecord || current.editor }));
        } else {
          setModal({ open: false, creating: false, editor: null });
        }
      }
      await load(search);
      onRefreshCatalog?.();
    } catch (caught) {
      setError(caught.message || `Could not save that ${singular}.`);
    } finally {
      setBusy(false);
    }
  }

  async function deleteRecord() {
    setBusy(true);
    setError("");
    try {
      await deleteDatabaseRecord(providerId, databaseId, modal.editor.record.id, modal.editor.record.revision);
      setModal({ open: false, creating: false, editor: null });
      await load(search);
      onRefreshCatalog?.();
    } catch (caught) {
      setError(caught.message || `Could not delete that ${singular}.`);
    } finally {
      setBusy(false);
    }
  }

  async function publishForm(payload) {
    setPublishState("publishing");
    setPublishError("");
    try {
      const saved = await updateDatabaseRecord(providerId, databaseId, modal.editor.record.id, {
        ...payload,
        revision: modal.editor.record.revision,
      });
      setModal((current) => ({ ...current, editor: saved.openRecord || current.editor }));
      const published = await publishDatabaseRecordForm(providerId, databaseId, modal.editor.record.id);
      setModal((current) => ({ ...current, editor: published.openRecord || current.editor }));
      setPublishState("idle");
      onRefreshCatalog?.();
    } catch (caught) {
      setPublishState("error");
      setPublishError(caught.message || "Could not publish that form.");
    }
  }

  async function unpublishForm() {
    setPublishState("unpublishing");
    setPublishError("");
    try {
      const payload = await unpublishDatabaseRecordForm(providerId, databaseId, modal.editor.record.id);
      setModal((current) => ({ ...current, editor: payload.openRecord || current.editor }));
      setPublishState("idle");
      onRefreshCatalog?.();
    } catch (caught) {
      setPublishState("error");
      setPublishError(caught.message || "Could not unpublish that form.");
    }
  }

  async function refreshFormResponses() {
    const activeRecordId = modal.editor?.record?.id;
    if (!providerId || !databaseId || !activeRecordId) return;
    try {
      const payload = await getDatabaseRecord(providerId, databaseId, activeRecordId);
      setModal((current) => current.editor?.record?.id === activeRecordId
        ? { ...current, editor: payload.openRecord || current.editor }
        : current);
    } catch {
      return;
    }
  }

  async function saveFormDestinations(destinations) {
    setBusy(true);
    setError("");
    try {
      const payload = await updateDatabaseRecordFormDestinations(providerId, databaseId, modal.editor.record.id, destinations);
      setModal((current) => ({ ...current, editor: payload.openRecord || current.editor }));
      return payload.openRecord || modal.editor;
    } catch (caught) {
      setError(caught.message || "Could not save response destinations.");
      throw caught;
    } finally {
      setBusy(false);
    }
  }

  if (isFormDatabase && modal.open) {
    return (
      <FormBuilderPage
        database={database}
        editor={modal.editor}
        creating={modal.creating}
        busy={busy}
        error={error}
        publishState={publishState}
        publishError={publishError}
        sidebarToggle={sidebarToggle}
        parentTitle={plural}
        onBack={() => {
          setModal({ open: false, creating: false, editor: null });
          setPublishState("idle");
          setPublishError("");
          setError("");
        }}
        onBackLabel={`Back to ${plural}`}
        onSave={saveRecord}
        onDelete={modal.creating ? null : deleteRecord}
        onPublish={publishForm}
        onUnpublish={unpublishForm}
        onRefreshResponses={refreshFormResponses}
        onSaveDestinations={saveFormDestinations}
        destinationSpaces={databases}
      />
    );
  }

  return (
    <div className="workspace-provider-page">
      <AppHeader className="workspace-header workspace-provider-header">
        {sidebarToggle}
        <nav className="workspace-header__identity workspace-provider-header__identity workspace-provider-crumb" aria-label="Breadcrumb">
          <span className="workspace-provider-header__icon" aria-hidden="true"><Hash size={16} weight="bold" /></span>
          <button type="button" className="workspace-provider-crumb__parent" onClick={onBack} aria-label={onBackLabel}>
            {backTitle}
          </button>
          <span className="workspace-provider-crumb__sep" aria-hidden="true">/</span>
          <strong>{plural}</strong>
        </nav>
        <div className="workspace-header__actions">
          <button type="button" className="icon-button" disabled={!database} onClick={() => setSettingsOpen(true)} aria-label={`${plural} settings`}>
            <GearSix size={16} />
          </button>
          <Button disabled={!database} onClick={() => setModal({ open: true, creating: true, editor: { record: { title: "", data: {} }, relations: [], relationTypes: [], events: [] } })}>
            <Plus size={14} /> New {singular}
          </Button>
        </div>
      </AppHeader>
      <div className="workspace-provider-scroll">
        <form className="workspace-database-search" onSubmit={(event) => { event.preventDefault(); load(search); }}>
          <Input kind="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${plural}`} aria-label={`Search ${plural}`} />
        </form>
        {loading && !page ? <div className="workspace-provider-loading"><span /><span /><span /></div>
          : error && !page ? <div className="workspace-provider-empty"><strong>{plural} could not load</strong><p>{error}</p><Button onClick={() => load(search)}>Try again</Button></div>
            : !(page?.records || []).length ? <div className="workspace-provider-empty"><strong>No {plural} yet</strong><p>Create a {singular} to start this Database.</p></div>
              : (
                <div className="workspace-database-table" role="table">
                  <div className="workspace-database-row workspace-table-head" role="row">
                    <span>{singular}</span>
                    {columns.map((property) => <span key={property.key}>{property.name}</span>)}
                    <span />
                  </div>
                  {(page.records || []).map((record) => {
                    const assignLabel = record.title ? `Assign ${record.title}` : `Assign this ${singular}`;
                    return (
                      <div className="workspace-database-row" role="row" key={record.id}>
                        <button type="button" className="workspace-database-row__open" onClick={() => openRecord(record)}>
                          <strong>{record.title}</strong>
                        </button>
                        {columns.map((property) => <span key={property.key}>{displayValue(property, record.data)}</span>)}
                        <button
                          type="button"
                          className="icon-button workspace-work-row__run"
                          onClick={() => onRun?.({
                            id: record.id,
                            title: record.title,
                            providerId,
                            database,
                            projectId,
                          })}
                          disabled={!onRun}
                          aria-label={assignLabel}
                          title={assignLabel}
                        >
                          <ArrowRight size={16} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
        {error && page ? <p className="workspace-database-error">{error}</p> : null}
      </div>
      <RecordModal
        open={modal.open}
        database={database}
        providerId={providerId}
        editor={modal.editor}
        creating={modal.creating}
        busy={busy}
        error={modal.open ? error : ""}
        onClose={() => setModal({ open: false, creating: false, editor: null })}
        onSave={saveRecord}
        onDelete={modal.creating ? null : deleteRecord}
      />
      <SettingsModal
        open={settingsOpen}
        database={database}
        databases={databases}
        providerId={providerId}
        busy={busy}
        error={settingsOpen ? error : ""}
        onClose={() => setSettingsOpen(false)}
        onUpdated={(next) => {
          setPage((current) => current ? { ...current, database: next } : current);
          onRefreshCatalog?.();
        }}
      />
    </div>
  );
}

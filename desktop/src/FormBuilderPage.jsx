import { AppHeader } from "./AppHeader";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowClockwise,
  CalendarBlank,
  CaretDown,
  CaretUp,
  CheckSquare,
  Circle,
  Database,
  DotsSixVertical,
  EnvelopeSimple,
  FileText,
  Hash,
  LinkSimple,
  ListChecks,
  Phone,
  Plus,
  TextAlignLeft,
  TextT,
  Trash,
  X,
} from "@phosphor-icons/react";
import { MotionToggle } from "./Motion";
import { CanvasPublishControl } from "./CanvasPublishControl";
import { Button } from "./Button";
import { CustomSelect } from "./CustomSelect";
import { Field, Input } from "./Input";
import { PopupMenu } from "./PopupMenu";
import { SectionHeading } from "./SectionHeading";
import {
  buildFormRecordData,
  createFormField,
  changeFormFieldType,
  emptyFormSchema,
  fieldTypeLabel,
  fieldTypeUsesPlaceholder,
  formDestinationIssues,
  formSubmissionAnswers,
  formSchemaIssues,
  parseFormSchema,
  resolvedFormFields,
  reorderFormFields,
  serializeFormDestinations,
  FORM_FIELD_TYPES,
} from "./formSchema";

const BUILDER_TABS = [
  { id: "build", label: "Build" },
  { id: "settings", label: "Settings" },
  { id: "preview", label: "Preview" },
];

const FIELD_TYPE_ICONS = {
  text: TextT,
  textarea: TextAlignLeft,
  select: CaretDown,
  radio: Circle,
  checkbox_group: ListChecks,
  checkbox: CheckSquare,
  email: EnvelopeSimple,
  tel: Phone,
  url: LinkSimple,
  number: Hash,
  date: CalendarBlank,
};

function submissionDate(value) {
  if (!value) return "Submitted recently";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Submitted recently";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function FormResponses({ schema, form, refreshing, onRefresh, onClose }) {
  const submissions = form?.recentSubmissions || [];
  const total = form?.submissionsCount || 0;

  return (
    <aside className="workspace-form-responses" aria-label="Form responses">
      <AppHeader className="workspace-form-responses__header">
        <div>
          <strong>Responses</strong>
          <span>{total}</span>
        </div>
        <div>
          <button type="button" className="icon-button" onClick={onRefresh} disabled={refreshing} aria-label="Refresh responses" title="Refresh responses">
            <ArrowClockwise size={16} className={refreshing ? "is-spinning" : undefined} />
          </button>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close responses"><X size={16} /></button>
        </div>
      </AppHeader>
      {submissions.length ? (
        <div className="workspace-form-responses__list">
          {submissions.map((submission) => {
            const answers = formSubmissionAnswers(schema, submission);
            return (
              <article className="workspace-form-response" key={submission.id}>
                <time dateTime={submission.submittedAt}>{submissionDate(submission.submittedAt)}</time>
                {answers.length ? (
                  <dl>
                    {answers.map((answer) => (
                      <div key={answer.key}>
                        <dt>{answer.label}</dt>
                        <dd>{answer.value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : <p>No answers were recorded.</p>}
                {submission.deliveries?.length ? (
                  <ul className="workspace-form-response__deliveries" aria-label="Response deliveries">
                    {submission.deliveries.map((delivery) => (
                      <li key={delivery.id} className={`is-${delivery.status}`} title={delivery.error || undefined}>
                        <span>{delivery.destinationName}</span>
                        <strong>{delivery.status}</strong>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </article>
            );
          })}
          {total > submissions.length ? <p className="workspace-form-responses__limit">Showing the latest {submissions.length} of {total} responses.</p> : null}
        </div>
      ) : (
        <div className="workspace-form-responses__empty">
          <strong>No responses yet</strong>
          <p>New submissions will appear here automatically.</p>
        </div>
      )}
    </aside>
  );
}

function databaseHasCapability(database, name) {
  return (database?.capabilities || []).some((capability) => (capability?.name || capability) === name);
}

function destinationDraft(type) {
  const key = `new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (type === "email") {
    return { _key: key, type, name: "Email notification", enabled: true, config: { recipients: [""], subject: "New response: {{form_title}}" } };
  }
  return {
    _key: key,
    type,
    name: type === "document" ? "Create document" : "Create in a space",
    enabled: true,
    config: { database_id: "", property_map: {}, title_template: "{{form_title}} response", copy_relations: true, content_template: "" },
  };
}

function FormDestinationEditor({ destination, fields, databases, onChange, onRemove }) {
  const destinationKey = destination.id || destination._key;
  const documentDestination = destination.type === "document";
  const availableDatabases = documentDestination
    ? databases.filter((database) => databaseHasCapability(database, "rich_document"))
    : databases;
  const selectedDatabase = availableDatabases.find((database) => database.id === destination.config.database_id) || null;
  const databaseOptions = [
    { value: "", label: "Choose space" },
    ...availableDatabases.map((database) => ({ value: database.id, label: database.pluralName || database.name })),
  ];
  const Icon = destination.type === "email" ? EnvelopeSimple : documentDestination ? FileText : Database;

  function updateConfig(attributes) {
    onChange({ ...destination, config: { ...destination.config, ...attributes } });
  }

  function mapField(field, propertyKey) {
    const propertyMap = Object.fromEntries(Object.entries(destination.config.property_map || {}).filter(([, answerKey]) => answerKey !== field.key));
    if (propertyKey) propertyMap[propertyKey] = field.key;
    updateConfig({ property_map: propertyMap });
  }

  return (
    <article className={`workspace-form-destination is-${destination.type}`}>
      <header>
        <span><Icon size={16} /></span>
        <Input kind="short" aria-label="Destination name" value={destination.name} onChange={(event) => onChange({ ...destination, name: event.target.value })} />
        <MotionToggle
          type="button"
          className={`toggle${destination.enabled ? " is-on" : ""}`}
          aria-label={`${destination.enabled ? "Disable" : "Enable"} ${destination.name}`}
          aria-pressed={destination.enabled}
          onClick={() => onChange({ ...destination, enabled: !destination.enabled })}
        ><span /></MotionToggle>
        <button type="button" className="icon-button" aria-label={`Remove ${destination.name}`} onClick={onRemove}><Trash size={14} /></button>
      </header>
      {destination.type === "email" ? (
        <div className="workspace-form-destination__fields">
          <Field label="Recipients">
            <Input
              kind="short"
              value={(destination.config.recipients || []).join(", ")}
              placeholder="name@example.com, team@example.com"
              onChange={(event) => updateConfig({ recipients: event.target.value.split(",").map((recipient) => recipient.trimStart()) })}
            />
          </Field>
          <Field label="Subject">
            <Input kind="short" value={destination.config.subject || ""} onChange={(event) => updateConfig({ subject: event.target.value })} />
          </Field>
        </div>
      ) : (
        <div className="workspace-form-destination__fields">
          <CustomSelect
            label={documentDestination ? "Document space" : "Space"}
            value={destination.config.database_id || ""}
            options={databaseOptions}
            onChange={(databaseId) => updateConfig({ database_id: databaseId, property_map: {} })}
          />
          <Field label={selectedDatabase ? `${selectedDatabase.name} title` : "Title"}>
            <Input kind="short" value={destination.config.title_template || ""} onChange={(event) => updateConfig({ title_template: event.target.value })} />
          </Field>
          {selectedDatabase ? (
            <div className="workspace-form-destination__mapping">
              <strong>Map answers to Properties</strong>
              {fields.map((field) => {
                const propertyKey = Object.entries(destination.config.property_map || {}).find(([, answerKey]) => answerKey === field.key)?.[0] || "";
                return (
                  <div key={`${destinationKey}-${field.key}`}>
                    <span>{field.label || field.key}</span>
                    <CustomSelect
                      label={`Property for ${field.label || field.key}`}
                      value={propertyKey}
                      options={[
                        { value: "", label: "Don't map" },
                        ...(selectedDatabase.properties || []).map((property) => ({ value: property.key, label: property.name, description: property.type })),
                      ]}
                      onChange={(value) => mapField(field, value)}
                    />
                  </div>
                );
              })}
            </div>
          ) : null}
          {documentDestination ? (
            <Field label="Document template">
              <Input
                kind="long"
                rows={7}
                value={destination.config.content_template || ""}
                placeholder={'# {{form_title}} response\n\n## Request\n{{details}}'}
                onChange={(event) => updateConfig({ content_template: event.target.value })}
              />
            </Field>
          ) : null}
          <label className="workspace-form-destination__relations">
            <span>Relate to the same workspace context</span>
            <MotionToggle
              type="button"
              className={`toggle${destination.config.copy_relations !== false ? " is-on" : ""}`}
              aria-pressed={destination.config.copy_relations !== false}
              onClick={() => updateConfig({ copy_relations: destination.config.copy_relations === false })}
            ><span /></MotionToggle>
          </label>
        </div>
      )}
      {destination.id && (destination.deliveredCount || destination.failedCount) ? (
        <p className="workspace-form-destination__history">
          {destination.deliveredCount || 0} delivered{destination.failedCount ? ` · ${destination.failedCount} failed` : ""}
        </p>
      ) : null}
    </article>
  );
}

function FieldControl({ field, editing = false, onChange }) {
  const options = field.options.map((option) => option.trim()).filter(Boolean);
  const placeholder = field.placeholder.trim();
  const answerHint = placeholder || (editing ? "" : fieldTypeLabel(field.type));

  if (field.type === "radio" || field.type === "checkbox_group") {
    const rows = editing ? field.options : options;
    return (
      <div className="workspace-form-question__choices">
        {rows.map((option, optionIndex) => (
          <div className="workspace-form-question__choice" key={optionIndex}>
            <input type={field.type === "radio" ? "radio" : "checkbox"} disabled tabIndex={-1} />
            {editing ? (
              <>
                <Input
                  kind="short"
                  size="sm"
                  value={option}
                  aria-label={`Option ${optionIndex + 1}`}
                  placeholder={`Option ${optionIndex + 1}`}
                  onChange={(event) => {
                    const next = [...field.options];
                    next[optionIndex] = event.target.value;
                    onChange({ ...field, options: next });
                  }}
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove option ${optionIndex + 1}`}
                  disabled={field.options.length <= 1}
                  onClick={() => onChange({ ...field, options: field.options.filter((_, i) => i !== optionIndex) })}
                >
                  <X size={14} />
                </button>
              </>
            ) : (
              <span>{option || `Option ${optionIndex + 1}`}</span>
            )}
          </div>
        ))}
        {editing ? (
          <button type="button" className="workspace-form-question__add-option" onClick={() => onChange({ ...field, options: [...field.options, ""] })}>
            <Plus size={12} /> Add option
          </button>
        ) : null}
      </div>
    );
  }

  if (field.type === "checkbox") {
    return (
      <label className="workspace-form-question__choice">
        <input type="checkbox" disabled tabIndex={-1} />
        {editing ? (
          <Input
            kind="short"
            size="sm"
            value={field.placeholder}
            placeholder="Yes"
            aria-label="Checkbox label"
            onChange={(event) => onChange({ ...field, placeholder: event.target.value })}
          />
        ) : (
          <span>{placeholder || "Yes"}</span>
        )}
      </label>
    );
  }

  if (field.type === "select") {
    return editing ? (
      <div className="workspace-form-question__choices">
        {field.options.map((option, optionIndex) => (
          <div className="workspace-form-question__choice" key={optionIndex}>
            <Input
              kind="short"
              size="sm"
              value={option}
              aria-label={`Option ${optionIndex + 1}`}
              placeholder={`Option ${optionIndex + 1}`}
              onChange={(event) => {
                const next = [...field.options];
                next[optionIndex] = event.target.value;
                onChange({ ...field, options: next });
              }}
            />
            <button
              type="button"
              className="icon-button"
              aria-label={`Remove option ${optionIndex + 1}`}
              disabled={field.options.length <= 1}
              onClick={() => onChange({ ...field, options: field.options.filter((_, i) => i !== optionIndex) })}
            >
              <X size={14} />
            </button>
          </div>
        ))}
        <button type="button" className="workspace-form-question__add-option" onClick={() => onChange({ ...field, options: [...field.options, ""] })}>
          <Plus size={12} /> Add option
        </button>
      </div>
    ) : (
      <div className="workspace-form-question__answer is-select" aria-hidden="true">
        <span>{placeholder || "Choose…"}</span>
        <CaretDown size={12} />
      </div>
    );
  }

  if (editing) {
    return null;
  }

  return (
    <div
      className={`workspace-form-question__answer${field.type === "textarea" ? " is-area" : ""}`}
      aria-hidden="true"
    >
      {answerHint}
    </div>
  );
}

function fieldDragFromControls(target) {
  return Boolean(target.closest("input, textarea, button, a, .popup-menu"));
}

function FieldEditor({
  field,
  index,
  count,
  selected,
  preview,
  dragging = false,
  dropBefore = false,
  dropAfter = false,
  onSelect,
  onChange,
  onMove,
  onRemove,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}) {
  const label = field.label.trim() || `Question ${index + 1}`;
  const TypeIcon = FIELD_TYPE_ICONS[field.type] || TextT;

  function changeType(type) {
    onChange(changeFormFieldType(field, type));
  }

  return (
    <section
      className={`workspace-form-question${selected ? " is-selected" : ""}${preview ? " is-preview" : ""}${dragging ? " is-dragging" : ""}${dropBefore ? " is-drop-before" : ""}${dropAfter ? " is-drop-after" : ""}`}
      aria-label={label}
      draggable={!preview}
      aria-grabbed={dragging}
      onClick={() => { if (!preview) onSelect(); }}
      onDragStart={(event) => {
        if (preview || fieldDragFromControls(event.target)) {
          event.preventDefault();
          return;
        }
        onDragStart?.(event);
      }}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      {!preview ? (
        <span className="workspace-form-question__grip" aria-hidden="true">
          <DotsSixVertical size={16} />
        </span>
      ) : null}
      {preview ? (
        <span className="workspace-form-question__label">
          {label}
          {field.required ? <em aria-label="Required">*</em> : null}
        </span>
      ) : (
        <div className="workspace-form-question__head">
          <label className="workspace-form-question__field">
            <span className="workspace-form-question__caption"><span>Question</span></span>
            <div className="workspace-form-question__label-row">
              <Input
                kind="short"
                className="workspace-form-question__label"
                value={field.label}
                placeholder={`Question ${index + 1}`}
                aria-label="Question"
                onFocus={onSelect}
                onChange={(event) => onChange({ ...field, label: event.target.value })}
              />
              {field.required ? <em aria-label="Required">*</em> : null}
            </div>
          </label>
          <div className="workspace-form-question__type-slot" inert={selected ? undefined : true}>
            <PopupMenu
              label="Question type"
              portal
              placement="bottom-end"
              surfaceClassName="workspace-form-add-menu"
              items={FORM_FIELD_TYPES.map((item) => ({
                id: item.type,
                label: item.label,
                icon: FIELD_TYPE_ICONS[item.type],
                onSelect: () => changeType(item.type),
              }))}
              trigger={(triggerProps) => {
                const { onClick, ...rest } = triggerProps;
                return (
                  <button
                    type="button"
                    className="workspace-form-question__type"
                    {...rest}
                    onClick={(event) => {
                      event.stopPropagation();
                      onClick?.(event);
                    }}
                  >
                    <TypeIcon size={14} />
                    <span>{fieldTypeLabel(field.type)}</span>
                    <CaretDown size={12} weight="bold" />
                  </button>
                );
              }}
            />
          </div>
        </div>
      )}
      {preview ? (
        <>
          {field.help.trim() ? <small>{field.help}</small> : null}
          <FieldControl field={field} editing={false} onChange={onChange} />
        </>
      ) : (
        <div className="workspace-form-question__body">
          <div className="workspace-form-question__live" aria-hidden={selected}>
            <div className="workspace-form-question__clip">
              {field.help.trim() ? <small>{field.help}</small> : null}
              <FieldControl field={field} editing={false} onChange={onChange} />
            </div>
          </div>
          <div className="workspace-form-question__editor" inert={selected ? undefined : true} aria-hidden={!selected}>
            <div className="workspace-form-question__clip">
              <label className="workspace-form-question__field">
                <span>Description</span>
                <Input
                  kind="long"
                  size="sm"
                  value={field.help}
                  placeholder="Optional"
                  aria-label="Description"
                  rows={3}
                  onFocus={onSelect}
                  onChange={(event) => onChange({ ...field, help: event.target.value })}
                />
              </label>
              {fieldTypeUsesPlaceholder(field.type) ? (
                <label className="workspace-form-question__field">
                  <span>Placeholder</span>
                  <Input
                    kind="short"
                    value={field.placeholder}
                    placeholder="Hint inside the answer"
                    aria-label="Placeholder"
                    onFocus={onSelect}
                    onChange={(event) => onChange({ ...field, placeholder: event.target.value })}
                  />
                </label>
              ) : null}
              <FieldControl field={field} editing onChange={onChange} />
              <footer className="workspace-form-question__footer">
                <label>
                  Required
                  <MotionToggle
                    type="button"
                    className={`toggle${field.required ? " is-on" : ""}`}
                    aria-pressed={field.required}
                    onClick={(event) => { event.stopPropagation(); onChange({ ...field, required: !field.required }); }}
                  >
                    <span />
                  </MotionToggle>
                </label>
                <button type="button" className="icon-button" disabled={index === 0} aria-label="Move question up" onClick={(event) => { event.stopPropagation(); onMove(-1); }}><CaretUp size={14} /></button>
                <button type="button" className="icon-button" disabled={index === count - 1} aria-label="Move question down" onClick={(event) => { event.stopPropagation(); onMove(1); }}><CaretDown size={14} /></button>
                <button type="button" className="icon-button" aria-label="Remove question" onClick={(event) => { event.stopPropagation(); onRemove(); }}><Trash size={14} /></button>
              </footer>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export function FormBuilderPage({
  database,
  editor,
  creating,
  busy,
  error,
  publishState = "idle",
  publishError = "",
  sidebarToggle = null,
  parentTitle = "",
  onBack,
  onBackLabel = "Back",
  onSave,
  onDelete,
  onPublish,
  onUnpublish,
  onRefreshResponses,
  onSaveDestinations,
  destinationSpaces = [],
}) {
  const [tab, setTab] = useState("build");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [schema, setSchema] = useState(emptyFormSchema);
  const [selectedFieldId, setSelectedFieldId] = useState("");
  const [copied, setCopied] = useState(false);
  const [fieldDrag, setFieldDrag] = useState(null);
  const [responsesOpen, setResponsesOpen] = useState(false);
  const [responsesRefreshing, setResponsesRefreshing] = useState(false);
  const [destinations, setDestinations] = useState([]);
  const [destinationsSaving, setDestinationsSaving] = useState(false);
  const [destinationsError, setDestinationsError] = useState("");
  const fieldDragIdRef = useRef("");
  const suppressFieldClickRef = useRef(false);
  const refreshResponsesRef = useRef(onRefreshResponses);

  const form = editor?.form || null;
  const schemaProperty = form?.schemaProperty || "schema";
  const descriptionProperty = form?.descriptionProperty || "description";
  const publication = form?.publication || null;
  const singular = database?.name || "form";
  const recordId = editor?.record?.id || "";
  const crumbParent = parentTitle || String(onBackLabel || "").replace(/^Back to\s+/i, "");
  const crumbTitle = title.trim() || (creating ? `New ${singular}` : singular);
  const responses = form ? (form.submissionsCount === 1 ? "1 response" : `${form.submissionsCount || 0} responses`) : "";
  const canRefreshResponses = !creating && Boolean(recordId && form && onRefreshResponses);
  const availableDestinationSpaces = (form?.destinationDatabases ?? destinationSpaces)
    .filter((space) => space.id !== database?.id && space.slug !== database?.slug);

  useEffect(() => {
    refreshResponsesRef.current = onRefreshResponses;
  }, [onRefreshResponses]);

  useEffect(() => {
    const data = editor?.record?.data || {};
    setTitle(editor?.record?.title || "");
    setDescription(String(data[descriptionProperty] ?? ""));
    setSchema(parseFormSchema(data[schemaProperty]));
    setSelectedFieldId("");
    setCopied(false);
    setResponsesOpen(false);
    setDestinations((form?.destinations || []).map((destination) => ({ ...destination, _key: destination.id, config: { ...destination.config } })));
    setDestinationsError("");
  }, [recordId, schemaProperty, descriptionProperty]);

  useEffect(() => {
    if (!canRefreshResponses) return undefined;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      Promise.resolve(refreshResponsesRef.current?.()).catch(() => {});
    };
    const interval = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [canRefreshResponses, recordId]);

  const issues = useMemo(() => formSchemaIssues(schema), [schema]);
  const destinationFields = useMemo(() => resolvedFormFields(schema), [schema]);

  function buildPayload() {
    return {
      title: title.trim(),
      data: buildFormRecordData(database, editor?.record?.data, {
        schema,
        schemaProperty,
        description,
        descriptionProperty,
      }),
    };
  }

  function updateField(index, next) {
    setSchema((current) => ({ ...current, fields: current.fields.map((field, i) => (i === index ? next : field)) }));
  }

  function moveField(index, direction) {
    setSchema((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.fields.length) return current;
      const fields = [...current.fields];
      [fields[index], fields[target]] = [fields[target], fields[index]];
      return { ...current, fields };
    });
  }

  function fieldDropPlacement(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? "before" : "after";
  }

  function beginFieldDrag(field, event) {
    event.dataTransfer.setData("text/plain", field.id);
    event.dataTransfer.effectAllowed = "move";
    fieldDragIdRef.current = field.id;
    suppressFieldClickRef.current = false;
    setFieldDrag({ id: field.id, overId: null, placement: "before" });
  }

  function updateFieldDrag(overId, event) {
    if (!fieldDragIdRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    const placement = fieldDropPlacement(event);
    setFieldDrag((current) => {
      if (!current) return current;
      if (current.overId === overId && current.placement === placement) return current;
      return { ...current, overId, placement };
    });
  }

  function dropField(overId, event) {
    if (!fieldDragIdRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const draggedId = fieldDragIdRef.current;
    const placement = fieldDropPlacement(event);
    setSchema((current) => ({ ...current, fields: reorderFormFields(current.fields, draggedId, overId, placement) }));
    suppressFieldClickRef.current = true;
    fieldDragIdRef.current = "";
    setFieldDrag(null);
  }

  function endFieldDrag() {
    if (fieldDragIdRef.current) suppressFieldClickRef.current = true;
    fieldDragIdRef.current = "";
    setFieldDrag(null);
  }

  function addField(type) {
    const field = createFormField(type);
    setSchema((current) => ({ ...current, fields: [...current.fields, field] }));
    setSelectedFieldId(field.id);
    setTab("build");
  }

  async function copyLink() {
    if (!publication?.url) return;
    await navigator.clipboard.writeText(publication.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  async function refreshResponses() {
    if (!onRefreshResponses) return;
    setResponsesRefreshing(true);
    try {
      await onRefreshResponses();
    } finally {
      setResponsesRefreshing(false);
    }
  }

  async function saveDestinations() {
    if (!onSaveDestinations) return;
    const issues = formDestinationIssues(destinations);
    if (issues.length) {
      setDestinationsError(issues[0]);
      return;
    }
    setDestinationsSaving(true);
    setDestinationsError("");
    try {
      const payload = serializeFormDestinations(destinations);
      const editor = await onSaveDestinations(payload);
      if (editor?.form?.destinations) {
        setDestinations(editor.form.destinations.map((destination) => ({ ...destination, _key: destination.id, config: { ...destination.config } })));
      }
    } catch (caught) {
      setDestinationsError(caught.message || "Could not save response destinations.");
    } finally {
      setDestinationsSaving(false);
    }
  }

  function saveForm() {
    const issues = creating ? formDestinationIssues(destinations) : [];
    if (issues.length) {
      setTab("settings");
      setDestinationsError(issues[0]);
      return;
    }

    onSave(buildPayload(), creating ? serializeFormDestinations(destinations) : []);
  }

  const preview = tab === "preview";

  return (
    <div className={`workspace-provider-page workspace-form-builder${tab === "settings" ? " is-settings" : ""}`}>
      <AppHeader className="workspace-header workspace-provider-header workspace-form-builder__bar">
        <div className="workspace-form-builder__lead">
          {sidebarToggle}
          <nav className="workspace-header__identity workspace-provider-header__identity workspace-provider-crumb" aria-label="Breadcrumb">
            <span className="workspace-provider-header__icon" aria-hidden="true"><Hash size={16} weight="bold" /></span>
            <button type="button" className="workspace-provider-crumb__parent" onClick={onBack} aria-label={onBackLabel}>
              {crumbParent || "Back"}
            </button>
            <span className="workspace-provider-crumb__sep" aria-hidden="true">/</span>
            <strong>{crumbTitle}</strong>
          </nav>
        </div>
        <nav className="workspace-form-builder__tabs" aria-label="Form builder">
          {BUILDER_TABS.map((item) => (
            <button key={item.id} type="button" className={tab === item.id ? "is-selected" : ""} onClick={() => { setTab(item.id); setResponsesOpen(false); }}>
              {item.label}
            </button>
          ))}
        </nav>
        <div className="workspace-header__actions workspace-form-builder__actions">
          {responses ? (
            <button
              type="button"
              className={`workspace-form-builder__responses${responsesOpen ? " is-open" : ""}`}
              aria-expanded={responsesOpen}
              onClick={() => {
                const opening = !responsesOpen;
                setResponsesOpen(opening);
                if (opening) {
                  setTab("build");
                  void refreshResponses();
                }
              }}
            >
              {responses}
            </button>
          ) : null}
          {!creating && (
            <CanvasPublishControl
              title={title.trim() || singular}
              publication={publication}
              state={publishState}
              error={publishError}
              copied={copied}
              onPublish={() => onPublish(buildPayload())}
              onCopy={copyLink}
              onUnpublish={onUnpublish}
            />
          )}
          {!creating && onDelete && (
            <button type="button" className="icon-button workspace-database-popup__delete" disabled={busy} onClick={onDelete} aria-label={`Delete ${singular}`}>
              <Trash size={16} />
            </button>
          )}
          <Button variant="primary" size="sm" disabled={busy || !title.trim()} onClick={saveForm}>
            {creating ? `Create ${singular}` : "Save"}
          </Button>
        </div>
      </AppHeader>
      <div className={`workspace-form-builder__body${tab === "settings" ? " has-settings" : responsesOpen ? " has-responses" : ""}`}>
        <div
          className="workspace-provider-scroll workspace-form-builder__scroll"
          onClick={(event) => {
            if (event.target === event.currentTarget) setSelectedFieldId("");
          }}
        >
          <div className={`workspace-form-canvas${fieldDrag ? " is-reordering" : ""}`} onClick={(event) => { if (event.target === event.currentTarget) setSelectedFieldId(""); }}>
            {preview ? (
              <h1 className="workspace-form-canvas__title">{title.trim() || `Untitled ${singular}`}</h1>
            ) : (
              <label className="workspace-form-canvas__field workspace-form-canvas__title">
                <span>Title</span>
                <Input
                  kind="title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder={`Untitled ${singular}`}
                  autoFocus={creating}
                />
              </label>
            )}
            {preview ? (
              description.trim() ? <p className="workspace-form-canvas__description">{description}</p> : null
            ) : (
              <label className="workspace-form-canvas__field workspace-form-canvas__description">
                <span>Description</span>
                <Input
                  kind="long"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Tell people what this form is for…"
                  rows={2}
                />
              </label>
            )}
            {schema.fields.map((field, index) => (
              <FieldEditor
                key={field.id}
                field={field}
                index={index}
                count={schema.fields.length}
                selected={selectedFieldId === field.id && fieldDrag?.id !== field.id}
                preview={preview}
                dragging={fieldDrag?.id === field.id}
                dropBefore={fieldDrag?.id !== field.id && fieldDrag?.overId === field.id && fieldDrag.placement === "before"}
                dropAfter={fieldDrag?.id !== field.id && fieldDrag?.overId === field.id && fieldDrag.placement === "after"}
                onSelect={() => {
                  if (suppressFieldClickRef.current) {
                    suppressFieldClickRef.current = false;
                    return;
                  }
                  setSelectedFieldId(field.id);
                }}
                onChange={(next) => updateField(index, next)}
                onMove={(direction) => moveField(index, direction)}
                onDragStart={(event) => beginFieldDrag(field, event)}
                onDragOver={(event) => updateFieldDrag(field.id, event)}
                onDrop={(event) => dropField(field.id, event)}
                onDragEnd={endFieldDrag}
                onRemove={() => {
                  setSchema((current) => ({ ...current, fields: current.fields.filter((_, i) => i !== index) }));
                  setSelectedFieldId("");
                }}
              />
            ))}
            {!preview && (
              <PopupMenu
                label="Question type"
                portal
                placement="bottom-start"
                surfaceClassName="workspace-form-add-menu"
                items={FORM_FIELD_TYPES.map((item) => ({
                  id: item.type,
                  label: item.label,
                  icon: FIELD_TYPE_ICONS[item.type],
                  onSelect: () => addField(item.type),
                }))}
                trigger={(triggerProps) => (
                  <Button {...triggerProps} variant="primary" className="workspace-form-add">
                    <Plus size={14} /> Add question
                  </Button>
                )}
              />
            )}
            {preview && (
              <Button variant="primary" disabled>{schema.submitLabel.trim() || "Submit"}</Button>
            )}
          </div>
          {issues.length && !preview ? (
            <ul className="workspace-form-issues" aria-label="Before publishing">
              {issues.map((issue) => <li key={issue}>{issue}</li>)}
            </ul>
          ) : null}
          {error ? <p className="workspace-database-error">{error}</p> : null}
        </div>
        {tab === "settings" && (
          <aside className="workspace-form-settings" aria-label="Form settings">
            <SectionHeading>After submitting</SectionHeading>
            <Field label="Button label">
              <Input
                kind="short"
                value={schema.submitLabel}
                maxLength={40}
                onChange={(event) => setSchema((current) => ({ ...current, submitLabel: event.target.value }))}
              />
            </Field>
            <Field label="Confirmation message">
              <Input
                kind="long"
                value={schema.successMessage}
                rows={3}
                maxLength={500}
                onChange={(event) => setSchema((current) => ({ ...current, successMessage: event.target.value }))}
              />
            </Field>
            <SectionHeading>Sharing</SectionHeading>
            {publication?.live && publication.url ? (
              <p className="workspace-form-settings__link">
                Anyone with the link can submit this form.
                <code>{publication.url}</code>
              </p>
            ) : (
              <p className="workspace-form-settings__link">Publish this form to get a public link anyone can submit.</p>
            )}
            <section className="workspace-form-destinations">
              <SectionHeading>Send responses to</SectionHeading>
              <p>Keep every response here, then deliver a copy to one or more destinations.</p>
              <div className="workspace-form-destinations__list">
                {destinations.map((destination, index) => (
                  <FormDestinationEditor
                    key={destination.id || destination._key}
                    destination={destination}
                    fields={destinationFields}
                    databases={availableDestinationSpaces}
                    onChange={(next) => setDestinations((current) => current.map((item, itemIndex) => itemIndex === index ? next : item))}
                    onRemove={() => setDestinations((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                  />
                ))}
              </div>
              <div className="workspace-form-destinations__add">
                <button type="button" onClick={() => setDestinations((current) => [...current, destinationDraft("email")])}><EnvelopeSimple size={14} /> Email</button>
                <button type="button" onClick={() => setDestinations((current) => [...current, destinationDraft("record")])}><Database size={14} /> Space</button>
                <button type="button" onClick={() => setDestinations((current) => [...current, destinationDraft("document")])}><FileText size={14} /> Document</button>
              </div>
              {destinationsError ? <p className="workspace-database-error">{destinationsError}</p> : null}
              {creating ? (
                <p>These destinations will be saved when you create the form.</p>
              ) : (
                <Button variant="primary" size="sm" disabled={destinationsSaving} onClick={() => { void saveDestinations(); }}>
                  {destinationsSaving ? "Saving…" : "Save destinations"}
                </Button>
              )}
            </section>
          </aside>
        )}
        {responsesOpen && tab !== "settings" ? (
          <FormResponses
            schema={schema}
            form={form}
            refreshing={responsesRefreshing}
            onRefresh={() => { void refreshResponses(); }}
            onClose={() => setResponsesOpen(false)}
          />
        ) : null}
      </div>
    </div>
  );
}

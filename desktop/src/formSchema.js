import { requiredSelectDefaults } from "./workspaceRecord.js";

export const FORM_FIELD_TYPES = [
  { type: "text", label: "Short text", hint: "A single line of text" },
  { type: "textarea", label: "Long text", hint: "A multi-line answer" },
  { type: "select", label: "Single-select", hint: "Pick one from a dropdown" },
  { type: "radio", label: "Multiple choice", hint: "Pick one from a list" },
  { type: "checkbox_group", label: "Multi-select", hint: "Pick any that apply" },
  { type: "checkbox", label: "Yes / no", hint: "A single checkbox" },
  { type: "email", label: "Email", hint: "An email address" },
  { type: "tel", label: "Phone", hint: "A phone number" },
  { type: "url", label: "Link", hint: "A web address" },
  { type: "number", label: "Number", hint: "A numeric answer" },
  { type: "date", label: "Date", hint: "A calendar date" },
];

export const DEFAULT_SUBMIT_LABEL = "Submit";
export const DEFAULT_SUCCESS_MESSAGE = "Thanks — your information has been received.";

const OPTION_TYPES = new Set(["select", "radio", "checkbox_group"]);

let localFieldId = 0;

function nextLocalId() {
  localFieldId += 1;
  return `field-${localFieldId}`;
}

export function fieldTypeLabel(type) {
  return FORM_FIELD_TYPES.find((item) => item.type === type)?.label || type;
}

export function fieldTypeRequiresOptions(type) {
  return OPTION_TYPES.has(type);
}

export function fieldTypeUsesPlaceholder(type) {
  return !OPTION_TYPES.has(type) && type !== "checkbox";
}

export function reorderFormFields(fields = [], draggedId, targetId, placement = "before") {
  if (!draggedId || !targetId || draggedId === targetId) return fields;
  const from = fields.findIndex((field) => field.id === draggedId);
  if (from < 0) return fields;
  const next = [...fields];
  const [dragged] = next.splice(from, 1);
  const insertAt = next.findIndex((field) => field.id === targetId);
  if (insertAt < 0) return fields;
  next.splice(placement === "after" ? insertAt + 1 : insertAt, 0, dragged);
  return next.every((field, index) => field.id === fields[index]?.id) ? fields : next;
}

export function changeFormFieldType(field, type) {
  if (!field || field.type === type) return field;
  const next = { ...field, type };
  if (fieldTypeRequiresOptions(type)) {
    const options = (field.options || []).map(String).filter((option) => option.trim());
    next.options = options.length ? field.options : ["Option 1"];
  } else {
    next.options = [];
  }
  if (type === "checkbox" && !String(next.placeholder || "").trim()) {
    next.placeholder = "Yes";
  }
  return next;
}

export function emptyFormSchema() {
  return {
    submitLabel: DEFAULT_SUBMIT_LABEL,
    successMessage: DEFAULT_SUCCESS_MESSAGE,
    fields: [],
  };
}

export function createFormField(type) {
  return {
    id: nextLocalId(),
    key: "",
    type,
    label: "",
    required: false,
    placeholder: "",
    help: "",
    options: fieldTypeRequiresOptions(type) ? ["Option 1"] : [],
  };
}

export function parseFormSchema(raw) {
  let source = raw;
  if (typeof source === "string") {
    if (!source.trim()) return emptyFormSchema();
    try {
      source = JSON.parse(source);
    } catch {
      return emptyFormSchema();
    }
  }
  if (!source || typeof source !== "object") return emptyFormSchema();
  const fields = Array.isArray(source.fields) ? source.fields : [];
  return {
    submitLabel: typeof source.submit_label === "string" && source.submit_label.trim() ? source.submit_label : DEFAULT_SUBMIT_LABEL,
    successMessage: typeof source.success_message === "string" && source.success_message.trim() ? source.success_message : DEFAULT_SUCCESS_MESSAGE,
    fields: fields
      .filter((field) => field && typeof field === "object")
      .map((field) => ({
        id: nextLocalId(),
        key: typeof field.key === "string" ? field.key : "",
        type: typeof field.type === "string" ? field.type : "text",
        label: typeof field.label === "string" ? field.label : "",
        required: Boolean(field.required),
        placeholder: typeof field.placeholder === "string" ? field.placeholder : "",
        help: typeof field.help === "string" ? field.help : "",
        options: Array.isArray(field.options) ? field.options.map(String) : [],
      })),
  };
}

export function fieldKeyFromLabel(label, taken = []) {
  const base = String(label || "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "")
    .replace(/^([0-9])/, "q_$1")
    .slice(0, 56) || "question";
  let candidate = base;
  let suffix = 2;
  while (taken.includes(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  return candidate;
}

export function formSchemaIssues(schema) {
  const issues = [];
  if (!schema.fields.length) issues.push("Add at least one question before publishing.");
  schema.fields.forEach((field, index) => {
    const name = field.label.trim() || `Question ${index + 1}`;
    if (!field.label.trim()) issues.push(`Question ${index + 1} needs a label.`);
    if (field.type === "file") issues.push(`${name} is an upload question, which public forms do not support yet.`);
    if (fieldTypeRequiresOptions(field.type)) {
      const options = field.options.map((option) => option.trim()).filter(Boolean);
      if (!options.length) issues.push(`${name} needs at least one option.`);
      if (options.length !== new Set(options).size) issues.push(`${name} has duplicate options.`);
    }
  });
  return issues;
}

export function serializeFormSchema(schema) {
  const fields = resolvedFormFields(schema).map((field) => {
    const key = field.key;
    const serialized = {
      key,
      label: field.label.trim(),
      type: field.type,
      required: Boolean(field.required),
    };
    if (field.placeholder.trim()) serialized.placeholder = field.placeholder.trim();
    if (field.help.trim()) serialized.help = field.help.trim();
    if (fieldTypeRequiresOptions(field.type)) {
      serialized.options = field.options.map((option) => option.trim()).filter(Boolean);
    }
    return serialized;
  });
  return JSON.stringify({
    version: 1,
    submit_label: schema.submitLabel.trim() || DEFAULT_SUBMIT_LABEL,
    success_message: schema.successMessage.trim() || DEFAULT_SUCCESS_MESSAGE,
    fields,
  });
}

export function resolvedFormFields(schema) {
  const takenKeys = [];
  return (schema?.fields || []).map((field) => {
    const key = field.key && !takenKeys.includes(field.key) ? field.key : fieldKeyFromLabel(field.label, takenKeys);
    takenKeys.push(key);
    return { ...field, key };
  });
}

export function buildFormRecordData(database, source, {
  schema,
  schemaProperty = "schema",
  description = "",
  descriptionProperty = "description",
} = {}) {
  return {
    ...requiredSelectDefaults(database, source),
    [schemaProperty]: serializeFormSchema(schema || emptyFormSchema()),
    [descriptionProperty]: description,
  };
}

export function serializeFormDestinations(destinations = []) {
  return destinations.map((destination) => ({
    ...(destination.id ? { id: destination.id } : {}),
    type: destination.type,
    name: destination.name,
    enabled: destination.enabled,
    config: destination.type === "email"
      ? {
        recipients: (destination.config?.recipients || []).map((recipient) => recipient.trim()).filter(Boolean),
        subject: destination.config?.subject || "",
      }
      : { ...(destination.config || {}) },
  }));
}

export function formDestinationIssues(destinations = []) {
  const issues = [];

  for (const destination of serializeFormDestinations(destinations)) {
    if (destination.type === "email" && !destination.config.recipients.length) {
      issues.push(`${destination.name || "Email notification"} needs at least one recipient.`);
    }

    if (["record", "document"].includes(destination.type) && !destination.config.database_id) {
      issues.push(`${destination.name || "Response destination"} needs a space.`);
    }
  }

  return issues;
}

function formResponseValue(value) {
  if (Array.isArray(value)) return value.map(String).filter(Boolean).join(", ") || "No answer";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (value === null || value === undefined || value === "") return "No answer";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function formSubmissionAnswers(schema, submission) {
  const data = submission?.data && typeof submission.data === "object" && !Array.isArray(submission.data)
    ? submission.data
    : {};
  const answers = [];
  const mappedKeys = new Set();

  for (const field of schema?.fields || []) {
    if (!field?.key || !Object.hasOwn(data, field.key)) continue;
    mappedKeys.add(field.key);
    answers.push({
      key: field.key,
      label: field.label?.trim() || field.key,
      value: formResponseValue(data[field.key]),
    });
  }

  for (const [key, value] of Object.entries(data)) {
    if (mappedKeys.has(key)) continue;
    answers.push({ key, label: key.replaceAll("_", " "), value: formResponseValue(value) });
  }

  return answers;
}

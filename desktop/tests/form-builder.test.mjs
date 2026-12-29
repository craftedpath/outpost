import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { normalizeWorkspaceRecordForm } from "../electron/workspace-providers/contract.mjs";
import {
  buildFormRecordData,
  createFormField,
  changeFormFieldType,
  emptyFormSchema,
  fieldKeyFromLabel,
  formDestinationIssues,
  formSchemaIssues,
  formSubmissionAnswers,
  parseFormSchema,
  reorderFormFields,
  resolvedFormFields,
  serializeFormSchema,
  serializeFormDestinations,
  FORM_FIELD_TYPES,
} from "../src/formSchema.js";
import { smartPopupPosition } from "../src/popupPlacement.js";

test("form schemas round-trip through the builder in the shape the server validates", () => {
  const stored = JSON.stringify({
    version: 1,
    submit_label: "Send request",
    success_message: "We got it.",
    fields: [
      { key: "full_name", label: "Full name", type: "text", required: true, placeholder: "Jane Doe" },
      { key: "priority", label: "Priority", type: "select", required: false, options: ["Low", "High"], help: "Pick one" },
    ],
  });

  const schema = parseFormSchema(stored);
  assert.equal(schema.submitLabel, "Send request");
  assert.equal(schema.successMessage, "We got it.");
  assert.equal(schema.fields.length, 2);
  assert.equal(schema.fields[1].options.length, 2);

  const serialized = JSON.parse(serializeFormSchema(schema));
  assert.equal(serialized.version, 1);
  assert.equal(serialized.submit_label, "Send request");
  assert.deepEqual(serialized.fields[0], { key: "full_name", label: "Full name", type: "text", required: true, placeholder: "Jane Doe" });
  assert.deepEqual(serialized.fields[1].options, ["Low", "High"]);
});

test("creating a form includes required database defaults with the serialized questions", () => {
  const schema = emptyFormSchema();
  schema.fields = [{ ...createFormField("text"), label: "Name" }];
  const data = buildFormRecordData({
    properties: [{ key: "status", type: "select", required: true, config: { options: ["Draft", "Published"] } }],
  }, {}, {
    schema,
    description: "Tell us about yourself.",
  });

  assert.equal(data.status, "Draft");
  assert.equal(data.description, "Tell us about yourself.");
  assert.equal(JSON.parse(data.schema).fields[0].label, "Name");
});

test("new questions get generated keys from their labels without exposing them", () => {
  const schema = emptyFormSchema();
  const first = { ...createFormField("text"), label: "What's your name?" };
  const second = { ...createFormField("text"), label: "What's your name?" };
  schema.fields = [first, second];

  const serialized = JSON.parse(serializeFormSchema(schema));
  assert.equal(serialized.fields[0].key, "what_s_your_name");
  assert.equal(serialized.fields[1].key, "what_s_your_name_2");
  assert.equal(fieldKeyFromLabel("2024 Budget"), "q_2024_budget");
  assert.equal(fieldKeyFromLabel(""), "question");
});

test("destination mappings resolve the same generated question keys as saved forms", () => {
  const fields = resolvedFormFields({ fields: [
    { key: "", label: "How can we help?" },
    { key: "", label: "How can we help?" },
  ] });
  assert.deepEqual(fields.map((field) => field.key), ["how_can_we_help", "how_can_we_help_2"]);
});

test("new forms validate and serialize response destinations before creation", () => {
  const destinations = [
    { type: "email", name: "Support inbox", enabled: true, config: { recipients: [" help@example.com ", ""], subject: "New request" } },
    { type: "record", name: "Create in Support", enabled: true, config: { database_id: "support", property_map: {} } },
  ];

  assert.deepEqual(formDestinationIssues(destinations), []);
  assert.deepEqual(serializeFormDestinations(destinations), [
    { type: "email", name: "Support inbox", enabled: true, config: { recipients: ["help@example.com"], subject: "New request" } },
    { type: "record", name: "Create in Support", enabled: true, config: { database_id: "support", property_map: {} } },
  ]);
  assert.deepEqual(formDestinationIssues([
    { type: "email", name: "Support inbox", config: { recipients: [] } },
    { type: "document", name: "Archive response", config: {} },
  ]), [
    "Support inbox needs at least one recipient.",
    "Archive response needs a space.",
  ]);
});

test("the builder flags schemas the server would reject before publishing", () => {
  const schema = emptyFormSchema();
  assert.match(formSchemaIssues(schema)[0], /at least one question/i);

  schema.fields = [
    { ...createFormField("text"), label: "" },
    { ...createFormField("select"), label: "Choice", options: ["A", "A"] },
    { ...createFormField("radio"), label: "Empty", options: [" "] },
  ];
  const issues = formSchemaIssues(schema);
  assert.ok(issues.some((issue) => /Question 1 needs a label/.test(issue)));
  assert.ok(issues.some((issue) => /duplicate options/.test(issue)));
  assert.ok(issues.some((issue) => /at least one option/.test(issue)));

  schema.fields = [{ ...createFormField("text"), label: "Name" }];
  assert.deepEqual(formSchemaIssues(schema), []);
});

test("questions reorder by dragging one before or after another", () => {
  const fields = [
    { ...createFormField("text"), id: "a", label: "First" },
    { ...createFormField("textarea"), id: "b", label: "Second" },
    { ...createFormField("select"), id: "c", label: "Third" },
  ];
  assert.deepEqual(reorderFormFields(fields, "c", "a", "before").map((field) => field.id), ["c", "a", "b"]);
  assert.deepEqual(reorderFormFields(fields, "a", "c", "after").map((field) => field.id), ["b", "c", "a"]);
  assert.equal(reorderFormFields(fields, "a", "a", "before"), fields);
});

test("changing a question type keeps the prompt and only adds options when needed", () => {
  const text = { ...createFormField("text"), label: "Notes", placeholder: "Be specific" };
  const longText = changeFormFieldType(text, "textarea");
  assert.equal(longText.type, "textarea");
  assert.equal(longText.label, "Notes");
  assert.equal(longText.placeholder, "Be specific");
  assert.deepEqual(longText.options, []);

  const choice = changeFormFieldType(longText, "radio");
  assert.equal(choice.type, "radio");
  assert.deepEqual(choice.options, ["Option 1"]);

  const named = changeFormFieldType({ ...choice, options: ["A", "B"] }, "select");
  assert.equal(named.type, "select");
  assert.deepEqual(named.options, ["A", "B"]);
});

test("the question catalog only offers types the public form engine accepts", () => {
  const serverTypes = ["text", "email", "tel", "url", "number", "date", "textarea", "select", "radio", "checkbox_group", "checkbox"];
  for (const item of FORM_FIELD_TYPES) {
    assert.ok(serverTypes.includes(item.type), `${item.type} is not a supported public form field type`);
  }
  assert.ok(!FORM_FIELD_TYPES.some((item) => item.type === "file"), "uploads are not supported in the first builder version");
});

test("the question picker flips into the viewport when there is not enough room below", () => {
  const trigger = { top: 500, right: 700, bottom: 550, left: 100, width: 600 };
  const popup = { width: 220, height: 360 };
  const position = smartPopupPosition(trigger, popup, {
    placement: "bottom-start",
    viewportWidth: 800,
    viewportHeight: 600,
  });

  assert.equal(position.left, "100px");
  assert.equal(position.top, "134px");
  assert.equal(position.maxHeight, "486px");
});

test("a tall question picker stays scrollable inside the larger side of the viewport", () => {
  const trigger = { top: 250, right: 790, bottom: 290, left: 740, width: 50 };
  const popup = { width: 220, height: 500 };
  const position = smartPopupPosition(trigger, popup, {
    placement: "bottom-end",
    viewportWidth: 800,
    viewportHeight: 600,
  });

  assert.equal(position.left, "570px");
  assert.equal(position.top, "296px");
  assert.equal(position.maxHeight, "296px");
  assert.equal(position.overflowY, "auto");
});

test("a popup near the bottom edge opens upward even when it would barely fit below", () => {
  const trigger = { top: 583, right: 992, bottom: 633, left: 385, width: 607 };
  const popup = { width: 607, height: 215 };
  const position = smartPopupPosition(trigger, popup, {
    placement: "bottom-start",
    viewportWidth: 1159,
    viewportHeight: 862,
    maxHeight: 300,
  });

  assert.equal(position.top, "362px");
  assert.equal(position.width, "607px");
  assert.equal(position.maxHeight, "300px");
});

test("record form normalization tolerates missing publication data", () => {
  assert.equal(normalizeWorkspaceRecordForm(null), null);
  const form = normalizeWorkspaceRecordForm({ schema_property: "schema" });
  assert.equal(form.publication, null);
  assert.equal(form.submissionsCount, 0);
  assert.deepEqual(form.recentSubmissions, []);
  assert.deepEqual(form.destinations, []);
  assert.deepEqual(form.destinationDatabases, []);
  assert.equal(form.descriptionProperty, "description");
});

test("submission answers use form labels and preserve unmapped response data", () => {
  const answers = formSubmissionAnswers({
    fields: [
      { key: "project_name", label: "Project name" },
      { key: "services", label: "Services" },
      { key: "approved", label: "Approved" },
    ],
  }, {
    data: { project_name: "Website refresh", services: ["Design", "SEO"], approved: false, referral_source: "Friend" },
  });

  assert.deepEqual(answers, [
    { key: "project_name", label: "Project name", value: "Website refresh" },
    { key: "services", label: "Services", value: "Design, SEO" },
    { key: "approved", label: "Approved", value: "No" },
    { key: "referral_source", label: "referral source", value: "Friend" },
  ]);
});

test("form Databases open the builder page with canvas-style publish controls", async () => {
  const [workspaceDatabases, builder, client, plugin, styles, providerViews] = await Promise.all([
    readFile(new URL("../src/WorkspaceDatabases.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/FormBuilderPage.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/workspaceProviderClient.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8"),
  ]);

  assert.match(workspaceDatabases, /capabilityNames\(database\)\.includes\("form_builder"\)/);
  assert.match(workspaceDatabases, /if \(isFormDatabase && modal\.open\)/);
  assert.match(workspaceDatabases, /<FormBuilderPage/);
  assert.match(providerViews, /isFormBuilderDatabase\(modalDatabase\)/);
  assert.match(providerViews, /<FormBuilderPage/);
  assert.match(providerViews, /publishDatabaseRecordForm/);
  assert.match(builder, /workspace-provider-page workspace-form-builder/, "the builder renders as a full page, not a modal");
  assert.doesNotMatch(builder, /from "\.\/Popup"/, "the builder must not open inside a popup modal");
  assert.match(builder, /workspace-form-canvas/, "questions sit on a document canvas, not admin cards");
  assert.match(builder, /workspace-form-settings/, "settings is a side rail over the same form");
  assert.match(builder, /CanvasPublishControl/);
  assert.match(builder, /\{ id: "build", label: "Build" \}/);
  assert.match(builder, /\{ id: "settings", label: "Settings" \}/);
  assert.match(builder, /\{ id: "preview", label: "Preview" \}/);
  assert.match(client, /publish-database-record-form\|unpublish-database-record-form/);
  assert.match(plugin, /form-publication/);
  assert.match(styles, /\.workspace-form-builder__tabs/);
  assert.match(styles, /\.workspace-form-canvas/);
  assert.match(styles, /\.workspace-form-builder__body\.has-settings/);
  assert.match(styles, /\.workspace-form-builder__body \{[^}]*grid-template-columns: minmax\(0, 1fr\) 0px;[^}]*transition: grid-template-columns var\(--form-layout-dur\)/);
  assert.match(await readFile(new URL("../src/motion.css", import.meta.url), "utf8"), /--form-layout-dur: 220ms;/);
  assert.match(styles, /\.workspace-form-builder__body\.has-settings \{ grid-template-columns: minmax\(0, 1fr\) 420px; \}/);
  assert.match(styles, /\.workspace-form-settings \{[^}]*animation: workspace-form-settings-enter var\(--form-layout-dur\)/);
  assert.match(styles, /@keyframes workspace-form-settings-enter/);
  assert.doesNotMatch(styles, /\.workspace-form-settings \{ position: absolute;/);
  assert.match(styles, /\.workspace-form-builder__body\.has-responses/);
  assert.match(builder, /workspace-form-responses/);
  assert.match(builder, /onRefreshResponses/);
  assert.match(builder, /Send responses to/);
  assert.match(builder, /> Space<\/button>/);
  assert.match(builder, /Document space/);
  assert.doesNotMatch(builder, /Another Database|Database record|Destination Database/);
  assert.match(builder, /Document template/);
  assert.match(builder, /onSaveDestinations/);
  assert.match(builder, /These destinations will be saved when you create the form/);
  assert.doesNotMatch(builder, /!creating \? \(\s*<section className="workspace-form-destinations"/);
  assert.match(workspaceDatabases, /updateDatabaseRecordFormDestinations\(providerId, databaseId, payload\.record\.id, destinations\)/);
  assert.match(providerViews, /updateDatabaseRecordFormDestinations\(project\.providerId, identifier, payload\.record\.id, destinations\)/);
  assert.match(workspaceDatabases, /updateDatabaseRecordFormDestinations/);
  assert.match(providerViews, /updateDatabaseRecordFormDestinations/);
  assert.match(client, /update-database-record-form-destinations/);
  assert.match(plugin, /form-destinations/);
  assert.match(styles, /\.workspace-form-destination/);
  assert.match(builder, /workspace-form-response__deliveries/);
  assert.match(builder, /workspace-form-destination__history/);
  assert.match(builder, /workspace-form-question__head/);
  assert.match(builder, /workspace-form-question__body/);
  assert.match(builder, /workspace-form-question__live/);
  assert.match(builder, /workspace-form-question__editor/);
  assert.match(builder, /workspace-form-question__footer/);
  assert.match(builder, /workspace-form-question__field/);
  assert.match(builder, />Title</);
  assert.match(builder, />Question</);
  assert.match(builder, />Description</);
  assert.match(builder, />Placeholder</);
  assert.match(builder, /workspace-form-canvas__field/);
  assert.match(styles, /\.workspace-form-canvas__field/);
  assert.match(builder, /kind="long"/);
  assert.match(builder, /suppressFieldClickRef/);
  assert.match(builder, /fieldDrag\?\.id !== field\.id/);
  assert.match(builder, /reorderFormFields/);
  assert.match(builder, /workspace-form-question__grip/);
  assert.match(styles, /\.workspace-form-question:hover:not\(\.is-selected\) \.workspace-form-question__grip/);
  assert.match(styles, /\.workspace-form-question\.is-selected \{[^}]*grid-template-columns: 0 minmax\(0, 1fr\)/);
  assert.doesNotMatch(styles, /\.workspace-form-question\.is-selected \.workspace-form-question__grip/);
  assert.match(styles, /\.workspace-form-question:hover:not\(\.is-selected\):not\(\.is-preview\)/);
  assert.match(styles, /\.workspace-form-question\.is-drop-before/);
  assert.doesNotMatch(builder, /workspace-form-question__tools/);
  assert.doesNotMatch(builder, /Hint text/);
  assert.doesNotMatch(builder, /Add a tip/);
  assert.match(builder, /if \(editing\) \{\s*return null;/);
  assert.match(styles, /\.workspace-form-question__footer/);
  assert.match(styles, /\.workspace-form-question__live, \.workspace-form-question__editor \{[^}]*grid-template-rows: 0fr/);
  assert.match(styles, /\.workspace-form-question\.is-selected \.workspace-form-question__editor \{[^}]*grid-template-rows: 1fr/);
  assert.match(styles, /\.workspace-form-question__answer/);
  assert.match(styles, /\.workspace-form-question__field/);
  assert.match(styles, /\.workspace-form-question__answer \{[^}]*pointer-events: none/);
  assert.doesNotMatch(styles, /\.workspace-form-question__tools/);
});

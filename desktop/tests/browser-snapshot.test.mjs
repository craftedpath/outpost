import assert from "node:assert/strict";
import test from "node:test";
import { accessibilitySnapshot, createRefRegistry, snapshotDiff } from "../electron/computers/browser-snapshot.mjs";

test("accessibility snapshots preserve hierarchy and avoid repeated control text", () => {
  const nodes = [
    {
      nodeId: "root",
      role: { value: "RootWebArea" },
      childIds: ["button", "password"],
    },
    {
      nodeId: "text",
      parentId: "button",
      role: { value: "StaticText" },
      name: { value: "Save" },
      backendDOMNodeId: 3,
    },
    {
      nodeId: "password",
      parentId: "root",
      role: { value: "textbox" },
      name: { value: "Password" },
      value: { value: "secret" },
      properties: [{ name: "protected", value: { value: true } }],
      backendDOMNodeId: 4,
    },
    {
      nodeId: "button",
      parentId: "root",
      role: { value: "button" },
      name: { value: "Save" },
      childIds: ["text"],
      backendDOMNodeId: 2,
    },
  ];
  const result = accessibilitySnapshot(nodes);
  assert.deepEqual(result.lines, [
    "RootWebArea",
    '  [e1] button "Save"',
    '  [e2] textbox "Password"',
  ]);
  assert.equal(result.refs.get("e1"), 2);
  assert.ok(!result.lines.join("\n").includes("secret"));
});

test("embedded observations omit actionable references and retain checkbox state", () => {
  const result = accessibilitySnapshot(
    [
      {
        nodeId: "1",
        role: { value: "checkbox" },
        name: { value: "Paid" },
        backendDOMNodeId: 1,
        properties: [
          { name: "checked", value: { value: false } },
          { name: "required", value: { value: false } },
        ],
      },
    ],
    { references: false },
  );
  assert.deepEqual(result.lines, ['checkbox "Paid" checked=false']);
  assert.equal(result.refs.size, 0);
});

test("link observations expose their real destinations for grounded navigation", () => {
  const result = accessibilitySnapshot([
    {
      nodeId: "1",
      role: { value: "link" },
      name: { value: "Current policy" },
      properties: [
        {
          name: "url",
          value: { value: "https://example.test/policy/current" },
        },
      ],
    },
  ]);
  assert.deepEqual(result.lines, [
    'link "Current policy" url="https://example.test/policy/current"',
  ]);
});

test("element references stay stable within a document and reset for a new one", () => {
  const registry = createRefRegistry();
  registry.useDocument("doc-1");
  const node = (id, name) => ({ nodeId: String(id), role: { value: "button" }, name: { value: name }, backendDOMNodeId: id });
  const first = accessibilitySnapshot([node(10, "Save"), node(20, "Cancel")], { refFor: registry.refFor });
  const second = accessibilitySnapshot([node(30, "Delete"), node(20, "Cancel")], { refFor: registry.refFor });
  assert.deepEqual(first.lines, ['[e1] button "Save"', '[e2] button "Cancel"']);
  assert.deepEqual(second.lines, ['[e3] button "Delete"', '[e2] button "Cancel"']);
  assert.equal(registry.resolve("e2"), 20);
  assert.equal(registry.useDocument("doc-1"), false);
  assert.equal(registry.useDocument("doc-2"), true);
  assert.equal(registry.resolve("e2"), undefined);
});

test("snapshot diffs report removed, changed and added elements by reference", () => {
  const before = ['RootWebArea "Form"', '  [e1] textbox "Email"', '  [e2] button "Save"', '  [e3] StaticText "Draft"', '  [e5] link "Help"', '  [e6] link "Docs"'];
  const after = ['RootWebArea "Form"', '  [e1] textbox "Email" value="a@b.test"', '  [e3] StaticText "Draft"', '  [e5] link "Help"', '  [e6] link "Docs"', '  [e4] StaticText "Saved"'];
  assert.deepEqual(snapshotDiff(before, after).lines, [
    "Changes since the last observation:",
    '- [e2] button "Save"',
    '~ [e1] textbox "Email" value="a@b.test"',
    '+ [e4] StaticText "Saved"',
  ]);
  assert.deepEqual(snapshotDiff(before, before), { unchanged: true, lines: ["No accessibility changes since the last observation."] });
  assert.equal(snapshotDiff(before, ['RootWebArea "Other"', '  [e9] heading "New page"']), null, "large changes fall back to a full snapshot");
});

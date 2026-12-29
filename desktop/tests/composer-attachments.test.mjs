import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  COMPOSER_FILE_ACCEPT,
  acpPromptContent,
  attachmentKind,
  attachmentPromptBlock,
  composerHasDraggedFiles,
  composerTransferFiles,
  readComposerFiles,
  responsesImageParts,
  userMessageFields,
  visibleMessageAttachments,
} from "../src/composerAttachments.js";

const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
const addMenu = await readFile(new URL("../src/ComposerAddMenu.jsx", import.meta.url), "utf8");
const queue = await readFile(new URL("../src/ComposerQueue.jsx", import.meta.url), "utf8");
const messageAttachments = await readFile(new URL("../src/MessageAttachments.jsx", import.meta.url), "utf8");
const events = await readFile(new URL("../electron/ai/pi-events.mjs", import.meta.url), "utf8");
const session = await readFile(new URL("../electron/ai/pi-session.mjs", import.meta.url), "utf8");
const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
const plugin = await readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8");
const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

test("composer attachments classify images, text, and other files", () => {
  assert.equal(attachmentKind("shot.png", "image/png"), "image");
  assert.equal(attachmentKind("notes.md", "text/markdown"), "text");
  assert.equal(attachmentKind("archive.zip", "application/zip"), "binary");
  assert.match(COMPOSER_FILE_ACCEPT, /image\/\*/);
});

test("composer attachments read images as data URLs and text as content", async () => {
  const image = new File([Uint8Array.from([137, 80, 78, 71])], "shot.png", { type: "image/png" });
  const notes = new File(["hello notes"], "notes.txt", { type: "text/plain" });
  const files = await readComposerFiles([image, notes], { makeId: (prefix) => `${prefix}-1` });
  assert.equal(files[0].kind, "image");
  assert.match(files[0].dataUrl, /^data:image\/png;base64,/);
  assert.equal(files[1].kind, "text");
  assert.equal(files[1].content, "hello notes");
  assert.match(attachmentPromptBlock(files), /Attached image: shot\.png/);
  assert.match(attachmentPromptBlock(files), /hello notes/);
  assert.deepEqual(responsesImageParts(files), [{ type: "input_image", image_url: files[0].dataUrl, detail: "auto" }]);
  assert.deepEqual(acpPromptContent("Look", files)[1], {
    type: "image",
    mimeType: "image/png",
    data: files[0].dataUrl.slice(files[0].dataUrl.indexOf("base64,") + "base64,".length),
  });
});

test("composer drag and paste surfaces expose Files from the transfer", () => {
  assert.equal(composerHasDraggedFiles({ dataTransfer: { types: ["Files"] } }), true);
  assert.equal(composerHasDraggedFiles({ dataTransfer: { types: ["text/plain"] } }), false);
  const dropped = new File(["png"], "drop.png", { type: "image/png" });
  assert.deepEqual(composerTransferFiles({ files: [dropped] }), [dropped]);
});

test("the composer accepts images through plus, drop, and paste", () => {
  assert.match(addMenu, /Attach files/);
  assert.match(app, /accept=\{COMPOSER_FILE_ACCEPT\}/);
  assert.match(app, /onDrop=\{handleComposerDrop\}/);
  assert.match(app, /onPaste=\{handleComposerPaste\}/);
  assert.match(app, /images: message\.images \|\| \[\]/);
  assert.doesNotMatch(app, /file\.text\(\)/);
  assert.match(events, /piImageParts/);
  assert.match(session, /images: piImageParts\(request\.images\)/);
  assert.match(plugin, /images: body\.images \|\| \[\]/);
  assert.match(styles, /\.composer\.is-drop-target/);
  assert.match(styles, /\.composer__drop-hint/);
  assert.ok(
    app.indexOf("composer__attachments") < app.indexOf("className=\"composer__input-wrap\""),
    "attachment chips sit above the composer input",
  );
});

test("long attachment names truncate so the remove button stays visible", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(app, /<span className="composer__attachment-name" title=\{file\.name\}>\{file\.name\}<\/span>\s*<button type="button" onClick=\{\(\) => setAttachments/);
  const name = styles.match(/\.composer__attachment-name \{([^}]*)\}/);
  assert.ok(name, "name rule exists");
  assert.match(name[1], /min-width: 0;/);
  assert.match(name[1], /text-overflow: ellipsis;/);
  assert.match(styles, /\.composer__attachments button \{[^}]*flex: none;/, "the remove button never shrinks");
  assert.match(styles, /\.composer__attachments button \{[^}]*padding: 0;/, "no default button padding pushes the X off-center");
  assert.match(styles, /\.composer__attachments button > svg \{ display: block; \}/);
});

test("sent user messages and steering rows keep attachments above the text", () => {
  const image = { id: "a1", name: "shot.png", kind: "image", dataUrl: "data:image/png;base64,abc" };
  const notes = { id: "a2", name: "notes.md", kind: "text", content: "hello" };
  assert.deepEqual(visibleMessageAttachments({ attachments: [image, notes, {}] }), [image, notes]);
  assert.deepEqual(userMessageFields({
    text: "Look at this",
    mentions: [{ id: "bot-1" }],
    attachments: [image],
    images: [image],
  }).attachments, [image]);
  assert.match(app, /<MessageAttachments files=\{message\.attachments\}/);
  assert.match(app, /\.\.\.userMessageFields\(message\)/);
  assert.match(queue, /<MessageAttachments files=\{item\.attachments\} compact/);
  assert.match(messageAttachments, /Attached files/);
  assert.match(styles, /\.message-attachments \{[^}]*margin: 0 0 8px/);
  assert.match(styles, /\.composer-queue \.message-attachments\.is-compact/);
});

test("queued messages dock above the composer with hover-revealed row actions", () => {
  assert.match(queue, /\{items\.length\} Queued/);
  assert.match(queue, /aria-label="Clear queued messages"/);
  assert.match(queue, /working \? "Steer" : "Send"/);
  assert.match(queue, /Edit queued message/);
  assert.match(queue, /className="composer-queue__input"/);
  assert.match(queue, /event\.key === "Enter" && !event\.shiftKey/);
  assert.match(queue, /event\.key === "Escape"/);
  assert.match(app, /onSaveEdit=\{saveQueuedMessageText\}/);
  assert.match(app, /candidate\.messageQueue\[0\]\.id !== editingQueuedMessageId/);
  assert.doesNotMatch(app, /function editQueuedMessage\(/);
  assert.match(styles, /\.composer-queue__item\.is-editing \{[^}]*align-items: start/);
  assert.match(styles, /\.composer-queue__input \{[^}]*padding: calc\(\(32px - 1\.35em\) \/ 2\) 0/);
  assert.match(app, /<ComposerQueue[\s\S]*?onClear=\{clearQueuedMessages\}[\s\S]*?\/>\s*\{pendingChoice\?\.livePermission \? \([\s\S]*?<PermissionPrompt[\s\S]*?\) : <form/);
  assert.doesNotMatch(styles, /\.composer-queue \{[^}]*border:/);
  assert.match(styles, /\.composer-queue__list \{[^}]*scrollbar-color: var\(--line-strong\) transparent;[^}]*scrollbar-width: thin;/, "the queue list uses Outpost's thin popup scrollbar, not the native one");
  assert.match(styles, /\.composer-queue__item > button, \.composer-queue__item > \.popup-menu \{ opacity: 0;/);
  assert.match(styles, /\.composer-queue__item:focus-within > button/);
});

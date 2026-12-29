import test from "node:test";
import assert from "node:assert/strict";
import { access, readdir, readFile } from "node:fs/promises";
import { extname } from "node:path";

const srcRoot = new URL("../src/", import.meta.url);

async function listSourceFiles(directory = "") {
  const entries = await readdir(new URL(directory, srcRoot), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relative = `${directory}${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...await listSourceFiles(`${relative}/`));
      continue;
    }
    if ([".js", ".jsx"].includes(extname(entry.name))) files.push(relative);
  }
  return files;
}

test("desktop UI files do not render blob avatars", async () => {
  const files = await listSourceFiles();
  const offenders = [];
  for (const file of files) {
    const source = await readFile(new URL(file, srcRoot), "utf8");
    if (/<BlobAvatar|<BotAvatar|<AgentAnimation|import \{[^}]*\bBlobAvatar\b/.test(source)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(offenders, [], `blob faces leaked into ${offenders.join(", ")}`);
});

test("the blob avatar and agent animation are deleted, with their styles", async () => {
  for (const file of ["BlobAvatar.jsx", "AgentAnimation.jsx"]) {
    await assert.rejects(access(new URL(file, srcRoot)), `${file} should stay deleted`);
  }
  const [styles, contrast] = await Promise.all([
    readFile(new URL("styles.css", srcRoot), "utf8"),
    readFile(new URL("headerContrast.js", srcRoot), "utf8"),
  ]);
  assert.doesNotMatch(styles, /blob-avatar|agent-animation|@keyframes (eye-wander|eye-blink|agent-(?!cursor-))/);
  assert.doesNotMatch(contrast, /blob-avatar|agent-animation/);
  const leftovers = /\.(avatar-editor|avatar-shape-grid|bot-avatar|command-palette__avatar|group-avatar|handoff-avatar|handoff-batch__avatars|handoff-team-peek__working-avatar|routines-page__avatar|settings-avatar)(?![a-z0-9_-]*\b-)/;
  assert.doesNotMatch(styles, leftovers, "avatar editor and avatar slot styles are gone with the avatars");
  assert.doesNotMatch(contrast, leftovers);
});

test("Work and Code chrome stay character-free", async () => {
  const [app, mentions, handoff] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/TeammateMentionBadge.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/HandoffMessage.jsx", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(app, /settings-avatar|AvatarEditor|avatarEditorOpen/);
  assert.doesNotMatch(app, /<ChatHistoryMenu[\s\S]{0,180}avatar=/);
  assert.match(app, /className="conversation-empty__avatar is-mark"/);
  assert.doesNotMatch(mentions, /mention-chip__avatar/);
  assert.doesNotMatch(handoff, /handoff-avatar|HandoffAvatar|AgentAnimation/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { codeImageKind, codebaseRelativePath, localImagePath, looksLikeCodebaseFile, markdownFilePath, markdownUrlTransform } from "../src/codebaseFilePath.js";
import { composerChipEntities, resolveInlineMentions, sameMentionBots } from "../src/messageMentions.js";
import { embedInlineTokens } from "../src/messageTextTokens.js";

const maven = { id: "maven", name: "Maven", color: "#f4c7a8" };
const marketing = {
  id: "codebase-marketing",
  kind: "codebase",
  name: "marketing",
  workspace: "/Users/test/marketing",
  color: "#0f766e",
  shape: "square",
};

test("direct bot replies do not turn codebase or teammate names into chips", () => {
  const message = {
    author: "bot",
    text: "Yes. I used the marketing plugin through the google-ads-audit skill.",
  };
  assert.deepEqual(resolveInlineMentions(message, [maven, marketing]), []);
  assert.deepEqual(composerChipEntities({
    ...message,
    capabilities: [{ type: "plugin", name: "marketing", offset: 16 }],
    mentions: [{ id: "maven", name: "Maven", offset: 0 }],
  }), { mentions: [], capabilities: [] });
});

test("group workroom replies keep stored teammate badges and drop codebase chips", () => {
  assert.deepEqual(
    resolveInlineMentions({
      author: "bot",
      text: "Maven can take the next pass.",
      inlineMentions: [{ id: "maven", name: "Maven", start: 0, end: 5 }],
    }, [maven, marketing]),
    [{ id: "maven", name: "Maven", start: 0, end: 5 }],
  );
  assert.deepEqual(
    resolveInlineMentions({
      author: "bot",
      text: "I used the marketing plugin.",
      inlineMentions: [{ id: "codebase-marketing", name: "marketing", start: 11, end: 20 }],
    }, [maven, marketing]),
    [],
  );
});

test("user composer chips stay on the user message", () => {
  const message = {
    author: "user",
    text: "check this",
    mentions: [{ id: "maven", name: "Maven", offset: 0 }],
    capabilities: [{ type: "plugin", name: "marketing", offset: 6 }],
  };
  assert.deepEqual(composerChipEntities(message), {
    mentions: message.mentions,
    capabilities: message.capabilities,
  });
});

test("MessageText and direct streams no longer infer reply chips", async () => {
  const [messageText, app] = await Promise.all([
    readFile(new URL("../src/MessageText.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(messageText, /from "\.\/messageMentions"/);
  assert.doesNotMatch(messageText, /findGroupReplyMentions/);
  const start = app.indexOf("const streamId = `stream-${event.runId}`;");
  const end = app.indexOf('} else if (event.type === "agent.completed")', start);
  assert.ok(start > 0 && end > start);
  assert.doesNotMatch(app.slice(start, end), /findGroupReplyMentions|inlineMentions/, "direct Work/Code streams stay prose");
  assert.match(app, /const inlineMentions = findGroupReplyMentions\((event\.text|nextText), botId, groupParticipants/);
});

test("sameMentionBots ignores token-level bot churn but notices identity changes", () => {
  const streaming = { ...maven, messages: [{ id: "m1", text: "partial" }], status: "running" };
  assert.equal(sameMentionBots([maven, marketing], [streaming, { ...marketing }]), true);
  assert.equal(sameMentionBots([maven], [{ ...maven, name: "Maven II" }]), false);
  assert.equal(sameMentionBots([maven], [{ ...maven, kind: "codebase", workspace: "/tmp/x" }]), false);
  assert.equal(sameMentionBots([maven], [maven, marketing]), false);
  assert.equal(sameMentionBots([maven], [{ ...maven, kind: "group", participantIds: ["a"] }]), false);
  assert.equal(sameMentionBots(undefined, undefined), true);
});

test("MessageText is memoized with stable markdown component types", async () => {
  const messageText = await readFile(new URL("../src/MessageText.jsx", import.meta.url), "utf8");
  assert.match(messageText, /export const MessageText = memo\(MessageTextView/);
  assert.match(messageText, /previous\.message === next\.message/);
  assert.match(messageText, /sameMentionBots\(previous\.bots, next\.bots\)/);
  assert.match(messageText, /const components = useMemo\(\(\) => withTokenComponents\(live\), \[\]\)/, "component types are created once per instance");
  assert.doesNotMatch(messageText, /withTokenComponents\(tokens, citations, onOpenCodeFile\)/, "component types must not be rebuilt on every render");
  assert.match(messageText, /replaceTokens\(children, live\.current\.tokens\)/);
});

test("embedInlineTokens keeps markdown around mention ranges", () => {
  const text = "Ask Director to **Punch up** the room.";
  const { text: tokenized, tokens } = embedInlineTokens(text, [
    { start: 4, end: 12, node: "badge" },
  ]);
  assert.equal(tokens.length, 1);
  assert.equal(tokenized, "Ask \uFFF00\uFFF1 to **Punch up** the room.");
});

test("embedInlineTokens allows a zero-width insertion at an offset", () => {
  const { text: tokenized, tokens } = embedInlineTokens("Keep morale up.", [
    { start: 5, end: 5, node: "chip" },
  ]);
  assert.equal(tokens[0], "chip");
  assert.equal(tokenized, "Keep \uFFF00\uFFF1morale up.");
});

test("codebase file paths open from chat mentions and ignore contents or urls", () => {
  assert.equal(looksLikeCodebaseFile("test.md"), true);
  assert.equal(looksLikeCodebaseFile("src/app.js"), true);
  assert.equal(looksLikeCodebaseFile("./notes.ts"), true);
  assert.equal(looksLikeCodebaseFile("file:///Users/test/marketing/test.md"), true);
  assert.equal(looksLikeCodebaseFile("test"), false);
  assert.equal(looksLikeCodebaseFile("hello world.md"), false);
  assert.equal(looksLikeCodebaseFile("https://example.com/test.md"), false);
  assert.equal(markdownUrlTransform("file:///Users/test/marketing/test.md"), "file:///Users/test/marketing/test.md");
  assert.equal(markdownUrlTransform("javascript:alert(1)"), "");
  assert.equal(markdownFilePath("", "test.md"), "test.md");
  assert.equal(markdownFilePath("file:///Users/test/marketing/test.md", "test.md"), "file:///Users/test/marketing/test.md");
  assert.equal(codebaseRelativePath("/Users/test/marketing", "test.md"), "test.md");
  assert.equal(codebaseRelativePath("/Users/test/marketing", "/Users/test/marketing/src/app.js"), "src/app.js");
  assert.equal(codebaseRelativePath("/Users/test/marketing", "file:///Users/test/marketing/test.md"), "test.md");
  assert.equal(codebaseRelativePath("/Users/test/marketing", "file:///Users/dev/Herd/Orbit/desktop/test.md"), "test.md");
});

test("chat images keep inline data urls and resolve local paths for the code host", () => {
  assert.equal(markdownUrlTransform("data:image/png;base64,iVBORw0KGgo=", "src"), "data:image/png;base64,iVBORw0KGgo=");
  assert.equal(markdownUrlTransform("data:image/png;base64,iVBORw0KGgo=", "href"), "");
  assert.equal(markdownUrlTransform("data:text/html;base64,PHA+", "src"), "");
  assert.equal(markdownUrlTransform("art/tracks/tideglass-reef.png", "src"), "art/tracks/tideglass-reef.png");
  assert.equal(localImagePath("art/tracks/tideglass-reef.png"), "art/tracks/tideglass-reef.png");
  assert.equal(localImagePath("file:///Users/test/My%20Art/reef.png"), "/Users/test/My Art/reef.png");
  assert.equal(localImagePath("https://example.com/reef.png"), "");
  assert.equal(localImagePath("data:image/png;base64,iVBORw0KGgo="), "");
});

test("agent replies render local images through the chat folder", async () => {
  const [messageText, app] = await Promise.all([
    readFile(new URL("../src/MessageText.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(messageText, /img: function MarkdownImage/);
  assert.match(messageText, /readCodeImage\(\{ path: fileRoot, file: localPath \}\)/);
  assert.match(app, /<MessageFileRootContext\.Provider value=\{messageFileRoot\}>/);
});

test("viewed-image thumbnails retry a failed read once the Read step settles", async () => {
  const [messageText, workTranscript] = await Promise.all([
    readFile(new URL("../src/MessageText.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/WorkTranscript.jsx", import.meta.url), "utf8"),
  ]);
  // A screenshot command and its Read can arrive together, so the first load runs before the file exists.
  assert.match(messageText, /export function useLocalImageSource\(src, fileRoot = "", retryKey = ""\)/);
  assert.match(messageText, /\}, \[key, fileRoot, localPath, retryKey\]\);/);
  assert.match(messageText, /queueMicrotask\(\(\) => localImageReads\.clear\(\)\)/, "later reads retry the file even if the first read is still pending");
  assert.match(workTranscript, /useLocalImageSource\(saved \? "" : path, fileRoot, item\.status\)/);
  assert.match(workTranscript, /if \(failed && !pending\) return/, "a running Read shows a loading tile, not the missing-file label");
});

test("viewed-image thumbnails show the copy saved at Read time before reading the path from disk", async () => {
  const [workTranscript, main] = await Promise.all([
    readFile(new URL("../src/WorkTranscript.jsx", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
  ]);
  // Agents often view scratch files that a later step deletes or overwrites, such as a test run clearing its screenshot folder.
  assert.match(workTranscript, /const saved = item\.dataUrl \? imageDisplaySrc\(item\.dataUrl\) : "";/);
  assert.match(workTranscript, /useLocalImageSource\(saved \? "" : path, fileRoot, item\.status\)/);
  // Main stores the bytes in the content-addressed media store, so the renderer and the journal only hold a file URL.
  assert.match(main, /emit\(win, \{ runId, \.\.\.\(payload\?\.activity\?\.dataUrl \? workspaceMedia\.compact\(payload\) : payload\) \}\);/);
});

test("Code replies wire file links into the Changes inspector", async () => {
  const [messageText, app] = await Promise.all([
    readFile(new URL("../src/MessageText.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(messageText, /urlTransform=\{markdownUrlTransform\}/);
  assert.match(messageText, /markdownFilePath/);
  assert.match(messageText, /onOpenCodeFile/);
  assert.match(messageText, /message__file-link/);
  assert.match(messageText, /message__file-code/);
  assert.match(app, /onOpenCodeFile=\{isCodebase\(selected\) \? openChatCodeFileStable : undefined\}/);
  assert.match(app, /const openChatCodeFileStable = useCallback\(/, "file-open handler keeps a stable identity so memoized messages skip re-rendering");
  assert.match(app, /const tab = changed \? "changes" : codePaneTabOfKind\("files"\);\s*openCodePane\(tab\);/, "a changed file opens its diff in Changes, anything else opens in Files");
  assert.match(app, /setCodeFocusFile\(\{ path: relative, at: Date\.now\(\), tab \}\)/);
});

test("web links in replies open in Outpost's Browser, with Cmd-click going to the default browser", async () => {
  const [messageText, transcript, app, main] = await Promise.all([
    readFile(new URL("../src/MessageText.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/WorkTranscript.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(messageText, /onOpenLink && \/\^https\?:\\\/\\\/\/i\.test\(String\(href \|\| ""\)\)/);
  assert.match(messageText, /event\.preventDefault\(\); onOpenLink\(href, event\);/);
  assert.match(messageText, /previous\.onOpenLink === next\.onOpenLink/);
  assert.match(transcript, /onOpenLink=\{onOpenLink\}/);
  assert.match(transcript, /previous\.onOpenLink === next\.onOpenLink/);
  assert.equal((app.match(/onOpenLink=\{openChatLinkStable\}/g) || []).length, 2, "answers and work transcripts both route links");
  assert.match(app, /function openChatLink\(href, event\) \{[\s\S]*?openTerminalLink\(href, event, \{[\s\S]*?browserTabLocations\(pane\.browserUrls, browserLocations, key\)[\s\S]*?codePaneInlineLink\(pane, url, \{ locations \}\)/);
  assert.match(main, /win\.webContents\.setWindowOpenHandler\(\(\{ url \}\) => \{\s*if \(\/\^https\?:\\\/\\\/\/i\.test\(url\)\) shell\.openExternal\(url\);/, "plain http links still reach the default browser");
});

test("codeImageKind sorts files into SVG, raster image, or not an image", () => {
  assert.equal(codeImageKind("art/hero.PNG"), "raster");
  assert.equal(codeImageKind("public/photo.jpeg"), "raster");
  assert.equal(codeImageKind("icons/logo.svg"), "svg");
  assert.equal(codeImageKind("src/App.jsx"), "");
  assert.equal(codeImageKind("assets.png/readme"), "", "a folder named like an image is not one");
  assert.equal(codeImageKind("Makefile"), "");
  assert.equal(codeImageKind(".png"), "", "a dotfile has no extension");
});

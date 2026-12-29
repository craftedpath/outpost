import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import {
  COMMAND_INTERRUPT,
  addCommandPreset,
  commandPresetLabel,
  commandTerminalInput,
  normalizeCommandPresets,
  packageScriptSuggestions,
  composerScriptSuggestions,
  codebaseCanRun,
  recordRecentCommand,
  removeCommandPreset,
  runPickerEntries,
} from "../src/codeCommands.js";
import {
  CODE_PANE_TABS,
  MULTI_CODE_PANE_TABS,
  codePaneTabLabel,
  codePaneTerminalForPreset,
  isCodePaneTab,
  newCodePaneTabId,
  normalizeCodePane,
  patchCodePane,
} from "../src/codePane.js";

const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
const overflow = await readFile(new URL("../src/CodeHeaderOverflowMenu.jsx", import.meta.url), "utf8");
const tabs = await readFile(new URL("../src/CodePaneTabs.jsx", import.meta.url), "utf8");
const runMenu = await readFile(new URL("../src/CodeRunMenu.jsx", import.meta.url), "utf8");
const popupMenu = await readFile(new URL("../src/PopupMenu.jsx", import.meta.url), "utf8");
const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
const terminalPanel = await readFile(new URL("../src/CodeTerminalPanel.jsx", import.meta.url), "utf8");

test("saved commands add and remove without blanks, repeats, or names", () => {
  let presets = addCommandPreset([], { command: "  npm run dev  " }, "a");
  presets = addCommandPreset(presets, { label: "Node", command: "nvm use" }, "b");
  presets = addCommandPreset(presets, { command: "   " }, "c");
  presets = addCommandPreset(presets, { command: "npm run dev" }, "d");
  assert.deepEqual(presets, [
    { id: "a", command: "npm run dev" },
    { id: "b", command: "nvm use" },
  ], "commands have no separate name, and saving one twice keeps one copy");
  assert.equal(commandPresetLabel({ id: "old", label: "Dev server", command: "npm run dev" }), "npm run dev", "a name saved by an older build is ignored");
  assert.deepEqual(removeCommandPreset(presets, "a").map((preset) => preset.id), ["b"]);
  assert.deepEqual(normalizeCommandPresets([{ id: "x", command: "ls" }, { id: "x", command: "pwd" }, { command: "no id" }, null]), [
    { id: "x", command: "ls" },
  ]);
  assert.deepEqual(normalizeCommandPresets(undefined), []);
});

test("package.json scripts are suggested with the right runner until saved", () => {
  const npm = JSON.stringify({ scripts: { dev: "vite", test: "node --test" } });
  assert.deepEqual(packageScriptSuggestions(npm).map((item) => item.command), ["npm run dev", "npm run test"]);
  assert.deepEqual(
    packageScriptSuggestions(npm, [{ id: "a", command: "npm run dev" }]).map((item) => item.command),
    ["npm run test"],
    "a saved command is not suggested again",
  );
  assert.deepEqual(packageScriptSuggestions(JSON.stringify({ packageManager: "pnpm@9.1.0", scripts: { dev: "vite" } })).map((item) => item.command), ["pnpm dev"]);
  assert.deepEqual(packageScriptSuggestions(JSON.stringify({ packageManager: "bun@1.1.0", scripts: { dev: "vite" } })).map((item) => item.command), ["bun run dev"]);
  assert.deepEqual(packageScriptSuggestions("{ not json"), []);
  assert.deepEqual(packageScriptSuggestions(""), []);
});

test("a preset is typed into the terminal once, with a single Enter", () => {
  assert.equal(commandTerminalInput("npm run dev"), "npm run dev\r");
  assert.equal(commandTerminalInput("npm run dev\n"), "npm run dev\r");
});

test("Commands is not a pane tab, and a preset's Terminal tab carries its name", () => {
  assert.equal(CODE_PANE_TABS.includes("commands"), false);
  assert.equal(MULTI_CODE_PANE_TABS.includes("commands"), false);
  assert.equal(isCodePaneTab("commands"), false);
  assert.deepEqual(normalizeCodePane({ tabs: ["commands", "terminal"], activeTab: "terminal", inspectorOpen: true }).tabs, ["terminal"], "a saved Commands tab from an older build is dropped");
  assert.doesNotMatch(tabs, /commands:/);
  assert.doesNotMatch(app, /code-pane__page--commands|openCodePane\("commands"\)/);

  const run = { presetId: "a", label: "Dev server", command: "npm run dev", pending: true };
  let panes = patchCodePane({}, "cb:codebase", { tabs: ["terminal", "terminal:2"], inspectorOpen: true, terminalRuns: { "terminal:2": run, browser: run } });
  const pane = normalizeCodePane(panes["cb:codebase"]);
  assert.deepEqual(pane.terminalRuns, { "terminal:2": run }, "only open Terminal tabs keep a run");
  assert.equal(codePaneTabLabel("terminal:2", pane.tabs, {}, {}, pane.terminalRuns), "Dev server");
  assert.equal(codePaneTabLabel("terminal", pane.tabs, {}, {}, pane.terminalRuns), "Terminal");
  assert.equal(codePaneTerminalForPreset(pane, "a"), "terminal:2");
  assert.equal(codePaneTerminalForPreset(pane, "b"), "");

  panes = patchCodePane(panes, "cb:codebase", { tabs: ["terminal"] });
  assert.deepEqual(normalizeCodePane(panes["cb:codebase"]).terminalRuns, {}, "closing the tab forgets its run");
});

test("the Run picker groups saved commands and scripts, filters by search, and offers a typed command", () => {
  const packageJson = JSON.stringify({ scripts: { dev: "vite", test: "node --test", build: "vite build" } });
  const presets = [{ id: "a", command: "npm run dev" }, { id: "b", command: "nvm use" }];

  const all = runPickerEntries(presets, packageJson, ["b", "script:npm run test"]);
  assert.deepEqual(all.map((group) => [group.id, group.label]), [["saved", "Saved"], ["package", "package.json"]]);
  assert.deepEqual(all[0].entries.map((entry) => [entry.id, entry.running]), [["a", false], ["b", true]]);
  assert.deepEqual(all[1].entries.map((entry) => entry.command), ["npm run test", "npm run build"], "a saved script is not listed twice");
  assert.equal(all[1].entries[0].id, "script:npm run test");
  assert.equal(all[1].entries[0].running, true, "a running script shows as live");

  const searched = runPickerEntries(presets, packageJson, [], "BUILD");
  assert.deepEqual(searched.map((group) => group.entries.map((entry) => entry.command)), [["npm run build"], ["BUILD"]], "search is case-insensitive and the typed text is offered after matches");

  const typed = runPickerEntries(presets, packageJson, [], "  docker compose up  ");
  assert.deepEqual(typed, [{ id: "typed", label: "", entries: [{ id: "adhoc:docker compose up", command: "docker compose up", source: "typed", running: false }] }], "a new line with no matches runs as-is");
  assert.deepEqual(runPickerEntries(presets, packageJson, [], "npm run dev").map((group) => group.id), ["saved"], "an exact listed command is not offered twice");
  assert.deepEqual(runPickerEntries([], "{ nope"), []);
});

test("composer.json scripts join the picker and any command or script lets Run show", () => {
  const composerJson = JSON.stringify({ scripts: { dev: ["Composer\\Config::disableProcessTimeout", "npx concurrently"], test: "php artisan test", "post-autoload-dump": "@php artisan package:discover", "pre-install-cmd": "x" } });
  assert.deepEqual(composerScriptSuggestions(composerJson).map((item) => item.command), ["composer run dev", "composer run test"], "event hooks are left out");
  assert.deepEqual(composerScriptSuggestions(composerJson, [{ id: "a", command: "composer run test" }]).map((item) => item.command), ["composer run dev"], "a saved script is not suggested again");
  assert.deepEqual(composerScriptSuggestions("{ nope"), []);
  const groups = runPickerEntries([], JSON.stringify({ scripts: { dev: "vite" } }), [], "", [], composerJson);
  assert.deepEqual(groups.map((group) => [group.id, group.label]), [["package", "package.json"], ["composer", "composer.json"]]);
  assert.equal(groups[1].entries[0].id, "script:composer run dev");

  assert.equal(codebaseCanRun({}), false, "nothing to run: no Run row");
  assert.equal(codebaseCanRun({ packageJson: JSON.stringify({ name: "x" }) }), false, "a package.json without scripts is not enough");
  assert.equal(codebaseCanRun({ packageJson: JSON.stringify({ scripts: { dev: "vite" } }) }), true);
  assert.equal(codebaseCanRun({ composerJson }), true);
  assert.equal(codebaseCanRun({ presets: [{ id: "a", command: "php artisan serve" }] }), true);
  assert.equal(codebaseCanRun({ recent: ["docker compose up"] }), true);
});

test("Recent lists the last five runs, newest first, and each command shows in one group", () => {
  let recent = [];
  for (const command of ["npm run dev", "ls", "npm run test", "pwd", "git status", "npm run dev", "  "]) recent = recordRecentCommand(recent, command);
  assert.deepEqual(recent, ["npm run dev", "git status", "pwd", "npm run test", "ls"], "a repeat moves to the top and the list caps at five");
  assert.deepEqual(recordRecentCommand(["a", "b", "c", "d", "e"], "f"), ["f", "a", "b", "c", "d"]);

  const packageJson = JSON.stringify({ scripts: { dev: "vite", test: "node --test" } });
  const presets = [{ id: "a", command: "nvm use" }, { id: "b", command: "npm run lint" }];
  const groups = runPickerEntries(presets, packageJson, ["script:npm run test", "adhoc:docker compose up"], "", ["npm run test", "nvm use", "docker compose up"]);
  assert.deepEqual(groups.map((group) => group.id), ["saved", "recent", "package"], "saved commands come first");
  assert.deepEqual(groups[0].entries.map((entry) => entry.command), ["nvm use", "npm run lint"], "a saved command stays under Saved even after it runs");
  assert.deepEqual(groups[1].entries.map((entry) => [entry.command, entry.source, entry.running]), [
    ["npm run test", "package", true],
    ["docker compose up", "typed", true],
  ], "a recent row keeps its script identity so its actions still apply, and saved commands are not repeated");
  assert.deepEqual(groups[2].entries.map((entry) => entry.command), ["npm run dev"], "a recent script is not repeated under package.json");
  assert.deepEqual(runPickerEntries(presets, packageJson, [], "docker compose up", ["docker compose up"]).map((group) => group.id), ["recent"], "a recent typed line is not offered twice");
  assert.match(app, /updateBot\(codebaseId, \(bot\) => \(\{ \.\.\.bot, recentCommands: recordRecentCommand\(bot\.recentCommands, preset\.command\) \}\)\);/, "every run is recorded on the codebase");
  assert.match(app, /recent=\{selected\.recentCommands\}/);
});

test("the Run picker is compact and borderless, with space between groups", () => {
  assert.match(styles, /\.popup-menu__surface\.code-run-menu \{ width: min\(300px/);
  assert.match(styles, /\.code-run-menu__row \{ min-height: 26px;/);
  assert.match(styles, /\.code-run-menu__group \{ margin-top: 8px; \}/, "groups separate by space, not rules");
  const runStyles = styles.slice(styles.indexOf("/* Run picker:"), styles.indexOf(".code-run-menu__empty code"));
  assert.doesNotMatch(runStyles, /border(-top|-bottom)?: 1px/, "no divider lines inside the picker");
  assert.doesNotMatch(runMenu, /code-run-menu__footer|code-run-menu__play/, "no key-hint footer or per-row icon");
  assert.match(runMenu, /placeholder="Run or search · ⌘↵ saves"/);
  assert.match(runMenu, /<BookmarkSimple size=\{12\} weight="fill" \/>/, "a saved row shows a filled bookmark that unsaves it");
  assert.doesNotMatch(runMenu, /<Trash/);
});

test("Run is the first row of the folder's details card, not a pane tab, submenu, or dialog", () => {
  assert.match(app, /const selectedCanRun = useMemo\(\s*\(\) => isCodebase\(selected\) && codebaseCanRun\(\{ presets: selected\.commandPresets, recent: selected\.recentCommands, packageJson: runPackageJson, composerJson: runComposerJson \}\),/, "Run shows only when the folder has something to run");
  assert.match(app, /run=\{selectedCanRun \? selectedRunMenu\("details"\) : null\}/, "Run lives in the details card");
  assert.ok(app.indexOf("<ChatDetailsCard") > app.indexOf('<span className="workspace-header__divider"'), "the card renders after the header");
  assert.doesNotMatch(app.slice(app.indexOf('<div className="code-git-strip"'), app.indexOf("<CodeGitButton\n")), /CodeRunMenu/, "the strip above the composer holds only Git");
  const card = readFileSync(new URL("../src/ChatDetailsCard.jsx", import.meta.url), "utf8");
  assert.ok(card.indexOf("{run}") < card.indexOf("<span>Changes</span>"), "Run a command sits above Changes");
  assert.match(runMenu, /placement: variant === "details" \? "left-start" : "bottom-end",/, "the picker opens beside the card");
  assert.match(runMenu, /const hoverHandlers = hovers \? \{ onPointerEnter: hoverEnter, onPointerLeave: hoverLeave \} : \{\};/, "the row opens its picker on hover");
  assert.match(runMenu, /if \(!openedByHover\) window\.requestAnimationFrame\(\(\) => inputRef\.current\?\.focus\(\)\);/, "a hover-opened picker does not take focus");
  assert.match(runMenu, /if \(surfaceRef\.current\?\.contains\(document\.activeElement\)\) return;/, "typing in the picker keeps it open when the pointer leaves");
  assert.match(app, /onOpen=\{\(\) => refreshCommandScripts\(selected\)\}/);
  assert.match(app, /Promise\.all\(\[read\("package\.json"\), read\("composer\.json"\)\]\)/, "package.json and composer.json are re-read when the card shows and each time the picker opens");
  assert.match(app, /if \(selectedCodebaseWorkspace\) refreshCommandScripts\(selected\);/, "scripts load when a folder opens, card or not");
  assert.match(app, /onRun=\{\(entry\) => runCommandPreset\(entry, selected\.id\)\}/);
  assert.match(app, /onSave=\{\(entry\) => changeCommandPresets\(\{ type: "add", command: entry\.command \}, selected\.id\)\}/);
  assert.match(app, /onRemove=\{\(entry\) => changeCommandPresets\(\{ type: "remove", id: entry\.id \}, selected\.id\)\}/);
  assert.doesNotMatch(app, /CodeCommandsDialog|codeCommandsMenu/);
});

test("With the details card hidden, Run a command moves to the header left of Thread actions", () => {
  const headerRun = app.indexOf('{selectedCanRun && !chatDetailsShown && selectedRunMenu("header")}');
  const threadMenu = app.indexOf('label="Thread actions"');
  assert.ok(headerRun > 0 && headerRun < threadMenu, "the header Play sits just left of the ... menu");
  assert.match(runMenu, /className=\{`icon-button workspace-header__run/, "the header variant is a Play icon button");
  assert.doesNotMatch(overflow, /codeCommandsMenuItem|commands=/);
  assert.doesNotMatch(popupMenu, /footer|indent|onOpen/, "the shared menu carries no Commands-only options");

  assert.match(runMenu, /className="code-run-menu__search"/);
  assert.match(runMenu, /event\.key === "Enter" && \(event\.metaKey \|\| event\.ctrlKey\)\) \{\s*event\.preventDefault\(\);\s*save\(\);/, "Cmd+Enter saves");
  assert.match(runMenu, /event\.key === "Enter"\) \{\s*event\.preventDefault\(\);\s*run\(\);/, "Enter runs");
  assert.match(runMenu, /\{anyRunning \? <span className="code-pane-menu__live" aria-hidden="true" \/> : <span className="chat-details__count">\{commandCount\}<\/span>\}/, "the row shows a live dot while a command runs, otherwise how many commands it has");
  assert.doesNotMatch(styles, /code-git-strip__run/, "the strip's Run button is gone");
  assert.match(styles, /\.code-run-menu__heading \{[^}]*letter-spacing: \.12em; text-transform: uppercase;/);
  assert.match(styles, /\.code-run-menu__list \{[^}]*min-height: 0; overflow-y: auto;/, "only the list scrolls; the search field stays put");
});

test("a command runs in a named Terminal tab once", () => {
  assert.match(app, /return \{ \.\.\.bot, commandPresets: next \};/, "saved commands live on the codebase record");
  assert.match(app, /const existing = codePaneTerminalForPreset\(pane, preset\.id\);/, "a command that already ran reuses its tab instead of opening a second copy");
  assert.match(app, /\[existing\]: \{ \.\.\.current\.terminalRuns\[existing\], command: preset\.command, pending: true \}/, "running it again queues the command in that tab");
  assert.match(app, /\[tab\]: \{ presetId: preset\.id, label: commandPresetLabel\(preset\), command: preset\.command, pending: true \}/);
  assert.match(app, /startupCommand=\{session\.pane\.terminalRuns\[session\.tab\]\?\.pending \?/);
  assert.match(terminalPanel, /api\.writeCodeTerminal\(\{ id: terminalId, data: commandTerminalInput\(command\) \}\);\s*onStartupCommandSentRef\.current\?\.\(\);/);
});

test("running a command again stops the previous run and types it into the live terminal", () => {
  assert.equal(COMMAND_INTERRUPT, "\x03");
  assert.match(terminalPanel, /if \(!startupCommand \|\| !terminalReadyRef\.current \|\| !api\?\.writeCodeTerminal\) return undefined;/, "a shell that is not up yet takes the command on start instead");
  assert.match(terminalPanel, /api\.writeCodeTerminal\(\{ id: terminalId, data: COMMAND_INTERRUPT \}\);\s*const timer = setTimeout\(\(\) => \{\s*api\.writeCodeTerminal\(\{ id: terminalId, data: commandTerminalInput\(startupCommand\) \}\);\s*onStartupCommandSentRef\.current\?\.\(\);/);
  assert.match(terminalPanel, /terminalReadyRef\.current = true;/);
});

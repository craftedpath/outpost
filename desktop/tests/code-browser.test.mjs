import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { buildDesignCommentPrompt, designCommentPosition, filterCodeBrowserHistory, runGuestScript, captureWebviewScreenshot, codeBrowserRecentEntry, codeBrowserUsesWebview, describeDesignSelection, displayBrowserUrl, DESIGN_PICKER_SCRIPT, designAnnotationPinsScript, designCommentAttachment, formatDesignCommentLine, MAX_RECENT_CODE_BROWSER_URLS, normalizeCodeBrowserUrl, normalizeRecentCodeBrowserUrls, rememberCodeBrowserUrl } from "../src/codeBrowser.js";
import { LIVE_THREAD_ID } from "../src/chatArchive.js";
import {
  closeCodePaneTab,
  CODEBASE_PANE_THREAD_ID,
  CODE_SESSION_SCOPE_OPTIONS,
  codePaneThreadKey,
  dropCodePane,
  dropCodePaneForThread,
  getCodePane,
  isCodePaneTab,
  liveCodePaneTabs,
  liveSessionTabs,
  migrateCodePaneScope,
  mountedCodePaneSessions,
  nextCodePaneTab,
  nextCodePaneTabAfterAgentClose,
  normalizeCodeSessionScope,
  openCodePaneTab,
  paneHostsTab,
  patchCodePane,
  remapCodePaneOnOpenParked,
  remapCodePaneOnPark,
  threadHasLiveBrowser,
  threadHasLiveTerminal,
  codebaseHasLiveBrowser,
  codebaseHasLiveTerminal,
  visibleCodePaneTabs,
  withLivePaneFlags,
  MULTI_CODE_PANE_TABS,
  codePaneBrowserUrlPatch,
  codePaneTabForKind,
  codePaneTabKind,
  codePaneTabLabel,
  newCodePaneTabId,
  moveCodePaneTab,
  codePaneTabDropIndex,
  codePaneTabsAreCompact,
  dropCodebasePanes,
  codePaneAgentBrowserTab,
  codePaneKeyForBrowserScope,
} from "../src/codePane.js";
import { pointerTravelMs } from "../electron/computers/browser-pointer.mjs";

test("the Code browser only navigates http(s) addresses", () => {
  assert.equal(normalizeCodeBrowserUrl(""), "");
  assert.equal(normalizeCodeBrowserUrl("   "), "");
  assert.equal(normalizeCodeBrowserUrl("example.com/docs"), "https://example.com/docs");
  assert.equal(normalizeCodeBrowserUrl("https://example.com/app"), "https://example.com/app");
  assert.equal(normalizeCodeBrowserUrl("http://localhost:5174"), "http://localhost:5174");
  assert.equal(normalizeCodeBrowserUrl("localhost:3000/preview"), "http://localhost:3000/preview");
  assert.equal(normalizeCodeBrowserUrl("127.0.0.1:8080"), "http://127.0.0.1:8080");
  assert.equal(normalizeCodeBrowserUrl("//example.com"), "https://example.com");
  assert.equal(normalizeCodeBrowserUrl("javascript:alert(1)"), "");
  assert.equal(normalizeCodeBrowserUrl("file:///etc/passwd"), "");
  assert.equal(normalizeCodeBrowserUrl("data:text/html,hi"), "");
  assert.equal(normalizeCodeBrowserUrl("about:blank"), "");
});

test("recent Code browser URLs stay unique, newest first, and http(s) only", async () => {
  assert.deepEqual(normalizeRecentCodeBrowserUrls("not a list"), []);
  assert.deepEqual(normalizeRecentCodeBrowserUrls(["javascript:alert(1)", "file:///etc/passwd"]), []);
  assert.deepEqual(rememberCodeBrowserUrl(["https://example.com/app"], "javascript:alert(1)"), ["https://example.com/app"]);
  assert.deepEqual(
    rememberCodeBrowserUrl(["https://example.com/app", "http://localhost:5174"], "example.com/docs"),
    ["https://example.com/docs", "https://example.com/app", "http://localhost:5174"],
  );
  assert.deepEqual(
    rememberCodeBrowserUrl(["https://www.example.com/docs/", "http://localhost:5174"], "https://example.com/docs"),
    ["https://example.com/docs", "http://localhost:5174"],
  );
  const capped = rememberCodeBrowserUrl(
    Array.from({ length: MAX_RECENT_CODE_BROWSER_URLS }, (_, index) => `https://example.com/${index}`),
    "https://example.com/new",
  );
  assert.equal(capped.length, MAX_RECENT_CODE_BROWSER_URLS);
  assert.equal(capped[0], "https://example.com/new");
  assert.equal(capped.at(-1), `https://example.com/${MAX_RECENT_CODE_BROWSER_URLS - 2}`);
  assert.deepEqual(codeBrowserRecentEntry("https://www.example.com/docs?x=1"), {
    href: "https://www.example.com/docs?x=1",
    host: "example.com",
    path: "/docs?x=1",
  });
  const history = ["https://github.com/acme/orbit/pull/214", "http://localhost:5173/dashboard?tab=usage", "https://docs.anthropic.com/en/docs/tool-use", "https://example.com/app"];
  assert.deepEqual(filterCodeBrowserHistory(history).map((entry) => entry.host), ["github.com", "localhost:5173", "docs.anthropic.com", "example.com"], "no query offers everything, newest first");
  assert.deepEqual(filterCodeBrowserHistory(history, { query: "ORBIT" }).map((entry) => entry.host), ["github.com"], "matches host or path, ignoring case");
  assert.deepEqual(filterCodeBrowserHistory(history, { query: "https://docs" }).map((entry) => entry.host), ["docs.anthropic.com"], "a typed scheme still matches");
  assert.deepEqual(filterCodeBrowserHistory(history, { query: "zzz" }), []);
  assert.deepEqual(filterCodeBrowserHistory(history, { currentUrl: "http://localhost:5173/dashboard?tab=usage" }).map((entry) => entry.host), ["github.com", "docs.anthropic.com", "example.com"], "the page already open is left out");
  assert.equal(filterCodeBrowserHistory(history, { limit: 2 }).length, 2);
  const many = Array.from({ length: 30 }, (_, index) => `https://site${index}.example.com/page`);
  assert.equal(filterCodeBrowserHistory(many).length, MAX_RECENT_CODE_BROWSER_URLS, "the dropdown never lists more than the latest eight");
  assert.equal(MAX_RECENT_CODE_BROWSER_URLS, 8);
  assert.deepEqual(filterCodeBrowserHistory(many, { query: "example" }).map((entry) => entry.host), many.slice(0, 8).map((href) => new URL(href).host), "a broad filter is capped too, still newest first");
  assert.doesNotMatch(await readFile(new URL("../src/styles.css", import.meta.url), "utf8"), /\.code-browser__history \{[^}]*(max-height|overflow-y)/, "eight rows fit, so the dropdown never scrolls");
  assert.deepEqual(filterCodeBrowserHistory(null), []);
  assert.deepEqual(codeBrowserRecentEntry("http://localhost:3000"), {
    href: "http://localhost:3000",
    host: "localhost:3000",
    path: "",
  });
});

test("Electron uses a webview guest and the Vite preview does not", async () => {
  assert.equal(codeBrowserUsesWebview({ platform: "darwin" }), true);
  assert.equal(codeBrowserUsesWebview(undefined), false);
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.code-browser__frame \{ position: absolute; inset: 0; display: flex;/);
  assert.match(styles, /\.code-pane__page--browser \{ display: grid; grid-template-rows: minmax\(0, 1fr\); \}/);
});

test("Browser chrome uses body-size shared Input, not caption type", async () => {
  const panel = await readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(panel, /<Input[\s\S]*className="code-browser__url"/);
  assert.match(panel, /kind="short"/);
  assert.match(styles, /\.code-browser \{[^}]*grid-template-rows: auto auto minmax\(0, 1fr\)/);
  assert.match(styles, /\.code-browser__bar \{[^}]*min-height: 46px/);
  assert.match(styles, /\.ow-input--short, \.ow-input--search \{[^}]*font-size: var\(--text-body\)/);
  assert.doesNotMatch(styles, /\.code-browser__url \{[^}]*font-size: var\(--text-caption\)/);
  assert.doesNotMatch(styles, /\.code-browser \{[^}]*grid-template-rows: 36px/);
  assert.match(panel, /<Globe[\s\S]*<strong>Preview a site<\/strong>/);
  assert.match(panel, /Enter a URL to open it beside the chat/);
  assert.doesNotMatch(panel, /code-browser__recent/, "history lives in the address dropdown, not on the blank tab");
  assert.match(styles, /\.code-browser__stage\.is-empty \{[^}]*background: var\(--surface\)/);
  assert.match(styles, /\.code-browser__empty \{[^}]*justify-items: center; align-content: center/);
  assert.match(styles, /\.code-browser__empty > strong \{[^}]*color: var\(--muted\); font-size: var\(--text-body\)/);
  assert.match(styles, /\.code-browser__empty p \{[^}]*font-size: var\(--text-caption\)/);
  assert.doesNotMatch(styles, /\.code-browser__recent/);
  assert.match(panel, /role="combobox"[\s\S]*aria-autocomplete="list"[\s\S]*aria-controls=\{historyId\}/, "the address field is a combobox over its history");
  assert.match(panel, /onFocus=\{\(event\) => \{ setAddressFocused\(true\); if \(url\) \{ event\.target\.select\(\); selectOnFocusRef\.current = true; \} else setHistoryOpen\(true\); \}\}/, "a blank tab opens its history on focus; a loaded page selects its URL and waits for a click");
  assert.match(panel, /onClick=\{\(\) => setHistoryOpen\(true\)\}/);
  assert.match(panel, /event\.key === "Escape" && historyVisible[\s\S]{0,80}event\.stopPropagation\(\)/, "Escape closes the dropdown before it can reach design mode");
  assert.match(panel, /event\.key === "Enter" && historyVisible && historyIndex >= 0/, "Enter picks the highlighted entry instead of submitting the draft");
  assert.match(panel, /onMouseDown=\{\(event\) => event\.preventDefault\(\)\}[\s\S]*onClick=\{\(\) => pickHistory\(entry\)\}/, "options never steal focus from the field");
  assert.match(panel, /<MotionPresence exitToken="--dropdown-close-dur">\{historyVisible && \(/);
  assert.match(styles, /\.code-browser__bar \{[^}]*position: relative; z-index: 5/, "the bar stacks above the page so the dropdown is never hidden by it");
  assert.match(styles, /\.popup-surface\.code-browser__history \{[^}]*--popup-shadow: none;[^}]*top: 100%; left: 0; right: 0; display: grid; gap: 0; padding: 0 0 6px; box-shadow: none;/, "recent pages hang from the field, exactly as wide, as one flat surface like Envoy's");
  assert.doesNotMatch(styles, /\.popup-surface\.code-browser__history \{[^}]*border-top/, "no rule between the field and the list");
  assert.match(styles, /\.code-browser__field\.is-suggesting \.code-browser__url \{ border-bottom-left-radius: 0; border-bottom-right-radius: 0; \}/, "the field squares off where the list attaches");
  assert.match(panel, /\$\{historyVisible \? " is-suggesting" : ""\}/);
  assert.match(styles, /\.code-browser__field \{ position: relative; \}/, "the history button and the dropdown both anchor to the field");
  assert.match(styles, /--code-browser-field-fill: color-mix\(in srgb, var\(--surface-input\) 92%, var\(--ink\) 5%\)/, "the fill is the focused address field's own tint");
  assert.match(styles, /\.popup-surface\.code-browser__history \{[^}]*background: linear-gradient\(var\(--code-browser-field-fill\), var\(--code-browser-field-fill\)\), var\(--surface\)/, "laid over the pane color so it matches the field yet stays opaque");
  assert.match(panel, /<MotionPresence exitToken="--dropdown-close-dur">[\s\S]*<\/MotionPresence>\s*<\/div>\s*<button type="submit" className="code-browser__go">/, "the dropdown lives inside the field wrapper");
  assert.match(styles, /\.code-browser__history-text \{[^}]*flex: 1 1 0[^}]*text-overflow: ellipsis/, "host and path share one line that ellipsizes at the end");
  assert.match(panel, /<MarkedText text=\{entry\.host\} query=\{historyQuery\} \/>/, "the typed text is bolded where it matches");
  assert.match(panel, /onMouseMove=\{\(\) => \{ if \(historyIndex !== index\) setHistoryIndex\(index\); \}\}/, "a resting pointer never highlights an entry, so Enter still submits what was typed");
  assert.doesNotMatch(panel, /onMouseEnter=\{\(\) => setHistoryIndex/);
  assert.match(styles, /\.code-browser__history-item \{[^}]*display: flex; align-items: center[^}]*border-radius: 0/, "full-width flat rows");
  assert.match(styles, /\.code-browser__history-item\.is-active \{[^}]*background: var\(--fill-strong\)/);
  assert.match(styles, /\.code-browser__url \{[^}]*padding-right: 38px/, "typed text never runs under the open-in-browser button");
  assert.doesNotMatch(panel, /aria-label="Show history"/, "no history button: clicking into the address shows recent pages, like Chrome");
});

test("the pane keeps one reveal-edge hairline", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const motion = await readFile(new URL("../src/motion.css", import.meta.url), "utf8");
  assert.match(styles, /\.code-sessions__stage \{[^}]*width: calc\(var\(--inspector-width\) - 1px\)/, "the stage leaves the inspector border visible");
  assert.match(styles, /\.code-sessions \{[^}]*border-left: 1px solid transparent; overflow: hidden/, "the host clips inside a transparent edge so the hairline shows while the pane animates in");
  assert.match(styles, /\.code-sessions\.is-showing \{[^}]*transition: width var\(--panel-open-dur\) var\(--panel-ease\)/, "the host opens on the same duration as the inspector column");
  assert.match(styles, /\.outpost-shell\.is-canvas-focus \.code-sessions \{[^}]*border-left-width: 0/, "canvas focus has no inspector edge to reserve");
  assert.doesNotMatch(styles, /\.code-sessions::before/, "the session host does not add a second border shade");
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(app, /liveCodeSessions\.length > 0 && \(\s*(\/\*[\s\S]*?\*\/\s*)?<div className=\{`code-sessions/, "the host stays mounted so its first reveal transitions with the column instead of covering the hairline at full width");
  assert.match(motion, /\.motion-backdrop, \.t-fade, \.outpost-shell, \.code-sessions, \.sidebar,/, "reduced motion snaps the reveal host together with the shell");
});

test("canvas content keeps the rail pages' column whether docked or full screen", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(styles, /^\.inspector__content--canvas \{ align-items: center; \}$/m, "docked and full-screen canvases center their content");
  assert.match(styles, /^\.inspector__content--canvas > \* \{ width: 100%; max-width: var\(--content-width\); \}$/m, "a wide docked pane caps content at --content-width, like Canvases and Routines");
  assert.doesNotMatch(styles, /\.is-canvas-focus \.inspector__content--canvas/, "the cap is not limited to full screen");
});

test("the browser loading bar tracks main-frame navigation and sweeps on motion tokens", async () => {
  const panel = await readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(panel, /if \(event\.isMainFrame === false\) return;\s*setLoading\(true\);/, "only main-frame navigation raises the loading bar");
  assert.match(panel, /function onLoadsStopped\(\) \{\s*setLoading\(false\);\s*visit\(\);/, "the bar clears once every frame finishes loading");
  assert.doesNotMatch(panel, /did-start-loading/, "per-frame spinner events stay unwired so late resource loads never flash the bar");
  assert.match(panel, /onLoad: \(\) => setLoading\(false\)/, "the iframe fallback clears the bar from the element's load event");
  assert.match(styles, /\.code-browser__stage\.is-loading::after \{ animation: code-browser-load-sweep 1\.2s var\(--ease-smooth-out\) infinite; \}/);
  assert.match(styles, /@keyframes code-browser-load-sweep \{/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{\s*\.code-browser__stage\.is-loading::after \{ animation: none; transition: none; opacity: \.45; \}\s*\}/);
});

test("Work chat panes host only Browser tabs, so their canvases open in the canvas inspector", () => {
  assert.equal(paneHostsTab("browser"), true);
  assert.equal(paneHostsTab("browser:2"), true);
  assert.equal(paneHostsTab("canvas"), false, "a Work chat canvas must not render as an empty pane tab");
  assert.equal(paneHostsTab("terminal"), false);
  assert.equal(paneHostsTab("canvas", { codebase: true }), true);
  assert.equal(paneHostsTab("changes", { codebase: true }), true);
  assert.equal(paneHostsTab("settings", { codebase: true }), false);
});

test("Code pane tabs are freeform: opened order, repeatable Browser, Terminal, and Files, single Changes and Canvases", () => {
  assert.equal(isCodePaneTab("browser"), true);
  assert.equal(isCodePaneTab("terminal"), true);
  assert.equal(isCodePaneTab("canvas"), true);
  assert.equal(isCodePaneTab("browser:2"), true);
  assert.equal(isCodePaneTab("terminal:3"), true);
  assert.equal(isCodePaneTab("changes:2"), false, "Changes never repeats");
  assert.equal(isCodePaneTab("canvas:2"), false, "Canvases never repeats");
  assert.equal(isCodePaneTab("settings"), false);
  assert.equal(codePaneTabKind("browser:2"), "browser");
  assert.deepEqual(MULTI_CODE_PANE_TABS, ["browser", "terminal", "files", "launcher", "space"], "Browser, Terminal, Files, launchers, and database tabs can repeat");
  assert.equal(isCodePaneTab("files"), true);
  assert.equal(isCodePaneTab("files:2"), true);
  assert.equal(newCodePaneTabId(["files"], "files"), "files:2");
  assert.equal(codePaneTabLabel("files", ["files"], {}, {}), "Files");
  assert.equal(codePaneTabLabel("files:2", ["files", "files:2"], {}, {}), "Files 2");
  assert.equal(codePaneTabLabel("files", ["files"], {}, { files: "src/App.jsx" }), "App.jsx", "a Files tab names its open file");
  assert.deepEqual(openCodePaneTab([], "changes"), ["changes"]);
  assert.deepEqual(openCodePaneTab(["changes"], "browser"), ["changes", "browser"], "tabs keep the order they were opened in");
  assert.deepEqual(openCodePaneTab(["changes", "browser"], "terminal"), ["changes", "browser", "terminal"]);
  assert.deepEqual(openCodePaneTab(["browser"], "browser"), ["browser"]);
  assert.equal(newCodePaneTabId([], "browser"), "browser");
  assert.equal(newCodePaneTabId(["browser"], "browser"), "browser:2");
  assert.equal(newCodePaneTabId(["browser", "browser:2", "terminal"], "browser"), "browser:3");
  assert.equal(newCodePaneTabId(["browser:2"], "browser"), "browser", "a freed first slot is reused");
  assert.equal(newCodePaneTabId(["changes"], "changes"), "changes", "single-instance kinds reuse their one tab");
  assert.equal(codePaneTabForKind(["terminal", "browser", "browser:2"], "browser", "browser:2"), "browser:2", "a kind opener stays on the current tab of that kind");
  assert.equal(codePaneTabForKind(["terminal", "browser", "browser:2"], "browser", "terminal"), "browser");
  assert.equal(codePaneTabForKind(["changes"], "terminal", "changes"), "terminal", "a kind with no tab starts one");
  assert.deepEqual(closeCodePaneTab(["browser", "terminal", "changes"], "terminal"), ["browser", "changes"]);
  assert.deepEqual(closeCodePaneTab(["browser"], "browser"), []);
  assert.equal(nextCodePaneTab(["browser", "terminal"], "browser", "browser"), "terminal");
  assert.equal(nextCodePaneTab(["browser", "browser:2", "terminal"], "browser:2", "browser:2"), "terminal", "closing the active tab lands on its right neighbour");
  assert.equal(nextCodePaneTab(["browser", "terminal:2"], "terminal:2", "terminal:2"), "browser", "or the left one at the end of the strip");
  assert.equal(nextCodePaneTab(["browser", "changes"], "changes", "browser"), "browser");
  assert.equal(nextCodePaneTab(["browser"], "browser", "browser"), "");
  assert.equal(nextCodePaneTabAfterAgentClose({ tabs: ["browser", "browser:2", "browser:3"] }, "browser", "browser", tab => tab === "browser:3"), "browser:3", "a kept agent draft stays mounted when the active page closes");
  assert.equal(nextCodePaneTabAfterAgentClose({ tabs: ["browser", "browser:2", "terminal"] }, "browser:2", "browser"), "browser", "a tab the person is looking at stays in front");
  assert.equal(nextCodePaneTabAfterAgentClose({ tabs: ["browser", "browser:2"] }, "browser:2", "browser:2"), "", "the person's own tab is never brought forward");
  assert.deepEqual(visibleCodePaneTabs([], "terminal"), ["terminal"]);
  assert.deepEqual(visibleCodePaneTabs(["changes"], "browser"), ["changes"]);
  assert.deepEqual(liveCodePaneTabs(["browser", "terminal"], true), ["browser", "terminal"]);
  assert.deepEqual(liveCodePaneTabs(["browser", "terminal"], false), [], "closing the pane stops live sessions even if tabs are remembered");
  assert.equal(codePaneTabLabel("browser", ["browser"], {}), "New tab");
  assert.equal(codePaneTabLabel("browser:2", ["browser", "browser:2"], { "browser:2": "https://www.example.com/app" }), "example.com");
  assert.equal(codePaneTabLabel("terminal:4", ["terminal", "terminal:4"], {}), "Terminal 2");
});

test("tabs drag into a new order without moving their live sessions", async () => {
  assert.deepEqual(moveCodePaneTab(["browser", "terminal", "changes"], "browser", 2), ["terminal", "changes", "browser"]);
  assert.deepEqual(moveCodePaneTab(["browser", "terminal", "changes"], "changes", 0), ["changes", "browser", "terminal"]);
  assert.deepEqual(moveCodePaneTab(["browser", "terminal"], "terminal", 9), ["browser", "terminal"], "the index clamps to the strip");
  assert.deepEqual(moveCodePaneTab(["browser", "terminal"], "canvas", 0), ["browser", "terminal"], "an unknown tab changes nothing");

  const rects = [{ left: 0, width: 100 }, { left: 104, width: 60 }, { left: 168, width: 140 }];
  assert.equal(codePaneTabDropIndex(rects, 0, 3), 0, "a nudge stays put");
  assert.equal(codePaneTabDropIndex(rects, 0, 90), 1, "crossing a neighbour's midpoint takes its slot");
  assert.equal(codePaneTabDropIndex(rects, 0, 200), 2);
  assert.equal(codePaneTabDropIndex(rects, 2, -200), 0, "a wide tab can still reach the first slot");
  assert.equal(codePaneTabDropIndex(rects, 1, -60), 1, "short of the midpoint it stays");
  assert.equal(codePaneTabDropIndex(rects, 1, -90), 0);

  const key = codePaneThreadKey("qa-codebase", LIVE_THREAD_ID, "codebase");
  const opened = patchCodePane({}, key, { tabs: ["terminal", "browser:2", "browser"], inspectorOpen: true, activeTab: "browser" });
  const reordered = patchCodePane(opened, key, (pane) => ({ tabs: moveCodePaneTab(pane.tabs, "browser", 0) }));
  assert.deepEqual(getCodePane(reordered, key).tabs, ["browser", "terminal", "browser:2"]);
  assert.deepEqual(
    mountedCodePaneSessions(reordered).map((session) => session.tab),
    mountedCodePaneSessions(opened).map((session) => session.tab),
    "session pages mount in tab-id order, so reordering never moves a webview or terminal in the DOM",
  );

  const tabs = await readFile(new URL("../src/CodePaneTabs.jsx", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(tabs, /onPointerDown=\{\(event\) => beginDrag\(event, tab\)\}/);
  assert.match(tabs, /if \(event\.target\.closest\("\.code-pane-tab__close, \.code-pane-tab__sound"\)\) return;/, "the close X and mute speaker never start a drag");
  assert.match(tabs, /if \(!suppressClickRef\.current\) onSelect\?\.\(tab\)/, "the click that ends a drag is not a tab press");
  assert.match(tabs, /keyEvent\.key === "Escape"\) finish\(false\)/, "Escape cancels a drag");
  assert.match(tabs, /list\.scrollLeft - gesture\.startScroll/, "strip scrolling during a drag folds into the travel");
  assert.match(app, /onReorder=\{reorderCodePaneTabs\}/);
  assert.match(styles, /\.code-pane-tabs__list\.is-reordering \.code-pane-tab:not\(\.is-dragging\) \{ transition: transform var\(--tabs-dur\) var\(--tabs-ease\)/, "neighbours slide on transform only while dragging");
});

test("crowded tabs shrink, then go icon-only, then scroll, and the + never covers one", async () => {
  assert.equal(codePaneTabsAreCompact(1, 100), false, "a lone tab just truncates");
  assert.equal(codePaneTabsAreCompact(5, 400), false, "5 × 64 + 4 × 4 + the + fits in 400");
  assert.equal(codePaneTabsAreCompact(6, 400), true, "a sixth tab no longer fits at the 64px minimum");
  assert.equal(codePaneTabsAreCompact(6, 404), true);
  assert.equal(codePaneTabsAreCompact(6, 404, false), false, "without a + the same six fit exactly");
  assert.equal(codePaneTabsAreCompact(3, 0), false, "an unmeasured strip is not compact");

  const tabs = await readFile(new URL("../src/CodePaneTabs.jsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(tabs, /setCompact\(codePaneTabsAreCompact\(visible\.length, strip\.clientWidth, hasAdd\)\)/);
  assert.match(tabs, /new ResizeObserver\(measure\)/, "resizing the pane re-evaluates the strip");
  assert.match(tabs, /aria-label=\{title\}\s+title=\{title\}/, "an icon-only tab still has a name and tooltip");
  assert.match(tabs, /onAuxClick=\{\(event\) => \{ if \(event\.button === 1\)/, "middle-click closes a tab whose X is hidden");
  assert.match(styles, /\.code-pane-tab \{[^}]*flex: 0 1 auto; min-width: 64px; max-width: 200px; overflow: hidden/, "tabs shrink to 64px before anything else");
  assert.match(styles, /\.code-pane-tabs__list\.is-compact \.code-pane-tab:not\(\.is-wide\) \{ flex: 0 0 32px; min-width: 32px; \}/);
  assert.match(styles, /\.is-compact \.code-pane-tab:not\(\.is-wide\) > \.code-pane-tab__close \{ display: none; \}/, "only inactive compact tabs drop their X");
  assert.match(styles, /\.code-pane-tabs__list\.is-compact \.code-pane-tab\.is-wide \{[^}]*min-width: 96px/, "the active tab keeps its label and X");
  assert.match(styles, /\.code-pane-tabs__list\.has-more-right \{[^}]*mask-image: linear-gradient\(to left, transparent, var\(--mask-opaque\) 20px\)/, "overflow fades out instead of ending in a hard clip");
  assert.match(styles, /\.code-pane-tabs > \.popup-menu \{ flex: none;/, "the + keeps its own space beside the list");
});

test("every Browser and Terminal tab is its own live session with its own address", () => {
  const key = codePaneThreadKey("qa-codebase", LIVE_THREAD_ID, "codebase");
  let panes = patchCodePane({}, key, { tabs: ["browser"], inspectorOpen: true, activeTab: "browser", browserUrl: "https://one.test/" });
  panes = patchCodePane(panes, key, (pane) => ({ tabs: openCodePaneTab(pane.tabs, "browser:2"), activeTab: "browser:2", ...codePaneBrowserUrlPatch(pane, "browser:2", "") }));
  panes = patchCodePane(panes, key, (pane) => ({ tabs: openCodePaneTab(pane.tabs, "terminal:2") }));
  panes = patchCodePane(panes, key, (pane) => codePaneBrowserUrlPatch(pane, "browser:2", "https://two.test/"));
  const pane = getCodePane(panes, key);
  assert.deepEqual(pane.tabs, ["browser", "browser:2", "terminal:2"]);
  assert.deepEqual(pane.browserUrls, { browser: "https://one.test/", "browser:2": "https://two.test/" });
  assert.equal(pane.browserUrl, "https://one.test/", "browserUrl mirrors the first browser tab");
  const sessions = mountedCodePaneSessions(panes);
  assert.deepEqual(sessions.map((session) => [session.tab, session.kind]), [["browser", "browser"], ["browser:2", "browser"], ["terminal:2", "terminal"]]);
  assert.equal(sessions[0].tabSessionId, pane.sessionId, "the first tab of a kind keeps the pane session id");
  assert.equal(sessions[2].tabSessionId, `${pane.sessionId}-terminal-2`, "further tabs get their own PTY id");
  assert.equal(new Set(sessions.map((session) => session.sessionId)).size, 1, "browser tabs share one agent scope");
  assert.equal(threadHasLiveBrowser(getCodePane(patchCodePane({}, key, { tabs: ["browser:2"], inspectorOpen: true }), key)), true);
  const closed = patchCodePane(panes, key, (current) => ({ tabs: closeCodePaneTab(current.tabs, "browser:2") }));
  assert.deepEqual(getCodePane(closed, key).browserUrls, { browser: "https://one.test/" }, "a closed extra tab forgets its address");
});

test("Code pane state is keyed per thread and remaps when the live chat is parked", () => {
  assert.equal(codePaneThreadKey("qa-codebase", LIVE_THREAD_ID, "thread"), "qa-codebase:live");
  assert.equal(codePaneThreadKey("qa-codebase", "thread-2", "thread"), "qa-codebase:thread-2");

  const liveKey = codePaneThreadKey("qa-codebase", LIVE_THREAD_ID, "thread");
  const opened = patchCodePane({}, liveKey, { tabs: ["browser", "terminal"], inspectorOpen: true, activeTab: "browser" });
  assert.deepEqual(liveSessionTabs(getCodePane(opened, liveKey)), ["browser", "terminal"]);
  assert.equal(threadHasLiveBrowser(getCodePane(opened, liveKey)), true);
  assert.equal(threadHasLiveTerminal(getCodePane(opened, liveKey)), true);

  const remembered = patchCodePane(opened, liveKey, { inspectorOpen: false });
  assert.deepEqual(getCodePane(remembered, liveKey).tabs, ["browser", "terminal"], "pane X remembers tabs");
  assert.deepEqual(liveSessionTabs(getCodePane(remembered, liveKey)), [], "remembered-but-closed tabs are not live");
  assert.equal(threadHasLiveBrowser(getCodePane(remembered, liveKey)), false);

  const parked = remapCodePaneOnPark(opened, "qa-codebase", "thread-2", "thread");
  assert.deepEqual(getCodePane(parked, liveKey).tabs, [], "parking moves live pane state off LIVE_THREAD_ID");
  assert.equal(threadHasLiveBrowser(getCodePane(parked, "qa-codebase:thread-2")), true);
  assert.equal(threadHasLiveTerminal(getCodePane(parked, "qa-codebase:thread-2")), true);

  const restored = remapCodePaneOnOpenParked(parked, "qa-codebase", "thread-2", "thread-outgoing", "thread");
  assert.equal(threadHasLiveBrowser(getCodePane(restored, liveKey)), true, "opening a parked thread remaps its pane onto live");
  assert.deepEqual(getCodePane(restored, "qa-codebase:thread-2").tabs, []);
  assert.deepEqual(getCodePane(restored, "qa-codebase:thread-outgoing").tabs, []);

  const both = patchCodePane(opened, "qa-codebase:thread-2", { tabs: ["terminal"], inspectorOpen: true, activeTab: "terminal" });
  const swapped = remapCodePaneOnOpenParked(both, "qa-codebase", "thread-2", "thread-outgoing", "thread");
  assert.equal(threadHasLiveTerminal(getCodePane(swapped, liveKey)), true, "the opened thread keeps its terminal");
  assert.equal(threadHasLiveBrowser(getCodePane(swapped, "qa-codebase:thread-outgoing")), true, "the outgoing live pane follows the parked snapshot id");

  const filesOnly = patchCodePane({}, liveKey, { tabs: ["files", "files:2"], inspectorOpen: true, activeTab: "files", filePaths: { files: "src/App.jsx", "files:9": "gone.js" } });
  assert.deepEqual(liveSessionTabs(getCodePane(filesOnly, liveKey)), [], "Files has no live process");
  assert.deepEqual(getCodePane(filesOnly, liveKey).filePaths, { files: "src/App.jsx" }, "only open Files tabs keep a path");

  const changesOnly = patchCodePane({}, liveKey, { tabs: ["changes"], inspectorOpen: true, activeTab: "changes" });
  assert.deepEqual(liveSessionTabs(getCodePane(changesOnly, liveKey)), [], "Changes has no live process");
  assert.equal(threadHasLiveBrowser(getCodePane(changesOnly, liveKey)), false);

  const canvasesOpen = patchCodePane({}, liveKey, { tabs: ["canvas"], inspectorOpen: true, activeTab: "canvas", canvasId: "art-1" });
  assert.equal(getCodePane(canvasesOpen, liveKey).canvasId, "art-1");
  assert.deepEqual(liveSessionTabs(getCodePane(canvasesOpen, liveKey)), [], "Canvases has no live process");

  const dropped = dropCodePane(opened, liveKey);
  assert.deepEqual(getCodePane(dropped, liveKey).tabs, []);
  assert.deepEqual(mountedCodePaneSessions(opened).map((session) => session.tab), ["browser", "terminal"]);
  assert.deepEqual(mountedCodePaneSessions(remembered), []);

  const openedSessionId = getCodePane(opened, liveKey).sessionId;
  assert.match(openedSessionId, /^pane-/, "a pane gets a stable session id when it is first opened");
  assert.equal(getCodePane(parked, "qa-codebase:thread-2").sessionId, openedSessionId, "parking a thread keeps the same session id");
  assert.equal(getCodePane(restored, liveKey).sessionId, openedSessionId, "reopening the thread keeps the same session id");
  assert.equal(patchCodePane(opened, liveKey, { activeTab: "terminal" })[liveKey].sessionId, openedSessionId, "patching a pane never rotates its session id");
  assert.deepEqual(mountedCodePaneSessions(parked).map((session) => session.sessionId), [openedSessionId, openedSessionId], "mounted sessions carry the session id so React keys and PTY ids survive a key remap");

  const flagged = withLivePaneFlags([
    { id: LIVE_THREAD_ID, title: "Live thread" },
    { id: "qa-parked-thread", title: "Parked thread" },
    { id: "idle", title: "Idle thread" },
  ], {
    [liveKey]: { tabs: ["browser"], inspectorOpen: true, activeTab: "browser" },
    "qa-codebase:qa-parked-thread": { tabs: ["terminal"], inspectorOpen: true, activeTab: "terminal" },
  }, "qa-codebase", "thread");
  assert.deepEqual(flagged.map((thread) => [thread.id, thread.liveBrowser, thread.liveTerminal]), [
    [LIVE_THREAD_ID, true, false],
    ["qa-parked-thread", false, true],
    ["idle", false, false],
  ]);
  assert.deepEqual(withLivePaneFlags([{ id: LIVE_THREAD_ID, liveBrowser: true }], {}, ""), [
    { id: LIVE_THREAD_ID, liveBrowser: false, liveTerminal: false },
  ], "Work chats and missing codebase ids do not keep live marks");
});

test("Code pane persistence can stay with the codebase instead of each thread", () => {
  assert.equal(normalizeCodeSessionScope("codebase"), "codebase");
  assert.equal(normalizeCodeSessionScope("thread"), "thread");
  assert.equal(normalizeCodeSessionScope("nope"), "codebase");
  assert.equal(codePaneThreadKey("qa-codebase"), `qa-codebase:${CODEBASE_PANE_THREAD_ID}`);
  assert.deepEqual(CODE_SESSION_SCOPE_OPTIONS.map((option) => option.value), ["codebase", "thread"]);
  assert.equal(CODE_SESSION_SCOPE_OPTIONS[0].label, "Whole codebase");
  assert.equal(CODE_SESSION_SCOPE_OPTIONS[1].label, "Each thread");
  assert.equal(codePaneThreadKey("qa-codebase", LIVE_THREAD_ID, "codebase"), `qa-codebase:${CODEBASE_PANE_THREAD_ID}`);
  assert.equal(codePaneThreadKey("qa-codebase", "thread-2", "codebase"), `qa-codebase:${CODEBASE_PANE_THREAD_ID}`);

  const sharedKey = codePaneThreadKey("qa-codebase", LIVE_THREAD_ID, "codebase");
  const opened = patchCodePane({}, sharedKey, { tabs: ["browser", "terminal"], inspectorOpen: true, activeTab: "browser" });
  const parked = remapCodePaneOnPark(opened, "qa-codebase", "thread-2", "codebase");
  assert.equal(threadHasLiveBrowser(getCodePane(parked, sharedKey)), true, "codebase scope does not remap on park");
  assert.deepEqual(getCodePane(parked, "qa-codebase:thread-2").tabs, []);
  const restored = remapCodePaneOnOpenParked(parked, "qa-codebase", "thread-2", "thread-outgoing", "codebase");
  assert.equal(threadHasLiveTerminal(getCodePane(restored, sharedKey)), true, "codebase scope does not remap on open");
  assert.deepEqual(dropCodePaneForThread(opened, "qa-codebase", "thread-2", "codebase"), opened, "archiving one thread keeps the shared pane");

  const liveKey = codePaneThreadKey("qa-codebase", LIVE_THREAD_ID, "thread");
  const perThread = patchCodePane({}, liveKey, { tabs: ["browser"], inspectorOpen: true, activeTab: "browser" });
  const parkedThread = patchCodePane(perThread, "qa-codebase:thread-2", { tabs: ["terminal"], inspectorOpen: true, activeTab: "terminal" });
  const toCodebase = migrateCodePaneScope(parkedThread, ["qa-codebase"], "thread", "codebase");
  assert.deepEqual(Object.keys(toCodebase), [sharedKey], "thread panes collapse onto one codebase key");
  assert.deepEqual(liveSessionTabs(getCodePane(toCodebase, sharedKey)), ["browser"], "the live pane wins when it has a session");
  const toThread = migrateCodePaneScope(toCodebase, ["qa-codebase"], "codebase", "thread");
  assert.deepEqual(liveSessionTabs(getCodePane(toThread, liveKey)), ["browser"], "leaving codebase scope restores the live thread");
  assert.deepEqual(getCodePane(toThread, sharedKey).tabs, []);

  const flagged = withLivePaneFlags([
    { id: LIVE_THREAD_ID, title: "Live thread" },
    { id: "qa-parked-thread", title: "Parked thread" },
  ], toCodebase, "qa-codebase", "codebase");
  assert.deepEqual(flagged.map((thread) => [thread.id, thread.liveBrowser, thread.liveTerminal]), [
    [LIVE_THREAD_ID, false, false],
    ["qa-parked-thread", false, false],
  ], "whole-codebase sessions do not mark every thread as live");
  assert.equal(codebaseHasLiveBrowser(toCodebase, "qa-codebase", "codebase"), true, "the shared browser belongs on the codebase row");
  assert.equal(codebaseHasLiveTerminal(toCodebase, "qa-codebase", "codebase"), false);
  assert.equal(codebaseHasLiveBrowser(opened, "qa-codebase", "codebase"), true);
  assert.equal(codebaseHasLiveTerminal(opened, "qa-codebase", "codebase"), true);
  assert.equal(codebaseHasLiveBrowser(opened, "qa-codebase", "thread"), false, "thread scope keeps live marks off the folder row");
  assert.equal(codebaseHasLiveTerminal(opened, "qa-codebase", "thread"), false);
});

test("element inspection labels a picked element for the thread", () => {
  assert.equal(describeDesignSelection({ kind: "element", tag: "button", text: "  Submit\nnow ", selector: "form button" }), 'button "Submit now"');
  assert.equal(describeDesignSelection({ kind: "element", tag: "img", text: "", selector: ".hero img" }), "<img> element");
  assert.equal(describeDesignSelection({ kind: "element", component: "PrimaryButton", text: "Save" }), '<PrimaryButton> "Save"');
  assert.equal(describeDesignSelection(null), "the page");
});

test("element inspection batches ChatGPT-style comments into one thread message", () => {
  const prompt = buildDesignCommentPrompt({
    url: "https://example.com/app",
    comments: [
      { selection: { kind: "element", tag: "button", text: "Submit", selector: "form button.primary", component: "PrimaryButton", snippet: '<button class="primary">Submit</button>' }, comment: "This overflows on mobile." },
      { selection: { kind: "element", tag: "nav", selector: "aside.sidebar" }, comment: "Make this collapsible." },
    ],
    hasScreenshot: true,
  });
  assert.match(prompt, /Browser annotations on https:\/\/example\.com\/app \(2 comments\):/);
  assert.match(prompt, /Comment 1 on <PrimaryButton> "Submit":/);
  assert.match(prompt, /component: <PrimaryButton>/);
  assert.match(prompt, /selector: form button\.primary/);
  assert.match(prompt, /element: `<button class="primary">Submit<\/button>`/);
  assert.match(prompt, /This overflows on mobile\./);
  assert.match(prompt, /Comment 2 on <nav> element:/);
  assert.match(prompt, /selector: aside\.sidebar/);
  assert.match(prompt, /Make this collapsible\./);
  assert.match(prompt, /attached screenshots show numbered outlines/);
  assert.equal(prompt.includes("point at"), false, "no point coordinates in prompt");
  assert.equal(prompt.includes("selected area"), false, "no area coordinates in prompt");
  assert.equal(prompt.includes('"x":'), false);

  const single = buildDesignCommentPrompt({
    url: "https://example.com/app",
    comments: [{ selection: { kind: "element", tag: "img", selector: ".logo" }, comment: "Logo looks off." }],
  });
  assert.match(single, /Comment 1 on <img> element:/);
  assert.match(single, /Logo looks off\./);
  assert.equal(formatDesignCommentLine({ kind: "element", tag: "a", text: "Docs", selector: "nav a" }, "  ").includes("comment:"), false);
});

test("the guest picker outlines the hovered element and records a rect on click", () => {
  assert.equal(typeof DESIGN_PICKER_SCRIPT, "string");
  assert.equal(DESIGN_PICKER_SCRIPT.includes("dragStart"), false, "no drag coordinates");
  assert.equal(DESIGN_PICKER_SCRIPT.includes("shiftKey"), false, "no shift drag box");
  assert.match(DESIGN_PICKER_SCRIPT, /Escape/, "escape cancels the pick");
  assert.match(DESIGN_PICKER_SCRIPT, /getBoundingClientRect/, "hover uses the element's box");
  assert.match(DESIGN_PICKER_SCRIPT, /data-outpost-design-hover/, "hover draws an overlay instead of mutating outline");
  assert.match(DESIGN_PICKER_SCRIPT, /tipLabel|tagName/, "hover names the element under the cursor");
  assert.match(DESIGN_PICKER_SCRIPT, /getComponentName|reactFiber/i, "inspects React component hierarchy");
  assert.match(DESIGN_PICKER_SCRIPT, /return new Promise/, "the host awaits the user's pick");
  assert.match(DESIGN_PICKER_SCRIPT, /rect:/, "click stores a viewport rect for pins and screenshots");
});

test("numbered annotation pins and screenshot capture attach to the send", async () => {
  const pins = designAnnotationPinsScript([
    { selector: "header", rect: { x: 8, y: 12, width: 120, height: 40 } },
  ]);
  assert.match(pins, /data-outpost-design-pins/);
  assert.match(pins, /"index":1/);
  assert.equal(designCommentAttachment(null), null);
  assert.equal(designCommentAttachment({ dataUrl: "not-an-image" }), null);
  const shot = await captureWebviewScreenshot({
    capturePage: async () => ({ toDataURL: () => "data:image/png;base64,abc" }),
  });
  assert.equal(shot.kind, "image");
  assert.equal(shot.name, "annotation.png");
  assert.equal(shot.dataUrl, "data:image/png;base64,abc");
  assert.equal(await captureWebviewScreenshot({}), null);

  const [panel, app] = await Promise.all([
    readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(panel, /captureWebviewScreenshot/, "send captures the annotated page");
  assert.doesNotMatch(panel, /Hover to outline an element/);
  assert.match(app, /designCommentAttachment/);
  assert.match(app, /images: attachmentImages\(attachments\)/);
});

test("design mode waits for the page, clears on navigation, and surfaces a retry", async () => {
  const panel = await readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(panel, /isLoading/, "a still-loading guest delays the inject");
  assert.match(panel, /did-start-navigation/, "navigation invalidates selections from the old page");
  assert.match(panel, /Could not start the inspector/, "a failed inject explains itself instead of going silent");
  assert.match(panel, /is-designing/, "the stage shows design mode even before the guest paints a hover");
  assert.match(styles, /\.code-browser__stage\.is-designing \.code-browser__frame \{[^}]*cursor: crosshair/);
});

test("annotation send acknowledges the message queue without waiting for the agent run", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const send = app.slice(app.indexOf("async function sendBrowserDesignComment"), app.indexOf("function renderCodeSessionPage"));
  assert.match(send, /messageQueue: \[\.\.\.\(bot.messageQueue \|\| \[\]\), message\]/);
  assert.doesNotMatch(send, /await startMessageRun/);
});


test("comment bubbles prefer space beside the target and stay within a narrow viewport", () => {
  const viewport = {width:800,height:500};
  const bubble = {height:180};
  assert.deepEqual(designCommentPosition({x:40,y:100,width:200,height:60}, viewport, bubble), {left:252,top:100,width:320});
  assert.deepEqual(designCommentPosition({x:700,y:100,width:80,height:60}, viewport, bubble), {left:368,top:100,width:320});
  const narrow = designCommentPosition({x:12,y:400,width:250,height:80}, {width:300,height:500}, bubble);
  assert.deepEqual(narrow, {left:12,top:208,width:276});
  const scrolled = designCommentPosition({x:40,y:-200,width:100,height:60}, viewport, bubble);
  assert.equal(scrolled.top, 12);
});

test("a detached or not-yet-attached webview cannot throw out of a fire-and-forget script", async () => {
  // Electron's <webview> throws from executeJavaScript synchronously (not a rejected
  // promise) unless it is attached and has a guest. Inside a React effect cleanup that
  // throw blanks the whole app, which is what closing a loaded Browser tab used to do.
  const detached = { executeJavaScript() { throw new Error("The WebView must be attached to the DOM and the dom-ready event emitted before this method can be called."); } };
  assert.doesNotThrow(() => runGuestScript(detached, "1"));
  assert.equal(runGuestScript(detached, "1"), null, "a script that could not run reports null");
  assert.equal(runGuestScript(null, "1"), null);
  assert.equal(runGuestScript({}, "1"), null, "an iframe fallback has no executeJavaScript");

  let ran = "";
  const live = { executeJavaScript(script) { ran = script; return Promise.resolve(42); } };
  assert.equal(await runGuestScript(live, "window.x"), 42, "a live guest still runs the script and returns its promise");
  assert.equal(ran, "window.x");

  // A guest that rejects must not surface as an unhandled rejection (the test runner fails on those).
  runGuestScript({ executeJavaScript: () => Promise.reject(new Error("guest gone")) }, "1");
  await new Promise((resolve) => setImmediate(resolve));

  const panel = await readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(panel, /executeJavaScript\?\.\([^\n]*\)\?\.catch\?\./, "fire-and-forget guest scripts go through runGuestScript, never a bare ?.catch");
  assert.equal((panel.match(/runGuestScript\(/g) || []).length, 5, "all five fire-and-forget call sites are guarded");
  assert.match(panel, /runGuestScript\(node, DESIGN_CANCEL_SCRIPT\);/, "the effect cleanup that runs after the webview is removed is guarded");
});

test("dropping codebase panes accepts one id, an array, or a Set", () => {
  const panes = { "a:live": { inspectorOpen: true }, "a:t1": {}, "ab:live": {}, "b:live": {} };
  assert.deepEqual(Object.keys(dropCodebasePanes(panes, "a")), ["ab:live", "b:live"]);
  assert.deepEqual(Object.keys(dropCodebasePanes(panes, ["a", "b"])), ["ab:live"]);
  assert.deepEqual(Object.keys(dropCodebasePanes(panes, new Set(["b"]))), ["a:live", "a:t1", "ab:live"]);
  assert.equal(dropCodebasePanes(panes, new Set()), panes);
});

test("agent browser pages open inline in their run's pane, reusing a blank Browser tab", () => {
  const key = codePaneThreadKey("qa-codebase", LIVE_THREAD_ID, "codebase");
  let panes = patchCodePane({}, key, { tabs: ["terminal"], inspectorOpen: true, activeTab: "terminal" });
  const { sessionId } = getCodePane(panes, key);
  const liveKey = (id) => codePaneThreadKey(id, LIVE_THREAD_ID, "codebase");
  assert.equal(codePaneKeyForBrowserScope(panes, sessionId, { ownerIds: ["qa-codebase"], liveKey }), key, "a pane session id finds its pane");
  assert.equal(codePaneKeyForBrowserScope({}, "qa-codebase", { ownerIds: ["qa-codebase"], liveKey }), key, "a codebase id without a pane uses its live pane");
  assert.equal(codePaneKeyForBrowserScope(panes, "unknown-chat", { ownerIds: ["qa-codebase"], liveKey }), "", "an unknown scope has no pane");
  assert.equal(codePaneKeyForBrowserScope(panes, "", { ownerIds: ["qa-codebase"], liveKey }), "");

  const first = codePaneAgentBrowserTab(getCodePane(panes, key), "https://agent.test/");
  assert.equal(first.tab, "browser");
  panes = patchCodePane(panes, key, first.patch);
  let pane = getCodePane(panes, key);
  assert.deepEqual(pane.tabs, ["terminal", "browser"]);
  assert.equal(pane.activeTab, "browser");
  assert.equal(pane.inspectorOpen, true, "the pane opens so the page mounts and the user can watch");
  assert.equal(pane.browserUrls.browser, "https://agent.test/");
  assert.equal(pane.sessionId, sessionId, "opening a page keeps the run's browser scope");

  const second = codePaneAgentBrowserTab(pane, "https://second.test/");
  assert.equal(second.tab, "browser:2", "a busy Browser tab is left alone");
  panes = patchCodePane(panes, key, (current) => ({ tabs: openCodePaneTab(current.tabs, "browser:3"), ...codePaneBrowserUrlPatch(current, "browser:3", "") }));
  assert.equal(codePaneAgentBrowserTab(getCodePane(panes, key), "https://third.test/").tab, "browser:3", "a blank Browser tab is reused");
});

test("background opens preserve the selected tab and leave a focused blank address alone", () => {
  for (const activeTab of ["terminal", "browser", "canvas", "browser:2"]) {
    const pane = { tabs: ["terminal", "browser", "canvas", "browser:2"], activeTab, inspectorOpen: true, browserUrls: { browser: "https://mine.test/" } };
    const { tab, patch } = codePaneAgentBrowserTab(pane, "https://work.test/", { background: true });
    assert.notEqual(tab, activeTab);
    assert.equal(patch.activeTab, activeTab);
    assert.equal(patch.browserUrls.browser, "https://mine.test/");
    assert.equal(patch.browserUrls[tab], "https://work.test/");
    assert.equal(patch.inspectorOpen, true);
  }
});

test("closing a working pane keeps background pages mounted without reopening the pane", () => {
  const key = "folder:live";
  const pane = { tabs: ["terminal", "browser", "browser:2"], inspectorOpen: false, activeTab: "terminal",
    browserUrls: { browser: "https://mine.test/", "browser:2": "https://work.test/" } };
  const { tab, patch } = codePaneAgentBrowserTab(pane, "https://next.test/", { background: true });
  const panes = patchCodePane({ [key]: pane }, key, patch);
  assert.equal(panes[key].inspectorOpen, false);
  const sessions = mountedCodePaneSessions(panes, { [`${key}|browser:2`]: "run" }, new Map([[`${key}|${tab}`, "opening"]]));
  assert.deepEqual(sessions.map(session => session.tab), ["browser:2", tab]);
  assert.deepEqual(mountedCodePaneSessions(panes), []);
});

test("the agent cursor travels quickly and caps long moves", () => {
  assert.equal(pointerTravelMs(null, { x: 10, y: 10 }), 180);
  assert.equal(pointerTravelMs({ x: 0, y: 0 }, { x: 0, y: 0 }), 120);
  assert.equal(pointerTravelMs({ x: 0, y: 0 }, { x: 300, y: 400 }), 320);
  assert.equal(pointerTravelMs({ x: 0, y: 0 }, { x: 3000, y: 0 }), 420);
});

test("inline browser pages draw the agent cursor without blocking the page", async () => {
  const [panel, cursor, css, app] = await Promise.all([
    readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/AgentCursor.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(panel, /registerBrowserGuest\(\{ webContentsId, scope: browserScope, requestId: agentRequestId \}\)/);
  assert.match(panel, /<AgentCursor subscribe=\{guestPointer\} engaged=\{Boolean\(agentRunId\)\} runClass=\{agentRun\.className\} label=\{agentRun\.label\} \/>/);
  assert.match(panel, /onBrowserPointer/);
  assert.match(panel, /pointer\.webContentsId === webContentsId\) callback\(pointer\)/, "each panel only draws its own guest's cursor");
  assert.match(panel, /showAgentScreen \? \(\s*<AgentScreen tabId=\{agentTabId\}/, "the web build shows agent tabs as a live screencast");
  assert.match(cursor, /subscribe\?\.\(/);
  assert.match(css, /\.agent-cursor \{[^}]*pointer-events: none/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.agent-cursor__x/);
  assert.match(app, /onBrowserOpenInline/);
  assert.match(app, /answerBrowserInline\(\{ requestId: request\.requestId, accepted \}\)/);
  assert.match(app, /data-code-pane-key=\{session\.key\}/);
  assert.doesNotMatch(app, /onBrowserRevealGuest/);
  assert.match(app, /message\.type === "focus" && focusAgentBrowserTab/);
  assert.match(app, /!entry && !message\.replay/, "a reload does not duplicate agent tabs");
});

test("inline browser pages show when a run is using them until the run ends", async () => {
  const [panel, screen, css, app, preload, electronBrowser, webBrowser, webClient, overlay] = await Promise.all([
    readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/AgentScreen.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/computers/electron-browser.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/computers/web-browser.mjs", import.meta.url), "utf8"),
    readFile(new URL("../src/webAgentBrowser.js", import.meta.url), "utf8"),
    readFile(new URL("../src/AgentUseOverlay.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(electronBrowser, /onAgentUse: \(\) => \{[\s\S]*?"outpost:browser-agent-guests", agentGuests\(\)/, "main pushes which guests a run is using");
  assert.match(electronBrowser, /ipcMain\.handle\("outpost:browser-agent-guests"/, "a pane that mounts late can ask");
  assert.match(preload, /onBrowserAgentGuests/);
  assert.match(webBrowser, /onAgentUse: \(tabs\) => emit\(\{ type: "agent", tabs \}\)/);
  assert.match(webBrowser, /listener\(\{ type: "agent", tabs: service\.agentTabs\(\), replay: true \}\)/, "new web viewers get the current state");
  assert.match(webClient, /export function subscribeWebAgentUse/);
  assert.match(panel, /pick = \(guests\) => report\(guests\?\.\[guestTabId\] \|\| ""\)/, "each panel reads only its own guest");
  assert.match(panel, /<AgentScreen tabId=\{agentTabId\} engaged=\{Boolean\(agentRunId\)\}/);
  assert.match(screen, /<AgentCursor subscribe=\{subscribe\} engaged=\{engaged\} runClass=\{runClass\} label=\{label\} \/>/);
  // Envoy's pattern: a veil over the page and a pill on it, in place of a strip above it.
  assert.match(electronBrowser, /"outpost:browser-agent-current", agentCurrentGuests\(\)/, "main says which page each run is in now");
  assert.match(preload, /onBrowserAgentCurrent/);
  assert.match(panel, /const agentState = agentPageState\(\{ runId: agentRunId, current: agentCurrent, waiting: agentWaiting \}\);/);
  assert.match(panel, /<AgentUseVeil state=\{agentState\} runClass=\{agentRun\.className\} \/>/);
  assert.match(panel, /<AgentUsePill state=\{agentState\} runClass=\{agentRun\.className\} label=\{agentRun\.label\} onTakeOver=\{\(\) => onStopAgent\?\.\(agentRunId\)\} onDone=\{onAgentDone\} \/>/);
  assert.match(panel, /\{needsYouBar && <BrowserNeedsYouBar key=\{needsYou\.id\} needsYou=\{needsYou\} \/>\}\n\s*<div ref=\{stageRef\}/, "the needs-you bar sits between the toolbar and the page");
  assert.doesNotMatch(panel, /AgentUseBanner/, "no strip above the page any more");
  assert.match(overlay, /label = "Outpost"/, "a lone run is just Outpost");
  assert.match(overlay, /onClick=\{state === "waiting" \? onDone : onTakeOver\}/);
  assert.match(app, /onStopAgent=\{stopBrowserRun\}/);
  assert.match(app, /needsYou=\{pageNeedsYou\(sessionOwner\)\}/);
  assert.match(app, /async function stopBrowserRun\(runId\) \{[\s\S]*?stopRunById\(runId, "browser stop button"\)/);
  assert.match(css, /\.agent-use__veil \{[^}]*pointer-events: none/, "idle, the veil never blocks the page");
  assert.match(css, /\.agent-use__veil\.is-acting \{[^}]*pointer-events: auto;/, "acting, it holds the person's clicks");
  assert.match(css, /\.agent-use__veil\.is-waiting \{[^}]*var\(--warning\)/, "waiting is an amber frame");
  assert.doesNotMatch(css, /\.agent-use__veil\.is-waiting \{[^}]*pointer-events: auto/, "and the page stays usable");
  assert.match(css, /\.agent-use__pill \{[^}]*bottom: 24px;/, "the pill floats at the bottom of the page");
  assert.match(css, /\.code-browser \{[^}]*grid-template-rows: auto auto minmax\(0, 1fr\);/, "a row for the needs-you bar between the bar and the page");
  assert.match(css, /\.code-browser__stage \{ grid-row: 3;/);
  assert.match(css, /\.browser-needs-you \{ grid-row: 2;/);
});

test("the pane tab strip marks the tab a run is using", async () => {
  const [tabs, panel, app, css, designs] = await Promise.all([
    readFile(new URL("../src/CodePaneTabs.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/agentCursorDesigns.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(panel, /onAgentUseRef\.current\?\.\(agentRunId, agentCurrent\);\s*return \(\) => onAgentUseRef\.current\?\.\("", false\);/, "the panel reports its run and clears it on unmount");
  assert.match(app, /onAgentUse=\{\(runId, current\) => \{[\s\S]*?setBrowserAgentRuns\(\(current\) => \{/);
  assert.match(app, /agentTabs=\{paneTabs\.filter\(\(tab\) => browserAgentRuns\[`\$\{selectedCodePaneKey\}\|\$\{tab\}`\]\)\}/);
  assert.match(tabs, /agentState === "waiting" \? `\$\{label\}, Outpost needs you here`/, "screen readers and hover hear it too");
  assert.match(tabs, /<span className="code-pane-tab__icon-page">\{page\?\.favicon \? <TabFavicon src=\{page\.favicon\} \/> : <Icon size=\{14\} \/>\}<\/span>\s*\{kind === "browser" && <span className="code-pane-tab__icon-agent">\{agentState === "waiting" \? <HandPalm size=\{14\} weight="fill" \/> : <AgentCursorIcon size=\{14\} dot=\{agentState !== "held"\} \/>\}<\/span>\}/, "browser tabs stack the page icon and the agent cursor in one slot");
  assert.match(css, /\.code-pane-tab\.is-agent-using \.code-pane-tab__icon-page \{ opacity: 0; transform: scale\(\.5\);/, "a run shrinks the page icon away");
  assert.match(css, /\.code-pane-tab\.is-agent-using \.code-pane-tab__icon-agent \{ opacity: 1; transform: none; animation: code-pane-tab-icon-press /, "the cursor lands with a click press");
  assert.match(css, /\.code-pane-tab\.is-agent-using \.code-pane-tab__icon::after \{ animation: code-pane-tab-icon-ripple /, "and an accent ring ripples out once");
  assert.match(css, /> \[role="tab"\] > span:not\(\.code-pane-tab__icon\) \{/, "label rules skip the icon slot");
  assert.match(designs, /export function AgentCursorIcon\(\{ size = 14, dot = false \}\)[\s\S]*?<path d=\{POINTER_PATH\} fill="currentColor"/, "it reuses the on-page pointer shape");
  assert.match(designs, /\{dot && <circle className="agent-cursor-icon__dot"/, "a superscript dot sits top right of the cursor");
  assert.match(css, /\.agent-cursor-icon__dot \{ fill: var\(--agent-run-color, var\(--accent\)\);/, "the dot wears the run's color, or the accent");
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.agent-cursor-icon__dot \{ animation: none; \}/);
  assert.match(css, /\.code-pane-tab\.is-agent-using \{/);
});

test("the Outpost Browser omnibox shows addresses the way Chrome does", () => {
  assert.equal(displayBrowserUrl("https://www.example.com/"), "example.com");
  assert.equal(displayBrowserUrl("http://localhost:5173/"), "localhost:5173");
  assert.equal(displayBrowserUrl("https://example.com/docs/"), "example.com/docs/");
  assert.equal(displayBrowserUrl("https://example.com/search?q=orbit"), "example.com/search?q=orbit");
  assert.equal(displayBrowserUrl(""), "");
});

test("the browser address bar has no bottom border", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.doesNotMatch(css.match(/\.code-browser__bar \{[^}]*\}/)[0], /border-bottom/);
});


test("the address bar centers a capped field that shows Safari's simplified host at rest", async () => {
  const { codeBrowserHostLabel } = await import("../src/codeBrowser.js");
  assert.equal(codeBrowserHostLabel("http://localhost:5173/settings/browser"), "localhost:5173");
  assert.equal(codeBrowserHostLabel("https://www.laravel.com/docs"), "laravel.com");
  const panel = await readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.code-browser__bar \{[^}]*display: grid; grid-template-columns: auto minmax\(0, 1fr\) auto;/, "Envoy's bar: the address runs the full width after back, forward and reload");
  assert.match(styles, /\.code-browser__url:not\(:focus\) \{ background: transparent; \}/, "at rest the field blends into the bar");
  assert.match(styles, /\.code-browser__field:hover \.code-browser__url:not\(:focus\) \{ background: var\(--fill\); \}/, "hover gives it a faint fill");
  assert.match(styles, /\.code-browser__field \.code-browser__site-toggle \{ color: var\(--muted\); \}/, "the site settings button is always there");
  assert.match(panel, /<span className="code-browser__bar-side is-start">[\s\S]*aria-label="Reload"[\s\S]*<\/span>\s*<form className="code-browser__address"/);
  assert.match(panel, /<\/form>\s*<span className="code-browser__bar-side is-end">/);
  assert.match(panel, /const simplified = Boolean\(siteUrl\) && !addressFocused && draft === siteUrl;/, "only an untouched address at rest is simplified");
  assert.match(panel, /\{simplified && \(\s*<span className="code-browser__host" aria-hidden="true">\s*<b>\{codeBrowserHostLabel\(siteUrl\)\}<\/b>\s*\{restTitle && restTitle !== codeBrowserHostLabel\(siteUrl\) \? <><i \/><span>\{restTitle\}<\/span><\/> : null\}/, "at rest: the host in bold, then the page title");
  assert.match(styles, /\.code-browser__field\.is-simplified \.code-browser__url \{ color: transparent; \}/, "the full URL stays in the input, hidden until focus");
  assert.match(styles, /\.code-browser__host \{[^}]*justify-content: flex-start;[^}]*pointer-events: none;/, "clicks reach the input underneath");
  assert.match(panel, /onContextMenu=\{\(event\) => \{ if \(!canBack \|\| !useWebview\) return; event\.preventDefault\(\); void openNavHistoryMenu\("back", event\.currentTarget\); \}\}/, "right-click on Back lists the pages behind");
  assert.match(panel, /onMouseUp=\{\(event\) => \{ if \(selectOnFocusRef\.current\) event\.preventDefault\(\);/, "the click that focuses keeps the whole URL selected");
});

test("site info stays in the field, and open in default browser shows on hover", async () => {
  const { codeBrowserSiteConnection } = await import("../src/codeBrowser.js");
  assert.equal(codeBrowserSiteConnection("https://laravel.com/").kind, "secure");
  assert.equal(codeBrowserSiteConnection("http://localhost:5173/").kind, "local");
  assert.equal(codeBrowserSiteConnection("http://127.0.0.1:8000/").kind, "local");
  assert.equal(codeBrowserSiteConnection("http://example.com/").kind, "insecure");
  const panel = await readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8");
  const info = await readFile(new URL("../src/BrowserSiteInfo.jsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(panel, /\{siteUrl && <BrowserSiteInfo url=\{siteUrl\} partition="" onOpenExternal=\{onOpenExternal\} \/>\}/);
  for (const row of ["Cookies and site data", "Open in default browser", "Copy address", "Clear cookies and site data"]) assert.ok(info.includes(row), row);
  assert.doesNotMatch(info, /Site settings/, "no settings rows without real permissions behind them");
  assert.match(info, /window\.outpost\.clearBrowserSiteData\(url, partition\)/);
  assert.match(styles, /\.code-browser__field :is\(\.code-browser__field-actions \.code-browser__history-toggle\) \{ opacity: 0;/);
  assert.match(styles, /\.code-browser__field:is\(:hover, :focus-within\) :is\(\.code-browser__field-actions \.code-browser__history-toggle\):not\(:disabled\)/);
  assert.doesNotMatch(styles, /\.code-browser__site-toggle[^{]*\{[^}]*opacity: 0/, "the site settings button never hides");
});

test("site data counts and clears one page's cookies and storage", async () => {
  const { createBrowserSiteData } = await import("../electron/computers/browser-site-data.mjs");
  const removed = [];
  const cleared = [];
  let cookies = [{ name: "sid", domain: ".laravel.com", path: "/", secure: true }, { name: "theme", domain: "laravel.com", path: "/docs", secure: false }];
  const fakeSession = {
    cookies: {
      get: async ({ url }) => (url.includes("laravel.com") ? cookies : []),
      remove: async (url, name) => { removed.push(`${url} ${name}`); cookies = cookies.filter((cookie) => cookie.name !== name); },
    },
    clearStorageData: async (options) => { cleared.push(options.origin); },
  };
  const data = createBrowserSiteData(fakeSession);
  assert.deepEqual(await data.count("https://laravel.com/docs"), { cookies: 2 });
  assert.deepEqual(await data.count("file:///etc/hosts"), { cookies: 0 }, "only web pages have site data");
  assert.deepEqual(await data.clear("https://laravel.com/docs"), { cookies: 0 });
  assert.deepEqual(removed, ["https://laravel.com/ sid", "https://laravel.com/docs theme"]);
  assert.deepEqual(cleared, ["https://laravel.com"]);
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(main, /ipcMain\.handle\("outpost:browser-clear-site-data", async \(event, url, partition\) => \{\s*if \(event\.sender !== mainWindow\?\.webContents/, "only Outpost's own window may clear site data");
});

test("a launcher tab turns into the tool picked from it, and database tabs remember their Project", async () => {
  const { codePaneSpaceTab, codePaneTabLabel, normalizeCodePane, paneHostsTab, replaceCodePaneTab } = await import("../src/codePane.js");
  assert.deepEqual(replaceCodePaneTab(["changes", "launcher", "terminal"], "launcher", "files"), ["changes", "files", "terminal"], "the picked tool takes the launcher's slot");
  assert.deepEqual(replaceCodePaneTab(["changes", "launcher"], "launcher", "changes"), ["changes"], "picking an open single tab just drops the launcher");
  assert.equal(codePaneTabLabel("launcher", ["launcher"]), "New tab");
  const pane = normalizeCodePane({ tabs: ["space", "space:2"], spaces: { space: { providerId: "orbitos", projectId: "7", spaceId: "todos", title: "Todos", icon: "check" }, "space:2": { providerId: "orbitos", projectId: "7", spaceId: "" } } });
  assert.equal(codePaneTabLabel("space", pane.tabs, {}, {}, {}, pane.spaces), "Todos");
  assert.equal(codePaneSpaceTab(pane, { providerId: "orbitos", projectId: "7", spaceId: "todos" }), "space", "reopening a database focuses its tab");
  assert.equal(codePaneSpaceTab(pane, { providerId: "orbitos", projectId: "7" }), "space:2", "an empty space is the Project's overview");
  assert.deepEqual(normalizeCodePane({ tabs: ["space"], spaces: { space: { title: "No project" } } }).spaces, {}, "a database tab needs its Project");
  assert.equal(paneHostsTab("launcher", { codebase: false }), true, "Agent chats can open the launcher");
  assert.equal(paneHostsTab("space:2", { codebase: false }), true, "and database tabs");
  assert.equal(paneHostsTab("terminal", { codebase: false }), false, "but not folder tools");
});

test("a run's tab keeps painting while hidden and another run's tab keeps the front", async () => {
  const [app, styles, electronBrowser] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../electron/computers/electron-browser.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(app, /\$\{!active && browserAgentRuns\[`\$\{session\.key\}\|\$\{session\.tab\}`\] \? " is-agent-painting" : ""\}/, "only hidden tabs a run is using keep painting");
  assert.match(styles, /\.code-pane__page\.is-inactive\.is-agent-painting \{ visibility: visible; opacity: 0; \}/);
  assert.match(styles, /\.code-sessions:not\(\.is-showing\) \.code-pane__page\.is-agent-painting \{ position: fixed;/);
  assert.doesNotMatch(electronBrowser, /outpost:browser-reveal-guest/);
  assert.match(electronBrowser, /return grab\(CAPTURE_TIMEOUT_MS, \{ refresh: true \}\)/, "inline screenshots retry in place");
});

test("each chat in a folder gets its own browser script sandbox from its first run", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /browserSandbox: requestBot\.messages\?\.\[0\]\?\.id \|\| userMessageId,/, "a new thread has no Claude Code threadId yet and a parked one projects the folder ID, so the first message ID keys the sandbox");
  const runThreads = await readFile(new URL("../src/runThreads.js", import.meta.url), "utf8");
  assert.match(runThreads, /PARKED_THREAD_FIELDS = Object\.freeze\(\[\s*"messages",/, "a parked thread keeps its messages, so its first message ID follows it");
});

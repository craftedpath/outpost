import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const popup = await readFile(new URL("../src/PopupMenu.jsx", import.meta.url), "utf8");
const overflow = await readFile(new URL("../src/CodeHeaderOverflowMenu.jsx", import.meta.url), "utf8");
const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

test("popup menus support a second-level submenu", () => {
  assert.match(popup, /openSubmenuId/);
  assert.match(popup, /popup-menu__submenu/);
  assert.match(popup, /aria-haspopup="menu"/);
  assert.match(popup, /data-has-submenu/);
  assert.match(popup, /ArrowRight/);
  assert.match(popup, /CaretRight/);
});

test("the submenu has no focus-click race on its parent row", () => {
  assert.doesNotMatch(popup, /onFocus=\{\(\) => !disabled && setOpenSubmenuId\(id\)\}/);
  assert.match(popup, /onMouseEnter=\{\(\) => !disabled && setOpenSubmenuId\(id\)\}/);
  assert.match(popup, /onClick=\{\(\) => !disabled && setOpenSubmenuId\(id\)\}/);
});

test("submenu rows fill the entire submenu surface", () => {
  assert.match(popup, /popup-menu__submenu-item/);
  assert.match(styles, /\.popup-menu__submenu \.popup-menu__submenu-item \{ width: 100%; min-width: 100%;/);
  assert.match(styles, /grid-template-columns: minmax\(0, 1fr\)/);
});

test("the submenu renders in the overlay instead of being clipped by the parent", () => {
  assert.match(popup, /const submenuRef = useRef\(null\)/);
  assert.match(popup, /groupId=\{popupGroupId\}/);
  assert.match(popup, /createPortal\(\s*<MotionPresence/);
  assert.match(popup, /positionSubmenu/);
  assert.match(popup, /\[activeSubmenu\?\.id, open, portal\]/);
  assert.doesNotMatch(popup, /onMouseLeave=\{\(\) => setOpenSubmenuId\(null\)\}/);
});

test("the overflow menu slides in and out instead of scaling", () => {
  assert.match(styles, /\.popup-menu__surface\.code-header-overflow__surface\.is-open \{ transform: translateY\(0\); \}/);
  assert.match(styles, /\.popup-menu__surface\.code-header-overflow__surface\.is-closing/);
  assert.match(styles, /\.popup-menu__surface\.popup-menu__submenu\.is-open \{ transform: translateX\(0\); opacity: 1; \}/);
  assert.match(styles, /\.popup-menu__surface\.popup-menu__submenu\.is-closing \{ transform: translateX\(4px\);/);
  assert.match(styles, /@starting-style/);
});

test("the code header overflow collapses Browser and Terminal into a 3-dot menu", () => {
  assert.match(overflow, /DotsThree/);
  assert.match(overflow, /aria-label="More code actions"/);
  assert.match(overflow, /id: "browser"/);
  assert.match(overflow, /id: "terminal"/);
  assert.doesNotMatch(overflow, /id: "changes"|id: "git"/, "Changes and git live in the strip's Git button, not twice");
});

test("the codebase header keeps its … menu at every width, with no Git button", () => {
  assert.doesNotMatch(app, /<CodeHeaderOverflowMenu/, "the thread … menu replaces the narrow-only overflow");
  assert.doesNotMatch(app, /<span className="workspace-header__actions-inline">/, "the Git button left the header for the strip above the composer");
  assert.match(styles, /@container workspace \(max-width: 640px\)/);
  assert.match(styles, /\.shell-titlebar__slot \{ container: workspace \/ inline-size; \}/, "the header in the title band still folds into the menu when narrow");
  assert.match(styles, /\.workspace-header__actions-inline \{ display: none; \}/);
  assert.match(styles, /\.workspace-header__actions \.code-header-overflow__trigger \{ display: grid; \}/);
  assert.match(styles, /\.popup-menu__surface\.popup-menu__submenu \{ position: fixed; left: auto; right: auto;/);
});

test("Code chats keep the Git button above the composer at every width", async () => {
  const button = await readFile(new URL("../src/CodeGitButton.jsx", import.meta.url), "utf8");
  assert.match(app, /\{\(isCodebase\(selected\) \|\| selectedGoal\) && \(\n\s*\/\* Tabs on the composer's top edge: the thread's `\/goal`, then the Git button, which lives above the composer at every width\. Run is in the details card\. \*\//);
  assert.match(app, /\{isCodebase\(selected\) && \(\n\s*<div className="code-git-strip" role="group" aria-label="Git">\n\s*<CodeGitButton\n\s*variant="strip"/, "Code chats always get the Git tab, with or without a goal");
  assert.equal(app.match(/<CodeGitButton\n/g)?.length, 1, "one Git button, in the strip");
  assert.match(button, /variant === "strip" \? \{ bottom: window\.innerHeight - rect\.top \+ 6, right \}/, "the strip's menu opens upward");
  assert.match(styles, /\.code-git-strip \{[^}]*position: relative; z-index: -1;[^}]*justify-self: end;[^}]*margin-bottom: -32px; padding: 4px 6px 26px; border-radius: var\(--radius-sm\) var\(--radius-sm\) 0 0; background: var\(--git-strip-fill\);/, "a darker tab on the composer's top-right edge, tucked 24px under it");
  assert.match(styles, /\.code-git-strip::before \{[^}]*right: 100%; bottom: 24px;[^}]*radial-gradient\(circle at 0 0, transparent 13\.5px, var\(--git-strip-fill\) 14px\)/, "a concave corner joins the tab to the composer's top edge");
  assert.match(styles, /\.code-git-strip__git \.workspace-header__git-name \{ max-width: 96px;/, "long branch names truncate early");
  assert.doesNotMatch(styles, /\n\s*\.composer \{ left:/, "no offsets on the relative composer; they slide it over the tab in narrow windows");
  assert.match(styles, /@media \(max-width: 820px\) \{[^@]*\.composer-dock \{ left: max\(14px,[^}]*bottom: calc\(12px \+ var\(--code-terminal-height, 0px\)\); \}/, "narrow windows inset the dock instead");
  assert.match(styles, /\n\.conversation\.has-git-strip \{ --git-strip-space: 62px; \}/, "the chat always makes room for the strip and the row under the composer");
  assert.match(styles, /padding: 34px max\(20px, calc\(\(100% - var\(--content-width\)\) \/ 2\)\) calc\(175px \+ var\(--git-strip-space\)\);/);
  assert.match(styles, /\.conversation__jump \{ position: absolute; left: 50%; bottom: calc\(100% \+ 10px\); transform: translateX\(-50%\);[^}]*border: 0;/, "Jump to latest floats above the dock without a border and never moves the tab");
  assert.doesNotMatch(styles, /\.code-git-strip ~ \.conversation__jump/, "it no longer shares the tab's row");
  assert.match(styles, /\.code-git-strip \.workspace-header__change-stats \.is-plus \{ color: var\(--success\); \}/);
  assert.doesNotMatch(styles, /code-git-action/, "the old git icon menu is gone");
});

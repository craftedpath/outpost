import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { BROWSER_USE_LABEL, browserUseConnected, browserUseStatusShape } from "../electron/computers/browser-policy.mjs";
import { resolvePlaywrightCli } from "../electron/computers/browser-setup.mjs";
import { browserUseConnected as driverConnected, computerDriverLabel, DEFAULT_COMPUTER_DRIVER } from "../electron/computers/computer-driver.mjs";

test("settings offer Browser Use, not This Mac or Cua", () => {
  assert.equal(DEFAULT_COMPUTER_DRIVER, "browser");
  assert.equal(computerDriverLabel("cua"), BROWSER_USE_LABEL);
  assert.equal(browserUseConnected({ configured: true }), true);
  assert.equal(driverConnected({ configured: false }), false);
});

test("resolves the Playwright CLI from its package bin, not an omitted export path", () => {
  assert.match(resolvePlaywrightCli(), /(?:^|\/)playwright\/cli\.js$/);

  const blocked = resolvePlaywrightCli({
    resolveImpl(id) {
      if (id === "playwright/cli.js") {
        const error = new Error("Package subpath './cli.js' is not defined by \"exports\"");
        error.code = "ERR_PACKAGE_PATH_NOT_EXPORTED";
        throw error;
      }
      if (id === "playwright/package.json") return "/tmp/playwright/package.json";
      throw new Error(`unexpected ${id}`);
    },
    existsSyncImpl: (path) => path === "/tmp/playwright/package.json" || path === "/tmp/playwright/cli.js",
    readPackageImpl: () => ({ bin: { playwright: "cli.js" } }),
  });
  assert.equal(blocked, "/tmp/playwright/cli.js");
});

test("the packaged app ships no Playwright MCP session; Playwright is a dev dependency", async () => {
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.dependencies["@playwright/mcp"], undefined);
  assert.ok(pkg.devDependencies["@playwright/mcp"], "the localhost web build still has Playwright");
  await assert.rejects(readFile(new URL("../electron/computers/browser-session.mjs", import.meta.url)), { code: "ENOENT" });
});

test("Browser Use status is on only after the user enables it", () => {
  assert.equal(browserUseStatusShape({ enabled: false }).configured, false);
  assert.equal(browserUseStatusShape({ enabled: false }).label, "Browser Use off");
  assert.equal(browserUseStatusShape({ enabled: true }).configured, true);
  assert.equal(browserUseStatusShape({ enabled: true }).label, "Browser Use on");
});

test("Settings and setup rename Computer to Browser Use", async () => {
  const [settings, setup, app, main, browserSetup] = await Promise.all([
    readFile(new URL("../src/AppSettingsModal.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/OutpostSetup.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/computers/browser-setup.mjs", import.meta.url), "utf8"),
  ]);
  const browserSection = await readFile(new URL("../src/BrowserUseSettings.jsx", import.meta.url), "utf8");
  assert.match(settings, /id: "browser", label: "Browser Use"/);
  assert.match(settings, /activeSection === "browser" && \(\s*<BrowserUseSettings/);
  assert.match(browserSection, /<h1>Browser Use<\/h1>/);
  assert.match(browserSection, /<strong>Allow browser use<\/strong>/);
  assert.match(browserSection, /<MotionToggle/);
  assert.doesNotMatch(browserSection, /BrowserUseSetup|ThisMacSetup|This Mac|Cua/);
  assert.doesNotMatch(settings, /ThisMacSetup|This Mac|Cua Driver|Pause after each turn|Computer agent/);
  assert.match(setup, /Use a browser\?/);
  assert.match(setup, /ChoiceList options=\{YES_NO\}/);
  assert.doesNotMatch(setup, /BrowserUseSetup|ThisMacSetup|Use this Mac\?|shared computer pause|Cua Driver/);
  assert.match(app, /Turn on Browser Use in Settings/);
  assert.match(app, /openAppSettings\(section = "agents"\)/);
  assert.doesNotMatch(app, /runtime: "computer"/);
  assert.match(main, /createBrowserToolRuntime/);
  assert.match(main, /createElectronBrowser/);
  assert.doesNotMatch(main, /createBrowserUseSession/);
  assert.match(main, /prepareRunBrowserDefinitions/);
  assert.doesNotMatch(main, /playwrightMcpDefinition\(\{[\s\S]*isolated: true/);
  assert.doesNotMatch(main, /CuaComputer|createLocalCuaComputer|ensureLocalCuaDaemon/);
  assert.doesNotMatch(browserSetup, /playwright\/cli\.js/);
});

test("browser pause controls stay inside the browser window", async () => {
  const settings = await readFile(new URL("../src/BrowserUseSettings.jsx", import.meta.url), "utf8");
  const browser = await readFile(new URL("../src/BrowserWindow.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(settings, /pauseBrowser|<Play|<Pause|showBrowser/);
  assert.match(browser, /state\.paused \? "Resume browser agent" : "Pause browser agent"/);
  assert.match(browser, /command\(state\.paused \? "resume" : "pause"\)/);
});

test("the Outpost Browser window uses Chrome's tab strip layout with traffic lights", async () => {
  const host = await readFile(new URL("../electron/computers/electron-browser.mjs", import.meta.url), "utf8");
  const browser = await readFile(new URL("../src/BrowserWindow.jsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../src/browserWindow.css", import.meta.url), "utf8");
  assert.match(host, /titleBarStyle: "hiddenInset", trafficLightPosition: \{ x: 14, y: 14 \}/);
  assert.match(host, /enter-full-screen/);
  assert.match(host, /page-favicon-updated/);
  assert.match(browser, /native-browser__strip[\s\S]*role="tablist"[\s\S]*native-browser__toolbar/);
  assert.doesNotMatch(browser, /code-browser__go|AppHeader/, "Enter submits the omnibox; there is no Go button");
  assert.match(styles, /\.native-browser__strip \{[^}]*-webkit-app-region: drag/);
  assert.match(styles, /padding: 0 8px 0 var\(--browser-lights-inset\)/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { customMcpDefinition, publicCustomMcpPlugin } from "../electron/plugins/custom-mcp.mjs";
import {
  APP_ID,
  APP_NAME,
  APP_SLUG,
  FORMER_APP_NAME,
  COMPOSIO_USER_ID,
  CONNECTOR_ID_PREFIX,
  SOURCE_ID,
  STORE_NAME,
  WORKSPACE_STORAGE_KEY,
  adoptLocalSettings,
  currentAppName,
  isCustomConnectorId,
  legacyKeychainServices,
  migratePersistedId,
  migratePersistedValue,
  readBrowserWorkspace,
} from "../src/appIdentity.js";

test("Outpost uses its own slug and keeps existing storage and connector identities", () => {
  assert.equal(APP_NAME, "Outpost");
  assert.equal(APP_SLUG, "outpost");
  assert.equal(APP_ID, "com.orbit.desktop");
  assert.equal(SOURCE_ID, "orbit");
  assert.equal(STORE_NAME, "orbit-state");
  assert.equal(WORKSPACE_STORAGE_KEY, "orbit-workspace");
  assert.equal(COMPOSIO_USER_ID, "orbit");
  assert.equal(CONNECTOR_ID_PREFIX, "orbit:connector:");
  assert.equal(isCustomConnectorId("orbit:connector:transistor"), true);
  assert.equal(isCustomConnectorId("composio:gmail"), false);
});

test("the rename keeps saved credentials and shows saved names under the new one", async () => {
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.equal(FORMER_APP_NAME, "Orbit");
  assert.match(main, /app\.setName\(FORMER_APP_NAME\);/, "Keychain files the credential key under this name");
  assert.equal(currentAppName("Orbit"), "Outpost");
  assert.equal(currentAppName("User"), "User");
  const saved = { id: "orbit:connector:notes", name: "Notes", url: "https://mcp.example.com", source: { id: "orbit", label: "Orbit", scope: "workspace" } };
  assert.equal(publicCustomMcpPlugin(saved).source.label, "Outpost");
  assert.equal(customMcpDefinition(saved).source.label, "Outpost");
  assert.equal(publicCustomMcpPlugin({ ...saved, source: { id: "composio", label: "Composio" } }).source.label, "Composio");
});

/** Where the word Orbit still belongs: paths, wire names between app and extension, headers, and Keychain and profile names. */
const FORMER_NAME_ALLOWED = [
  /[\w~]\/Orbit\b/, /X-Orbit-/, /"Orbit\.(?:open|status|focus|close)"/, /Orbit Secret: /,
  /FORMER_APP_NAME = "Orbit"/, /PROFILE_NAME = "Orbit(?: Dev)?"/, /domain: "Orbit"/, /was called Orbit until December 2026/,
  /alternateName: 'Orbit'/, /same app as Orbit\?/, /Orbit was renamed Outpost/, /Copies of Orbit/, /the Orbit folder in ~/, /Orbit has landed/, /already use Orbit/,
];

test("no text in the apps or on the website still says Orbit", async () => {
  const roots = ["src", "electron", "sidepanel", ".outpost", "index.html", "../iOS/src", "../iOS/native", "../site/src"];
  const files = (await Promise.all(roots.map(async (root) => {
    const url = new URL(`../${root}`, import.meta.url);
    if (/\.\w+$/.test(root) && root !== ".outpost") return [url];
    const entries = await readdir(url, { recursive: true, withFileTypes: true });
    return entries.filter((entry) => entry.isFile() && /\.(?:m?jsx?|cjs|tsx?|astro|css|html|json|md|swift)$/.test(entry.name))
      .map((entry) => new URL(`file://${entry.parentPath}/${encodeURIComponent(entry.name)}`));
  }))).flat();
  assert.ok(files.length > 300, "the walk reaches the apps and the website");
  const left = [];
  for (const file of files) {
    // Generated extension chunks are built from sidepanel/ and src/, both checked above.
    if (file.pathname.includes("/chrome-extension/sidepanel/")) continue;
    (await readFile(file, "utf8")).split("\n").forEach((line, index) => {
      const rest = FORMER_NAME_ALLOWED.reduce((text, allowed) => text.replaceAll(new RegExp(allowed, "g"), ""), line);
      if (/(?<![A-Za-z])Orbit(?:OS)?(?![A-Za-z])/.test(rest.replaceAll("\\n", " "))) left.push(`${file.pathname.split("/desktop/").pop()}:${index + 1} ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(left, []);
});

test("browser development stays on the canonical Outpost port", async () => {
  const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const devServer = await readFile(new URL("../scripts/dev-server.mjs", import.meta.url), "utf8");
  assert.equal(packageJson.scripts.dev, "node scripts/dev-server.mjs");
  assert.match(devServer, /spawn\("vite", \["--host", "127\.0\.0\.1", "--port", "5174", "--strictPort"/);
});

test("persisted ids rewrite OpenWork and OrbitWork prefixes without touching prose", () => {
  assert.equal(migratePersistedId("openwork:connector:orbitos"), "orbit:connector:orbitos");
  assert.equal(migratePersistedId("orbitwork:connector:orbitos"), "orbit:connector:orbitos");
  assert.equal(migratePersistedId("com.openwork.mcp.openwork-composio-notion"), "com.orbit.mcp.orbit-composio-notion");
  assert.equal(migratePersistedId("mcp__openwork_computer"), "mcp__orbit_computer");
  assert.equal(migratePersistedId("Talked about OpenWork in chat"), "Talked about OpenWork in chat");
  assert.deepEqual(migratePersistedValue({
    "openwork:connector:orbitos": { oauth: "secret" },
    note: "Keep OpenWork in this sentence",
  }), {
    "orbit:connector:orbitos": { oauth: "secret" },
    note: "Keep OpenWork in this sentence",
  });
});

test("empty Outpost store adopts a live OpenWork workspace", () => {
  const result = adoptLocalSettings(
    { workspace: { bots: [] } },
    [{ name: "openwork-state", data: { workspace: { bots: [{ id: "bot-1" }] }, connectors: { "openwork:connector:orbitos": { oauth: "x" } } } }],
  );
  assert.equal(result.adopted, true);
  assert.equal(result.source, "openwork-state");
  assert.equal(result.data.workspace.bots[0].id, "bot-1");
  assert.ok(result.data.connectors["orbit:connector:orbitos"]);
});

test("a live Outpost workspace is not replaced by legacy data", () => {
  const result = adoptLocalSettings(
    { workspace: { bots: [{ id: "bot-orbit" }] } },
    [{ name: "openwork-state", data: { workspace: { bots: [{ id: "bot-old" }] } } }],
  );
  assert.equal(result.adopted, false);
  assert.equal(result.source, "current");
  assert.equal(result.data.workspace.bots[0].id, "bot-orbit");
});

test("legacy Keychain aliases cover old MCP service names", () => {
  assert.deepEqual(legacyKeychainServices("com.orbit.orgo-api-key").sort(), [
    "com.openwork.orgo-api-key",
    "com.orbitwork.orgo-api-key",
  ]);
  assert.ok(legacyKeychainServices("com.orbit.mcp.orbit-composio-notion").includes("com.openwork.mcp.openwork-composio-notion"));
});

test("browser workspace reads a leftover OpenWork localStorage key once", () => {
  const storage = new Map([
    ["openwork-workspace", JSON.stringify({ bots: [{ id: "bot-1" }], selectedId: "bot-1" })],
  ]);
  const api = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  const parsed = readBrowserWorkspace(api);
  assert.equal(parsed.bots[0].id, "bot-1");
  assert.equal(JSON.parse(storage.get("orbit-workspace")).selectedId, "bot-1");
});

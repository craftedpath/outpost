import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateElectronStoreFile, migrateKeychainSecrets, migrateSupportFiles } from "../electron/settings-migrate.mjs";

test("empty Orbit store file adopts rewritten OpenWork state", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-migrate-"));
  const appSupport = join(root, "Application Support");
  await mkdir(join(appSupport, "openwork"), { recursive: true });
  await mkdir(join(appSupport, "Orbit"), { recursive: true });
  await writeFile(join(appSupport, "openwork", "openwork-state.json"), JSON.stringify({
    workspace: { bots: [{ id: "bot-1", name: "Ada" }], selectedId: "bot-1" },
    connectors: { "openwork:connector:orbitos": { oauth: "blob" } },
  }));
  await writeFile(join(appSupport, "Orbit", "orbit-state.json"), JSON.stringify({
    workspace: { bots: [] },
  }));

  const destPath = join(appSupport, "Orbit", "orbit-state.json");
  const result = migrateElectronStoreFile({ appSupport, destPath });
  const saved = JSON.parse(await readFile(destPath, "utf8"));

  assert.equal(result.adopted, true);
  assert.equal(result.source, "openwork-state");
  assert.equal(saved.workspace.bots[0].id, "bot-1");
  assert.ok(saved.connectors["orbit:connector:orbitos"]);
  assert.equal(saved.identity.migratedToOrbit, true);
});

test("missing support files are copied and connector ids are rewritten", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbit-support-"));
  const appSupport = join(root, "Application Support");
  const destDir = join(appSupport, "Orbit");
  await mkdir(join(appSupport, "openwork"), { recursive: true });
  await writeFile(join(appSupport, "openwork", "connectors.json"), JSON.stringify([
    { id: "openwork:composio:notion", name: "notion" },
  ]));
  await writeFile(join(appSupport, "openwork", "ai-provider-config.json"), JSON.stringify({
    providerId: "fireworks",
    model: "accounts/fireworks/models/demo",
  }));

  const copied = await migrateSupportFiles({ appSupport, destDir });
  const connectors = JSON.parse(await readFile(join(destDir, "connectors.json"), "utf8"));
  const ai = JSON.parse(await readFile(join(destDir, "ai-provider-config.json"), "utf8"));

  assert.ok(copied.includes("connectors.json"));
  assert.ok(copied.includes("ai-provider-config.json"));
  assert.equal(connectors[0].id, "orbit:composio:notion");
  assert.equal(ai.providerId, "fireworks");
});

test("Keychain copy writes only missing Orbit services from OpenWork aliases", async () => {
  const vault = new Map([
    ["com.openwork.orgo-api-key", "orgo-secret"],
    ["com.openwork.mcp.openwork-composio-notion", "mcp-secret"],
    ["com.orbit.fireworks-api-key", "already-there"],
  ]);
  const copied = await migrateKeychainSecrets({
    readSecret: async (service) => vault.get(service) || "",
    writeSecret: async (service, value) => { vault.set(service, value); },
    services: [
      "com.orbit.orgo-api-key",
      "com.orbit.fireworks-api-key",
      "com.orbit.mcp.orbit-composio-notion",
    ],
  });

  assert.deepEqual(copied.sort(), [
    "com.orbit.mcp.orbit-composio-notion",
    "com.orbit.orgo-api-key",
  ]);
  assert.equal(vault.get("com.orbit.orgo-api-key"), "orgo-secret");
  assert.equal(vault.get("com.orbit.fireworks-api-key"), "already-there");
  assert.equal(vault.get("com.orbit.mcp.orbit-composio-notion"), "mcp-secret");
});

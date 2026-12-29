const { pathToFileURL } = require("node:url");
const { join } = require("node:path");
const assert = require("node:assert/strict");

async function main() {
  const { loadCuaSdk } = await import(pathToFileURL(join(process.argv[2], "app.asar", "electron", "computers", "cua-service.mjs")).href);
  const sdk = await loadCuaSdk();
  assert.equal(typeof sdk.EmbeddedCuaDriverHost, "function");
  const permissions = sdk.currentMacOsPermissionStatus();
  assert.equal(typeof permissions.accessibility, "boolean");
  assert.equal(typeof permissions.screenRecording, "boolean");
  console.log("Packaged Cua SDK loaded");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });

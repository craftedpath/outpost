import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { skipElectron } from "./fixtures/electron-gate.mjs";

test("Electron loads the native SDK, connects to its private MCP service, and stops it", { skip: skipElectron, timeout: 60_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbit-cua-native-"));
  const sdkUrl = new URL("../node_modules/@trycua/cua-driver/dist/index.js", import.meta.url).href;
  const serviceUrl = new URL("../electron/computers/cua-service.mjs", import.meta.url).href;
  const binary = new URL(`../build/cua/darwin-${process.arch}/cua-driver`, import.meta.url).pathname;
  await writeFile(join(directory, "main.mjs"), `
    import {app} from 'electron';
    import {EmbeddedCuaDriverHost, currentMacOsPermissionStatus} from ${JSON.stringify(sdkUrl)};
    import {connectCuaMcp, connectPackedCuaMcp} from ${JSON.stringify(serviceUrl)};
    globalThis.smoke = app.whenReady().then(async () => {
      const permissions = currentMacOsPermissionStatus();
      const host = new EmbeddedCuaDriverHost(${JSON.stringify(binary)}, 'org.electronjs.Electron');
      let client;
      let packed;
      try {
        const connection = await host.start();
        client = await connectCuaMcp(connection.mcp);
        const catalog = await client.listTools();
        const result = await client.callTool({name:'check_permissions',arguments:{}});
        packed = await connectPackedCuaMcp(connection.mcp, { foreground: false });
        const packedCatalog = await packed.listTools();
        const appsResult = await packed.callTool({name:'apps',arguments:{}});
        return {
          permissions, pid: connection.pid, version: connection.driverVersion,
          tools: catalog.tools.map(t=>t.name), result,
          packedTools: packedCatalog.tools.map(t=>t.name),
          appsIsError: Boolean(appsResult.isError),
          appsText: appsResult.content?.map(p=>p.text).join('') || '',
        };
      } finally { await packed?.close(); await client?.close(); await host.stop(); host.uniffiDestroy(); }
    });
  `);
  let application;
  try {
    application = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.mjs"), `--user-data-dir=${directory}/profile`] });
    const result = await application.evaluate(() => globalThis.smoke);
    assert.equal(typeof result.permissions.accessibility, "boolean");
    assert.ok(result.tools.includes("get_browser_state"));
    assert.ok(result.tools.includes("browser_prepare"));
    assert.ok(result.packedTools.includes("apps"));
    assert.ok(result.packedTools.includes("computer"));
    assert.equal(result.appsIsError, false);
    assert.match(result.appsText, /Apps with visible windows/);
    assert.equal(result.result.isError, undefined);
    const attribution = result.result.structuredContent;
    assert.equal(attribution.source.attribution, "host");
    assert.equal(attribution.source.embedded, true);
    assert.equal(attribution.source.host_bundle_id, "org.electronjs.Electron");
    assert.equal(attribution.accessibility, result.permissions.accessibility);
    assert.equal(attribution.screen_recording, result.permissions.screenRecording);
    assert.throws(() => process.kill(result.pid, 0), { code: "ESRCH" });
  } finally { await application?.close(); await rm(directory, { recursive: true, force: true }); }
});

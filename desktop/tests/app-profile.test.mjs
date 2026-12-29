import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appProfileDirectory, seedDevelopmentProfile } from "../electron/app-profile.mjs";

async function withAppData(callback) {
  const appData = await mkdtemp(join(tmpdir(), "orbit-profile-"));
  try {
    await callback(appData);
  } finally {
    await rm(appData, { recursive: true, force: true });
  }
}

test("the installed app and development runs use separate profiles", () => {
  assert.equal(appProfileDirectory({ appData: "/support", packaged: true }), join("/support", "Orbit"));
  assert.equal(appProfileDirectory({ appData: "/support", packaged: false }), join("/support", "Orbit Dev"));
});

test("a new development profile copies settings and chats but not browser storage", async () => {
  await withAppData(async (appData) => {
    const installed = join(appData, "Orbit");
    await mkdir(join(installed, "pi"), { recursive: true });
    await mkdir(join(installed, "workspace-state"), { recursive: true });
    await mkdir(join(installed, "Partitions", "orbit-code-browser"), { recursive: true });
    await writeFile(join(installed, "orbit-state.json"), '{"browser":{"enabled":true}}');
    await writeFile(join(installed, "account.dev.oauth"), "sealed");
    await writeFile(join(installed, "pi", "auth.json"), "{}");
    await writeFile(join(installed, "workspace-state", "threads.json"), "[]");
    await writeFile(join(installed, "Partitions", "orbit-code-browser", "Cookies"), "cookies");
    await writeFile(join(installed, "Cookies"), "cookies");

    const destination = appProfileDirectory({ appData, packaged: false });
    const copied = seedDevelopmentProfile({ appData, destination });

    assert.deepEqual(copied.sort(), ["orbit-state.json", join("pi", "auth.json"), "workspace-state"].sort());
    assert.equal(await readFile(join(destination, "orbit-state.json"), "utf8"), '{"browser":{"enabled":true}}');
    assert.equal(await readFile(join(destination, "workspace-state", "threads.json"), "utf8"), "[]");
    assert.equal(existsSync(join(destination, "account.dev.oauth")), false, "sign-in files from the retired account stay behind");
    assert.equal(existsSync(join(destination, "Partitions")), false);
    assert.equal(existsSync(join(destination, "Cookies")), false);
  });
});

test("an existing development profile is never overwritten", async () => {
  await withAppData(async (appData) => {
    await mkdir(join(appData, "Orbit"), { recursive: true });
    await writeFile(join(appData, "Orbit", "orbit-state.json"), '{"from":"installed"}');
    const destination = join(appData, "Orbit Dev");
    await mkdir(destination, { recursive: true });
    await writeFile(join(destination, "orbit-state.json"), '{"from":"dev"}');

    assert.deepEqual(seedDevelopmentProfile({ appData, destination }), []);
    assert.equal(await readFile(join(destination, "orbit-state.json"), "utf8"), '{"from":"dev"}');
  });
});

test("a development profile starts empty when the app was never installed", async () => {
  await withAppData(async (appData) => {
    const destination = join(appData, "Orbit Dev");
    assert.deepEqual(seedDevelopmentProfile({ appData, destination }), []);
    assert.equal(existsSync(destination), true);
  });
});

test("main takes the single-instance lock on the chosen profile before opening any store", async () => {
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  const profile = main.indexOf('app.setPath("userData", profileDirectory)');
  const lock = main.indexOf("app.requestSingleInstanceLock()");
  const store = main.indexOf("new Store(");
  assert.ok(profile > 0 && profile < lock && lock < store);
  assert.match(main, /app\.on\("second-instance"/);
});

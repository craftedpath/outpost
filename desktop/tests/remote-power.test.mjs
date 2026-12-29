import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMacSleepControl, createRemotePower, lidHoldBlocker, sleepRuleText, SLEEP_RULE_PATH } from "../electron/remote/remote-power.mjs";
import { powerHints } from "../src/mobilePowerHints.js";

const folders = [];
test.afterEach(() => { while (folders.length) rmSync(folders.pop(), { recursive: true, force: true }); });

function markerPath() {
  const folder = mkdtempSync(join(tmpdir(), "orbit-power-test-"));
  folders.push(folder);
  return join(folder, "remote-sleep-hold.pid");
}

function fakeStore(values = {}) {
  const map = new Map(Object.entries(values));
  return { get: (key, fallback) => (map.has(key) ? map.get(key) : fallback), set: (key, value) => map.set(key, value), map };
}

function fakeMonitor({ battery = false, thermal = "nominal" } = {}) {
  const monitor = new EventEmitter();
  monitor.battery = battery;
  monitor.thermal = thermal;
  monitor.isOnBatteryPower = () => monitor.battery;
  monitor.getCurrentThermalState = () => monitor.thermal;
  return monitor;
}

function fakeBlocker() {
  const active = new Set();
  let next = 1;
  return {
    active,
    start(type) {
      assert.equal(type, "prevent-app-suspension");
      const id = next++;
      active.add(id);
      return id;
    },
    stop(id) { active.delete(id); },
  };
}

function fakeSleep({ installed = false } = {}) {
  const calls = [];
  const sleep = {
    calls,
    installed,
    disabled: false,
    ruleInstalled: () => sleep.installed,
    async installRule() { calls.push("install"); sleep.installed = true; },
    async removeRule() { calls.push("remove"); sleep.installed = false; sleep.disabled = false; },
    setSleepDisabled(value) { calls.push(`disablesleep ${value ? 1 : 0}`); sleep.disabled = value; },
    startWatchdog(path, pid) { calls.push(`watchdog ${pid}`); },
  };
  return sleep;
}

function setup({ remote = true, keepAwake, lidClosed, battery, thermal, installed, marker = markerPath(), platform = "darwin" } = {}) {
  const store = fakeStore({ "remote.enabled": remote, ...(keepAwake === undefined ? {} : { "remote.keepAwake": keepAwake }), ...(lidClosed === undefined ? {} : { "remote.lidClosedAwake": lidClosed }) });
  const monitor = fakeMonitor({ battery, thermal });
  const blocker = fakeBlocker();
  const sleep = fakeSleep({ installed });
  const power = createRemotePower({ store, powerSaveBlocker: blocker, powerMonitor: monitor, isRemoteEnabled: () => store.get("remote.enabled"), markerPath: marker, sleep, platform, pid: 4242 });
  return { store, monitor, blocker, sleep, power, marker };
}

test("keeps the Mac awake by default while phone access is on and it is plugged in", () => {
  const { blocker, power, monitor, store } = setup();
  assert.equal(blocker.active.size, 1);
  assert.equal(power.status().awake, true);

  monitor.battery = true;
  monitor.emit("on-battery");
  assert.equal(blocker.active.size, 0, "battery releases the hold");

  monitor.battery = false;
  monitor.emit("on-ac");
  assert.equal(blocker.active.size, 1);

  store.set("remote.enabled", false);
  power.refresh();
  assert.equal(blocker.active.size, 0, "turning phone access off releases the hold");
});

test("Keep this Mac awake can be turned off", () => {
  const { blocker, power, store } = setup();
  power.setKeepAwake(false);
  assert.equal(store.get("remote.keepAwake"), false);
  assert.equal(blocker.active.size, 0);
  assert.equal(power.status().keepAwake, false);
});

test("the lid hold asks for permission once, then disables sleep with a watchdog", async () => {
  const { sleep, power, marker, store } = setup();
  assert.equal(power.status().lidClosed, false);
  await power.setLidClosed(true);
  assert.equal(store.get("remote.lidClosedAwake"), true);
  assert.deepEqual(sleep.calls, ["install", "disablesleep 1", "watchdog 4242"]);
  assert.equal(readFileSync(marker, "utf8"), "4242");
  assert.equal(power.status().lidHeld, true);
  assert.equal(power.status().lidBlocker, "");
});

test("the lid hold releases on battery and heat, and comes back when both clear", () => {
  const { sleep, power, monitor, marker } = setup({ lidClosed: true, installed: true });
  assert.equal(sleep.disabled, true);

  monitor.battery = true;
  monitor.emit("on-battery");
  assert.equal(sleep.disabled, false);
  assert.equal(existsSync(marker), false);
  assert.equal(power.status().lidBlocker, "battery");

  monitor.battery = false;
  monitor.emit("on-ac");
  assert.equal(sleep.disabled, true);

  monitor.emit("thermal-state-change", { state: "serious" });
  assert.equal(sleep.disabled, false);
  assert.equal(power.status().lidBlocker, "hot");

  monitor.emit("thermal-state-change", { state: "fair" });
  assert.equal(sleep.disabled, true);
  assert.equal(sleep.calls.filter((call) => call.startsWith("watchdog")).length, 1, "one watchdog per Outpost process");
});

test("turning the lid hold off restores sleep and removes the rule", async () => {
  const { sleep, power, marker } = setup({ lidClosed: true, installed: true });
  await power.setLidClosed(false);
  assert.equal(sleep.disabled, false);
  assert.equal(sleep.installed, false);
  assert.ok(sleep.calls.includes("remove"));
  assert.equal(existsSync(marker), false);
});

test("quitting releases both holds and stops listening", () => {
  const { sleep, power, blocker, monitor } = setup({ lidClosed: true, installed: true });
  power.dispose();
  assert.equal(blocker.active.size, 0);
  assert.equal(sleep.disabled, false);
  assert.equal(monitor.listenerCount("on-ac"), 0);
});

test("a marker left by a crashed Outpost restores sleep on the next launch", () => {
  const marker = markerPath();
  writeFileSync(marker, "999");
  const { sleep } = setup({ marker, lidClosed: false, installed: true });
  assert.deepEqual(sleep.calls, ["disablesleep 0"]);
  assert.equal(existsSync(marker), false);
});

test("the lid hold is macOS only", async () => {
  const { power, sleep } = setup({ platform: "win32", lidClosed: true, installed: true });
  assert.equal(power.status().lidSupported, false);
  await power.setLidClosed(true);
  assert.deepEqual(sleep.calls, []);
});

test("lidHoldBlocker explains why the hold is off", () => {
  const base = { remoteEnabled: true, lidClosed: true, onBattery: false, thermal: "nominal", ruleInstalled: true };
  assert.equal(lidHoldBlocker(base), "");
  assert.equal(lidHoldBlocker({ ...base, lidClosed: false }), "off");
  assert.equal(lidHoldBlocker({ ...base, remoteEnabled: false }), "off");
  assert.equal(lidHoldBlocker({ ...base, ruleInstalled: false }), "needs-permission");
  assert.equal(lidHoldBlocker({ ...base, onBattery: true }), "battery");
  assert.equal(lidHoldBlocker({ ...base, thermal: "critical" }), "hot");
});

test("the sudoers rule allows only pmset disablesleep 0 and 1", () => {
  const rule = sleepRuleText("alex");
  assert.match(rule, /^alex ALL=\(root\) NOPASSWD: \/usr\/bin\/pmset -a disablesleep 0, \/usr\/bin\/pmset -a disablesleep 1$/m);
  assert.throws(() => sleepRuleText("alex ALL=(ALL) ALL"));
});

test("the macOS helpers call sudo -n, osascript, and a detached watchdog", async () => {
  const syncCalls = [];
  const asyncCalls = [];
  const spawned = [];
  const control = createMacSleepControl({
    runSync: (file, args) => { syncCalls.push([file, ...args].join(" ")); },
    run: (file, args, _options, callback) => { asyncCalls.push({ file, args }); callback(null, ""); },
    spawnProcess: (file, args, options) => { spawned.push({ file, args, options }); return { unref() {} }; },
    username: () => "alex",
  });
  assert.equal(control.ruleInstalled(), true);
  control.setSleepDisabled(true);
  control.setSleepDisabled(false);
  assert.deepEqual(syncCalls, [
    "/usr/bin/sudo -n -l /usr/bin/pmset -a disablesleep 1",
    "/usr/bin/sudo -n /usr/bin/pmset -a disablesleep 1",
    "/usr/bin/sudo -n /usr/bin/pmset -a disablesleep 0",
  ]);

  await control.installRule();
  assert.equal(asyncCalls[0].file, "/usr/bin/osascript");
  assert.match(asyncCalls[0].args[1], /with administrator privileges$/);
  assert.match(asyncCalls[0].args[1], new RegExp(`/usr/sbin/visudo -cf '${SLEEP_RULE_PATH}'`));

  control.startWatchdog("/tmp/marker", 77);
  assert.equal(spawned[0].file, "/bin/sh");
  assert.deepEqual(spawned[0].args.slice(2), ["orbit-sleep-watchdog", "77", "/tmp/marker"]);
  assert.equal(spawned[0].options.detached, true);
});

test("a cancelled password prompt reads as a plain error", async () => {
  const control = createMacSleepControl({
    run: (_file, _args, _options, callback) => callback(new Error("execution error: User canceled. (-128)")),
    username: () => "alex",
  });
  await assert.rejects(control.installRule(), /needs your password/);
});

test("Mobile settings explain the stay-awake states", () => {
  assert.match(powerHints({ keepAwake: true, onBattery: false, lidClosed: false, lidBlocker: "off" }).keepAwake, /even with the screen locked/);
  assert.match(powerHints({ keepAwake: true, onBattery: true, lidClosed: false, lidBlocker: "off" }).keepAwake, /Paused on battery/);
  assert.match(powerHints({ keepAwake: true, onBattery: false, lidClosed: false, lidBlocker: "off" }).lidClosed, /Asks for your password once/);
  assert.match(powerHints({ keepAwake: true, onBattery: false, lidClosed: true, lidBlocker: "" }).lidClosed, /not in a bag/);
  assert.match(powerHints({ keepAwake: true, onBattery: false, lidClosed: true, lidBlocker: "hot" }).lidClosed, /cools down/);
});

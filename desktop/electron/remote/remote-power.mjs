import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

export const SLEEP_RULE_PATH = "/etc/sudoers.d/orbit-disablesleep";
const PMSET = "/usr/bin/pmset";
const SUDO = "/usr/bin/sudo";
const HOT_STATES = new Set(["serious", "critical"]);
const WATCHDOG_INTERVAL_SECONDS = 15;

/** The sudoers rule that lets this user switch `pmset disablesleep` without a password, and nothing else. */
export function sleepRuleText(username) {
  if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(username)) throw new Error("Outpost could not read this Mac's user name.");
  return [
    "# Outpost: lets this user keep the Mac awake with the lid closed while phone access is on.",
    `# Turn off "Stay awake with the lid closed" in Outpost, or delete this file, to remove it.`,
    `${username} ALL=(root) NOPASSWD: ${PMSET} -a disablesleep 0, ${PMSET} -a disablesleep 1`,
    "",
  ].join("\n");
}

/** Quotes one argument for /bin/sh. */
function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** Quotes a string for AppleScript. */
function appleScriptString(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * Why the lid hold is off while its setting is on, for the Settings hint.
 * Returns "" when it should hold.
 */
export function lidHoldBlocker({ remoteEnabled, lidClosed, onBattery, thermal, ruleInstalled }) {
  if (!remoteEnabled || !lidClosed) return "off";
  if (!ruleInstalled) return "needs-permission";
  if (onBattery) return "battery";
  if (HOT_STATES.has(thermal)) return "hot";
  return "";
}

/** macOS helpers for the lid-closed hold. Each one is replaceable in tests. */
export function createMacSleepControl({ run = execFile, runSync = execFileSync, spawnProcess = spawn, username = () => userInfo().username } = {}) {
  const exec = (file, args) => new Promise((resolve, reject) => {
    run(file, args, { timeout: 120_000 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout || ""))));
  });

  async function asAdmin(script, prompt) {
    try {
      await exec("/usr/bin/osascript", ["-e", `do shell script ${appleScriptString(script)} with prompt ${appleScriptString(prompt)} with administrator privileges`]);
    } catch (error) {
      if (/-128|User canceled/i.test(String(error?.message || ""))) throw new Error("Outpost needs your password to keep this Mac awake with the lid closed.");
      throw new Error("Outpost could not change this Mac's sleep settings.");
    }
  }

  return {
    /** True when `sudo -n` may run the disablesleep command, which is what the rule grants. */
    ruleInstalled() {
      try {
        runSync(SUDO, ["-n", "-l", PMSET, "-a", "disablesleep", "1"], { stdio: "ignore", timeout: 3_000 });
        return true;
      } catch {
        return false;
      }
    },

    async installRule() {
      const folder = await mkdtemp(join(tmpdir(), "outpost-sleep-"));
      const draft = join(folder, "orbit-disablesleep");
      try {
        await writeFile(draft, sleepRuleText(username()), { mode: 0o600 });
        // Install, then validate in place; a rule visudo rejects is removed so sudo keeps working.
        const target = shellQuote(SLEEP_RULE_PATH);
        await asAdmin(
          `/usr/bin/install -m 0440 -o root -g wheel ${shellQuote(draft)} ${target} && /usr/sbin/visudo -cf ${target} || { /bin/rm -f ${target}; exit 1; }`,
          "Outpost wants to keep this Mac awake with the lid closed while it's plugged in.",
        );
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },

    async removeRule() {
      await asAdmin(`${PMSET} -a disablesleep 0; /bin/rm -f ${shellQuote(SLEEP_RULE_PATH)}`, "Outpost wants to restore this Mac's normal sleep.");
    },

    /** Synchronous so it still runs while Outpost quits. */
    setSleepDisabled(disabled) {
      runSync(SUDO, ["-n", PMSET, "-a", "disablesleep", disabled ? "1" : "0"], { stdio: "ignore", timeout: 5_000 });
    },

    /**
     * A detached shell that outlives Outpost. When Outpost's process is gone and the
     * marker still names it, sleep comes back on, so a crash never leaves the Mac
     * unable to sleep. A newer Outpost rewrites the marker, which retires this one.
     */
    startWatchdog(markerPath, pid) {
      const script = [
        `while /bin/kill -0 "$1" 2>/dev/null; do /bin/sleep ${WATCHDOG_INTERVAL_SECONDS}; done`,
        `if [ "$(/bin/cat "$2" 2>/dev/null)" = "$1" ]; then ${SUDO} -n ${PMSET} -a disablesleep 0; /bin/rm -f "$2"; fi`,
      ].join("; ");
      const child = spawnProcess("/bin/sh", ["-c", script, "orbit-sleep-watchdog", String(pid), markerPath], { detached: true, stdio: "ignore" });
      child.unref?.();
    },
  };
}

/**
 * Keeps this Mac reachable from a paired phone.
 *
 * Keep awake: while phone access is on and the Mac is plugged in, hold an
 * app-suspension blocker so idle sleep and App Nap never cut the relay, including
 * with the screen locked.
 *
 * Lid closed: an opt-in `pmset disablesleep 1`, the only switch macOS honors for
 * a closed lid with no display. It needs a one-time sudoers rule, holds only on
 * AC power below serious thermal pressure, and is released on battery, heat,
 * quit, the next launch after a crash, or by the watchdog if Outpost dies.
 */
export function createRemotePower({
  store,
  powerSaveBlocker,
  powerMonitor,
  isRemoteEnabled,
  markerPath,
  sleep = createMacSleepControl(),
  platform = process.platform,
  pid = process.pid,
  onChange = () => {},
  log = () => {},
}) {
  const lidSupported = platform === "darwin";
  let blockerId = null;
  let lidHeld = false;
  let watchdogStarted = false;
  let ruleInstalled = lidSupported ? sleep.ruleInstalled() : false;
  let thermal = readThermal();
  let disposed = false;

  function readThermal() {
    try {
      return powerMonitor.getCurrentThermalState?.() || "unknown";
    } catch {
      return "unknown";
    }
  }

  function onBattery() {
    try {
      return Boolean(powerMonitor.isOnBatteryPower?.());
    } catch {
      return false;
    }
  }

  const keepAwake = () => store.get("remote.keepAwake", true) !== false;
  const lidClosed = () => lidSupported && store.get("remote.lidClosedAwake", false) === true;

  function holdLid() {
    if (lidHeld) return;
    try {
      writeFileSync(markerPath, String(pid));
      sleep.setSleepDisabled(true);
      lidHeld = true;
      if (!watchdogStarted) {
        sleep.startWatchdog(markerPath, pid);
        watchdogStarted = true;
      }
      log("remote.lid-hold", { held: true });
    } catch (error) {
      rmSync(markerPath, { force: true });
      ruleInstalled = sleep.ruleInstalled();
      log("remote.lid-hold-failed", { message: error?.message || String(error) });
    }
  }

  function releaseLid() {
    if (!lidHeld && !existsSync(markerPath)) return;
    try {
      sleep.setSleepDisabled(false);
    } catch (error) {
      log("remote.lid-release-failed", { message: error?.message || String(error) });
    }
    rmSync(markerPath, { force: true });
    if (lidHeld) log("remote.lid-hold", { held: false });
    lidHeld = false;
  }

  function apply() {
    if (disposed) return;
    const remoteEnabled = Boolean(isRemoteEnabled());
    const battery = onBattery();
    const wantsBlocker = remoteEnabled && keepAwake() && !battery;
    if (wantsBlocker && blockerId === null) blockerId = powerSaveBlocker.start("prevent-app-suspension");
    if (!wantsBlocker && blockerId !== null) {
      powerSaveBlocker.stop(blockerId);
      blockerId = null;
    }
    const blocker = lidSupported ? lidHoldBlocker({ remoteEnabled, lidClosed: lidClosed(), onBattery: battery, thermal, ruleInstalled }) : "off";
    if (blocker) releaseLid();
    else holdLid();
    onChange();
  }

  function status() {
    const remoteEnabled = Boolean(isRemoteEnabled());
    const battery = onBattery();
    return {
      keepAwake: keepAwake(),
      awake: blockerId !== null,
      lidSupported,
      lidClosed: lidClosed(),
      lidHeld,
      lidBlocker: lidSupported ? lidHoldBlocker({ remoteEnabled, lidClosed: lidClosed(), onBattery: battery, thermal, ruleInstalled }) : "off",
      onBattery: battery,
    };
  }

  const listeners = {
    "on-ac": () => apply(),
    "on-battery": () => apply(),
    "thermal-state-change": (details) => {
      thermal = details?.state || readThermal();
      apply();
    },
  };

  // A marker left by an Outpost that is gone means sleep may still be off; restore it first.
  if (lidSupported && existsSync(markerPath)) {
    let previous = "";
    try { previous = readFileSync(markerPath, "utf8").trim(); } catch { /* unreadable marker */ }
    if (previous !== String(pid)) {
      log("remote.lid-recover", { previous });
      lidHeld = true;
      releaseLid();
    }
  }
  for (const [event, listener] of Object.entries(listeners)) powerMonitor.on(event, listener);
  apply();

  return {
    status,
    /** Re-evaluates after phone access turns on or off. */
    refresh: apply,

    setKeepAwake(enabled) {
      store.set("remote.keepAwake", Boolean(enabled));
      apply();
      return status();
    },

    async setLidClosed(enabled) {
      if (!lidSupported) return status();
      if (enabled) {
        if (!sleep.ruleInstalled()) await sleep.installRule();
        ruleInstalled = sleep.ruleInstalled();
        if (!ruleInstalled) throw new Error("Outpost could not get permission to keep this Mac awake with the lid closed.");
        store.set("remote.lidClosedAwake", true);
      } else {
        store.set("remote.lidClosedAwake", false);
        releaseLid();
        if (sleep.ruleInstalled()) {
          try {
            await sleep.removeRule();
          } catch (error) {
            log("remote.lid-rule-remove-failed", { message: error?.message || String(error) });
          }
        }
        ruleInstalled = sleep.ruleInstalled();
      }
      apply();
      return status();
    },

    /** Lets the Mac sleep normally again; called while Outpost quits. */
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const [event, listener] of Object.entries(listeners)) powerMonitor.removeListener(event, listener);
      if (blockerId !== null) powerSaveBlocker.stop(blockerId);
      blockerId = null;
      releaseLid();
    },
  };
}

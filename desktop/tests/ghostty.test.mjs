import assert from "node:assert/strict";
import test from "node:test";
import { resolveGhosttyLaunch } from "../electron/code/ghostty.mjs";

test("Linux asks the running Ghostty for a window through the CLI", () => {
  const launch = resolveGhosttyLaunch({
    cwd: "/home/me/project",
    title: "project",
    platform: "linux",
    home: "/home/me",
    envPath: "/usr/local/bin",
    existsSyncImpl: (path) => path === "/usr/local/bin/ghostty",
  });
  assert.equal(launch.app, "ghostty");
  assert.equal(launch.command, "/usr/local/bin/ghostty");
  assert.deepEqual(launch.args, ["+new-window", "--working-directory=/home/me/project", "--title=project"]);
  assert.throws(() => resolveGhosttyLaunch({ cwd: "/home/me/project", platform: "linux", home: "/home/me", envPath: "", existsSyncImpl: () => false }), /Install Ghostty/);
});

test("macOS never runs the CLI's +new-window, which Ghostty rejects there", () => {
  const withBoth = resolveGhosttyLaunch({
    cwd: "/Users/me/project",
    title: "project",
    platform: "darwin",
    home: "/Users/me",
    envPath: "/opt/homebrew/bin",
    existsSyncImpl: (path) => path === "/opt/homebrew/bin/ghostty" || path === "/Applications/Ghostty.app",
  });
  assert.equal(withBoth.command, "open");
  assert.deepEqual(withBoth.args, ["-na", "/Applications/Ghostty.app", "--args", "--working-directory=/Users/me/project", "--title=project"]);

  const bundleCliOnly = resolveGhosttyLaunch({
    cwd: "/Users/me/project",
    platform: "darwin",
    home: "/Users/me",
    envPath: "/Volumes/Apps/Ghostty.app/Contents/MacOS",
    existsSyncImpl: (path) => path === "/Volumes/Apps/Ghostty.app/Contents/MacOS/ghostty",
  });
  assert.deepEqual(bundleCliOnly.args, ["-na", "/Volumes/Apps/Ghostty.app", "--args", "--working-directory=/Users/me/project"], "a CLI inside a bundle elsewhere still opens that bundle");
});

test("Ghostty falls back to the macOS app, then Terminal.app", () => {
  const appLaunch = resolveGhosttyLaunch({
    cwd: "/Users/me/project",
    platform: "darwin",
    home: "/Users/me",
    envPath: "",
    existsSyncImpl: (path) => path === "/Applications/Ghostty.app",
  });
  assert.equal(appLaunch.app, "ghostty");
  assert.deepEqual(appLaunch.args, ["-na", "/Applications/Ghostty.app", "--args", "--working-directory=/Users/me/project"]);

  const terminal = resolveGhosttyLaunch({
    cwd: "/Users/me/project",
    platform: "darwin",
    home: "/Users/me",
    envPath: "",
    existsSyncImpl: () => false,
  });
  assert.equal(terminal.app, "terminal");
  assert.deepEqual(terminal.args, ["-a", "Terminal", "/Users/me/project"]);
});

test("Ghostty requires an absolute codebase folder", () => {
  assert.throws(() => resolveGhosttyLaunch({ cwd: "relative" }), /Choose a codebase folder first/);
});

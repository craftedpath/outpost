import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../electron/cloud/sign-in.sh", import.meta.url));
const legacyLink = "https://claude.ai/oauth/authorize?client_id=demo&code_challenge=abc&state=xyz";
const fake = "sk-ant-oat01-" + "fake_".repeat(24);

for (const result of ["success", "opaque", "rejected", "missing"]) {
  test(`cloud sign-in in a narrow terminal: ${result}`, t => {
    const link = result === "opaque" ? "https://claude.ai/oauth/authorize?" + "a_B-".repeat(11) : legacyLink;
    const accepted = ["success", "opaque"].includes(result);
    const dir = mkdtempSync(join(tmpdir(), "outpost-cloud-login-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, "claude"), String.raw`#!/usr/bin/env python3
import sys, os
assert sys.argv[1:] == ["setup-token"]
assert os.get_terminal_size().columns > 500
if "${result}" == "opaque":
    print("\x1b]8;;${link}\x07Open Claude\x1b]8;;\x07")
else:
    print("\x1b[32m${link}\x1b[0m")
assert input("Paste code here > ") == "\x1b[200~browser-code#xyz\x1b[201~"
if "${result}" != "missing":
    print("\x1b[1m${fake}\x1b[0m")
sys.exit(int("${result}" == "rejected"))
`, { mode: 0o700 });
    const run = spawnSync("python3", ["-c", String.raw`
import os, pty, sys, termios, fcntl, struct
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 10, 32, 0, 0))
    os.execl("/bin/bash", "bash", sys.argv[1])
data = b""
sent = False
while True:
    try: chunk = os.read(fd, 4096)
    except OSError: break
    if not chunk: break
    data += chunk
    if not sent and b"Input is hidden" in data:
        os.write(fd, b"browser-code#xyz\r")
        sent = True
sys.stdout.buffer.write(data)
sys.exit(int(os.waitpid(pid, 0)[1] != 0))
`, script], { env: { HOME: dir, PATH: dir + ":" + process.env.PATH }, encoding: "utf8", timeout: 8000 });
    assert.ifError(run.error);
    assert.equal(run.stderr, "");
    assert.doesNotMatch(run.stdout, /browser-code|sk-ant-|Paste the token/);
    assert.ok(run.stdout.includes(link), run.stdout);
    const path = join(dir, ".outpost-claude-env");
    assert.equal(run.status, accepted ? 0 : 1, run.stdout);
    assert.equal(existsSync(path), accepted);
    if (accepted) {
      assert.equal(statSync(path).mode & 0o777, 0o600);
      assert.equal(readFileSync(path, "utf8"), `export CLAUDE_CODE_OAUTH_TOKEN='${fake}'\n`);
    }
  });
}

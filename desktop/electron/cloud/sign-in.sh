#!/bin/bash
# Run entirely on the sign-in machine. Keep Claude's output in a private PTY:
# only the authorization link and our status messages go to the outer terminal.
umask 077
exec python3 -u - 3<&0 <<'PY'
import errno, fcntl, os, pty, re, select, struct, termios, time
# Restore the outer terminal after Python reads this script from stdin.
os.dup2(3, 0)
os.close(3)

def fail(message):
    print(message, "Click Cancel, then Sign in to retry.")
    raise SystemExit(1)

def read_code():
    saved = termios.tcgetattr(0)
    hidden = termios.tcgetattr(0)
    hidden[3] &= ~termios.ECHO
    termios.tcsetattr(0, termios.TCSANOW, hidden)
    try:
        return input("Paste the one-time code here and press Return. Input is hidden.\n").strip()
    finally:
        termios.tcsetattr(0, termios.TCSANOW, saved)

# Keep the CLI's layout independent of the width of the Settings window.
print("Opening Claude Code on your cloud machine...")
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 1024, 0, 0))
    os.execvp("claude", ["claude", "setup-token"])

ansi = re.compile(rb"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]")
link = re.compile(r"https://(?:[\w-]+\.)*(?:claude\.ai|claude\.com|anthropic\.com)/oauth/authorize\?[^\s<>\"']+")
output = b""
submitted = False
deadline = time.monotonic() + 60
try:
    while True:
        if time.monotonic() > deadline:
            fail("Claude did not finish sign-in." if submitted else "Claude did not show a sign-in link.")
        if select.select([fd], [], [], 0.25)[0]:
            try:
                chunk = os.read(fd, 65536)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                break
            if not chunk:
                break
            output = (output + chunk)[-262144:]
        if submitted:
            continue
        # Claude may use an opaque query instead of named OAuth parameters.
        # Prefer the complete OSC 8 target over its potentially wrapped label.
        targets = re.findall(rb"\x1b\]8;[^;]*;([^\x07\x1b]+)(?:\x07|\x1b\\)", output)
        url = next((m.group() for target in reversed(targets)
                    if (m := link.fullmatch(target.decode(errors="replace")))), None)
        if not url:
            screen = ansi.sub(b"", output).decode(errors="replace")
            match = link.search(screen)
            if not match or match.end() == len(screen):
                continue
            url = match.group()
        print("Open this link and sign in with Claude.\n\n" + url + "\n")
        code = read_code()
        if not re.fullmatch(r"[!-~]+", code) or code.startswith("sk-"):
            fail("Use the one-time code from the browser.")
        print("Finishing sign-in...")
        os.write(fd, b"\x1b[200~" + code.encode() + b"\x1b[201~")
        time.sleep(0.15)
        os.write(fd, b"\r")
        submitted = True
        deadline = time.monotonic() + 90
        output = b""
finally:
    os.close(fd)

_, status = os.waitpid(pid, 0)
if not submitted or status != 0:
    fail("Claude Code did not complete authorization.")

# A successful setup-token already issued the credential. A model request
# can fail independently, for example when the subscription is rate limited.
screen = ansi.sub(b"", output).decode(errors="replace")
tokens = re.findall(r"sk-ant-oat[\w.-]{32,}", screen, re.ASCII)
if not tokens:
    fail("Claude finished without a usable sign-in.")
with open(os.path.expanduser("~/.outpost-claude-env"), "x") as file:
    file.write("export CLAUDE_CODE_OAUTH_TOKEN='" + tokens[-1] + "'\n")
print("Signed in. Saving the cloud machine...")
PY

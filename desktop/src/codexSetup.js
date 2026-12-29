/**
 * Codex usage comes from the user's own Codex CLI. When it can't report, the
 * main process throws `codex-setup:<state>` (electron/ai/codex-usage.mjs), and
 * this maps that to the step that fixes it. Electron prefixes IPC errors with
 * "Error invoking remote method…", so the state is found anywhere in the text.
 */

export const CODEX_INSTALL_COMMANDS = [
  { id: "npm", label: "npm", command: "npm install -g @openai/codex" },
  { id: "brew", label: "Homebrew", command: "brew install --cask codex" },
];

export const CODEX_UPDATE_COMMAND = "npm install -g @openai/codex@latest";

export const CODEX_SETUP_STATES = {
  missing: {
    id: "missing",
    message: "Install the Codex CLI to see your Codex limits here. Outpost reads them from your own install; chatting with Codex works without it.",
    commands: CODEX_INSTALL_COMMANDS,
  },
  "signed-out": {
    id: "signed-out",
    message: "Codex is installed but not signed in. Run this in Terminal, then check again.",
    commands: [{ id: "login", label: "Terminal", command: "codex login" }],
  },
  outdated: {
    id: "outdated",
    message: "This version of Codex can't report usage. Update it, then check again.",
    commands: [{ id: "update", label: "npm", command: CODEX_UPDATE_COMMAND }],
  },
};

/** The setup step behind a Codex usage error, or null when the error is something else. */
export function codexSetupState(error) {
  const match = String(error || "").match(/codex-setup:([a-z-]+)/);
  return match ? CODEX_SETUP_STATES[match[1]] || null : null;
}

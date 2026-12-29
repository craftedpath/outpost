import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { CODEX_SETUP_STATES, codexSetupState } from "../src/codexSetup.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Codex setup errors map to a message and a command, even through Electron's IPC wrapper", () => {
  assert.equal(codexSetupState("codex-setup:missing"), CODEX_SETUP_STATES.missing);
  assert.equal(codexSetupState("Error invoking remote method 'outpost:codex-usage': Error: codex-setup:signed-out: chatgpt authentication required").id, "signed-out");
  assert.equal(codexSetupState("codex-setup:outdated: Method not found").id, "outdated");
  assert.equal(codexSetupState("Codex usage did not respond in time."), null);
  assert.equal(codexSetupState("codex-setup:unknown"), null);
  assert.equal(codexSetupState(undefined), null);
  for (const state of Object.values(CODEX_SETUP_STATES)) {
    assert.ok(state.message);
    assert.ok(state.commands.length > 0);
  }
  assert.ok(CODEX_SETUP_STATES["signed-out"].commands.some((item) => item.command === "codex login"));
});

test("the composer hides the ring and the popover and Settings show the setup steps", async () => {
  const [gauge, settings] = await Promise.all([read("../src/ComposerUsageCheck.jsx"), read("../src/AppSettingsModal.jsx")]);
  assert.match(gauge, /if \(usage\?\.providerId === "openai-codex" && !usage\.summary && codexSetupState\(usage\.error\)\) return null;/);
  assert.match(gauge, /<CodexSetupSteps state=\{codexSetupState\(tabUsage\.error\)\} \/>/);
  assert.match(settings, /<CodexSetupSteps state=\{codexSetupState\(codexUsageState\.error\)\} \/>/);
});

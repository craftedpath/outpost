import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("computer-use handoff is retired", async () => {
  const [main, plugin, settings] = await Promise.all([
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8"),
    readFile(new URL("../src/AppSettingsModal.jsx", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(main, /from "\.\/ai\/computer-handoff/);
  assert.doesNotMatch(main, /runResponsesComputerTurn/);
  assert.doesNotMatch(plugin, /runResponsesComputerTurn/);
  assert.doesNotMatch(settings, /Computer agent|handoffModelGroups/);
});

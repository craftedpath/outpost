import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { FOLDER_TONE_TOKENS, runningFolderColor, runningFolderHex } from "../src/runningFolderColor.js";

const folder = { kind: "codebase", id: "one", workspace: "/one", name: "App" };
const other = { kind: "codebase", id: "two", workspace: "/two", name: "App" };

test("a folder keeps its color across moves, renames and new runs", () => {
  const color = runningFolderColor(folder);
  assert.notEqual(color, runningFolderColor(other));
  assert.equal(color, runningFolderColor({ ...folder, workspace: "/new", name: "New", runId: "next" }));
});

test("folders linked to the same Project share its color", () => {
  const projectLink = { providerId: "local", id: "shared", name: "Site" };
  assert.equal(
    runningFolderColor({ ...folder, projectLink }),
    runningFolderColor({ ...other, projectLink: { ...projectLink, name: "Renamed" } }),
  );
});

test("the phone's hex is the desktop's color, from the same tokens", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const token = (name) => styles.match(new RegExp(`\\n  --${name}: (#[0-9a-f]{6});`))?.[1];
  for (const [name, hex] of Object.entries(FOLDER_TONE_TOKENS)) assert.equal(hex, token(name), name);
  // Resolve the desktop's color-mix by hand, for folders across every tone.
  const resolve = (css) => {
    if (css.startsWith("#")) return [1, 3, 5].map((at) => parseInt(css.slice(at, at + 2), 16));
    if (css.startsWith("var(")) return resolve(token(css.slice(6, -1)));
    const body = css.slice("color-mix(in srgb, ".length, -1);
    const cut = body.lastIndexOf(", ");
    const [, left, share] = body.slice(0, cut).match(/^(.*?)(?: (\d+)%)?$/);
    const [a, b, part] = [resolve(left), resolve(body.slice(cut + 2)), Number(share || 50) / 100];
    return a.map((channel, index) => channel * part + b[index] * (1 - part));
  };
  const seen = new Set();
  for (let index = 0; index < 60; index += 1) {
    const place = { kind: "codebase", id: `folder-${index}`, workspace: `/${index}`, name: "App" };
    const css = runningFolderColor(place);
    seen.add(css);
    resolve(css).forEach((channel, at) => assert.ok(Math.abs(channel - resolve(runningFolderHex(place))[at]) <= 1.2, `${css} is ${runningFolderHex(place)}`));
  }
  assert.equal(seen.size, 7);
});

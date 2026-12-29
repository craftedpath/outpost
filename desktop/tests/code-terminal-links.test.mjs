import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  collectWrappedLine,
  createTerminalLinkProvider,
  findTerminalHttpLinks,
  linksForBufferLine,
  openTerminalLink,
  terminalLinkExternalEvent,
  terminalLinkHint,
  terminalLinkOpensExternally,
} from "../src/codeTerminalLinks.js";

test("finds http(s) and www links in a terminal line", () => {
  assert.deepEqual(
    findTerminalHttpLinks("ready at https://example.com/app in 200ms").map((match) => match.text),
    ["https://example.com/app"],
  );
  assert.deepEqual(
    findTerminalHttpLinks("see www.example.com/docs for details").map((match) => match.text),
    ["www.example.com/docs"],
  );
  assert.deepEqual(
    findTerminalHttpLinks("a http://localhost:5174 b https://example.com c").map((match) => match.text),
    ["http://localhost:5174", "https://example.com"],
  );
});

test("trims trailing sentence punctuation from a detected link", () => {
  assert.deepEqual(findTerminalHttpLinks("Open https://example.com/docs.").map((match) => match.text), ["https://example.com/docs"]);
  assert.deepEqual(findTerminalHttpLinks("repeat (https://example.com/app),").map((match) => match.text), ["https://example.com/app"]);
  assert.deepEqual(findTerminalHttpLinks("Link: <https://example.com/x>").map((match) => match.text), ["https://example.com/x"]);
});

test("rejects unsafe and non-http schemes", () => {
  assert.deepEqual(findTerminalHttpLinks("javascript:alert(1)"), []);
  assert.deepEqual(findTerminalHttpLinks("file:///etc/passwd"), []);
  assert.deepEqual(findTerminalHttpLinks("data:text/html,hi"), []);
  assert.deepEqual(findTerminalHttpLinks("no links on this line"), []);
});

test("reports link offset and length for the matched text", () => {
  const [match] = findTerminalHttpLinks("x https://example.com y");
  assert.equal(match.start, 2);
  assert.equal(match.end, 2 + "https://example.com".length);
  assert.equal(match.text, "https://example.com");
});

test("the default-browser option is labeled for macOS and other platforms", () => {
  assert.deepEqual(terminalLinkHint("MacIntel"), {
    inApp: "Open in Browser",
    external: "⌘ Open in default browser",
  });
  assert.deepEqual(terminalLinkHint("Win32"), {
    inApp: "Open in Browser",
    external: "Ctrl+click Open in default browser",
  });
  assert.deepEqual(terminalLinkExternalEvent("MacIntel"), { metaKey: true, ctrlKey: false });
  assert.deepEqual(terminalLinkExternalEvent("Linux x86_64"), { metaKey: false, ctrlKey: true });
});

test("Command opens externally on macOS and Ctrl elsewhere", () => {
  assert.equal(terminalLinkOpensExternally({ metaKey: true, ctrlKey: false }, "MacIntel"), true);
  assert.equal(terminalLinkOpensExternally({ metaKey: false, ctrlKey: true }, "MacIntel"), false);
  assert.equal(terminalLinkOpensExternally({ metaKey: true, ctrlKey: false }, "Win32"), false);
  assert.equal(terminalLinkOpensExternally({ metaKey: false, ctrlKey: true }, "Win32"), true);
  assert.equal(terminalLinkOpensExternally({ metaKey: false, ctrlKey: true }, "Linux x86_64"), true);
  assert.equal(terminalLinkOpensExternally(null, "MacIntel"), false);
});

test("opens in the in-app browser, or the OS browser with the modifier held", () => {
  const calls = [];
  const handlers = {
    openInApp: (url) => calls.push(["in-app", url]),
    openExternally: (url) => calls.push(["external", url]),
  };

  assert.deepEqual(openTerminalLink("https://example.com/app", {}, handlers, "MacIntel"), {
    opened: true,
    url: "https://example.com/app",
    destination: "in-app",
  });
  assert.deepEqual(openTerminalLink("https://example.com/app", { metaKey: true }, handlers, "MacIntel"), {
    opened: true,
    url: "https://example.com/app",
    destination: "external",
  });
  assert.deepEqual(calls, [
    ["in-app", "https://example.com/app"],
    ["external", "https://example.com/app"],
  ]);
});

test("normalizes the URL before opening and ignores unusable values", () => {
  const calls = [];
  const handlers = { openInApp: (url) => calls.push(url), openExternally: (url) => calls.push(url) };

  assert.equal(openTerminalLink("example.com/docs", {}, handlers, "MacIntel").url, "https://example.com/docs");
  assert.equal(openTerminalLink("javascript:alert(1)", {}, handlers, "MacIntel").opened, false);
  assert.equal(openTerminalLink("", {}, handlers, "MacIntel").opened, false);
  assert.deepEqual(calls, ["https://example.com/docs"]);
});

test("collectWrappedLine joins soft-wrapped terminal rows into one string", () => {
  const buffer = fakeBuffer([
    { text: "https://exa", wrapped: false },
    { text: "mple.com", wrapped: true },
  ]);
  const wrapped = collectWrappedLine(buffer, 1);
  assert.deepEqual(collectWrappedLine(buffer, 0), wrapped, "either row of a wrapped line yields the whole line");
  assert.equal(wrapped.text, "https://example.com");
  assert.equal(wrapped.startY, 0);
  assert.deepEqual(wrapped.segments.map(({ y, start, length }) => ({ y, start, length })), [
    { y: 0, start: 0, length: "https://exa".length },
    { y: 1, start: "https://exa".length, length: "mple.com".length },
  ]);
  assert.deepEqual(collectWrappedLine(buffer, -1), { text: "", startY: 0, segments: [] }, "rows are 0-based like ghostty-web's provideLinks");
});

test("linksForBufferLine maps a wrapped URL back onto buffer cells", () => {
  const buffer = fakeBuffer([
    { text: "https://exa", wrapped: false },
    { text: "mple.com", wrapped: true },
  ]);
  const links = linksForBufferLine(buffer, 1);
  assert.equal(links.length, 1);
  assert.equal(links[0].text, "https://example.com");
  assert.deepEqual(links[0].range, { start: { x: 0, y: 0 }, end: { x: 7, y: 1 } }, "0-based cells, inclusive end");
  assert.deepEqual(linksForBufferLine(buffer, 0), links, "the first row of the wrapped link reports it too");
});

test("wide glyphs shift the URL cell range without changing the matched text", () => {
  const buffer = fakeBuffer([{
    wrapped: false,
    cells: [
      { chars: "➜", width: 2 },
      { chars: " ", width: 1 },
      ..."http://localhost:5173".split("").map((chars) => ({ chars, width: 1 })),
    ],
  }]);
  const [link] = linksForBufferLine(buffer, 0);
  assert.equal(link.text, "http://localhost:5173");
  assert.deepEqual(link.range, { start: { x: 3, y: 0 }, end: { x: 23, y: 0 } });
});

test("linksForBufferLine keeps a single-line link on its own row", () => {
  const buffer = fakeBuffer([{ text: "visit https://example.com now", wrapped: false }]);
  const [link] = linksForBufferLine(buffer, 0);
  assert.equal(link.text, "https://example.com");
  assert.equal(link.range.start.y, 0);
  assert.equal(link.range.end.y, 0);
});

test("the link provider forwards activation to the supplied handler", () => {
  const buffer = fakeBuffer([{ text: "https://example.com/app", wrapped: false }]);
  const terminal = { buffer: { active: buffer } };
  const activated = [];
  const hovers = [];
  const provider = createTerminalLinkProvider(terminal, (text, event) => activated.push([text, event]), {
    onHover: (text) => hovers.push(["enter", text]),
    onLeave: (text) => hovers.push(["leave", text]),
  });

  let provided;
  provider.provideLinks(0, (links) => {
    provided = links;
  });
  assert.equal(provided.length, 1);
  assert.equal(provided[0].text, "https://example.com/app");
  const event = { metaKey: true };
  provided[0].activate(event);
  assert.deepEqual(activated, [["https://example.com/app", event]], "ghostty-web passes only the event; the link supplies its own text");
  provided[0].hover(true);
  provided[0].hover(false);
  assert.deepEqual(hovers, [["enter", "https://example.com/app"], ["leave", "https://example.com/app"]], "hover reports entering and leaving");
});

test("the link provider skips lines with no links or no buffer", () => {
  const terminal = { buffer: { active: fakeBuffer([{ text: "nothing here", wrapped: false }]) } };
  let called = "unset";
  createTerminalLinkProvider(terminal, () => {}).provideLinks(0, (links) => {
    called = links;
  });
  assert.equal(called, undefined);

  let noBuffer = "unset";
  createTerminalLinkProvider({ buffer: {} }, () => {}).provideLinks(0, (links) => {
    noBuffer = links;
  });
  assert.equal(noBuffer, undefined);
});

test("the terminal panel registers the link provider and wires Cmd-click", async () => {
  const panel = await readFile(new URL("../src/CodeTerminalPanel.jsx", import.meta.url), "utf8");
  assert.match(panel, /registerLinkProvider\(createTerminalLinkProvider/);
  assert.match(panel, /import \{ FitAddon, Terminal, init as initGhostty \} from "ghostty-web";/, "the Terminal tab runs on Ghostty's VT core");
  assert.doesNotMatch(panel, /@xterm\//, "xterm.js is gone");
  assert.match(panel, /useOnlyOutpostLinks\(term\);\s*term\.registerLinkProvider/, "ghostty-web's window.open link providers are dropped before Outpost's is added");
  assert.match(panel, /host\.addEventListener\("mousemove", trackPointer\)/, "the hover tip follows the pointer because link hover carries no event");
  assert.match(panel, /getPropertyValue\("--font-mono"\)/, "the canvas renderer gets a resolved font stack, not a CSS variable");
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.dependencies["ghostty-web"], "0.4.0", "pinned exactly: the link-provider reset reaches into 0.4.0 internals");
  assert.equal(pkg.dependencies["@xterm/xterm"], undefined);
  assert.match(panel, /onOpenLinkRef\.current\?\.\(text, event\)/);
  assert.match(panel, /label: "Open in default browser"/);
  assert.match(panel, /terminalLinkExternalEvent\(\)/);

  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /openTerminalLink\(href, event, \{/);
  assert.match(app, /openInApp: \(url\) => openCodeBrowserUrl\(url, session\.codebaseId\)/);
  assert.match(app, /openExternally: \(url\) => \{ openExternal\(url\)\.catch\(\(\) => \{\}\); \}/);

  const browser = await readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8");
  assert.match(browser, /aria-label="Open in default browser"/);
  assert.match(browser, /Open in default browser/);
});

function fakeBuffer(entries) {
  return {
    getLine(y) {
      const entry = entries[y];
      if (!entry) return undefined;
      if (entry.cells) {
        const cells = [];
        for (const cell of entry.cells) {
          const width = cell.width ?? 1;
          cells.push({ getWidth: () => width, getChars: () => cell.chars });
          for (let extra = 1; extra < width; extra += 1) {
            cells.push({ getWidth: () => 0, getChars: () => "" });
          }
        }
        return {
          isWrapped: Boolean(entry.wrapped),
          length: cells.length,
          getCell: (x) => cells[x],
          translateToString: () => entry.cells.map((cell) => cell.chars).join(""),
        };
      }
      return { isWrapped: Boolean(entry.wrapped), translateToString: () => entry.text };
    },
  };
}

test("clicking any row of Claude's hard-wrapped sign-in link keeps the complete query", () => {
  const url = "https://claude.ai/oauth/authorize?code=true&client_id=example&redirect_uri=https%3A%2F%2Fexample.org%2Fcallback&code_challenge=abc_123&state=xyz";
  for (const width of [32, 45, 60, 80]) {
    const rows = url.match(new RegExp(`.{1,${width}}`, "g")).map(text => ({ text: "  " + text }));
    const buffer = fakeBuffer([...rows, { text: "  Paste code here >" }]);
    const clicks = [];
    const provider = createTerminalLinkProvider({ buffer: { active: buffer } }, href => clicks.push(href), { cloudSignIn: true });
    rows.forEach((entry, y) => provider.provideLinks(y, links => {
      assert.equal(links?.length, 1);
      links[0].activate({});
      assert.equal(clicks.at(-1), url);
      assert.equal(links[0].range.start.x, 2);
      assert.equal(links[0].range.end.y, rows.length - 1);
    }));
    assert.equal(linksForBufferLine(buffer, 0)[0].text, rows[0].text.trim(), "ordinary terminals respect hard breaks");
  }
});

test("Cloud skips a partial authorization link while Claude is still printing it", () => {
  const buffer = fakeBuffer([{ text: "https://claude.ai/oauth/authorize?code=true&cli" }]);
  const provider = createTerminalLinkProvider({ buffer: { active: buffer } }, () => {}, { cloudSignIn: true });
  provider.provideLinks(0, links => assert.equal(links, undefined));
});

test("Cloud opens Claude's opaque authorization query unchanged", () => {
  const url = "https://claude.ai/oauth/authorize?" + "a_B-".repeat(11);
  const buffer = fakeBuffer([{ text: url.slice(0, 54) }, { text: url.slice(54), wrapped: true }]);
  const clicks = [];
  const provider = createTerminalLinkProvider({ buffer: { active: buffer } }, href => clicks.push(href), { cloudSignIn: true });
  provider.provideLinks(1, links => links[0].activate({}));
  assert.deepEqual(clicks, [url]);
});

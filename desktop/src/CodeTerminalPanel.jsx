import { useEffect, useRef, useState } from "react";
import { FitAddon, Terminal, init as initGhostty } from "ghostty-web";
import { ArrowSquareOut, Globe } from "@phosphor-icons/react";
import { ContextMenu } from "./ContextMenu";
import {
  createTerminalLinkProvider,
  terminalLinkExternalEvent,
  terminalLinkHint,
} from "./codeTerminalLinks";
import { shortenCodebasePath } from "./codebases";
import { COMMAND_INTERRUPT, commandTerminalInput } from "./codeCommands";

/**
 * The terminal runs on Ghostty's own VT core (ghostty-web: libghostty compiled
 * to WebAssembly, drawn to a canvas) behind an xterm-shaped API. The WASM
 * module loads once and every Terminal tab shares it.
 */
let ghosttyReady = null;
function loadGhostty() {
  ghosttyReady ||= initGhostty().catch((error) => {
    ghosttyReady = null;
    throw error;
  });
  return ghosttyReady;
}

/** The canvas renderer needs a real font stack; it cannot resolve a CSS variable. */
function terminalFontFamily(host) {
  const stack = getComputedStyle(host).getPropertyValue("--font-mono").trim();
  return stack || "ui-monospace, SFMono-Regular, Menlo, monospace";
}

/**
 * ghostty-web 0.4.0 pre-registers its own URL and OSC 8 link providers, whose
 * activation is a modifier-only `window.open`. Outpost opens links in the Browser
 * tab instead, so its provider has to be the only one. The detector is not part
 * of the public API, hence the guards and the exact version pin in package.json.
 */
function useOnlyOutpostLinks(term) {
  const detector = term?.linkDetector;
  if (!Array.isArray(detector?.providers)) return;
  detector.providers.length = 0;
  detector.invalidateCache?.();
}

/**
 * The canvas renderer needs a literal color, so resolve the pane's --surface (a color-mix) to hex
 * through a 2D context. Falls back to the theme default.
 */
function terminalBackground(host) {
  const surface = getComputedStyle(host).getPropertyValue("--surface").trim();
  const context = surface ? host.ownerDocument.createElement("canvas").getContext("2d") : null;
  if (!context) return TERM_OPTIONS.theme.background;
  context.fillStyle = TERM_OPTIONS.theme.background;
  context.fillStyle = surface;
  return context.fillStyle;
}

const TERM_OPTIONS = {
  cursorBlink: true,
  fontSize: 13, // --type-body; the canvas renderer takes a number, not a CSS token
  scrollback: 4000,
  theme: {
    background: "#0c0c0c",
    foreground: "#f0f0f0",
    cursor: "#f0f0f0",
    selectionBackground: "rgba(240,240,240,.18)",
    black: "#1a1b1a",
    red: "#f28b82",
    green: "#81c995",
    yellow: "#fdd663",
    blue: "#8ab4f8",
    magenta: "#c58af9",
    cyan: "#78d9ec",
    white: "#e8eaed",
    brightBlack: "#5f6368",
    brightRed: "#f6aea9",
    brightGreen: "#a8dab5",
    brightYellow: "#fce196",
    brightBlue: "#aecbfa",
    brightMagenta: "#d7aefb",
    brightCyan: "#a1e4f2",
    brightWhite: "#ffffff",
  },
};

function showTerminalLinkTip(host, event) {
  if (!host || !event) return;
  let tip = host.querySelector(".code-terminal__link-tip");
  if (!tip) {
    tip = host.ownerDocument.createElement("div");
    tip.className = "code-terminal__link-tip";
    const inApp = host.ownerDocument.createElement("strong");
    const external = host.ownerDocument.createElement("span");
    tip.append(inApp, external);
    host.appendChild(tip);
  }
  const hint = terminalLinkHint();
  tip.firstChild.textContent = hint.inApp;
  tip.lastChild.textContent = hint.external;
  const rect = host.getBoundingClientRect();
  tip.style.left = `${Math.max(8, event.clientX - rect.left)}px`;
  tip.style.top = `${Math.max(8, event.clientY - rect.top + 18)}px`;
}

function hideTerminalLinkTip(host) {
  host?.querySelector(".code-terminal__link-tip")?.remove();
}

/** How long a stopped command gets to hand the prompt back before a rerun types. */
const RERUN_INTERRUPT_DELAY_MS = 300;

/**
 * `startupCommand` is a command preset to type once the shell is up. The PTY
 * buffers it until the shell reads input, so it runs after the login env and
 * `cd`. When the shell is already up, the preset is a rerun: Ctrl+C stops the
 * previous run, then the command is typed again. `onStartupCommandSent` lets
 * the owner clear it so a remount never types it twice.
 * `startSession` starts a terminal that is not a shell in a folder, such as one
 * on a cloud machine.
 */
export function CodeTerminalPanel({ codebase, sessionId, homeDirectory = "", active = true, startupCommand = "", onStartupCommandSent, onOpenLink, startSession = null, cloudSignIn = false }) {
  const hostRef = useRef(null);
  const termRef = useRef(null);
  const fitRef = useRef(null);
  const activeRef = useRef(active);
  const onOpenLinkRef = useRef(onOpenLink);
  const hoveredHrefRef = useRef("");
  const startupCommandRef = useRef(startupCommand);
  const onStartupCommandSentRef = useRef(onStartupCommandSent);
  const [linkMenu, setLinkMenu] = useState(null);
  const terminalReadyRef = useRef(false);
  const terminalId = sessionId || codebase?.id;
  activeRef.current = active;
  onOpenLinkRef.current = onOpenLink;
  startupCommandRef.current = startupCommand;
  onStartupCommandSentRef.current = onStartupCommandSent;

  useEffect(() => {
    const host = hostRef.current;
    const api = globalThis.window?.outpost;
    if (!host || !terminalId || !(codebase?.workspace || startSession)) return undefined;
    if (!api?.startCodeTerminal) {
      host.textContent = "Open the Outpost app to use the terminal.";
      return undefined;
    }

    const activateLink = (text, event) => onOpenLinkRef.current?.(text, event);
    // Link hover only says entered/left, so remember where the pointer is for the tip.
    let pointer = null;
    const trackPointer = (event) => { pointer = event; };
    const hoverLink = (text) => {
      hoveredHrefRef.current = text;
      showTerminalLinkTip(host, pointer);
    };
    const leaveLink = () => {
      hoveredHrefRef.current = "";
      hideTerminalLinkTip(host);
    };
    function onContextMenu(event) {
      const href = hoveredHrefRef.current;
      if (!href) return;
      event.preventDefault();
      event.stopPropagation();
      hideTerminalLinkTip(host);
      setLinkMenu({ href, x: event.clientX, y: event.clientY });
    }
    host.addEventListener("mousemove", trackPointer);
    host.addEventListener("contextmenu", onContextMenu);

    let cancelled = false;
    let teardown = () => {};
    loadGhostty().then(() => {
      if (cancelled) return;
      const term = new Terminal({ ...TERM_OPTIONS, theme: { ...TERM_OPTIONS.theme, background: terminalBackground(host) }, fontFamily: terminalFontFamily(host) });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(host);
      useOnlyOutpostLinks(term);
      term.registerLinkProvider(createTerminalLinkProvider(term, activateLink, {
        cloudSignIn,
        onHover: hoverLink,
        onLeave: leaveLink,
      }));
      termRef.current = term;
      fitRef.current = fit;
      const size = () => {
        try { fit.fit(); } catch { /* host not measured yet */ }
        return { cols: term.cols, rows: term.rows };
      };
      const { cols, rows } = size();
      (startSession ? startSession({ id: terminalId, cols, rows }) : api.startCodeTerminal({ id: terminalId, cwd: codebase.workspace, cols, rows })).then((result) => {
        if (cancelled) return;
        if (!result?.ok) {
          term.writeln(result?.error || "Could not start the terminal.");
          return;
        }
        terminalReadyRef.current = true;
        const command = startupCommandRef.current;
        if (!command) return;
        startupCommandRef.current = "";
        api.writeCodeTerminal({ id: terminalId, data: commandTerminalInput(command) });
        onStartupCommandSentRef.current?.();
      }).catch((error) => {
        if (!cancelled) term.writeln(error.message || "Could not start the terminal.");
      });
      const input = term.onData((data) => api.writeCodeTerminal({ id: terminalId, data }));
      const offData = api.onCodeTerminalData?.((payload) => {
        if (payload?.id === terminalId && payload.data) term.write(payload.data);
      });
      const offExit = api.onCodeTerminalExit?.((payload) => {
        if (payload?.id === terminalId) term.writeln("\r\n[process exited]");
      });
      const observer = new ResizeObserver(() => {
        if (!activeRef.current) return;
        const next = size();
        api.resizeCodeTerminal({ id: terminalId, cols: next.cols, rows: next.rows });
      });
      observer.observe(host);
      if (activeRef.current) term.focus();
      teardown = () => {
        input.dispose();
        offData?.();
        offExit?.();
        observer.disconnect();
        api.killCodeTerminal({ id: terminalId });
        term.dispose();
        termRef.current = null;
        fitRef.current = null;
        terminalReadyRef.current = false;
      };
    }).catch((error) => {
      if (!cancelled) host.textContent = `Could not load the terminal: ${error.message || error}`;
    });

    return () => {
      cancelled = true;
      host.removeEventListener("mousemove", trackPointer);
      host.removeEventListener("contextmenu", onContextMenu);
      hideTerminalLinkTip(host);
      teardown();
    };
  }, [terminalId, codebase?.workspace, startSession, cloudSignIn]);

  useEffect(() => {
    const api = globalThis.window?.outpost;
    if (!startupCommand || !terminalReadyRef.current || !api?.writeCodeTerminal) return undefined;
    startupCommandRef.current = "";
    api.writeCodeTerminal({ id: terminalId, data: COMMAND_INTERRUPT });
    const timer = setTimeout(() => {
      api.writeCodeTerminal({ id: terminalId, data: commandTerminalInput(startupCommand) });
      onStartupCommandSentRef.current?.();
    }, RERUN_INTERRUPT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [startupCommand, terminalId]);

  useEffect(() => {
    if (!active) return undefined;
    const host = hostRef.current;
    const term = termRef.current;
    const api = globalThis.window?.outpost;
    if (!host || !term || !terminalId) return undefined;
    const frame = requestAnimationFrame(() => {
      try { fitRef.current?.fit(); } catch { /* host not measured yet */ }
      api?.resizeCodeTerminal?.({ id: terminalId, cols: term.cols, rows: term.rows });
    });
    return () => cancelAnimationFrame(frame);
  }, [active, terminalId]);

  return (
    <section
      className="code-terminal"
      aria-label={codebase?.workspace ? `Terminal · ${shortenCodebasePath(codebase.workspace, homeDirectory)}` : "Terminal"}
    >
      <div ref={hostRef} className="code-terminal__screen" />
      <ContextMenu
        label="Link"
        point={linkMenu}
        onRequestClose={() => setLinkMenu(null)}
        items={[
          {
            id: "in-app",
            label: "Open in Browser",
            icon: Globe,
            onSelect: () => onOpenLink?.(linkMenu?.href, {}),
          },
          {
            id: "desktop",
            label: "Open in default browser",
            icon: ArrowSquareOut,
            onSelect: () => onOpenLink?.(linkMenu?.href, terminalLinkExternalEvent()),
          },
        ]}
      />
    </section>
  );
}

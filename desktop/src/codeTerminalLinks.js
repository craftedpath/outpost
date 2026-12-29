import { normalizeCodeBrowserUrl } from "./codeBrowser.js";

const TERMINAL_URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
const TRAILING_PUNCTUATION = /[),.;:!?]+$/;

/**
 * Detects http(s) and www. URLs in a terminal line and trims trailing sentence punctuation.
 *
 * @param {string} text
 * @returns {{ text: string, start: number, end: number }[]}
 */
export function findTerminalHttpLinks(text = "") {
  const value = String(text || "");
  const matches = [];
  TERMINAL_URL_RE.lastIndex = 0;
  let match = TERMINAL_URL_RE.exec(value);
  while (match) {
    const raw = match[0];
    const trimmed = raw.replace(TRAILING_PUNCTUATION, "");
    if (trimmed && normalizeCodeBrowserUrl(trimmed)) {
      matches.push({
        text: trimmed,
        start: match.index,
        end: match.index + trimmed.length,
      });
    }
    match = TERMINAL_URL_RE.exec(value);
  }
  return matches;
}

export function isApplePlatform(platform = globalThis.navigator?.platform || "") {
  return /Mac|iPhone|iPad|iPod/i.test(String(platform));
}

export function terminalLinkOpensExternally(event, platform = globalThis.navigator?.platform || "") {
  if (!event) return false;
  if (isApplePlatform(platform)) return Boolean(event.metaKey);
  return Boolean(event.ctrlKey);
}

export function terminalLinkExternalEvent(platform = globalThis.navigator?.platform || "") {
  return isApplePlatform(platform) ? { metaKey: true, ctrlKey: false } : { metaKey: false, ctrlKey: true };
}

export function terminalLinkHint(platform = globalThis.navigator?.platform || "") {
  return {
    inApp: "Open in Browser",
    external: isApplePlatform(platform) ? "⌘ Open in default browser" : "Ctrl+click Open in default browser",
  };
}

/**
 * Opens a terminal URL in the in-app Browser, or the OS browser when the
 * platform open-in-new modifier is held (Command on macOS, Ctrl elsewhere).
 *
 * @param {string} href
 * @param {Pick<MouseEvent, "metaKey" | "ctrlKey"> | null | undefined} event
 * @param {{ openInApp?: (url: string) => void, openExternally?: (url: string) => void }} [handlers]
 * @param {string} [platform]
 */
export function openTerminalLink(href, event, handlers = {}, platform) {
  const url = normalizeCodeBrowserUrl(href);
  if (!url) return { opened: false, url: "", destination: "" };
  if (terminalLinkOpensExternally(event, platform)) {
    handlers.openExternally?.(url);
    return { opened: true, url, destination: "external" };
  }
  handlers.openInApp?.(url);
  return { opened: true, url, destination: "in-app" };
}

/**
 * Reads visible characters with their 0-based cell columns so a wide glyph
 * such as Vite's arrow does not shift the clickable URL range.
 *
 * @param {{ length?: number, getCell?: (x: number) => { getWidth?: () => number, getChars?: () => string } | undefined, translateToString?: (trimRight?: boolean) => string }} line
 * @returns {{ x: number, chars: string }[]}
 */
export function readLineCells(line) {
  if (typeof line?.getCell === "function") {
    const cells = [];
    const length = Number(line.length) || 0;
    for (let x = 0; x < length; x += 1) {
      const cell = line.getCell(x);
      const width = cell?.getWidth?.() ?? 1;
      if (width === 0) {
        continue;
      }
      cells.push({ x, chars: cell?.getChars?.() || " " });
    }
    while (cells.length && cells.at(-1)?.chars === " ") {
      cells.pop();
    }
    return cells;
  }
  const text = line?.translateToString?.(true) ?? "";
  return [...text].map((chars, x) => ({ x, chars }));
}

/**
 * Joins soft-wrapped terminal rows so a URL split across the right edge still
 * matches. Coordinates follow ghostty-web: rows and columns are 0-based.
 * `isWrapped` marks a continuation row (checked against 0.4.0; its type docs
 * say the opposite), and scrollback rows never report it.
 *
 * @param {{ getLine: (y: number) => { isWrapped?: boolean, length?: number, getCell?: (x: number) => { getWidth?: () => number, getChars?: () => string } | undefined, translateToString?: (trimRight?: boolean) => string } | undefined }} buffer
 * @param {number} row 0-based absolute buffer row from provideLinks
 */
export function collectWrappedLine(buffer, row) {
  if (!buffer || !Number.isInteger(row) || row < 0) {
    return { text: "", startY: 0, segments: [] };
  }
  let y = row;
  while (y > 0 && buffer.getLine(y)?.isWrapped) y -= 1;
  const startY = y;
  let text = "";
  const segments = [];
  while (true) {
    const line = buffer.getLine(y);
    if (!line) break;
    const cells = readLineCells(line);
    const chunk = cells.map((cell) => cell.chars).join("");
    segments.push({ y, start: text.length, length: chunk.length, cells });
    text += chunk;
    y += 1;
    if (!buffer.getLine(y)?.isWrapped) break;
  }
  return { text, startY, segments };
}

function indexToCell(segments, index) {
  for (const segment of segments) {
    if (index < segment.start + segment.length) {
      const offset = index - segment.start;
      const cell = segment.cells?.[offset];
      return { x: cell?.x ?? offset, y: segment.y };
    }
  }
  const last = segments.at(-1);
  const cell = last?.cells?.at(-1);
  return last ? { x: cell?.x ?? Math.max(0, last.length - 1), y: last.y } : { x: 0, y: 0 };
}

export function linksForBufferLine(buffer, row) {
  const wrapped = collectWrappedLine(buffer, row);
  if (!wrapped.text || !wrapped.segments.length) return [];
  return findTerminalHttpLinks(wrapped.text)
    .map((match) => ({
      text: match.text,
      range: {
        start: indexToCell(wrapped.segments, match.start),
        end: indexToCell(wrapped.segments, Math.max(match.start, match.end - 1)),
      },
    }))
    .filter((link) => link.range.start.y <= row && link.range.end.y >= row);
}

// Claude Code can print an indented URL with real newlines. Ghostty only
// marks soft wraps, so look for the authorization URL around the clicked row.
function cloudSignInLinks(buffer, row) {
  const read = y => readLineCells(buffer.getLine(y)).map(cell => cell.chars).join("").trimEnd();
  const first = /https:\/\/(?:[\w-]+\.)*(?:claude\.ai|claude\.com|anthropic\.com)\//i;
  const continuation = /^[\w%&=+./?~:-]+$/;
  for (let y = row; y >= 0 && row - y < 40; y--) {
    const line = read(y);
    const x = line.search(first);
    if (x < 0) {
      if (!continuation.test(line.trim())) break;
      continue;
    }
    let text = line.slice(x);
    let end = { x: line.length - 1, y };
    for (let next = y + 1; next < y + 40; next++) {
      const part = read(next);
      if (!continuation.test(part.trim()) || /https?:\/\/|^sk-ant-/i.test(part.trim())) break;
      text += part.trim();
      end = { x: part.length - 1, y: next };
    }
    if (end.y < row) break;
    if (!/^https:\/\/[^/]+\/oauth\/authorize\?\S+$/i.test(text)) return [];
    // Newer Claude links can have an opaque query with no named fields.
    const query = new URL(text).search.slice(1);
    if (/&[^=]*$/.test(query)) return [];
    return [{ text, range: { start: { x, y }, end } }];
  }
  return linksForBufferLine(buffer, row);
}

/**
 * ghostty-web link provider. A plain click reaches `activate` (the panel
 * decides in-app vs. default browser from the event's modifier), and `hover`
 * only reports entering or leaving, so the panel tracks the pointer itself.
 */
export function createTerminalLinkProvider(terminal, activate, { onHover, onLeave, cloudSignIn = false } = {}) {
  return {
    provideLinks(row, callback) {
      const buffer = terminal?.buffer?.active;
      if (!buffer?.getLine) {
        callback(undefined);
        return;
      }
      const links = cloudSignIn ? cloudSignInLinks(buffer, row) : linksForBufferLine(buffer, row);
      if (!links.length) {
        callback(undefined);
        return;
      }
      callback(links.map((link) => ({
        text: link.text,
        range: link.range,
        activate(event) {
          activate?.(link.text, event);
        },
        hover(isHovered) {
          if (isHovered) onHover?.(link.text);
          else onLeave?.(link.text);
        },
      })));
    },
  };
}

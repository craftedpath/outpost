import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { accessibilitySnapshot, createRefRegistry, snapshotDiff } from "./browser-snapshot.mjs";

export function browserUrl(value) {
  const url = String(value || "about:blank");
  if (url === "about:blank") return url;
  const parsed = new URL(url);
  if (!["http:", "https:"].includes(parsed.protocol))
    throw new Error("Browser tabs support http and https URLs only.");
  return parsed.href;
}

const PAGE_STATE = `(() => {
  if (!globalThis.__outpostBrowserObservation) {
    const state = { mutations: 0, documentId: Math.random().toString(36) };
    addEventListener('input', event => {
      if (event.target.isContentEditable) state.edited = true;
    }, true);
    for(const event of ['input','change','scroll','resize','pointerdown']) addEventListener(event,()=>state.mutations++,true);
    new MutationObserver(() => state.mutations++).observe(document, {subtree:true, childList:true, attributes:true, characterData:true});
    Object.defineProperty(globalThis, '__outpostBrowserObservation', {value:state});
  }
  return {url:location.href,title:document.title,width:innerWidth,height:innerHeight,x:scrollX,y:scrollY,mutations:globalThis.__outpostBrowserObservation.mutations,documentId:globalThis.__outpostBrowserObservation.documentId};
})()`;

// Only a boolean leaves the page. Do not copy form values into the service or logs.
const CAN_AUTO_CLOSE = `(() => {
  if (window.onbeforeunload || globalThis.__outpostBrowserObservation?.edited) return false;
  if (typeof getEventListeners === 'function' && getEventListeners(window).beforeunload?.length) return false;
  if (document.activeElement?.isContentEditable && document.activeElement.textContent.trim()) return false;
  for (const field of document.querySelectorAll('input, textarea, select')) {
    if (field.matches('input[type=hidden], input[type=button], input[type=submit], input[type=reset]')) continue;
    if (field.type === 'checkbox' || field.type === 'radio') {
      if (field.checked !== field.defaultChecked) return false;
    } else if (field.options) {
      const defaults = [...field.options].filter(option => option.defaultSelected);
      if (!field.multiple && !defaults.length && field.selectedIndex <= 0) continue;
      if ([...field.options].some(option => option.selected !== option.defaultSelected)) return false;
    } else if (field.value !== field.defaultValue) {
      // An untouched range or color control can have a nonempty browser default.
      if (!field.matches('input[type=range], input[type=color]')) return false;
      const original = field.cloneNode();
      original.value = field.defaultValue;
      if (original.value !== field.value) return false;
    }
  }
  return true;
})()`;

const MODIFIER_BITS = { alt: 1, option: 1, ctrl: 2, control: 2, meta: 4, super: 4, cmd: 4, command: 4, shift: 8 };
const NAMED_KEYS = {
  enter: ["Enter", "Enter", 13, "\r"],
  return: ["Enter", "Enter", 13, "\r"],
  kp_enter: ["Enter", "NumpadEnter", 13, "\r"],
  tab: ["Tab", "Tab", 9],
  escape: ["Escape", "Escape", 27],
  esc: ["Escape", "Escape", 27],
  backspace: ["Backspace", "Backspace", 8],
  delete: ["Delete", "Delete", 46],
  insert: ["Insert", "Insert", 45],
  space: [" ", "Space", 32, " "],
  " ": [" ", "Space", 32, " "],
  up: ["ArrowUp", "ArrowUp", 38],
  arrowup: ["ArrowUp", "ArrowUp", 38],
  down: ["ArrowDown", "ArrowDown", 40],
  arrowdown: ["ArrowDown", "ArrowDown", 40],
  left: ["ArrowLeft", "ArrowLeft", 37],
  arrowleft: ["ArrowLeft", "ArrowLeft", 37],
  right: ["ArrowRight", "ArrowRight", 39],
  arrowright: ["ArrowRight", "ArrowRight", 39],
  home: ["Home", "Home", 36],
  end: ["End", "End", 35],
  pageup: ["PageUp", "PageUp", 33],
  page_up: ["PageUp", "PageUp", 33],
  prior: ["PageUp", "PageUp", 33],
  pagedown: ["PageDown", "PageDown", 34],
  page_down: ["PageDown", "PageDown", 34],
  next: ["PageDown", "PageDown", 34],
};
const EDITING_COMMANDS = { a: "selectAll", c: "copy", x: "cut", v: "paste", z: "undo", y: "redo" };

/**
 * Parses one key or an xdotool-style combination such as "Return", "ctrl+a",
 * "super+c" or "shift+Tab" into Input.dispatchKeyEvent parameters.
 */
export function parseKeyCombo(value, extraModifiers = [], platform = process.platform) {
  const raw = String(value ?? "");
  if (!raw) throw new Error("Provide a key, for example Enter, Tab, ArrowDown or ctrl+a.");
  const parts = raw === "+" ? ["+"] : raw.endsWith("++") ? [...raw.slice(0, -2).split("+"), "+"] : raw.split("+");
  const name = parts.pop();
  let modifiers = 0;
  for (const modifier of [...parts, ...extraModifiers]) {
    const bit = MODIFIER_BITS[String(modifier).toLowerCase()];
    if (!bit) throw new Error(`Unknown modifier: ${modifier}. Use ctrl, alt, shift, or super.`);
    modifiers |= bit;
  }
  const lower = name.toLowerCase();
  let key, code, keyCode, text;
  const named = NAMED_KEYS[lower] || NAMED_KEYS[name];
  const functionKey = /^f([1-9]|1[0-2])$/.exec(lower);
  const keypad = /^kp_(\d)$/.exec(lower);
  if (named) [key, code, keyCode, text] = named;
  else if (functionKey) [key, code, keyCode] = [name.toUpperCase(), name.toUpperCase(), 111 + Number(functionKey[1])];
  else if (keypad) [key, code, keyCode, text] = [keypad[1], `Numpad${keypad[1]}`, 96 + Number(keypad[1]), keypad[1]];
  else if ([...name].length === 1) {
    const upper = name.toUpperCase();
    key = modifiers & MODIFIER_BITS.shift && /[a-z]/.test(name) ? upper : name;
    if (/[a-z]/i.test(name)) [code, keyCode] = [`Key${upper}`, upper.charCodeAt(0)];
    else if (/\d/.test(name)) [code, keyCode] = [`Digit${name}`, name.charCodeAt(0)];
    else [code, keyCode] = ["", 0];
    text = key;
  } else throw new Error(`Unknown key: ${name}. Use a single character or a name such as Enter, Tab, Escape, ArrowDown or F5.`);
  const shortcut = modifiers & (MODIFIER_BITS.ctrl | MODIFIER_BITS.alt | MODIFIER_BITS.meta);
  const commandModifier = platform === "darwin" ? MODIFIER_BITS.meta : MODIFIER_BITS.ctrl;
  let command = modifiers & commandModifier ? EDITING_COMMANDS[lower] : undefined;
  if (command === "undo" && modifiers & MODIFIER_BITS.shift) command = "redo";
  return {
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    modifiers,
    ...(text && !shortcut ? { text } : {}),
    ...(command ? { commands: [command] } : {}),
  };
}

const LOG_LIMIT = 300;
/** Screenshots go to the model and into session files; JPEG is several times smaller than PNG and stays readable. */
export const SCREENSHOT_JPEG_QUALITY = 82;
/** Proof crops stay sharper than whole-page screenshots so prices and labels read cleanly. */
export const PROOF_JPEG_QUALITY = 86;
export const PROOF_MAX_WIDTH = 1600;
export const PROOF_MAX_SCALE = 2;
export const PROOF_DEFAULT_PADDING = 12;
/** A recorded proof clip stops on its own after this long, so a forgotten recording cannot grow without end. */
export const RECORD_MAX_MS = 30000;
/** Frames closer together than this are dropped while recording: about 30 frames a second. */
const RECORD_FRAME_GAP_MS = 32;
const RECORD_MAX_STEPS = 12;

/**
 * Page script that finds one piece of a page for a proof picture: the first visible
 * match for a CSS selector, or the smallest visible element holding text widened to
 * the card or row around it. Scrolls it into view when off screen and returns its
 * viewport-clamped box in CSS pixels.
 */
export function proofRectExpression({ selector = "", text = "", padding = PROOF_DEFAULT_PADDING } = {}) {
  const args = JSON.stringify({
    selector: String(selector || ""),
    text: String(text || ""),
    pad: Math.max(0, Math.min(Number.isFinite(Number(padding)) ? Number(padding) : PROOF_DEFAULT_PADDING, 64)),
  });
  return `(async ({ selector, text, pad }) => {
    const shown = (element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0;
    };
    const flat = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
    let element = null;
    if (selector) {
      let found = [];
      try { found = [...document.querySelectorAll(selector)]; } catch { return { error: "That is not a valid CSS selector." }; }
      element = found.find(shown) || null;
      if (!element) return { error: "No visible element matches that selector." };
    } else {
      const needle = flat(text);
      if (!needle) return { error: "Pass selector or text." };
      // The smallest visible element whose text holds the words, so a price finds its price box, not the page.
      let best = null;
      let bestArea = Infinity;
      const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
      for (let node = walker.currentNode; node; node = walker.nextNode()) {
        if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG"].includes(node.tagName.toUpperCase())) continue;
        if (!flat(node.textContent).includes(needle) || !shown(node)) continue;
        const box = node.getBoundingClientRect();
        const area = box.width * box.height;
        if (area < bestArea) { best = node; bestArea = area; }
      }
      if (!best) return { error: "That text is not visible on the page." };
      // Widen to the card or row around it, so the picture shows what the text belongs to.
      element = best;
      for (let parent = best.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const box = parent.getBoundingClientRect();
        if (box.width > 720 || box.height > 480) break;
        if (shown(parent)) element = parent;
      }
    }
    let box = element.getBoundingClientRect();
    if (box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth) {
      element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      box = element.getBoundingClientRect();
    }
    const left = Math.max(0, box.left - pad);
    const top = Math.max(0, box.top - pad);
    const right = Math.min(innerWidth, box.right + pad);
    const bottom = Math.min(innerHeight, box.bottom + pad);
    if (right - left < 4 || bottom - top < 4) return { error: "The element is not on screen." };
    const clipped = box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth;
    return {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
      scrollX,
      scrollY,
      dpr: devicePixelRatio || 1,
      url: location.href,
      title: document.title,
      clipped,
      match: flat(element.innerText || element.textContent).slice(0, 160),
    };
  })(${args})`;
}
// The pane's phone preview is 390 CSS pixels wide, or narrower when the pane is.
const MOBILE_MAX_WIDTH = 430;
const EXTENSION_URL = /^chrome-extension:/i;
// Accessibility roles of form fields a label names. Chromium reports date and time inputs as Date, InputTime and friends.
const LABELED_FIELD_ROLES = new Set(["textbox", "searchbox", "combobox", "listbox", "checkbox", "radio", "switch", "spinbutton", "slider", "Date", "DateTime", "Time", "InputTime", "InputDate", "InputDateTime", "InputMonth", "InputWeek"]);
const describeRemote = (value) =>
  value?.value !== undefined ? (typeof value.value === "string" ? value.value : JSON.stringify(value.value)) : value?.description || value?.type || "";

function valueOf(result) {
  if (result.exceptionDetails)
    throw new Error(
      result.exceptionDetails.exception?.description?.split("\n")[0] ||
        result.exceptionDetails.text ||
        "Page script failed.",
    );
  return result.result?.value;
}

/** CDP transport shared by Electron guests and explicitly shared Chrome tabs. */
export function createCdpTab({
  send: transportSend,
  focus = async () => {},
  activate = async () => {},
  close = async () => {},
  metadata = () => ({}),
  pointer: hostPointer = async () => {},
  // Returns a base64 PNG of the viewport at CSS pixel size. Hosts that can tell a hidden page
  // apart (Electron's capturePage fails fast) pass their own; CDP capture hangs on unpainted pages.
  capture = null,
  // Reloads the page. Electron hosts must pass their own: Page.reload on a <webview>
  // guest reloads the embedding window, which would reload all of Outpost.
  reload = null,
  // Switches the host's phone preview on or off. Only the chat's browser pane can draw one.
  mobile = null,
}) {
  let guard = null;
  let dialog = null;
  // The proof clip being recorded: page frames from the screencast, step markers and clicks.
  let recording = null;
  /** Clicks land as rings in the clip; the host still draws its own cursor. */
  const pointer = async (event) => {
    if (recording && !recording.stoppedAt && ["click", "double", "drag"].includes(event?.kind))
      recording.clicks.push({ at: Date.now(), x: Number(event.x) || 0, y: Number(event.y) || 0, kind: event.kind });
    return hostPointer(event);
  };
  let networkEnabled = false;
  let logSequence = 0;
  const logs = [];
  const requestUrls = new Map();
  const log = (entry) => {
    logs.push({ sequence: ++logSequence, at: new Date().toISOString(), ...entry, text: String(entry.text || "").slice(0, 1000) });
    if (logs.length > LOG_LIMIT) logs.shift();
  };
  const pendingRequests = new Set();
  const dialogWaiters = new Set();
  const send = async (method, ...args) => {
    guard?.();
    if (!method.startsWith("Input.")) return transportSend(method, ...args);
    if (dialog) return {};
    let waiter;
    const dialogOpened = new Promise((resolve) => {
      waiter = resolve;
      dialogWaiters.add(waiter);
    });
    try {
      return await Promise.race([transportSend(method, ...args), dialogOpened]);
    } finally {
      dialogWaiters.delete(waiter);
    }
  };
  let observation = null;
  const refs = createRefRegistry();
  let lastLines = null;
  const evaluate = async (expression) =>
    valueOf(
      await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, timeout: 5000 }),
    );
  const state = () => evaluate(PAGE_STATE);

  async function captureViewport({ width, height }) {
    if (capture) {
      try {
        return await capture({ width, height });
      } catch {
        // Never point the agent at tab.focus() here: focusing switches the user's view to this chat.
        throw new Error("This page is not visible in Outpost right now, so it cannot be captured. Read the page without a screenshot, or try the screenshot again in a moment. Do not focus the tab to capture it; that moves the user to this chat.");
      }
    }
    // A clip at scale 1 keeps screenshot pixels equal to the CSS pixels that coordinate input uses.
    return (await send("Page.captureScreenshot", { format: "jpeg", quality: SCREENSHOT_JPEG_QUALITY, captureBeyondViewport: false, clip: { x: 0, y: 0, width, height, scale: 1 } })).data;
  }

  async function captureRegion({ width, height, rect, scrollX = 0, scrollY = 0, dpr = 1, maxWidth = PROOF_MAX_WIDTH, quality = PROOF_JPEG_QUALITY, maxScale = PROOF_MAX_SCALE }) {
    if (capture) {
      try {
        const result = await capture({ width, height, rect, maxWidth, quality, maxScale });
        if (typeof result === "string") {
          const scale = Math.min(maxScale, maxWidth / Math.max(1, rect.width));
          return { data: result, width: Math.max(1, Math.round(rect.width * scale)), height: Math.max(1, Math.round(rect.height * scale)) };
        }
        return result;
      } catch {
        throw new Error("This page is not visible in Outpost right now, so it cannot be captured. Read the page without a screenshot, or try the screenshot again in a moment. Do not focus the tab to capture it; that moves the user to this chat.");
      }
    }
    const pixelRatio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
    const targetScale = Math.min(maxScale, maxWidth / Math.max(1, rect.width));
    const clipScale = targetScale / pixelRatio;
    const { data } = await send("Page.captureScreenshot", {
      format: "jpeg",
      quality,
      captureBeyondViewport: false,
      clip: { x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height, scale: clipScale },
    });
    return { data, width: Math.max(1, Math.round(rect.width * targetScale)), height: Math.max(1, Math.round(rect.height * targetScale)) };
  }

  async function captureProof({ selector = "", text = "", padding = PROOF_DEFAULT_PADDING } = {}) {
    await enableObservers();
    if (dialog) throw new Error(`A browser ${dialog.type} dialog is open (${dialog.message}). Handle it before capturing proof.`);
    const target = await evaluate(proofRectExpression({ selector, text, padding }));
    if (!target || typeof target !== "object") throw new Error("The page could not be inspected for proof.");
    if (target.error) throw new Error(target.error);
    const shot = await captureRegion({
      width: target.viewportWidth,
      height: target.viewportHeight,
      rect: { x: target.x, y: target.y, width: target.width, height: target.height },
      scrollX: target.scrollX,
      scrollY: target.scrollY,
      dpr: target.dpr,
    });
    if (!shot?.data) throw new Error("That part of the page could not be captured. Try other text or a selector.");
    const meta = metadata();
    return {
      mimeType: "image/jpeg",
      data: shot.data,
      width: shot.width,
      height: shot.height,
      url: target.url || meta.url || "",
      title: target.title || meta.title || "",
      match: String(target.match || ""),
      clipped: Boolean(target.clipped),
    };
  }

  /**
   * Starts recording this tab as a proof clip. With a selector or text, the clip is cropped
   * to that part of the page, found the same way capture_proof finds it.
   */
  async function startRecording({ selector = "", text = "", owner = "" } = {}) {
    if (recording && !recording.stoppedAt) throw new Error("This tab is already recording. Stop that recording first.");
    await enableObservers();
    if (dialog) throw new Error(`A browser ${dialog.type} dialog is open (${dialog.message}). Handle it before recording.`);
    let crop = null;
    if (selector || text) {
      const target = await evaluate(proofRectExpression({ selector, text }));
      if (!target || typeof target !== "object") throw new Error("The page could not be inspected for the recording.");
      if (target.error) throw new Error(target.error);
      crop = { x: target.x, y: target.y, width: target.width, height: target.height, match: String(target.match || "") };
    }
    const page = await evaluate("({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio || 1 })");
    const scale = Math.min(2, Number(page?.dpr) || 1);
    const startedAt = Date.now();
    recording = { owner, startedAt, stoppedAt: 0, frames: [], steps: [], clicks: [], crop, viewport: { width: page.width, height: page.height }, lastFrameAt: 0, timer: null };
    recording.timer = setTimeout(() => {
      if (!recording || recording.startedAt !== startedAt || recording.stoppedAt) return;
      recording.stoppedAt = Date.now();
      recording.truncated = true;
      void transportSend("Page.stopScreencast").catch(() => {});
    }, RECORD_MAX_MS);
    recording.timer.unref?.();
    try {
      await send("Page.startScreencast", {
        format: "jpeg",
        quality: 82,
        maxWidth: Math.round(page.width * scale),
        maxHeight: Math.round(page.height * scale),
        everyNthFrame: 1,
      });
    } catch (error) {
      clearTimeout(recording.timer);
      recording = null;
      throw error;
    }
    return { recording: true, startedAt: new Date(startedAt).toISOString(), maxSeconds: RECORD_MAX_MS / 1000, ...(crop ? { cropped_to: crop.match || selector } : {}) };
  }

  /** Marks the start of a step in the clip; its label names a chapter on the player's timeline. */
  function markRecordingStep(label) {
    if (!recording || recording.stoppedAt) throw new Error("This tab is not recording. Start a recording first.");
    const text = String(label || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!text) throw new Error("Name the step, for example \"Open the menu\".");
    if (recording.steps.length >= RECORD_MAX_STEPS) throw new Error(`A clip holds at most ${RECORD_MAX_STEPS} steps.`);
    const at = (Date.now() - recording.startedAt) / 1000;
    recording.steps.push({ at, label: text });
    return { step: recording.steps.length, at: Math.round(at * 10) / 10, label: text };
  }

  /** Stops recording and hands back what it holds: the frames, steps and clicks, timed from its start. */
  async function stopRecording() {
    const current = recording;
    if (!current) throw new Error("This tab is not recording.");
    recording = null;
    clearTimeout(current.timer);
    const stoppedAt = current.stoppedAt || Date.now();
    if (!current.stoppedAt) await transportSend("Page.stopScreencast").catch(() => {});
    if (!current.frames.length)
      throw new Error("Nothing was recorded: the page did not draw while recording. Keep the tab's pane open in Outpost and try again.");
    const seconds = (at) => Math.max(0, (at - current.startedAt) / 1000);
    const meta = metadata();
    return {
      duration: seconds(stoppedAt),
      truncated: Boolean(current.truncated),
      viewport: current.viewport,
      crop: current.crop,
      frames: current.frames.map((frame) => ({ at: seconds(frame.at), data: frame.data })),
      steps: current.steps,
      clicks: current.clicks.filter((click) => click.at <= stoppedAt).map((click) => ({ ...click, at: seconds(click.at) })),
      url: meta.url || "",
      title: meta.title || "",
    };
  }

  /** Drops a recording without saving it, for a run that ended or a closed tab. Only the owner's, when given. */
  function discardRecording(owner = "") {
    if (!recording || (owner && recording.owner && recording.owner !== owner)) return false;
    clearTimeout(recording.timer);
    if (!recording.stoppedAt) void transportSend("Page.stopScreencast").catch(() => {});
    recording = null;
    return true;
  }

  async function settle() {
    const deadline = Date.now() + 1500;
    let previous = null;
    let stableSince = Date.now();
    while (Date.now() < deadline && !dialog) {
      guard?.();
      try {
        const current = JSON.stringify(await state());
        if (current !== previous || pendingRequests.size) stableSince = Date.now();
        previous = current;
        if (Date.now() - stableSince >= 150) return;
      } catch (error) {
        if (!/context|navigat/i.test(error.message)) throw error;
        stableSince = Date.now();
      }
      await delay(50);
    }
  }

  async function enableObservers() {
    if (networkEnabled) return;
    // Outpost reads statuses and failures, never bodies. By default the page buffers response bodies for DevTools.
    await send("Network.enable", { maxTotalBufferSize: 0, maxResourceBufferSize: 0, maxPostDataSize: 0 });
    networkEnabled = true;
    // Runtime and Log answer only once a renderer exists, so a tab that has not
    // loaded yet would stall here. They replay earlier messages when enabled.
    void send("Runtime.enable").catch(() => {});
    void send("Log.enable").catch(() => {});
  }

  /**
   * diff compares against the last baseline read; baseline marks a read the
   * agent is shown, so later diffs describe changes since that read.
   */
  async function inspect({ screenshot = false, diff = false, baseline = false } = {}) {
    await enableObservers();
    if (dialog)
      return { ...metadata(), dialog, snapshot: `Browser ${dialog.type} dialog: ${dialog.message}` };
    const before = await state();
    if (refs.useDocument(before.documentId)) lastLines = null;
    const { nodes = [] } = await send("Accessibility.getFullAXTree");
    const { lines } = accessibilitySnapshot(nodes, { refFor: refs.refFor });
    const id = randomUUID();
    // Embedded documents are read-only context here. Their nodes do not become main-frame targets.
    const { frameTree } = await send("Page.getFrameTree");
    const frames = [...(frameTree?.childFrames || [])];
    for (let index = 0; index < frames.length && index < 20 && lines.length < 600; index++) {
      const frame = frames[index];
      // Extension frames, such as a password manager's autofill menu, stay out of agent reads.
      if (EXTENSION_URL.test(frame.frame?.url || "")) continue;
      frames.push(...(frame.childFrames || []));
      try {
        const child = await send("Accessibility.getFullAXTree", { frameId: frame.frame.id });
        lines.push("Embedded document " + JSON.stringify(frame.frame.url));
        const embedded = accessibilitySnapshot(child.nodes || [], {references:false,maxLines:Math.max(1,600-lines.length)});
        lines.push(...embedded.lines.map(line => "  " + line));
      } catch {
        lines.push("Embedded document unavailable to page text. Use a screenshot or open its observed URL.");
      }
    }
    const image = screenshot
      ? await captureViewport(before)
      : null;
    const after = await state();
    // Animated pages mutate constantly, so only a new document or URL makes a read unusable.
    if (before.documentId !== after.documentId || before.url !== after.url) {
      observation = null;
      throw new Error("The page changed during inspection. Inspect again before interacting.");
    }
    const changes = diff && lastLines ? snapshotDiff(lastLines, lines) : null;
    if (baseline) lastLines = lines;
    observation = { id, state: after, at: Date.now(), screenshot };
    return {
      ...metadata(),
      ...after,
      observationId: id,
      snapshotKind: changes ? "diff" : "full",
      snapshot: (changes ? changes.lines : lines).join("\n"),
      ...(image ? { imageDataUrl: `data:image/jpeg;base64,${image}` } : {}),
    };
  }

  async function requireObservation(id, { coordinates = false, grounded = false } = {}) {
    // Element references stay valid for their document, so indexed actions and
    // keyboard input to the focused element can follow earlier actions without
    // a new observation. Coordinates and explicit observation IDs stay strict.
    if (!id && grounded && !coordinates) {
      const current = await state();
      if (current.documentId !== refs.documentId) {
        refs.clear();
        lastLines = null;
        throw new Error("Element indexes are out of date for this page. Read the page again before using them.");
      }
      return current;
    }
    if (!observation || id !== observation.id)
      throw new Error("Stale observation. Inspect the tab and use its new observationId.");
    if (coordinates && !observation.screenshot)
      throw new Error("Inspect with screenshot=true before coordinate actions.");
    const current = await state();
    const prior = observation.state;
    // Semantic targets resolve live, so DOM mutations alone do not make an observation stale.
    if (
      current.documentId !== prior.documentId ||
      current.url !== prior.url ||
      (coordinates &&
        (Date.now() - observation.at > 30000 ||
          current.width !== prior.width ||
          current.height !== prior.height ||
          current.x !== prior.x ||
          current.y !== prior.y))
    ) {
      observation = null;
      throw new Error("The page changed. Inspect again before interacting.");
    }
    return current;
  }

  async function resolveTarget(target = {}) {
    // Like Playwright: exact matches ignore surrounding and repeated whitespace;
    // inexact matches are case-insensitive substrings.
    const normalize = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
    const match = (actual, expected) => expected && typeof expected === "object"
      ? new RegExp(expected.source, expected.flags).test(actual || "")
      : target.exact === false
        ? normalize(actual).toLowerCase().includes(normalize(expected).toLowerCase())
        : normalize(actual) === normalize(expected);
    if (target.ref) {
      const backendNodeId = refs.resolve(target.ref);
      if (!backendNodeId) throw new Error(`Unknown element reference ${target.ref}. Read the page again for current indexes.`);
      try {
        const { object } = await send("DOM.resolveNode", { backendNodeId });
        return object.objectId;
      } catch (error) {
        if (/No node|not found|Could not find/i.test(error.message))
          throw new Error(`Element ${target.ref} is no longer on the page. Read the page again for current indexes.`);
        throw error;
      }
    }
    if (!target.role && !target.label && !target.text && !target.selector)
      throw new Error("Provide an observed ref, a role and name, or a selector.");
    // Exact role/name uses Chromium's computed accessibility tree, including labels.
    if (target.role || target.label) {
      const { nodes = [] } = await send("Accessibility.getFullAXTree");
      let matches = nodes.filter(
        (n) =>
          !n.ignored &&
          n.backendDOMNodeId &&
          (target.label
            ? LABELED_FIELD_ROLES.has(n.role?.value) && match(n.name?.value, target.label)
            : n.role?.value === target.role && (target.name == null || match(n.name?.value, target.name))),
      );
      if (target.hasText != null) matches = matches.filter(n => match(n.name?.value, target.hasText));
      if (target.index != null) matches = matches.slice(target.index, target.index + 1);
      if (target.count) return matches.length;
      if (matches.length !== 1)
        throw new Error(`Locator matched ${matches.length} elements. Use a unique target.`);
      const { object } = await send("DOM.resolveNode", { backendNodeId: matches[0].backendDOMNodeId });
      return object.objectId;
    }
    const result = await send("Runtime.evaluate", {
      expression: `(() => { const text = ${JSON.stringify(target.text ?? null)};
        let nodes;
        if (text !== null) {
          const normalize = value => value.replace(/\\s+/g,' ').trim();
          const matches = [...document.querySelectorAll('body *')].filter(node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden' && (typeof text === 'object' ? new RegExp(text.source,text.flags).test(normalize(node.textContent || '')) : normalize(node.textContent || '') === normalize(text)));
          nodes = matches.filter(node => !matches.some(other => other !== node && node.contains(other)));
        } else nodes = document.querySelectorAll(${JSON.stringify(target.selector)});
        nodes = Array.from(nodes);
        const hasText = ${JSON.stringify(target.hasText ?? null)};
        if(hasText !== null) nodes = nodes.filter(n => typeof hasText === 'object' ? new RegExp(hasText.source,hasText.flags).test(n.textContent || '') : (n.textContent || '').includes(hasText));
        const index = ${JSON.stringify(target.index ?? null)};
        if(index !== null) nodes = nodes.slice(index,index+1);
        if(${Boolean(target.count)}) return nodes.length;
        if(nodes.length !== 1) throw new Error('Locator matched '+nodes.length+' elements'); return nodes[0]; })()`,
      returnByValue: false,
      timeout: 5000,
    });
    if (result.exceptionDetails) valueOf(result);
    if (target.count) return valueOf(result);
    if (!result.result?.objectId) throw new Error("Locator matched 0 elements.");
    return result.result.objectId;
  }

  async function onTarget(target, functionDeclaration, args = []) {
    const objectId = await resolveTarget(target);
    try {
      return valueOf(
        await send("Runtime.callFunctionOn", {
          objectId,
          functionDeclaration,
          arguments: args.map((value) => ({ value })),
          returnByValue: true,
        }),
      );
    } finally {
      await send("Runtime.releaseObject", { objectId }).catch(() => {});
    }
  }

  async function point(target) {
    return onTarget(
      target,
      `function() {
      if (!this.isConnected || this.disabled || this.getAttribute('aria-disabled') === 'true') throw new Error('Element is detached or disabled');
      this.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
      const r = this.getBoundingClientRect();
      if(!r.width || !r.height || getComputedStyle(this).visibility === 'hidden') throw new Error('Element is not visible');
      // A wrapped inline link has one box per line; the middle of its bounding box
      // can fall between lines. Try the middle of each line box, then inset points.
      const boxes=[...this.getClientRects()].filter(box => box.width && box.height);
      // Points come only from the part of each box inside the viewport. A point clamped in from
      // off-screen would hit whatever sits at the edge and blame it for covering the element.
      const points=[];
      for(const box of boxes.length ? boxes : [r]) {
        const left=Math.max(0,box.left), right=Math.min(innerWidth,box.right), top=Math.max(0,box.top), bottom=Math.min(innerHeight,box.bottom);
        if(right<=left || bottom<=top) continue;
        for(const [fx,fy] of [[.5,.5],[.25,.5],[.75,.5],[.5,.3],[.5,.7]]) points.push([Math.min(innerWidth-1,left+(right-left)*fx), Math.min(innerHeight-1,top+(bottom-top)*fy)]);
      }
      // Scrolling could not bring it into view, as with WordPress row actions parked at left:-9999em until hover.
      if(!points.length) throw new Error('Element is off-screen, probably shown only on hover or focus. Hover the row or menu that reveals it, then act on it again.');
      let blocker=null;
      for(const [x,y] of points) {
        const hit=this.getRootNode().elementFromPoint(x,y);
        if(hit === this || this.contains(hit)) return {x,y};
        blocker ||= hit;
      }
      const name=blocker ? blocker.tagName.toLowerCase()+(blocker.id ? '#'+blocker.id : '')+(typeof blocker.className === 'string' && blocker.className.trim() ? '.'+blocker.className.trim().split(/\\s+/).slice(0,2).join('.') : '')+((blocker.innerText || '').trim() ? ' "'+blocker.innerText.trim().slice(0,40)+'"' : '') : 'another element';
      throw new Error('Element is covered by '+name+'. Close or scroll past it, or target the covering control.');
    }`,
    );
  }

  async function clickAt({ x, y }, clickCount = 1) {
    if (!Number.isFinite(x) || !Number.isFinite(y))
      throw new Error("Click coordinates must be finite numbers.");
    const viewport = await state();
    if (x < 0 || y < 0 || x >= viewport.width || y >= viewport.height)
      throw new Error("Coordinates are outside the viewport. Inspect again.");
    await pointer({ x, y, kind: clickCount > 1 ? "double" : "click" });
    guard?.();
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount });
  }

  async function focusTarget(target) {
    await point(target);
    await onTarget(target, "function() { this.focus(); if(this.getRootNode().activeElement !== this && !this.contains(this.getRootNode().activeElement)) throw new Error('Target cannot receive keyboard focus'); }");
  }

  async function act(action) {
    const kind = action.kind;
    if (["click", "fill", "type", "hover", "select", "check", "press", "scroll", "drag", "upload", "selectText"].includes(kind)) {
      await requireObservation(action.observationId, {
        coordinates: kind === "drag" || (kind === "scroll" && !action.target) || action.x != null,
        grounded: Boolean(action.target?.ref) || (["type", "press"].includes(kind) && !action.target),
      });
    }
    await activate();
    switch (kind) {
      case "navigate":
        await send("Page.navigate", { url: browserUrl(action.url) });
        break;
      case "reload":
        if (reload) {
          guard?.();
          await reload();
        } else await send("Page.reload");
        break;
      case "back":
      case "forward": {
        const history = await send("Page.getNavigationHistory");
        const entry = history.entries[history.currentIndex + (kind === "back" ? -1 : 1)];
        if (entry) await send("Page.navigateToHistoryEntry", { entryId: entry.id });
        break;
      }
      case "click":
        await clickAt(action.x != null ? action : await point(action.target), action.double ? 2 : 1);
        break;
      case "hover": {
        const coordinates = action.x != null ? action : await point(action.target);
        await pointer({ x: coordinates.x, y: coordinates.y, kind: "hover" });
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: coordinates.x, y: coordinates.y });
        break;
      }
      case "type":
        if (action.target) await focusTarget(action.target);
        await send("Input.insertText", { text: String(action.text ?? "") });
        break;
      case "selectText":
        await focusTarget(action.target);
        await onTarget(action.target, `function(text, prefix, suffix, mode) {
          const needle = prefix + text + suffix;
          const place = (value) => {
            const start = value.indexOf(needle);
            if (start < 0 || value.indexOf(needle, start + 1) >= 0) throw new Error(start < 0 ? 'Text not found in the field' : 'Text appears more than once. Add a prefix or suffix.');
            const from = start + prefix.length, to = from + text.length;
            return mode === 'before' ? [from, from] : mode === 'after' ? [to, to] : [from, to];
          };
          if (this.tagName === 'INPUT' || this.tagName === 'TEXTAREA') { const [from, to] = place(this.value); this.setSelectionRange(from, to); return; }
          if (!this.isContentEditable) throw new Error('Element is not editable text');
          const walker = document.createTreeWalker(this, NodeFilter.SHOW_TEXT);
          const nodes = []; let content = '';
          while (walker.nextNode()) { nodes.push([walker.currentNode, content.length]); content += walker.currentNode.data; }
          const [from, to] = place(content);
          const locate = (offset) => { for (let i = nodes.length - 1; i >= 0; i--) if (nodes[i][1] <= offset) return [nodes[i][0], offset - nodes[i][1]]; return [this, 0]; };
          const range = document.createRange(); range.setStart(...locate(from)); range.setEnd(...locate(to));
          const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
        }`, [String(action.text ?? ""), String(action.prefix ?? ""), String(action.suffix ?? ""), action.selectionType || "select"]);
        break;
      case "wait": {
        const deadline = Date.now() + 5000;
        while (true) {
          let visible = false;
          let missing = false;
          try {
            visible = await onTarget(action.target, "function() { return this.isConnected && this.getClientRects().length > 0 && getComputedStyle(this).visibility !== 'hidden'; }");
          } catch (error) {
            if (!/matched 0 elements/.test(error.message)) throw error;
            missing = true;
          }
          if (action.state === "hidden" ? !visible : visible) break;
          if (Date.now() >= deadline)
            throw new Error(missing && action.state !== "hidden"
              ? "No element matched this locator within 5 seconds. Read the page and use an element index or the exact role and name it shows."
              : "Timed out waiting for target to be " + (action.state || "visible"));
          await delay(100);
        }
        break;
      }
      case "check": {
        const current = await onTarget(action.target, "function() { if(this.matches('input[type=checkbox],input[type=radio]')) return this.checked; if(this.getAttribute('role') === 'checkbox') return this.getAttribute('aria-checked') === 'true'; throw new Error('Target is not a checkbox or radio'); }");
        if (current !== Boolean(action.checked)) await clickAt(await point(action.target));
        break;
      }
      case "fill": {
        await point(action.target);
        const assigned = await onTarget(action.target, `function(value) {
          if(this.readOnly) throw new Error('Field is read-only');
          if(this.tagName !== 'INPUT' || !['date','datetime-local','month','time','week','number'].includes(this.type)) return false;
          const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
          setter.call(this,value);
          if(this.value !== value) throw new Error('Invalid value for '+this.type+' input');
          this.dispatchEvent(new Event('input',{bubbles:true}));
          this.dispatchEvent(new Event('change',{bubbles:true}));
          return true;
        }`, [String(action.text ?? "")]);
        if (assigned) break;
        await clickAt(await point(action.target));
        await onTarget(
          action.target,
          `function() {
          if(this.isContentEditable) { this.focus(); const r=document.createRange();r.selectNodeContents(this);const s=getSelection();s.removeAllRanges();s.addRange(r); }
          else if(this.tagName === 'INPUT' || this.tagName === 'TEXTAREA') { this.focus(); this.select(); }
          else throw new Error('Element is not a text field');
        }`,
        );
        await send("Input.insertText", { text: String(action.text ?? "") });
        if (!action.text) {
          await send("Input.dispatchKeyEvent", {
            type: "keyDown",
            key: "Backspace",
            windowsVirtualKeyCode: 8,
          });
          await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", windowsVirtualKeyCode: 8 });
        }
        break;
      }
      case "select":
        await onTarget(
          action.target,
          `function(value) { if(this.tagName !== 'SELECT' || this.disabled) throw new Error('Not an enabled select'); const options=Array.from(this.options);const matches=options.filter(o=>o.value===value);const choices=matches.length?matches:options.filter(o=>o.label===value);if(choices.length!==1 || choices[0].disabled) throw new Error('Option must match one enabled value or label');this.value=choices[0].value;this.dispatchEvent(new Event('input',{bubbles:true}));this.dispatchEvent(new Event('change',{bubbles:true})); }`,
          [String(action.value)],
        );
        break;
      case "press": {
        if (action.target) await focusTarget(action.target);
        const { text, commands, ...key } = parseKeyCombo(action.key, action.modifiers || []);
        await send("Input.dispatchKeyEvent", {
          type: text ? "keyDown" : "rawKeyDown",
          ...key,
          ...(text ? { text, unmodifiedText: text } : {}),
          ...(commands ? { commands } : {}),
        });
        await send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
        break;
      }
      case "scroll": {
        const current = await state();
        const origin = action.target ? await point(action.target) : { x: action.x ?? current.width / 2, y: action.y ?? current.height / 2 };
        await pointer({ ...origin, kind: "scroll" });
        await send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x: origin.x,
          y: origin.y,
          deltaX: action.deltaX || 0,
          deltaY: action.deltaY || 0,
        });
        break;
      }
      case "drag": {
        const { x, y, toX, toY } = action;
        if (![x, y, toX, toY].every(Number.isFinite))
          throw new Error("Drag coordinates must be finite numbers.");
        await pointer({ x, y, kind: "hover" });
        await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
        try {
          for (let step = 1; step <= 8; step++)
            await send("Input.dispatchMouseEvent", {
              type: "mouseMoved",
              x: x + ((toX - x) * step) / 8,
              y: y + ((toY - y) * step) / 8,
              button: "left",
              buttons: 1,
            });
          await pointer({ x: toX, y: toY, kind: "drag" });
        } finally {
          await send("Input.dispatchMouseEvent", {
            type: "mouseReleased",
            x: toX,
            y: toY,
            button: "left",
            clickCount: 1,
          }).catch(() => {});
        }
        break;
      }
      case "upload": {
        const objectId = await resolveTarget(action.target);
        try {
          await send("DOM.setFileInputFiles", { objectId, files: action.files });
        } finally {
          await send("Runtime.releaseObject", { objectId }).catch(() => {});
        }
        break;
      }
      case "dialog":
        await send("Page.handleJavaScriptDialog", {
          accept: Boolean(action.accept),
          promptText: action.text || "",
        });
        break;
      default:
        throw new Error(`Unknown browser action: ${kind}`);
    }
    observation = null;
    if (["click", "press", "navigate", "reload", "back", "forward", "dialog"].includes(kind))
      await settle();
  }

  return {
    inspect,
    async canAutoClose() {
      if (dialog) return false;
      const safe = valueOf(await send("Runtime.evaluate", {
        expression: CAN_AUTO_CLOSE, includeCommandLineAPI: true, returnByValue: true, timeout: 1000,
      }));
      return safe === true && !dialog;
    },
    /** Starts console and network capture; call before loading a page to catch load-time errors. */
    startObserving: enableObservers,
    /** Console messages, uncaught exceptions and failed requests after a cursor. */
    async logs({ afterSequence = 0, limit = 100, levels = null } = {}) {
      await enableObservers();
      const wanted = Array.isArray(levels) && levels.length ? new Set(levels) : null;
      const matching = logs.filter((entry) => entry.sequence > afterSequence && (!wanted || wanted.has(entry.level)));
      const bounded = Math.max(1, Math.min(300, Number(limit) || 100));
      const entries = matching.slice(0, bounded);
      return {
        entries,
        cursor: entries.at(-1)?.sequence ?? Math.max(afterSequence, logSequence),
        hasMore: matching.length > entries.length,
        truncated: afterSequence > 0 && logs.length > 0 && logs[0].sequence > afterSequence + 1,
      };
    },
    async query(target, property) {
      if (property === "count") return resolveTarget({ ...target, count: true });
      const readers = {
        innerText: "function() { return this.innerText; }",
        // Password fields report only whether they are filled, like the accessibility snapshot.
        value: "function() { return this.type === 'password' ? (this.value ? '[password hidden]' : '') : this.value; }",
        checked: "function() { return this.checked ?? (this.getAttribute('aria-checked') === 'true'); }",
        visible: "function() { return this.isConnected && this.getClientRects().length > 0 && getComputedStyle(this).visibility !== 'hidden'; }",
      };
      if (!readers[property]) throw new Error("Unsupported locator read.");
      return onTarget(target, readers[property]);
    },
    act,
    /**
     * Turns the phone preview on or off and waits until the page reports it:
     * an iPhone user agent and a phone-width viewport, or neither.
     */
    async setMobile(on) {
      if (!mobile) throw new Error("Mobile view is available only for pages in the chat's browser pane.");
      await mobile(on);
      observation = null;
      const deadline = Date.now() + 10000;
      for (;;) {
        guard?.();
        try {
          const page = await evaluate("({ width: innerWidth, phone: /iPhone/.test(navigator.userAgent) })");
          if (page.phone === on && (!on || page.width <= MOBILE_MAX_WIDTH)) break;
        } catch (error) {
          if (!/context|navigat/i.test(error.message)) throw error;
        }
        if (Date.now() > deadline)
          throw new Error(`The page did not switch ${on ? "to" : "out of"} mobile view. Make sure its browser pane is visible, then try again.`);
        await delay(100);
      }
      await settle();
    },
    captureProof,
    startRecording,
    markRecordingStep,
    stopRecording,
    discardRecording,
    evaluate,
    focus,
    activate,
    close,
    metadata,
    setGuard(next) {
      guard = next;
    },
    handleEvent(method, params) {
      if (method === "Page.screencastFrame") {
        // Every frame is acknowledged or the page stops sending them.
        void transportSend("Page.screencastFrameAck", { sessionId: params.sessionId }).catch(() => {});
        if (!recording || recording.stoppedAt) return;
        const at = Date.now();
        if (recording.frames.length && at - recording.lastFrameAt < RECORD_FRAME_GAP_MS) return;
        recording.lastFrameAt = at;
        recording.frames.push({ at, data: params.data });
        return;
      }
      // Requests from the previous document may never report back, and settle() waits on all of them.
      if (method === "Page.frameNavigated" && !params.frame?.parentId) pendingRequests.clear();
      if (method === "Network.requestWillBeSent") {
        if (["Document", "Fetch", "XHR"].includes(params.type)) pendingRequests.add(params.requestId);
        requestUrls.set(params.requestId, params.request?.url || "");
        if (requestUrls.size > 500) requestUrls.delete(requestUrls.keys().next().value);
      }
      if (method === "Network.responseReceived" && params.response?.status >= 400)
        log({ level: "network", text: `${params.response.status} ${params.response.statusText || ""} ${params.response.url}`.replace(/\s+/g, " "), url: params.response.url });
      if (method === "Network.loadingFailed" && !params.canceled)
        log({ level: "network", text: `${params.errorText} ${requestUrls.get(params.requestId) || ""}`.trim(), url: requestUrls.get(params.requestId) || "" });
      if (["Network.loadingFinished", "Network.loadingFailed"].includes(method)) {
        pendingRequests.delete(params.requestId);
        requestUrls.delete(params.requestId);
      }
      if (method === "Runtime.consoleAPICalled") {
        const frame = params.stackTrace?.callFrames?.[0];
        // Extension content scripts log from their own chrome-extension:// files; keep that out of agent reads.
        if (params.stackTrace?.callFrames?.some((call) => EXTENSION_URL.test(call.url || ""))) return;
        log({ level: params.type === "warning" ? "warn" : params.type, text: (params.args || []).map(describeRemote).join(" "), url: frame ? `${frame.url}:${frame.lineNumber + 1}` : "" });
      }
      if (method === "Runtime.exceptionThrown") {
        const details = params.exceptionDetails || {};
        if (EXTENSION_URL.test(details.url || "") || details.stackTrace?.callFrames?.some((call) => EXTENSION_URL.test(call.url || ""))) return;
        log({ level: "error", text: details.exception?.description || details.text || "Uncaught exception", url: details.url ? `${details.url}:${(details.lineNumber ?? 0) + 1}` : "" });
      }
      if (method === "Log.entryAdded" && ["error", "warning"].includes(params.entry?.level) && !["network", "javascript", "console-api"].includes(params.entry.source))
        log({ level: params.entry.level === "warning" ? "warn" : "error", text: params.entry.text, url: params.entry.url || "" });
      if (method === "Page.javascriptDialogOpening") {
        dialog = { type: params.type, message: params.message, defaultPrompt: params.defaultPrompt };
        for (const waiter of dialogWaiters) waiter({});
      }
      if (method === "Page.javascriptDialogClosed") dialog = null;
    },
    /**
     * Drops the current observation. Element references survive because they
     * are checked against the page's document ID, and iframes or in-page URL
     * changes fire navigation events without replacing the document.
     */
    invalidate() {
      observation = null;
    },
    /** The debugger reattaches on the next command, which needs observers enabled again. */
    detached() {
      observation = null;
      networkEnabled = false;
      pendingRequests.clear();
      requestUrls.clear();
    },
  };
}

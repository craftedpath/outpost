/** `before-input-event` key names that `sendInputEvent` calls something else. */
const SEND_NAMES = { ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down", " ": "Space" };
/** Shortcuts that act on the focused field. `sendInputEvent` does not run them, so each one calls its method. */
const EDIT_METHODS = { a: "selectAll", c: "copy", x: "cut", v: "paste", z: "undo" };

function modifiersOf(input) {
  return ["shift", "control", "alt", "meta"].filter((name) => input[name]);
}

function editMethod(input, platform) {
  if (platform === "darwin" ? !input.meta || input.control : !input.control || input.meta) return "";
  const key = String(input.key).toLowerCase();
  if (key === "z" && input.shift) return "redo";
  return input.alt || input.shift ? "" : EDIT_METHODS[key] || "";
}

/** Types held keys into a page, in the order they were pressed. */
export function replayKeys(contents, inputs, platform = process.platform) {
  for (const input of inputs) {
    if (contents.isDestroyed()) return;
    const method = editMethod(input, platform);
    if (method) {
      if (input.type === "keyDown") contents[method]();
      continue;
    }
    const modifiers = modifiersOf(input);
    const keyCode = SEND_NAMES[input.key] || input.key;
    contents.sendInputEvent({ type: input.type, keyCode, modifiers });
    if (input.type !== "keyDown") continue;
    if (input.key === "Enter") contents.sendInputEvent({ type: "char", keyCode: "\r", modifiers });
    else if ([...input.key].length === 1) contents.sendInputEvent({ type: "char", keyCode: input.key, modifiers });
  }
}

/**
 * Holds the person's keys while an agent's tab borrows keyboard focus. Chromium
 * sends every key to the one focused page of a window, so without this a
 * letter typed in that moment lands in the agent's tab and is lost. The agent's
 * own keys go through DevTools, which skips `before-input-event`, so they are
 * never held.
 *
 * @param {string} [platform]
 */
export function createHeldKeys(platform = process.platform) {
  const watching = new Map();
  const held = [];

  function onKey(event, input) {
    // An earlier listener may have used the key already, such as a pane shortcut.
    if (event.defaultPrevented || (input.type !== "keyDown" && input.type !== "keyUp")) return;
    // Outpost's own shortcuts, such as Cmd+K, still work: only keys meant for a field are held.
    if ((input.meta || input.control) && !editMethod(input, platform)) return;
    event.preventDefault();
    held.push({ type: input.type, key: input.key, shift: input.shift, control: input.control, alt: input.alt, meta: input.meta });
  }

  return {
    watch(contents) {
      if (!contents || contents.isDestroyed() || watching.has(contents.id)) return;
      watching.set(contents.id, contents);
      contents.on("before-input-event", onKey);
    },
    /** Stops holding and types what was held into `target`. */
    release(target) {
      for (const contents of watching.values()) if (!contents.isDestroyed()) contents.removeListener("before-input-event", onKey);
      watching.clear();
      if (target) replayKeys(target, held.splice(0), platform);
      held.length = 0;
    },
  };
}

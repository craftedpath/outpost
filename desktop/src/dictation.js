import { useSyncExternalStore } from "react";
import { createWaveSignal, resetWaveSignal, waveLevel } from "./voiceWave.js";

const READY_NOTICE_MS = 6000;
const ERROR_NOTICE_MS = 6000;
const IDLE = { id: "", phase: "idle", committed: "", partial: "" };

const TEXT_INPUTS = new Set(["", "text", "search", "email", "url", "tel", "password", "number"]);

/** Whether an element takes typed text. A browser pane tab counts, since its page may have the cursor. */
export function takesText(element) {
  if (!element) return false;
  const tag = String(element.tagName || "").toLowerCase();
  if (tag === "webview") return true;
  if (tag === "textarea") return !element.disabled && !element.readOnly;
  if (tag === "input") return !element.disabled && !element.readOnly && TEXT_INPUTS.has(element.type || "");
  return Boolean(element.isContentEditable);
}

/** The message box takes the words unless some other field has the cursor. */
export function dictationTarget(active, composer) {
  if (composer && (composer.contains(active) || !takesText(active))) return "composer";
  return takesText(active) ? "field" : "none";
}

/**
 * Dictation as Outpost's window sees it. It lives outside React so new words
 * redraw only the message box, and so main gets an answer about where words go
 * even when no chat is open.
 */
export function createDictation(api, { active = () => document.activeElement, wait = setTimeout, stopWaiting = clearTimeout } = {}) {
  const signal = createWaveSignal();
  const listeners = new Set();
  let composer = null;
  let asked = false;
  let noticeTimer = null;
  let state = { ...IDLE, notice: null, status: null };

  function set(patch) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }
  function notice(kind, message = "", duration = 0) {
    stopWaiting(noticeTimer);
    set({ notice: kind ? { kind, message } : null });
    if (duration) noticeTimer = wait(() => set({ notice: null }), duration);
  }
  function receive(status) {
    if (asked && !status.download) {
      asked = false;
      if (status.ready) notice("ready", "", READY_NOTICE_MS);
      else notice("error", status.error, ERROR_NOTICE_MS);
    }
    set({ status });
  }

  api?.onDictationStatus?.(receive);
  api?.onDictationLevel?.((db) => { signal.target = waveLevel(db); });
  api?.onDictationEvent?.((event) => {
    if (event.type === "start") {
      const target = dictationTarget(active(), composer?.element());
      if (target === "composer") {
        resetWaveSignal(signal);
        notice(null);
        set({ ...IDLE, id: event.id, phase: "listening" });
      }
      void api.claimDictation({ id: event.id, target });
    } else if (event.type === "words") {
      if (event.id !== state.id) return;
      signal.finishing = event.phase === "finishing";
      set({ phase: event.phase, committed: event.committed, partial: event.partial });
    } else if (event.type === "text") {
      if (event.id !== state.id) return;
      composer?.insert(event.text);
      set(IDLE);
    } else if (event.type === "end") {
      if (event.id === state.id) set(IDLE);
    } else if (event.type === "error") {
      set(IDLE);
      notice("error", event.message, ERROR_NOTICE_MS);
    }
  });
  void api?.dictationState?.().then(receive, () => {});

  return {
    signal,
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** The open chat's message box: `element()` is its form and `insert(text)` types at its cursor. */
    setComposer(next) {
      composer = next;
      return () => { if (composer === next) composer = null; };
    },
    async toggle() {
      if (state.phase === "listening") return api.finishDictation();
      if (state.phase === "finishing" || state.status?.download) return undefined;
      const blocked = await api.listenForDictation();
      if (blocked === "download") { asked = true; notice("download"); }
      else if (blocked === "microphone") notice("microphone");
      else if (blocked === "error") notice("error", state.status?.error || "Dictation did not start. Try again.", ERROR_NOTICE_MS);
      return undefined;
    },
    finish: () => api.finishDictation(),
    cancel: () => api.cancelDictation(),
    dismiss: () => notice(null),
  };
}

const bridge = typeof window !== "undefined" && window.outpost?.dictationState ? window.outpost : null;
export const dictation = createDictation(bridge);

export function useDictation(source = dictation) {
  return useSyncExternalStore(source.subscribe, source.get);
}

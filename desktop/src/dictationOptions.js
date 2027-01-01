import { dictationLanguage } from "./dictationLanguages.js";

/** Keys that can be held alone without typing anything. Right Command is left to other dictation apps by default. */
export const DICTATION_KEYS = [
  { value: "right-option", label: "Right Option" },
  { value: "right-command", label: "Right Command" },
  { value: "right-control", label: "Right Control" },
  { value: "fn", label: "Globe (fn)" },
];

/** Each is a start and a lower stop: `<value>-start.wav` and `<value>-stop.wav` in `native/dictation/sounds`. */
export const DICTATION_SOUNDS = [
  { value: "pulse", label: "Pulse" },
  { value: "wood", label: "Wood" },
  { value: "glass", label: "Glass" },
  { value: "tap", label: "Tap" },
  { value: "bowl", label: "Bowl" },
  { value: "keys", label: "Keys" },
];

export const DICTATION_VOLUMES = [
  { value: 0.25, label: "Quiet" },
  { value: 0.5, label: "Medium" },
  { value: 1, label: "Loud" },
];

const oneOf = (options, value) => (options.find((item) => item.value === value) || options[0]).value;

export function dictationKeyLabel(key) {
  return (DICTATION_KEYS.find((item) => item.value === key) || DICTATION_KEYS[0]).label;
}

export function normalizeDictationSettings(saved = {}) {
  return {
    enabled: saved?.enabled !== false,
    key: oneOf(DICTATION_KEYS, saved?.key),
    language: dictationLanguage(saved?.language).code,
    microphone: typeof saved?.microphone === "string" ? saved.microphone : "",
    words: Array.isArray(saved?.words) ? saved.words.filter((word) => typeof word === "string" && word.trim()).slice(0, 60) : [],
    sounds: saved?.sounds !== false,
    sound: oneOf(DICTATION_SOUNDS, saved?.sound),
    volume: oneOf(DICTATION_VOLUMES, saved?.volume),
    mute: saved?.mute !== false,
  };
}

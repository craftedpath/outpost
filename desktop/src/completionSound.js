export const COMPLETION_SOUND_OPTIONS = [
  { value: "Glass", label: "Glass" },
  { value: "Ping", label: "Ping" },
  { value: "Pop", label: "Pop" },
  { value: "Purr", label: "Purr" },
  { value: "Tink", label: "Tink" },
];

const COMPLETION_SOUND_NAMES = new Set(COMPLETION_SOUND_OPTIONS.map((option) => option.value));

export function normalizeCompletionSound(value) {
  const sound = String(value || "").trim();
  return COMPLETION_SOUND_NAMES.has(sound) ? sound : "Glass";
}

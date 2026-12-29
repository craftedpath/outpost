// Ephemeral UI state only: bounded and never persisted with conversation content.
const readingStates = new Map();
const MAX_READING_STATES = 300;

export function readChatReadingState(key) {
  return readingStates.get(key);
}

export function rememberChatReadingState(key, state) {
  if (!key) return;
  readingStates.delete(key);
  readingStates.set(key, state);
  while (readingStates.size > MAX_READING_STATES) readingStates.delete(readingStates.keys().next().value);
}

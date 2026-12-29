import { NEW_THREAD_ID, parseRemoteThreadKey } from "./protocol";
import type { Catalog, Place, RunPlace, Thread } from "./types";

/** The desktop composer's run locations (desktop/src/ComposerRunOnPicker.jsx). */
export const RUN_PLACES = [
  { cloud: false, label: "Local", detail: "Uses your folder, apps and local servers" },
  { cloud: true, label: "Cloud", detail: "Keeps working on Linux while your Mac sleeps" },
] as const;

/**
 * Where a chat runs, or null when there is nothing to pick: the Agent, a Mac
 * without cloud set up, or one that predates the phone's picker.
 */
export function resolveRunPlace(state: { places: Place[] | null; catalog: Catalog | null }, thread: Thread | null, key: string): RunPlace | null {
  const target = parseRemoteThreadKey(key);
  if (!target) return null;
  const place = state.places?.find((candidate) => candidate.id === target.placeId);
  const runPlace = target.threadId !== NEW_THREAD_ID ? thread?.runPlace
    : place?.newChatsInCloud === undefined ? null : { cloud: place.newChatsInCloud, canChange: true };
  return runPlace && (runPlace.cloud || state.catalog?.cloudThreads) ? runPlace : null;
}

/** What the sheet says under the choices: what a change does, or why there is none. */
export function runPlaceNote(runPlace: RunPlace, { isNew, placeName, running }: { isNew: boolean; placeName: string; running: boolean }) {
  if (isNew) return `Applies to new chats in ${placeName}, here and on your Mac.`;
  if (running) return "You can move this chat when the current turn finishes.";
  if (!runPlace.canChange) return "This chat started in your folder, so it stays Local. Start a new chat to use Cloud.";
  return runPlace.cloud ? "Moving to Local copies the chat's files to your Mac, then deletes its cloud machine." : "Your next message starts a cloud machine for this chat.";
}

/** The question before a cloud machine that holds files Git ignores is deleted. */
export function discardQuestion({ files, count, problem }: { files: string[]; count: number; problem: string }) {
  if (problem) return { title: "Move without checking for ignored files?", body: `Moving deletes this chat's cloud machine, and any files there that Git ignores. Outpost could not check for them: ${problem}` };
  const more = count > files.length ? `\n${count - files.length} more` : "";
  return {
    title: count === 1 ? "Move without this file?" : `Move without these ${count} files?`,
    body: `Git ignores ${count === 1 ? "it, so it is" : "them, so they are"} deleted with the cloud machine. To keep ${count === 1 ? "it" : "any"}, cancel and ask the agent to commit ${count === 1 ? "it" : "them"}.\n\n${files.join("\n")}${more}`,
  };
}

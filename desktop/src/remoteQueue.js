import { canEditQueuedMessageText } from "./composerEntities.js";
import { LIVE_THREAD_ID } from "./chatArchive.js";
import { clearVisibleQueue, editInQueue, isQueueLocked, moveToQueueFront, removeFromQueue, visibleQueue } from "./messageQueue.js";
import { projectParkedThread } from "./runThreads.js";

export const REMOTE_QUEUE_LOCKED = "Answer Outpost's question in this chat first.";
const MAX_MESSAGE = 50_000;

/**
 * The phone's queue commands, with the same outcomes as the desktop's queue
 * card. A parked thread keeps its queue while parked, so edits land where the
 * queue lives; only sending a message into a new run brings the thread back.
 *
 * @param {{ type: string, key: string, messageId?: string, text?: string, release?: boolean }} command
 * @param {{
 *   locate: (key: string) => { place: object, threadId: string, parked: object | null, liveKey: string },
 *   liveThread: (placeId: string) => object,
 *   updateThread: (placeId: string, change: (bot: object) => object) => void,
 *   openParked: (placeId: string, parkedId: string) => Promise<void>,
 *   steer: (conversation: object, message: object) => Promise<void>,
 *   startRun: (conversation: object, message: object) => void,
 *   holds: { hold: (id: string) => void, release: (id: string) => void },
 * }} app
 */
export async function runRemoteQueueCommand(command, app) {
  const { key, messageId, text } = command;
  const location = app.locate(key);
  const { place, threadId, parked, liveKey } = location;
  const thread = parked || (threadId === LIVE_THREAD_ID ? app.liveThread(place.id) : null);
  if (!thread) throw new Error("That chat has nothing queued.");

  const update = (change) => app.updateThread(place.id, (bot) => parked
    ? { ...bot, previousChats: (bot.previousChats || []).map((item) => item.id === parked.id ? change(item) : item) }
    : change(bot));
  const queued = () => {
    const message = visibleQueue(thread).find((item) => item.id === messageId);
    if (!message) throw new Error("That message already left the queue.");
    return message;
  };

  switch (command.type) {
    case "queue.hold": {
      if (command.release) {
        app.holds.release(messageId);
        return { key };
      }
      const message = queued();
      app.holds.hold(messageId);
      return { key, text: message.text || "" };
    }
    case "queue.edit": {
      const message = queued();
      if (String(text || "").length > MAX_MESSAGE) throw new Error("That message is too long.");
      if (String(text || "").trim() && !canEditQueuedMessageText(message)) throw new Error("This message can only be changed on your Mac.");
      update((current) => editInQueue(current, messageId, text));
      app.holds.release(messageId);
      return { key };
    }
    case "queue.remove":
      update((current) => removeFromQueue(current, messageId));
      app.holds.release(messageId);
      return { key };
    case "queue.clear":
      update(clearVisibleQueue);
      return { key };
    case "queue.front":
      update((current) => moveToQueueFront(current, messageId));
      return { key };
    case "queue.send": {
      const message = queued();
      if (isQueueLocked(thread)) throw new Error(REMOTE_QUEUE_LOCKED);
      app.holds.release(messageId);
      if (thread.status === "working" && thread.runId) {
        update((current) => removeFromQueue(current, messageId));
        await app.steer(parked ? projectParkedThread(place, parked) : thread, message);
        return { key };
      }
      if (parked) await app.openParked(place.id, parked.id);
      const live = app.liveThread(place.id);
      // Opening the thread can let its queue dispatch this very message.
      if (!visibleQueue(live).some((item) => item.id === messageId)) return { key: liveKey };
      app.updateThread(place.id, (bot) => removeFromQueue(bot, messageId));
      app.startRun({ ...live, status: "idle", runId: null }, message);
      return { key: liveKey };
    }
    default:
      throw new Error("Update Outpost on your Mac to do that from your phone.");
  }
}

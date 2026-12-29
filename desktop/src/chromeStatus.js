import { resolveThreadStatus } from "./threadStatus.js";

/**
 * What the Chrome extension shows for Outpost's chats: how many work, how many
 * wait on the user, and the runs paused on an approval, so a Chrome tab such a
 * run holds can show it is waiting.
 */
export function chromeChatStatus(bots = []) {
  let working = 0;
  let waiting = 0;
  const waitingRuns = [];
  for (const bot of bots || []) {
    for (const thread of [bot, ...(bot?.previousChats || [])]) {
      if (!thread) continue;
      const resolved = resolveThreadStatus(thread, { unread: false });
      if (resolved.awaiting) {
        waiting += 1;
        if (thread.runId) waitingRuns.push(thread.runId);
      } else if (resolved.working) working += 1;
    }
  }
  return { working, waiting, waitingRuns: waitingRuns.sort() };
}

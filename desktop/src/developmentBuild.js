/**
 * True for `npm run desktop:dev`, `npm run desktop` and the Vite web build. The preload
 * answers inside Electron, because an unpackaged app can also load a production build.
 */
export function isDevelopmentBuild(outpost, viteDevelopment) {
  return outpost?.developmentBuild ?? Boolean(viteDevelopment);
}

/**
 * The development profile starts as a copy of the installed app's, so a message still
 * queued there is queued here too. Holding it keeps both apps from sending it.
 * A chat reattaching to its live run keeps its queue moving.
 */
export function holdSavedQueues(conversations = [], liveRunIds = new Set()) {
  return conversations.map((conversation) => (
    conversation.messageQueue?.length && !liveRunIds.has(conversation.runId)
      ? { ...conversation, queuePaused: true }
      : conversation
  ));
}

/**
 * Shared by local Codex and the standalone cloud runner. Setting an active
 * goal starts a turn itself. Codex can then start more turns without a
 * turn/start request, until it reports a different goal status.
 */
export function createCodexGoals(request, emit) {
  let active = false;
  let stopped = false;
  let persistent = false;
  function observe(method, params) {
    if (method === "thread/goal/updated") active = params.goal?.status === "active";
    if (method === "thread/goal/cleared") active = false;
  }
  return {
    observe,
    // A follow-up can change mode without changing the Outpost run id.
    beginTurn(threadId, effort) {
      const next = effort === "persistent";
      if (persistent === next) return;
      persistent = next;
      emit("outpost/turn/mode", { threadId, persistent, startedAt: Date.now() });
    },
    continuing: (turn) => active && turn.status === "completed",
    stop(threadId) {
      stopped = true;
      // Interrupting a turn alone leaves the goal active on the next resume.
      if (!active) return;
      active = false;
      request("thread/goal/set", { threadId, origin: "user", status: "paused" })
        .then(({ goal }) => emit("outpost/goal/result", { threadId, kind: "pause", goal }))
        .catch(() => {});
    },
    async run(threadId, command, input = []) {
      const { kind, condition } = command;
      // A goal starts without turn/start, so include attachments and any
      // earlier Outpost context as user input before activating it.
      if (kind === "set" && input.length) {
        const content = input.map((part) => part.type === "image"
          ? { type: "input_image", image_url: part.url }
          : { type: "input_text", text: part.text });
        await request("thread/inject_items", { threadId, items: [{ type: "message", role: "user", content }] });
      }
      if (stopped) return false;
      if (kind === "set" || kind === "resume") active = true;
      const result = kind === "show"
        ? await request("thread/goal/get", { threadId })
        : kind === "clear"
          ? await request("thread/goal/clear", { threadId, origin: "user" })
          : await request("thread/goal/set", {
              threadId, origin: "user", status: kind === "pause" ? "paused" : "active",
              ...(condition ? { objective: condition } : {}),
            });
      if (stopped) return false;
      const goal = result.goal || null;
      // A lookup and a no-op clear don't send notifications. Always reflect
      // the server's answer, including when the original session is gone.
      const startsTurn = (kind === "set" || kind === "resume") && goal?.status === "active";
      if (kind !== "show") active = startsTurn;
      emit("outpost/goal/result", { threadId, kind, goal, cleared: result.cleared });
      return startsTurn;
    },
  };
}

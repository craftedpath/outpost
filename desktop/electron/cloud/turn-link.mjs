import { setTimeout as delay } from "node:timers/promises";
import { posixShQuote } from "../code/terminal-session.mjs";
import { CloudError, isMissingMachine } from "./e2b-provider.mjs";

const BEAT_MS = 15_000;
const BEAT_TIMEOUT_MS = 10_000;
const MAX_BACKOFF_MS = 30_000;

/**
 * The Mac's end of one turn (`machine-runner.mjs` is the other end). It reads
 * the turn's events in order, exactly once each, however often the connection
 * drops, and delivers commands to the turn's inbox. Closing the laptop only
 * ends the connection; the turn keeps running.
 */
export function createTurnLink({ machine, connect, turnDir, nextInbox = 1, onEvent, onConnection = () => {}, onBeat = () => {}, beatMs = BEAT_MS, retryMs = 1_000 }) {
  const dir = posixShQuote(turnDir);
  const outbox = [];
  let current = machine;
  let lines = 0;
  let finished = false;
  let dropped = false;
  let pumping = null;
  let endStream = () => {};
  const over = () => finished || dropped;

  function read(line) {
    lines += 1;
    if (!line.trim()) return;
    let event;
    try { event = JSON.parse(line); } catch { return; }
    if (event.type === "outpost.exit") finished = true;
    onEvent(event, lines);
  }

  /** Follows events until the turn ends, the connection drops or the beat fails. */
  async function followOnce() {
    let partial = "";
    let live = true;
    let lastSeen = lines;
    const lost = new Promise((resolve) => { endStream = resolve; });
    const stream = await current.stream(`tail -n +${lines + 1} -F --pid="$(cat ${dir}/pid)" ${dir}/events.ndjson 2>/dev/null`, (chunk) => {
      if (!live) return;
      const parts = (partial + chunk).split("\n");
      partial = parts.pop();
      for (const line of parts) {
        if (over()) return;
        read(line);
      }
      if (over()) endStream();
    });
    // The Mac can wake with a stream that looks open but is dead, so each beat also compares line counts.
    const beat = async () => {
      try {
        const { stdout } = await current.run(`touch ${dir}/heartbeat; wc -l < ${dir}/events.ndjson`, { timeoutMs: BEAT_TIMEOUT_MS, requestTimeoutMs: BEAT_TIMEOUT_MS });
        if (Number(stdout) > lines && lines === lastSeen) return endStream();
        lastSeen = lines;
        onBeat(current);
      } catch {
        endStream();
      }
    };
    const timer = setInterval(beat, beatMs);
    void beat();
    try {
      await Promise.race([stream.done, lost]);
    } finally {
      live = false;
      clearInterval(timer);
      Promise.resolve(stream.done).catch(() => {});
      void stream.drop();
    }
  }

  /** Reads what is left once the turn's process is gone. False while it is still running. */
  async function drainDeadTurn() {
    const { stdout } = await current.run(`kill -0 "$(cat ${dir}/pid)" 2>/dev/null && echo alive || echo dead`);
    if (stdout.trim() === "alive") return false;
    const rest = (await current.run(`tail -n +${lines + 1} ${dir}/events.ndjson`)).stdout.split("\n");
    rest.pop();
    for (const line of rest) if (!over()) read(line);
    return true;
  }

  async function pump() {
    while (outbox.length && !over()) {
      if (!current) { await delay(retryMs); continue; }
      try {
        // The same number is written again after a failure, so a command is never delivered twice.
        await current.write(`${turnDir}/inbox/${nextInbox}.json`, JSON.stringify(outbox[0]));
        nextInbox += 1;
        outbox.shift();
      } catch {
        await delay(retryMs);
      }
    }
  }

  return {
    send(command) {
      if (over()) return false;
      outbox.push(command);
      pumping ||= pump().finally(() => { pumping = null; });
      return true;
    },
    /** Leaves the turn running on the machine and stops following it. */
    drop() {
      dropped = true;
      endStream();
    },
    machine: () => current,
    /** Resolves when the turn ended (true) or was dropped (false). */
    async follow() {
      let failures = 0;
      while (!over()) {
        try {
          if (!current) {
            current = await connect();
            onConnection(true);
          }
          await followOnce();
          if (over()) break;
          if (await drainDeadTurn() && !over()) throw new CloudError("The agent stopped unexpectedly on the cloud machine. Send your message again to continue.", "TURN_DIED");
          failures = 0;
        } catch (error) {
          if (error instanceof CloudError) throw error;
          if (isMissingMachine(error) && !current) throw new CloudError("This thread's cloud machine no longer exists. Send your message again to start a new one.", "MACHINE_GONE");
          current = null;
          if (over()) break;
          if (failures === 0) onConnection(false);
          await Promise.race([delay(Math.min(retryMs * 2 ** failures, MAX_BACKOFF_MS)), new Promise((resolve) => { endStream = resolve; })]);
          failures += 1;
        }
      }
      return finished;
    },
  };
}

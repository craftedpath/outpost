import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

/** Runs the native helper (native/dictation/main.swift) and speaks its line-by-line JSON. */
export function startDictationHelper({ path, onEvent, onExit, spawnProcess = spawn }) {
  const child = spawnProcess(path, [], { stdio: ["pipe", "pipe", "ignore"] });
  let ended = false;
  const finish = () => {
    if (ended) return;
    ended = true;
    onExit();
  };
  child.once("error", finish);
  child.once("exit", finish);
  // A write that races the helper's exit fails here instead of taking the app down.
  child.stdin.on("error", () => {});
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (ended) return;
    let event;
    try { event = JSON.parse(line); } catch { return; }
    onEvent(event);
  });
  return {
    send(command) { if (!ended) child.stdin.write(`${JSON.stringify(command)}\n`); },
    /** Closing stdin lets the helper turn the speakers back on before it exits. */
    stop() { ended = true; child.stdin.end(); },
  };
}

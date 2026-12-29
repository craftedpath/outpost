import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

/** Runs that can work in the browser at once with their own color before colors repeat. */
export const AGENT_RUN_SLOTS = 4;

/**
 * Gives each run that is using a browser tab a numbered slot, 1 to 4, so its
 * cursor, frame and banner share one color and two live runs never match. A
 * run keeps its slot while any pane shows it and frees it when the last one
 * lets go. Every pane renders in the same window, so one registry covers them all.
 */
export function createAgentRunSlots(size = AGENT_RUN_SLOTS) {
  const holders = new Map();
  const listeners = new Set();
  const notify = () => listeners.forEach((listener) => listener());
  return {
    retain(runId) {
      if (!runId) return { slot: 0, release() {} };
      let holder = holders.get(runId);
      if (!holder) {
        const used = new Set([...holders.values()].map((entry) => entry.slot));
        let slot = 1;
        while (slot <= size && used.has(slot)) slot++;
        // A fifth live run shares a color, but never with the run that started just before it.
        if (slot > size) slot = (holders.size % size) + 1;
        holder = { slot, count: 0 };
        holders.set(runId, holder);
        notify();
      }
      holder.count++;
      let released = false;
      return {
        slot: holder.slot,
        release() {
          if (released) return;
          released = true;
          holder.count--;
          if (holder.count <= 0 && holders.get(runId) === holder) {
            holders.delete(runId);
            notify();
          }
        },
      };
    },
    /** The slot a run holds, without holding it. 0 when no pane holds the run. */
    slotOf: (runId) => holders.get(runId)?.slot || 0,
    /** How many runs hold a slot right now. */
    live: () => holders.size,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const appSlots = createAgentRunSlots();

/**
 * Names a run on its cursor and banner. A lone run is just "Outpost"; with several
 * live, each carries its slot number so the colors have names too.
 */
export function agentRunLabel(slot, live) {
  return slot && live > 1 ? `Outpost ${slot}` : "Outpost";
}

/** The slot, color class and label for the run using a pane, held while the pane shows it. */
export function useAgentRunSlot(runId, registry = appSlots) {
  const [slot, setSlot] = useState(0);
  useEffect(() => {
    // With no run, keep the last color so the banner and frame fade out in it.
    if (!runId) return undefined;
    const held = registry.retain(runId);
    setSlot(held.slot);
    return () => held.release();
  }, [runId, registry]);
  const live = useSyncExternalStore(registry.subscribe, registry.live, registry.live);
  return { slot, label: agentRunLabel(slot, live), className: slot ? `agent-run--slot-${slot}` : "" };
}

/**
 * The color class for each tab a run is using, as { [tab]: className }, for a tab
 * strip. It reads the slots the browser panels hold, so a tab's dot matches the
 * cursor and banner of the run inside it. `runsByTab` maps tab to run ID.
 */
export function useAgentRunTabClasses(runsByTab, registry = appSlots) {
  const runs = Object.entries(runsByTab).filter(([, runId]) => runId);
  const snapshot = () => runs.map(([tab, runId]) => `${tab}=${registry.slotOf(runId)}`).join("|");
  const slots = useSyncExternalStore(registry.subscribe, snapshot, snapshot);
  return useMemo(() => Object.fromEntries(
    slots.split("|").filter(Boolean).map((entry) => entry.split("=")).filter(([, slot]) => Number(slot)).map(([tab, slot]) => [tab, `agent-run--slot-${slot}`]),
  ), [slots]);
}

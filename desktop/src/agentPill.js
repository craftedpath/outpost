/** What the pill over a page says in each state, and the button it offers (AgentUsePill). */
export const AGENT_PILL_COPY = {
  acting: { text: (label) => `${label} is working here`, action: "Take over" },
  held: { text: (label) => `${label} may come back to this tab`, action: "Take over" },
  waiting: { text: (label) => `${label} needs you here`, action: "Done" },
};

/**
 * The state of a page a run is using: "acting" while the run works in it, "held" while
 * the run keeps it but works in another tab, "waiting" while the chat waits on the person.
 */
export function agentPageState({ runId, current, waiting }) {
  if (!runId) return "";
  if (waiting) return "waiting";
  return current ? "acting" : "held";
}

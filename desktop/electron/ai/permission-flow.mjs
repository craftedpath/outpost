import { randomUUID } from "node:crypto";
import { isStandingPermission } from "../../src/toolMode.js";
import { permissionChoices, permissionGrant } from "../../src/toolPermissionView.js";
import { DECISION_ALLOW, DECISION_ASK } from "../../src/toolPolicyTable.js";
import { grantCovered } from "./tool-policy.mjs";

/**
 * The one approval path for Pi and Claude Code. Calls that need an answer wait
 * in a queue, and each is decided again when its turn comes, so an "Allow for
 * this chat" given to an earlier call also clears the calls waiting behind it.
 * In Approve for me, the reviewer sees an ask first and lets it run when it
 * clearly matches what the user asked for; anything else reaches the user.
 *
 * @param {{
 *   decide: (call: object) => object,
 *   grants?: {add(key: string): unknown}|null,
 *   review?: ((call: object, decision: object) => Promise<{decision: string, reason?: string}|null>)|null,
 *   ask: (call: object, decision: object, review: {decision: string, reason?: string}|null) => Promise<unknown>,
 *   onReview?: (phase: "start"|"end") => void,
 * }} options
 * @returns {((call: object) => Promise<{decision: object, allowed: boolean, answer?: unknown, review?: object|null}>) & {ask: (call: object, decision: object) => Promise<{decision: object, allowed: boolean, answer?: unknown}>}}
 */
export function createPermissionFlow({ decide, grants = null, review = null, ask, onReview = () => {} }) {
  let queue = Promise.resolve();
  const enqueue = (work) => {
    const run = queue.then(work);
    queue = run.catch(() => {});
    return run;
  };
  const settle = async (call, decision, verdict) => {
    const answer = await ask(call, decision, verdict);
    if (answer && isStandingPermission(answer)) {
      for (const grant of decision.grants || []) grants?.add(grant.key);
    }
    return { decision, allowed: Boolean(answer), answer, review: verdict };
  };
  const resolveCall = (call) => {
    const first = decide(call);
    if (first.decision !== DECISION_ASK) return Promise.resolve({ decision: first, allowed: first.decision === DECISION_ALLOW });
    return enqueue(async () => {
      const decision = decide(call);
      if (decision.decision !== DECISION_ASK) return { decision, allowed: decision.decision === DECISION_ALLOW };
      let verdict = null;
      if (decision.reviewable && typeof review === "function") {
        onReview("start");
        verdict = await review(call, decision).catch(() => null);
        onReview("end");
        if (verdict?.decision === DECISION_ALLOW) return { decision, allowed: true, review: verdict };
      }
      return settle(call, decision, verdict);
    });
  };
  /**
   * Asks about a call the runtime itself flagged, after Outpost's policy already
   * allowed it, in the same queue. Its own chat grants still apply.
   */
  resolveCall.ask = (call, decision) => enqueue(() => {
    const covered = decision.grants?.length && decision.grants.every((grant) => grantCovered(grants, grant.key));
    return covered ? { decision, allowed: true } : settle(call, decision, null);
  });
  return resolveCall;
}

/**
 * The `tool.permission` event for one prompt. Every prompt carries its own id,
 * and the answer must name it, so a stale card can never answer a newer one.
 *
 * @param {{decision: object, review?: {reason?: string}|null, view: object, question: string, detail?: string, toolName: string}} prompt
 */
export function permissionRequestEvent({ decision, review = null, view, question, detail = "", toolName }) {
  const grant = permissionGrant(decision);
  const rows = Array.isArray(view?.rows) ? [...view.rows] : [];
  if (review?.reason) rows.push({ label: "Reviewer", value: String(review.reason).slice(0, 400), kind: "text" });
  return {
    type: "tool.permission",
    permissionId: randomUUID(),
    question,
    detail,
    choices: permissionChoices(decision),
    allowCustom: false,
    toolName,
    effect: decision.effect || "",
    ...view,
    rows,
    ...grant,
  };
}

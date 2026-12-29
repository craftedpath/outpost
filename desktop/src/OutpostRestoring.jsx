import { useEffect, useRef, useState } from "react";
import { DomeMark } from "./DomeMark.jsx";
import { readRestoreName, restoreGreeting, restoreHandoffPlan } from "./restoringSession.js";

function localStorageOrNull() {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The greeting, mark and status line. The QA study at /__qa/restoring renders this too. */
export function OutpostRestoringContent({ name }) {
  const [greeting] = useState(() => restoreGreeting(name));
  return (
    <section className="outpost-restoring__content" role="status" aria-label="Restoring your session">
      <DomeMark working className="outpost-restoring__mark" />
      <h1 aria-label={greeting}>
        {[...greeting].map((character, index) => (
          <span key={index} aria-hidden="true" style={{ "--i": index }}>{character === " " ? " " : character}</span>
        ))}
      </h1>
      <p className="outpost-restoring__line">Picking up where you left off</p>
    </section>
  );
}

/**
 * Fixed full-window launch screen while the Outpost account restores. `phase` is
 * `restoring` or `holding` (opaque, blocks the app) or `departing` (fading out
 * over the app, which is already mounted underneath). `name` overrides the saved
 * first name, for QA.
 */
export function OutpostRestoring({ phase = "restoring", name: nameOverride }) {
  const [name] = useState(() => nameOverride ?? readRestoreName(localStorageOrNull()));
  return (
    <main className="outpost-onboarding outpost-restoring" data-phase={phase} aria-busy={phase !== "departing"}>
      <div className="outpost-onboarding__drag-region" aria-hidden="true" />
      <OutpostRestoringContent name={name} />
    </main>
  );
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/**
 * Drives the hand-off from the launch screen into the app: `restoring` while the
 * account loads, `holding` until the greeting has written itself in, `departing`
 * while it fades out, then `done`. Runs once per launch; signing out and back in
 * later goes straight through the sign-in gate.
 */
export function useRestoreHandoff({ loading, signedIn, skip = false }) {
  const shownAt = useRef(typeof performance === "undefined" ? 0 : performance.now());
  const finished = useRef(skip);
  const [phase, setPhase] = useState(skip ? "done" : "restoring");

  useEffect(() => {
    if (finished.current || loading) return undefined;
    if (!signedIn) {
      finished.current = true;
      setPhase("done");
      return undefined;
    }
    const { holdMs, departMs } = restoreHandoffPlan(performance.now() - shownAt.current, { reducedMotion: prefersReducedMotion() });
    setPhase(holdMs > 0 ? "holding" : "departing");
    const depart = window.setTimeout(() => setPhase("departing"), holdMs);
    const done = window.setTimeout(() => {
      finished.current = true;
      setPhase("done");
    }, holdMs + departMs);
    return () => {
      window.clearTimeout(depart);
      window.clearTimeout(done);
    };
  }, [loading, signedIn]);

  return phase;
}

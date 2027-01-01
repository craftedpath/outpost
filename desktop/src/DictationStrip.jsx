import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DomeMark } from "./DomeMark";
import { DictationWave, DictationWords } from "./DictationWave";
import { createWaveSignal, resetWaveSignal, waveLevel } from "./voiceWave.js";

/** The strip over other apps: words above the wave, and the app they will go to. */
export function DictationStrip({ state, signal }) {
  const wordsRef = useRef(null);
  // The last state stays drawn while the strip slides away.
  const shown = useRef(null);
  if (state) shown.current = state;
  const { committed = "", partial = "", notice = "", label = "" } = shown.current || {};
  useLayoutEffect(() => { if (wordsRef.current) wordsRef.current.scrollTop = wordsRef.current.scrollHeight; });
  const open = Boolean(committed || partial || notice);
  return (
    <div className={`dictation-strip${open ? " has-words" : ""}${state ? "" : " is-away"}`} role="status">
      {open ? <div className="dictation-strip__words" ref={wordsRef}>{notice || <DictationWords committed={committed} partial={partial} />}</div> : null}
      <div className="dictation-strip__row">
        <DomeMark className="dictation-strip__mark" small />
        <DictationWave signal={signal} />
        {label ? <span className="dictation-strip__label">{label}</span> : null}
      </div>
    </div>
  );
}

/** The whole page of the floating window (`?surface=dictation`). */
export function DictationStripWindow() {
  const [state, setState] = useState(null);
  const [signal] = useState(createWaveSignal);
  useEffect(() => {
    document.documentElement.classList.add("is-dictation-strip");
    let id = "";
    const stopState = window.dictationStrip.onState((next) => {
      if (next && next.id !== id) { id = next.id; resetWaveSignal(signal); }
      signal.finishing = next?.phase === "finishing";
      if (next?.phase !== "listening") signal.target = 0;
      setState(next);
    });
    const stopLevel = window.dictationStrip.onLevel((db) => { signal.target = waveLevel(db); });
    return () => { stopState(); stopLevel(); };
  }, [signal]);
  return <div className="dictation-strip-window"><DictationStrip state={state} signal={signal} /></div>;
}

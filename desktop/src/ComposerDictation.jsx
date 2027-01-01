import { useEffect, useLayoutEffect, useRef } from "react";
import { Microphone, MicrophoneSlash, X } from "@phosphor-icons/react";
import { Button } from "./Button";
import { ComposerToolbarButton } from "./ComposerToolbarButton";
import { dictation, useDictation } from "./dictation.js";
import { dictationKeyLabel } from "./dictationOptions.js";
import { DictationWave, DictationWords } from "./DictationWave";

const megabytes = (bytes) => Math.round(bytes / 1_000_000);

function Notice({ notice, status, onDismiss }) {
  if (notice.kind === "download") {
    const { received = 0, total = status?.bytes || 1 } = status?.download || {};
    return (
      <div className="dictation-notice" role="status">
        <span>Downloading speech model</span>
        <progress max={total} value={received} aria-label="Speech model download" />
        <span>{megabytes(received)} of {megabytes(total)} MB</span>
      </div>
    );
  }
  const blocked = notice.kind === "microphone";
  return (
    <div className="dictation-notice" role={blocked || notice.kind === "error" ? "alert" : "status"}>
      {blocked ? <MicrophoneSlash size={16} aria-hidden="true" /> : null}
      <span className="dictation-notice__text">
        {blocked ? "Outpost can't use the microphone" : notice.kind === "ready" ? `Ready. Press the microphone${status?.permissions?.accessibility ? `, or hold ${dictationKeyLabel(status.settings.key)}` : ""}.` : notice.message}
      </span>
      {blocked ? <Button size="sm" variant="text" onClick={() => window.outpost.allowDictation("microphone")}>Open System Settings</Button> : null}
      <button type="button" className="dictation-notice__close" onClick={onDismiss} aria-label="Dismiss"><X size={12} /></button>
    </div>
  );
}

/**
 * Sits in the message box's own cell. While you talk the wave takes the
 * typing row and the words grow above it; the field stays focused underneath,
 * so the cursor is where it was when the words land.
 */
export function ComposerDictation({ draftStore, caret, onInsert, disabled = false, source = dictation }) {
  const { phase, committed, partial, notice, status } = useDictation(source);
  const rootRef = useRef(null);
  const wordsRef = useRef(null);
  const latest = useRef(null);
  const place = useRef(null);
  latest.current = onInsert;
  const talking = phase === "listening" || phase === "finishing";

  useEffect(() => {
    if (disabled) return undefined;
    return source.setComposer({ element: () => rootRef.current?.closest("form"), insert: (text) => latest.current(text, place.current) });
  }, [disabled, source]);

  useEffect(() => {
    if (!talking) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape" && event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") source.cancel();
      else if (phase === "listening") source.finish();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [talking, phase, source]);

  useLayoutEffect(() => { if (wordsRef.current) wordsRef.current.scrollTop = wordsRef.current.scrollHeight; });

  // Where the words will land, so a half-written message stays readable around them.
  // The place is fixed when talking starts, so a click elsewhere does not move it.
  const draft = talking ? draftStore.get() : "";
  if (talking && place.current?.draft !== draft) place.current = { ...caret(), draft };
  useEffect(() => { if (!talking) place.current = null; }, [talking]);
  const { start, end } = place.current && talking ? place.current : { start: 0, end: 0 };
  const before = draft.slice(0, start);
  const after = draft.slice(end);
  const hasWords = Boolean(committed || partial || draft.trim());
  return (
    <div ref={rootRef} className={`composer-dictation${talking || notice ? " is-open" : ""}`}>
      {talking ? <>
        {hasWords ? <div className="composer-dictation__words" ref={wordsRef} aria-live="polite">
          {before}{before && !/\s$/.test(before) ? " " : ""}<DictationWords committed={committed} partial={partial} />{after ? ` ${after.trimStart()}` : ""}
        </div> : null}
        <div className="composer-dictation__wave"><DictationWave signal={source.signal} /></div>
      </> : notice ? <Notice notice={notice} status={status} onDismiss={source.dismiss} /> : null}
    </div>
  );
}

export function DictationButton({ disabled = false, source = dictation }) {
  const { phase, status } = useDictation(source);
  if (!status?.available || !status.settings.enabled) return null;
  const talking = phase === "listening" || phase === "finishing";
  const hold = status.watching ? ` (hold ${dictationKeyLabel(status.settings.key)})` : "";
  return (
    <ComposerToolbarButton
      active={talking}
      disabled={disabled}
      aria-pressed={talking}
      aria-label={talking ? "Stop dictating" : "Dictate"}
      title={talking ? "Stop dictating" : `Dictate${hold}`}
      // Keeps the cursor in the message box, which is where the words go.
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => void source.toggle()}
    >
      <Microphone size={18} weight={talking ? "fill" : "regular"} />
    </ComposerToolbarButton>
  );
}

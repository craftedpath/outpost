import { useEffect, useRef } from "react";
import { advanceWave, drawWave } from "./voiceWave.js";

const FRAME_MS = 30;
const CALM_FRAME_MS = 250;

/** Draws the wave in the color its class gives it. Under reduced motion it still shows the level, four times a second. */
export function DictationWave({ signal }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas.getContext("2d");
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame;
    let before = 0;
    const paint = (time) => {
      frame = requestAnimationFrame(paint);
      if (time - before < (calm ? CALM_FRAME_MS : FRAME_MS)) return;
      before = time;
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width) return;
      const scale = devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = getComputedStyle(canvas).color;
      advanceWave(signal, time);
      drawWave(ctx, width, height, signal, calm ? 0 : time);
    };
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [signal]);
  return <canvas ref={ref} className="dictation-wave" aria-hidden="true" />;
}

/** Settled words in ink, words that may still change in quiet gray. */
export function DictationWords({ committed, partial }) {
  return <>{committed}{committed && partial ? " " : ""}{partial ? <span className="dictation-partial">{partial}</span> : null}</>;
}

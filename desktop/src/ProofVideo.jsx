import { useEffect, useRef, useState } from "react";
import { ArrowsIn, ArrowsOut, Pause, Play, SealCheck } from "@phosphor-icons/react";

const VIDEO_PATH = /\.(?:mp4|webm|mov)(?:[?#].*)?$/i;
/** Stills for the timeline preview, one every half second. */
const PEEK_STEP = 0.5;

/** True for a proof link that points at a recording rather than a picture. */
export function isProofVideoSource(src) {
  return VIDEO_PATH.test(String(src || ""));
}

function clipLength(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const whole = Math.round(seconds);
  return whole < 60 ? `${whole}s clip` : `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")} clip`;
}

// Elapsed time counts down to the whole second; a total rounds, so it matches the caption's length.
function clock(seconds, round = Math.floor) {
  const whole = Math.max(0, round(Number(seconds) || 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Small stills from the clip at the given times, drawn from a second hidden video so the visible
 * one keeps playing. Each is a data URL, or "" until it is ready.
 */
function useFrames(src, times, enabled) {
  const [frames, setFrames] = useState([]);
  const key = times.join(",");
  useEffect(() => {
    if (!enabled || !src || !times.length) return undefined;
    let cancelled = false;
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.crossOrigin = "anonymous";
    video.src = src;
    const grab = (time) => new Promise((resolve) => {
      const done = () => {
        video.removeEventListener("seeked", done);
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = Math.round(320 * (video.videoHeight / video.videoWidth || 0.6));
        try {
          canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.8));
        } catch {
          resolve("");
        }
      };
      video.addEventListener("seeked", done);
      video.currentTime = Math.min(Math.max(0, time), Math.max(0, (video.duration || time) - 0.05));
    });
    video.addEventListener("loadeddata", async () => {
      const next = [];
      for (const time of times) {
        if (cancelled) return;
        next.push(await grab(time));
        // Show stills as they arrive, so the first hover already has something.
        if (!cancelled && next.length % 6 === 0) setFrames([...next]);
      }
      if (!cancelled) setFrames(next);
    }, { once: true });
    return () => {
      cancelled = true;
      video.removeAttribute("src");
      video.load();
    };
  }, [src, key, enabled]);
  return frames;
}

/**
 * Recorded proof: a short muted clip of the agent doing the thing a claim rests on. It plays on a
 * loop while it is on screen and pauses when it scrolls away. Controls work like a video site's:
 * a timeline split into the agent's steps, a still of any moment when you hover it, play and pause,
 * time, and full window. They fade while it plays and the pointer rests.
 * `steps` ([{ at, label }], seconds) marks what the agent did and when.
 */
export function ProofVideo({ src, caption, when = "", source = null, steps = [] }) {
  const videoRef = useRef(null);
  const trackRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(false);
  const [peekAt, setPeekAt] = useState(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [flash, setFlash] = useState(null);
  const activeTimerRef = useRef(0);
  // Set when the reader pauses: scrolling back into view does not restart it.
  const heldRef = useRef(prefersReducedMotion());
  const peekTimes = duration ? Array.from({ length: Math.ceil(duration / PEEK_STEP) + 1 }, (_, at) => Math.min(duration, at * PEEK_STEP)) : [];
  const peekFrames = useFrames(src, peekTimes, peekTimes.length > 0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
        if (!heldRef.current) video.play().catch(() => {});
      } else if (!video.paused) video.pause();
    }, { threshold: [0, 0.5] });
    observer.observe(video);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!expanded) return undefined;
    const onKey = (event) => { if (event.key === "Escape") setExpanded(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  useEffect(() => () => window.clearTimeout(activeTimerRef.current), []);

  function wake() {
    setActive(true);
    window.clearTimeout(activeTimerRef.current);
    activeTimerRef.current = window.setTimeout(() => setActive(false), 2000);
  }

  function toggle() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      heldRef.current = false;
      video.play().catch(() => {});
    } else {
      heldRef.current = true;
      video.pause();
    }
    // The icon of what just happened: play after starting, pause after stopping.
    setFlash({ play: !video.paused, key: Date.now() });
    wake();
  }

  function fractionAt(clientX) {
    const rect = trackRef.current?.getBoundingClientRect();
    return rect?.width ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0;
  }

  function seekTo(fraction) {
    const video = videoRef.current;
    if (!video?.duration) return;
    video.currentTime = fraction * video.duration;
    setTime(video.currentTime);
  }

  function onTrackDown(event) {
    event.preventDefault();
    setScrubbing(true);
    seekTo(fractionAt(event.clientX));
    const move = (next) => {
      const at = fractionAt(next.clientX);
      setPeekAt(at);
      seekTo(at);
    };
    const up = () => {
      setScrubbing(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function onTrackKey(event) {
    const video = videoRef.current;
    if (!video?.duration) return;
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    video.currentTime = Math.min(video.duration, Math.max(0, video.currentTime + step));
    wake();
  }

  // The timeline in chapters, one per step, or one piece when the recording has no steps.
  const chapters = steps.length && duration
    ? steps.map((step, at) => ({ label: step.label, start: step.at, end: steps[at + 1]?.at ?? duration }))
    : [{ label: "", start: 0, end: duration || 1 }];
  const stepAt = (seconds) => chapters.reduce((found, chapter) => (seconds >= chapter.start ? chapter : found), chapters[0]);
  const peekSeconds = peekAt === null ? 0 : peekAt * duration;
  const peekFrame = peekFrames[Math.min(peekFrames.length - 1, Math.round(peekSeconds / PEEK_STEP))] || "";
  const length = clipLength(duration);
  const classes = ["proof-video", expanded && "is-expanded", playing && "is-playing", (active || scrubbing) && "is-active"].filter(Boolean).join(" ");
  return (
    <span className="message__proof message__proof--video" role="figure" aria-label={caption || "Recorded proof"}>
      <span className={classes} onClick={expanded ? (event) => { if (event.target === event.currentTarget) setExpanded(false); } : undefined}>
        {failed || !src ? (
          <span className="message__image-missing">{caption || "Recording"}</span>
        ) : (
          <span className="proof-video__frame" onPointerMove={wake} onPointerLeave={() => { window.clearTimeout(activeTimerRef.current); setActive(false); }}>
            <video
              ref={videoRef}
              className="proof-video__video"
              src={src}
              muted
              loop
              playsInline
              preload="metadata"
              aria-label={caption || "Recorded proof"}
              onClick={toggle}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
              onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
              onError={() => setFailed(true)}
            />
            {playing ? null : (
              <button type="button" className="proof-video__big-play" onClick={toggle} aria-label="Play">
                <Play size={24} weight="fill" />
              </button>
            )}
            {flash ? (
              <span key={flash.key} className="proof-video__flash" aria-hidden="true" onAnimationEnd={() => setFlash(null)}>
                {flash.play ? <Play size={20} weight="fill" /> : <Pause size={20} weight="fill" />}
              </span>
            ) : null}
            <span className="proof-video__controls">
              <span
                ref={trackRef}
                className="proof-video__track"
                role="slider"
                tabIndex={0}
                aria-label="Position in the recording"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration) || 0}
                aria-valuenow={Math.round(time) || 0}
                aria-valuetext={`${clock(time)} of ${clock(duration, Math.round)}${steps.length ? `, ${stepAt(time).label}` : ""}`}
                onPointerDown={onTrackDown}
                onPointerMove={(event) => setPeekAt(fractionAt(event.clientX))}
                onPointerLeave={() => { if (!scrubbing) setPeekAt(null); }}
                onKeyDown={onTrackKey}
              >
                {chapters.map((chapter) => {
                  const span = duration ? (chapter.end - chapter.start) / duration : 1;
                  const fill = duration ? Math.min(1, Math.max(0, (time - chapter.start) / Math.max(0.01, chapter.end - chapter.start))) : 0;
                  const hovered = peekAt !== null && peekSeconds >= chapter.start && peekSeconds < chapter.end;
                  return (
                    <span key={`${chapter.start}-${chapter.label}`} className={`proof-video__chapter${hovered ? " is-hovered" : ""}`} style={{ flexGrow: span }}>
                      <span className="proof-video__fill" style={{ transform: `scaleX(${fill})` }} />
                    </span>
                  );
                })}
                <span className="proof-video__handle" style={{ left: `${duration ? (time / duration) * 100 : 0}%` }} />
                {peekAt !== null && duration ? (
                  <span className="proof-video__peek" style={{ left: `clamp(80px, ${peekAt * 100}%, calc(100% - 80px))` }} aria-hidden="true">
                    {peekFrame ? <img src={peekFrame} alt="" /> : <span className="proof-video__peek-empty" />}
                    {steps.length ? <span className="proof-video__peek-step">{stepAt(peekSeconds).label}</span> : null}
                    <span className="proof-video__peek-time">{clock(peekSeconds)}</span>
                  </span>
                ) : null}
              </span>
              <span className="proof-video__row">
                <button type="button" className="proof-video__button" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
                  {playing ? <Pause size={16} weight="fill" /> : <Play size={16} weight="fill" />}
                </button>
                <span className="proof-video__time">{clock(time)} / {clock(duration, Math.round)}</span>
                {steps.length ? <span className="proof-video__chapter-name">{stepAt(time).label}</span> : null}
                <button type="button" className="proof-video__button proof-video__button--end" onClick={() => { setExpanded((value) => !value); wake(); }} aria-label={expanded ? "Back to the reply" : "Full window"}>
                  {expanded ? <ArrowsIn size={16} /> : <ArrowsOut size={16} />}
                </button>
              </span>
            </span>
          </span>
        )}
      </span>
      <span className="message__proof-caption">
        {caption ? <span className="message__proof-claim">{caption}</span> : null}
        <span className="message__proof-source">
          <SealCheck size={14} weight="fill" aria-hidden="true" />
          <span>
            {source || "Recorded"}
            {when ? ` · ${when}` : ""}
            {length ? ` · ${length}` : ""}
          </span>
        </span>
      </span>
    </span>
  );
}

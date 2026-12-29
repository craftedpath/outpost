import { useEffect, useRef, useState } from "react";
import { chatMediaType } from "../electron/code/chat-file.mjs";
import { Button } from "./Button";
import { openPath } from "./canvasClient";
import { inspectLocalPath } from "./codeHost";

let playing = null;

function playOne(event) {
  if (playing !== event.currentTarget) playing?.pause();
  playing = event.currentTarget;
}

// Render controls immediately. Only resolve paths and read metadata as a
// player approaches the viewport, even in a thread with many recordings.
export function ChatMediaPlayer({ path, root, kind, label }) {
  const player = useRef(null);
  const [error, setError] = useState("");
  const [src, setSrc] = useState("");
  const resolved = useRef("");

  useEffect(() => {
    const media = player.current;
    if (!media) return;
    resolved.current = "";
    let disposed = false;
    let stream = "";
    async function prepare() {
      const target = await inspectLocalPath({ path, root });
      if (disposed) return;
      if (!target.exists || target.kind !== "file" || !chatMediaType(target.path)) {
        setError("File not found.");
        return;
      }
      resolved.current = target.path;
      stream = await window.outpost.previewChatFile(target.path);
      if (!stream) throw new Error();
      if (disposed) window.outpost.releaseChatMedia(stream);
      else setSrc(stream);
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (disposed || !entry.isIntersecting) return;
      observer.disconnect();
      prepare().catch(() => { if (!disposed) setError("Preview unavailable."); });
    }, { rootMargin: "400px" });
    observer.observe(media);
    return () => {
      disposed = true;
      observer.disconnect();
      media.pause();
      if (playing === media) playing = null;
      if (stream) window.outpost.releaseChatMedia(stream);
    };
  }, [path, root, error]);

  if (error) {
    return <span className="chat-media__error" role="status">
      {error}
      <Button size="sm" onClick={() => { setSrc(""); setError(""); }}>Retry</Button>
      {resolved.current && <Button size="sm" onClick={async () => {
        if (!await openPath(resolved.current).catch(() => false)) setError("Couldn't open this file.");
      }}>Open in default app</Button>}
    </span>;
  }
  const Media = kind === "audio" ? "audio" : "video";
  return <Media ref={player} src={src || undefined} controls playsInline preload="metadata"
    aria-label={label} onPlay={playOne} onError={() => setError(`Can't play this ${kind}.`)} />;
}

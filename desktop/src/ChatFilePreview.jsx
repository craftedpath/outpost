import { useEffect, useRef, useState } from "react";
import { X } from "@phosphor-icons/react";
import { Button } from "./Button";
import { ImageLightbox } from "./ImageLightbox.jsx";
import { inspectLocalPath, readCodeImage } from "./codeHost";
import { openPath } from "./canvasClient";

// Open apps only in response to a click. A remount or a late result from a
// previous link must never launch an app or replace a newer preview.
export function useChatFilePreview(root) {
  const [file, setFile] = useState(null);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, [root]);

  async function open({ path, kind, opener, onOpenCodeFile }) {
    const id = ++request.current;
    const detectBinary = kind === "unknown" && Boolean(onOpenCodeFile);
    const target = await inspectLocalPath({ path, root, detectBinary });
    if (id !== request.current) return;
    if (detectBinary && !target.binary) {
      onOpenCodeFile(path);
      return;
    }
    const next = { path: target.path, kind, opener, root, id };
    if (!target.exists) {
      setFile({ ...next, path: "", error: "File not found." });
      return;
    }
    if (kind === "image") {
      setFile(next);
      return;
    }
    if (kind === "pdf" && await window.outpost.previewChatFile(target.path).catch(() => false)) return;
    if (id !== request.current) return;
    const opened = await openPath(target.path).catch(() => false);
    if (!opened && id === request.current) setFile({ ...next, error: "Couldn't open this file." });
  }

  function close() {
    request.current++;
    setFile(null);
    file.opener?.focus({ preventScroll: true });
  }

  const preview = file && file.root === root
    ? <ChatFilePreview key={file.id} file={file} onClose={close} />
    : null;
  return { open, preview };
}

function ChatFilePreview({ file, onClose }) {
  const { path, root, kind, opener } = file;
  const [src, setSrc] = useState("");
  const [error, setError] = useState(file.error || "");

  useEffect(() => {
    if (kind !== "image" || !path) return;
    let cancelled = false;
    async function load() {
      const image = await readCodeImage({ file: path, path: root });
      if (!image?.dataUrl) throw new Error();
      const probe = new Image();
      probe.src = image.dataUrl;
      await probe.decode();
      if (!cancelled) setSrc(image.dataUrl);
    }
    load().catch(() => { if (!cancelled) setError("Preview unavailable."); });
    return () => { cancelled = true; };
  }, [path, root, kind]);

  if (src) {
    const image = { src, alt: path.split("/").at(-1), localPath: path, fileRoot: root };
    return <ImageLightbox images={[image]} index={0} onIndex={() => {}} getSource={() => opener} onClose={onClose} />;
  }
  if (!error) return null;
  return (
    <div className="chat-file-preview">
      <div role="status">
        {error} {path && <Button size="sm" onClick={async () => {
          if (!await openPath(path).catch(() => false)) setError("Couldn't open this file.");
        }}>Open in default app</Button>}
      </div>
      <Button size="sm" variant="ghost" aria-label="Close preview" onClick={onClose}><X size={16} /></Button>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Plus, Paperclip, X } from "@phosphor-icons/react";
import { readComposerFiles, COMPOSER_IMAGE_BYTE_LIMIT, COMPOSER_ATTACHMENT_LIMIT } from "./composerAttachments.js";

export function BrowserComment({ bubbleRef, commentRef, commentPosition, cancelComment, sending, commentDraft, setCommentDraft, onCommentKeyDown, queueComment, editingIndex = null, sendComments, queuedCount = 0, sendTotal, images = [], setImages }) {
  const [dragging, setDragging] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const busy = sending || reading;
  const hasContent = Boolean(commentDraft.trim() || images.length);
  async function addImages(files) {
    if (busy || !setImages) return;
    const list = Array.from(files);
    if (list.some(file => !file.type.startsWith("image/") || file.size > COMPOSER_IMAGE_BYTE_LIMIT)) {
      setError("Use images smaller than 8 MB each."); return;
    }
    if (list.length + images.length > COMPOSER_ATTACHMENT_LIMIT) { setError("Add up to 5 images per comment."); return; }
    setReading(true); setError("");
    try {
      const added = await readComposerFiles(list, { makeId: () => crypto.randomUUID() });
      if (alive.current) setImages(previous => [...previous, ...added]);
    } catch { if (alive.current) setError("Could not read that image. Try again."); }
    finally { if (alive.current) setReading(false); }
  }
  return <div ref={bubbleRef} className={`code-browser__comment code-browser__comment--compact${dragging ? " is-dragging" : ""}`} style={commentPosition || { visibility: "hidden" }} role="dialog" aria-label="Inspected element"
    onKeyDownCapture={event => {
      if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (!busy) cancelComment();
    }}
    onDragOver={event => { event.preventDefault(); event.stopPropagation(); if (!busy) setDragging(true); }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
    onDrop={event => { event.preventDefault(); event.stopPropagation(); setDragging(false); addImages(event.dataTransfer.files); }}>
    {images.length > 0 && <div className="code-browser__comment-images">{images.map(image => <div key={image.id}><img src={image.dataUrl} alt={image.name} /><button className="icon-button" aria-label={`Remove ${image.name}`} disabled={busy} onClick={() => setImages(previous => previous.filter(item => item.id !== image.id))}><X size={12} /></button></div>)}</div>}
    <div className="code-browser__comment-line">
      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={event => { addImages(event.target.files); event.target.value = ""; }} />
      <button type="button" className="icon-button" disabled={busy} aria-label="Attach images" title="Attach images or drop them here" onClick={() => fileRef.current?.click()}><Paperclip size={18} /></button>
      <textarea ref={commentRef} className="code-browser__comment-input" disabled={busy} value={commentDraft} onChange={event => setCommentDraft(event.target.value)} onKeyDown={event => { if (!busy && !event.nativeEvent.isComposing) onCommentKeyDown(event); }} placeholder={dragging ? "Drop images here" : "Add a comment…"} rows={1} aria-label="Comment on selected element" />
      {hasContent && <button type="button" className="icon-button" disabled={busy} onClick={queueComment} aria-label={editingIndex === null ? "Add another" : "Save comment"} title="Queue comment · ⌘ Enter"><Plus size={16} /></button>}
      {hasContent || queuedCount ? <button type="button" className="code-browser__comment-send" disabled={busy} onClick={sendComments} aria-label={`Send ${sendTotal}`} title="Send comments · Enter"><ArrowUp size={16} /></button> : <button type="button" className="icon-button" disabled={busy} onClick={cancelComment} aria-label="Cancel comment" title="Cancel comment · Esc"><X size={16} /></button>}
    </div>
    {(error || reading) && <p className="code-browser__comment-hint" role={error ? "alert" : "status"}>{error || "Adding images…"}</p>}
  </div>;
}

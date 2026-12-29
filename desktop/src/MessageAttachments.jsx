import { File, FileText, ImageBroken } from "@phosphor-icons/react";
import { ImageLightbox, ThreadImageActions, useImageLightbox } from "./ImageLightbox.jsx";
import { imageDisplaySrc } from "./imageLibrary.js";

/** Saved attachments are library files; `<img>` loads them through `orbit-media://`, so dev shows them too. */
function displaySrc(file) {
  return imageDisplaySrc(file.dataUrl);
}

export function MessageAttachments({ files = [], compact = false }) {
  const items = (Array.isArray(files) ? files : []).filter((file) => file && file.name);
  const images = items.filter((file) => file.kind === "image" && file.dataUrl && !file.deleted);
  const lightbox = useImageLightbox();
  if (!items.length) return null;
  const expandable = !compact;

  return (
    <div className={`message-attachments${compact ? " is-compact" : ""}`} aria-label="Attached files">
      {items.map((file) => {
        if (file.kind === "image" && file.deleted) {
          // Deleted from the Images page: the message keeps a note where the picture was.
          return (
            <span key={file.id || file.name} className="message-attachments__file is-deleted" title="Deleted from Images">
              <ImageBroken size={14} aria-hidden="true" />
              Image deleted · {file.name}
            </span>
          );
        }
        if (!(file.kind === "image" && file.dataUrl)) {
          return (
            <span key={file.id || file.name} className="message-attachments__file">
              {file.kind === "text" ? <FileText size={14} aria-hidden="true" /> : <File size={14} aria-hidden="true" />}
              {file.name}
            </span>
          );
        }
        const imageIndex = images.indexOf(file);
        const expand = () => lightbox.open(imageIndex);
        const src = displaySrc(file);
        return (
          <figure key={file.id || file.name} className={`message-attachments__image${lightbox.openIndex === imageIndex ? " is-lifted" : ""}`}>
            {expandable ? (
              <>
                <button type="button" className="message__image-open" aria-label={`View ${file.name} full size`} onClick={expand}>
                  <img ref={lightbox.register(imageIndex)} src={src} alt={file.name} crossOrigin={src === file.dataUrl ? undefined : "anonymous"} />
                </button>
                <ThreadImageActions onExpand={expand} image={() => ({ src })} />
              </>
            ) : (
              <img src={src} alt={file.name} />
            )}
          </figure>
        );
      })}
      {lightbox.openIndex >= 0 && images.length ? (
        <ImageLightbox
          images={images.map((file) => ({ src: displaySrc(file), name: file.name }))}
          index={lightbox.openIndex}
          onIndex={lightbox.open}
          getSource={lightbox.getSource}
          onClose={lightbox.close}
        />
      ) : null}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowCounterClockwise, CaretDown, ChatCircle, Check, Clock, DownloadSimple, HardDrives, ImageBroken, Images as ImagesIcon, Paperclip, Sparkle, Trash } from "@phosphor-icons/react";
import { AppHeader } from "./AppHeader";
import { Button } from "./Button";
import { headerContrastTone } from "./headerContrast";
import { ImageLightbox, useImageLightbox } from "./ImageLightbox.jsx";
import { Input } from "./Input";
import { MotionBackdrop, MotionPresence } from "./Motion";
import { PopupMenu } from "./PopupMenu";
import { PopupSurface } from "./PopupSurface";
import { Toast } from "./Toast";
import { IMAGE_FILTERS, IMAGE_SORTS, averageColor, buildImageLibrary, collectChatImages, coverSampleRect, deleteSummary, formatBytes, groupImages, imageTotals, inlineImageRef, lightboxCaption, visibleImages } from "./imageLibrary.js";
import { listLibraryImages, restoreLibraryImages, saveLibraryImage, trashLibraryImages } from "./imageLibraryClient.js";
import "./imagesPage.css";

const SORT_ICONS = { newest: Clock, largest: HardDrives };

/** Where the check's center sits in the thumbnail, and how much of the image it covers. */
const CHECK_CENTER = { right: 17, top: 17, size: 18 };

/**
 * Reads the pixels under the check and returns the foreground tone that
 * contrasts with them ("light" or "dark"), the same decision the app header
 * makes. Unused tiles show their image at half opacity over the tile fill.
 */
function cornerTone(image, dimmed) {
  const box = image.getBoundingClientRect();
  if (!(image.naturalWidth > 0 && box.width > 0)) return "light";
  const rect = coverSampleRect({
    naturalWidth: image.naturalWidth,
    naturalHeight: image.naturalHeight,
    boxWidth: box.width,
    boxHeight: box.height,
    x: box.width - CHECK_CENTER.right,
    y: CHECK_CENTER.top,
    size: CHECK_CENTER.size,
  });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 8;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, 8, 8);
    let color = averageColor(context.getImageData(0, 0, 8, 8).data);
    if (dimmed) color = color.map((channel) => channel * 0.5 + 0.11 * 0.5);
    return headerContrastTone([color]);
  } catch {
    return "light";
  }
}

function SourceIcon({ source, size = 13 }) {
  return source === "generated" ? <Sparkle size={size} weight="fill" /> : <Paperclip size={size} weight="bold" />;
}

function sourceLabel(source) {
  return source === "generated" ? "Generated" : "Attached";
}

/**
 * A thumbnail that opens in the lightbox. A check circle shows on hover and
 * starts a selection; while anything is selected, clicking a tile toggles it.
 */
function Tile({ image, selecting, selected, lifted, imageRef, onOpen, onToggle }) {
  const unused = !image.usedIn.length;
  const [tone, setTone] = useState("light");
  const where = unused ? "Not in any chat" : image.usedIn[0].name + (image.usedIn.length > 1 ? ` +${image.usedIn.length - 1}` : "");
  return (
    <div className={`images-page__tile${selected ? " is-selected" : ""}${unused ? " is-unused" : ""}${lifted ? " is-lifted" : ""}`} data-check-tone={tone}>
      <button
        type="button"
        className="images-page__open"
        onClick={() => (selecting ? onToggle(image.id) : onOpen())}
        aria-label={`${selecting ? (selected ? "Deselect" : "Select") : "Open"} ${image.name}, ${sourceLabel(image.source)}, ${formatBytes(image.bytes)}, ${where}`}
      >
        <span className="images-page__thumb">
          <img
            ref={imageRef}
            src={image.src}
            alt=""
            loading="lazy"
            decoding="async"
            crossOrigin="anonymous"
            draggable={false}
            onLoad={(event) => setTone(cornerTone(event.currentTarget, unused))}
          />
        </span>
        <span className="images-page__source" title={sourceLabel(image.source)}><SourceIcon source={image.source} /></span>
        <span className="images-page__caption">
          <span className="images-page__where">{where}</span>
          <span className="images-page__size">{formatBytes(image.bytes)}</span>
        </span>
      </button>
      <button type="button" className="images-page__check" aria-label={`Select ${image.name}`} aria-pressed={selected} onClick={() => onToggle(image.id)}>
        {selected ? <Check size={10} weight="bold" /> : null}
      </button>
    </div>
  );
}

/** The app's delete confirmation (`teammate-delete-dialog`), raised over the lightbox. */
function ConfirmDelete({ images, busy, onCancel, onConfirm }) {
  const summary = deleteSummary(images);
  const sample = images.find((image) => image.usedIn.length) || images[0];
  return createPortal(
    <MotionBackdrop className="modal-backdrop teammate-delete-backdrop images-page__raised" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <PopupSurface variant="modal" as="section" className="teammate-delete-dialog section-delete-dialog images-page__confirm" role="alertdialog" aria-modal="true" aria-labelledby="images-page-delete-title">
        <div>
          <h2 id="images-page-delete-title">{summary.title}</h2>
          <p>{summary.body}</p>
          {summary.chats.length > 0 && (
            <>
              <ul className="images-page__confirm-chats">
                {summary.chats.slice(0, 4).map((chat) => <li key={chat.id}>{chat.name}</li>)}
                {summary.chats.length > 4 && <li>{summary.chats.length - 4} more</li>}
              </ul>
              <span className="images-page__placeholder" title="What those messages show instead"><ImageBroken size={16} />Image deleted · {sample.name}</span>
            </>
          )}
        </div>
        <div className="teammate-delete-dialog__actions">
          <Button disabled={busy} onClick={onCancel}>Cancel</Button>
          <Button variant="danger" disabled={busy} onClick={onConfirm} autoFocus>Delete · {formatBytes(summary.bytes)}</Button>
        </div>
      </PopupSurface>
    </MotionBackdrop>,
    document.body,
  );
}

/**
 * The Images page in the sidebar's pages: every image Outpost keeps on disk, generated
 * or attached, with its size and the chats that still show it. Images open in
 * the shared thread lightbox. Deleting one leaves an "Image deleted"
 * placeholder in those chats; images no chat shows are listed under Not in any
 * chat until the storage sweep clears them.
 *
 * `onDelete(images)` resolves to `{ undo }` when the delete can be undone.
 * `onOpenChat(use, image)` opens one `usedIn` chat at the image's message.
 */
export function ImagesPage({ images = [], loading = false, now, onDelete, onOpenChat, onSave, headerActions = null, className = "" }) {
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("newest");
  const [selected, setSelected] = useState(() => new Set());
  const lightbox = useImageLightbox();
  const [confirmIds, setConfirmIds] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [toast, setToast] = useState(null);

  const visible = useMemo(() => visibleImages(images, { filter, query, sort }), [images, filter, query, sort]);
  const groups = useMemo(() => groupImages(visible, { sort, now: now || new Date() }), [visible, sort, now]);
  const totals = imageTotals(images);
  const sortLabel = IMAGE_SORTS.find((item) => item.id === sort)?.label || "";
  const openImage = visible[lightbox.openIndex] || null;
  const selectedImages = images.filter((image) => selected.has(image.id));
  const selecting = selected.size > 0;
  const unusedImages = images.filter((image) => !image.usedIn.length);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), toast.undo ? 6000 : 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    function onKey(event) {
      if (event.key !== "Escape") return;
      if (confirmIds && !deleting) setConfirmIds(null);
      else if (!confirmIds && selecting) setSelected(new Set());
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmIds, deleting, selecting]);

  // Selections drop images that left the list, such as ones deleted elsewhere.
  useEffect(() => {
    setSelected((current) => {
      const ids = new Set(images.map((image) => image.id));
      const next = new Set([...current].filter((id) => ids.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [images]);

  // Deleting from the lightbox keeps it open on the image that slid into place.
  const { openIndex, open: openLightbox, close: closeLightbox } = lightbox;
  useEffect(() => {
    if (openIndex < 0) return;
    if (!visible.length) closeLightbox();
    else if (openIndex >= visible.length) openLightbox(visible.length - 1);
  }, [visible.length, openIndex, openLightbox, closeLightbox]);

  function toggle(id) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function confirmDelete() {
    const ids = new Set(confirmIds);
    const removed = images.filter((image) => ids.has(image.id));
    setDeleting(true);
    try {
      const result = await onDelete?.(removed);
      setSelected(new Set());
      const bytes = removed.reduce((sum, image) => sum + image.bytes, 0);
      setToast({ title: `Deleted ${removed.length === 1 ? "1 image" : `${removed.length} images`}`, detail: `Freed ${formatBytes(bytes)}`, undo: result?.undo || null });
    } catch (error) {
      setToast({ title: "Could not delete", detail: error?.message || "Try again." });
    } finally {
      setDeleting(false);
      setConfirmIds(null);
    }
  }

  function openChat(image) {
    const use = image.usedIn[0];
    if (!use) return;
    closeLightbox();
    onOpenChat?.(use, image);
  }

  // Nothing to search or filter yet: the page is only the blank state, like Schedules.
  const blank = !images.length;

  return (
    <>
    <AppHeader className="workspace-header">
      <div className="workspace-header__identity">
        <ImagesIcon size={16} />
        <strong>Images</strong>
        {!blank && <span className="images-page__total">{`${totals.count} ${totals.count === 1 ? "image" : "images"} · ${formatBytes(totals.bytes)}`}</span>}
      </div>
      {headerActions ? <div className="workspace-header__actions">{headerActions}</div> : null}
    </AppHeader>
    <section className={`images-page${blank ? " is-blank" : ""} ${className}`.trim()} aria-label="Images">
      {blank ? (!loading && (
        <div className="images-page__blank">
          <ImagesIcon size={24} aria-hidden="true" />
          <strong>No images yet</strong>
          <p>Pictures you attach to a chat and images Outpost generates show up here, with what each one takes up on this Mac.</p>
        </div>
      )) : (
      <>
      <div className="images-page__toolbar">
        <div className="images-page__chips" role="group" aria-label="Show">
          {IMAGE_FILTERS.map((item) => (
            <button key={item.id} type="button" className={filter === item.id ? "is-selected" : ""} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
              {item.label}
              {item.id === "unused" && totals.unusedBytes > 0 && <span>{formatBytes(totals.unusedBytes)}</span>}
            </button>
          ))}
        </div>
        <Input kind="search" size="sm" className="images-page__search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" aria-label="Search images by file name, prompt, or chat" />
        <PopupMenu
          label="Sort"
          portal
          placement="bottom-end"
          items={IMAGE_SORTS.map((item) => ({ id: item.id, label: item.label, icon: SORT_ICONS[item.id], onSelect: () => setSort(item.id) }))}
          trigger={(triggerProps) => (
            <button {...triggerProps} type="button" className="images-page__sort" aria-label={`Sort: ${sortLabel}`}>
              {sortLabel}<CaretDown size={12} />
            </button>
          )}
        />
      </div>

      {filter === "unused" && unusedImages.length > 0 && (
        <div className="images-page__notice">
          <p>These came from chats that were deleted, so nothing shows them anymore. Outpost clears them out on its own within a day.</p>
          <Button variant="secondary" size="sm" onClick={() => setConfirmIds(unusedImages.map((image) => image.id))}>
            <Trash size={14} />Delete all ({formatBytes(totals.unusedBytes)})
          </Button>
        </div>
      )}

      {groups.length ? groups.map((group) => (
        <section key={group.label || "all"} className="images-page__group" aria-label={group.label || "Images"}>
          {group.label && <h2>{group.label}</h2>}
          <div className={`images-page__grid${selecting ? " is-selecting" : ""}`}>
            {group.items.map((image) => {
              const index = visible.indexOf(image);
              return (
                <Tile
                  key={image.id}
                  image={image}
                  selecting={selecting}
                  selected={selected.has(image.id)}
                  lifted={openImage?.id === image.id}
                  imageRef={lightbox.register(index)}
                  onOpen={() => lightbox.open(index)}
                  onToggle={toggle}
                />
              );
            })}
          </div>
        </section>
      )) : (
        <p className="images-page__empty">No images match.</p>
      )}

      {selecting && (
        <div className="images-page__bulk popup-surface" role="region" aria-label="Selection">
          <span>{selected.size} selected · {formatBytes(selectedImages.reduce((sum, image) => sum + image.bytes, 0))}</span>
          <Button variant="text" onClick={() => setSelected(new Set(visible.map((image) => image.id)))}>Select all</Button>
          <Button variant="text" onClick={() => setSelected(new Set())}>Clear</Button>
          <Button variant="danger" size="sm" onClick={() => setConfirmIds([...selected])}><Trash size={14} />Delete</Button>
        </div>
      )}
      </>
      )}

      {openImage && (
        <ImageLightbox
          // The library's delete confirmation and undo toast sit above the viewer.
          topLayer={false}
          upscale={false}
          images={visible.map((image) => ({ src: image.src, name: image.name, meta: formatBytes(image.bytes), caption: lightboxCaption(image) }))}
          index={lightbox.openIndex}
          onIndex={lightbox.open}
          getSource={lightbox.getSource}
          onClose={lightbox.close}
          actions={(_, index) => {
            const image = visible[index];
            return (
              <>
                {image.usedIn.length > 0 && (
                  <button type="button" className="image-lightbox__icon" aria-label="Open chat" title={`Open chat: ${image.usedIn.map((item) => item.name).join(", ")}`} onClick={() => openChat(image)}>
                    <ChatCircle size={16} />
                  </button>
                )}
                {onSave && (
                  <button type="button" className="image-lightbox__icon" aria-label="Save as" title="Save as…" onClick={() => onSave(image)}>
                    <DownloadSimple size={16} />
                  </button>
                )}
                <button type="button" className="image-lightbox__icon" aria-label="Delete image" title="Delete image" onClick={() => setConfirmIds([image.id])}>
                  <Trash size={16} />
                </button>
              </>
            );
          }}
        />
      )}
      <MotionPresence exitToken="--modal-close-dur">{confirmIds && (
        <ConfirmDelete images={images.filter((image) => confirmIds.includes(image.id))} busy={deleting} onCancel={() => setConfirmIds(null)} onConfirm={confirmDelete} />
      )}</MotionPresence>
      {toast && (
        <Toast className="images-page__raised" title={toast.title} detail={toast.detail}>
          {toast.undo && (
            <Button variant="secondary" size="sm" onClick={() => { const undo = toast.undo; setToast(null); Promise.resolve(undo()).catch(() => {}); }}><ArrowCounterClockwise size={14} />Undo</Button>
          )}
        </Toast>
      )}
    </section>
    </>
  );
}

/**
 * The Images page with real data: the files main lists, matched to the chats
 * that show them. Delete moves the files to the image trash and marks every
 * reference deleted through `onSetDeleted(urls, deleted)`; Undo reverses both.
 */
export function ImagesLibrary({ bots, onSetDeleted, onOpenChat }) {
  const [files, setFiles] = useState(null);
  const [inlineRefs, setInlineRefs] = useState(() => new Map());
  const found = useMemo(() => collectChatImages(bots), [bots]);

  const load = useCallback(async () => {
    const result = await listLibraryImages();
    setFiles(result?.ok ? result.images || [] : []);
  }, []);
  useEffect(() => { load(); }, [load]);

  // Pictures pasted since launch are still inline data in memory; hash them to find their saved file.
  useEffect(() => {
    const pending = [...found.keys()].filter((url) => url.startsWith("data:") && !inlineRefs.has(url));
    if (!pending.length) return undefined;
    let cancelled = false;
    (async () => {
      const resolved = await Promise.all(pending.map((url) => inlineImageRef(url).catch(() => null)));
      if (cancelled) return;
      setInlineRefs((current) => {
        const next = new Map(current);
        pending.forEach((url, index) => next.set(url, resolved[index]));
        return next;
      });
    })();
    return () => { cancelled = true; };
  }, [found, inlineRefs]);

  const images = useMemo(() => (files ? buildImageLibrary(found, files, inlineRefs) : []), [found, files, inlineRefs]);

  async function deleteImages(removed) {
    const items = removed.map((image) => ({ kind: image.kind, name: image.fileName }));
    const urls = removed.flatMap((image) => image.urls);
    const result = await trashLibraryImages(items);
    if (!result?.ok) throw new Error(result?.error || "Could not delete those images.");
    if (urls.length) onSetDeleted?.(urls, true);
    const gone = new Set(removed.map((image) => image.id));
    setFiles((current) => (current || []).filter((file) => !gone.has(`${file.kind}/${file.name}`)));
    return {
      undo: async () => {
        await restoreLibraryImages(items);
        if (urls.length) onSetDeleted?.(urls, false);
        await load();
      },
    };
  }

  async function saveImage(image) {
    await saveLibraryImage({ kind: image.kind, name: image.fileName, fileName: image.name });
  }

  const debug = useImagesDebugPreview();
  if (debug.mode === "empty") return <ImagesPage images={[]} headerActions={debug.menu} />;
  if (debug.mode === "sample") {
    return <ImagesPage images={debug.images} loading={!debug.ready} now={debug.now} onDelete={debug.deleteImages} onOpenChat={() => {}} onSave={() => {}} headerActions={debug.menu} />;
  }
  return <ImagesPage images={images} loading={!files} onDelete={deleteImages} onOpenChat={onOpenChat} onSave={saveImage} headerActions={debug.menu} />;
}

const DEBUG_PREVIEW_KEY = "orbit-dev-images-preview";
const DEBUG_PREVIEWS = [
  { id: "real", label: "Real images", icon: ImagesIcon },
  { id: "sample", label: "Sample images", icon: Sparkle },
  { id: "empty", label: "Empty", icon: ImageBroken },
];

/**
 * Development only: a Debug menu in the Images header that swaps in the
 * /__qa/images sample set or the blank page, so either state can be checked in
 * the real app. Sample deletes stay in memory. Production builds drop it.
 */
function useDevImagesPreview() {
  const [mode, setMode] = useState(() => globalThis.localStorage?.getItem(DEBUG_PREVIEW_KEY) || "real");
  const [sample, setSample] = useState(null);

  useEffect(() => {
    if (mode !== "sample" || sample) return;
    import("./imagesSandbox.js").then(({ SANDBOX_IMAGES, SANDBOX_NOW }) => setSample({ images: SANDBOX_IMAGES, now: SANDBOX_NOW }));
  }, [mode, sample]);

  function choose(next) {
    setMode(next);
    globalThis.localStorage?.setItem(DEBUG_PREVIEW_KEY, next);
  }

  async function deleteImages(removed) {
    const ids = new Set(removed.map((image) => image.id));
    const before = sample;
    setSample((current) => ({ ...current, images: current.images.filter((image) => !ids.has(image.id)) }));
    return { undo: () => setSample(before) };
  }

  const label = DEBUG_PREVIEWS.find((item) => item.id === mode)?.label || "Real images";
  const menu = (
    <PopupMenu
      label="Images debug preview"
      portal
      placement="bottom-end"
      items={DEBUG_PREVIEWS.map((item) => ({ id: item.id, label: item.label, icon: item.icon, onSelect: () => choose(item.id) }))}
      trigger={(triggerProps) => (
        <button {...triggerProps} type="button" className="images-page__sort images-page__debug" title="Development builds only">
          Debug: {label}<CaretDown size={12} />
        </button>
      )}
    />
  );
  return { mode, menu, images: sample?.images || [], now: sample?.now, ready: Boolean(sample), deleteImages };
}

const NO_DEBUG_PREVIEW = { mode: "real", menu: null };
// Vite replaces import.meta.env.DEV with a constant, so production builds drop the debug menu and sample images.
const useImagesDebugPreview = import.meta.env.DEV ? useDevImagesPreview : () => NO_DEBUG_PREVIEW;

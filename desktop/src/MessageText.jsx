import { cloneElement, createContext, isValidElement, memo, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ArrowSquareOut, CaretLeft, CaretRight, Check, Copy, FilePdf, FileText, ImageSquare, SealCheck } from "@phosphor-icons/react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { citationMarkerRanges, groupCitationMarkerRanges, normalizeCitationUrl, withTrailingCitationMarkers } from "../electron/ai/search-citations.mjs";
import { chatFileKind } from "../electron/code/chat-file.mjs";
import { ChatMediaPlayer } from "./ChatMediaPlayer";
import { rehypeMedia } from "./markdownMedia";
import { useChatFilePreview } from "./ChatFilePreview";
import { CitationBadge } from "./CitationBadge";
import { openPath } from "./canvasClient";
import { localImagePath, looksLikeCodebaseFile, looksLikeLocalPath, markdownFilePath, markdownUrlTransform } from "./codebaseFilePath";
import { inspectLocalPath, listLocalEditors, openLocalPathWith, readCodeImage, revealLocalPath } from "./codeHost";
import { ContextMenu } from "./ContextMenu";
import { ImageLightbox, ThreadImageActions, useImageLightbox } from "./ImageLightbox.jsx";
import { fileLinkMenuItems, inlineCodeMenuItems } from "./inlineCodeMenu";
import { inlineCodeMenuIcon } from "./inlineCodeMenuIcons";
import { ComposerCapabilityChip } from "./ComposerMentionPicker";
import { remarkCodeLinks } from "./markdownCodeLinks";
import { IMAGE_GALLERY_TAG, remarkImageGallery } from "./markdownImageGallery";
import { proofSource, proofVideoUrl } from "./markdownProof";
import { formatCanvasTimestamp } from "./messageTime";
import { INLINE_CANVAS_TAG, inlineCanvasProps, remarkInlineCanvas } from "./markdownInlineCanvas";
import { InlineCanvas } from "./InlineCanvas";
import { REPLY_BUTTONS_TAG, remarkReplyButtons, replyButtonsProps } from "./markdownReplyButtons";
import { ProofVideo, isProofVideoSource } from "./ProofVideo.jsx";
import { Button } from "./Button";
import { MotionPresence, useMotionOpen } from "./Motion";
import { splitMarkdownBlocks } from "./markdownBlocks";
import { normalizeMarkdownTables } from "./markdownTables";
import { composerChipEntities, resolveInlineMentions, sameMentionBots } from "./messageMentions";
import { embedInlineTokens, splitTokenText } from "./messageTextTokens";
import { TeammateMentionBadge } from "./TeammateMentionBadge";
import { MessageTable } from "./MessageTable.jsx";

/** The chat's folder. Relative image paths in agent replies resolve against it. */
export const MessageFileRootContext = createContext("");

/** Chat-level actions for inline code, such as adding a path to the composer. */
export const MessageCodeActionsContext = createContext(null);

/**
 * Sends a ```reply button's text as the user's next message. `enabled` is
 * true only on the latest turn while nothing runs, so older replies stay
 * visible but cannot be sent again.
 */
export const MessageReplyContext = createContext(null);

function teammateFor(mention, bots) {
  return bots.find((bot) => bot.id === mention.id) || mention;
}

function trailingPunctuationAt(text, index) {
  return String(text || "").slice(index).match(/^[,.;:!?…]+/)?.[0] || "";
}

function mentionUnit(mention, bots, tone, punctuation = "") {
  return (
    <span className="message__mention-unit">
      <TeammateMentionBadge bot={teammateFor(mention, bots)} tone={tone} />
      {punctuation}
    </span>
  );
}

function replaceTokens(node, tokens) {
  if (!tokens.length || node == null || typeof node === "boolean") return node;
  if (typeof node === "string" || typeof node === "number") {
    const parts = splitTokenText(String(node), tokens);
    return parts.length === 1 ? parts[0] : parts;
  }
  if (Array.isArray(node)) {
    return node.flatMap((child) => {
      const next = replaceTokens(child, tokens);
      return Array.isArray(next) ? next : [next];
    });
  }
  if (isValidElement(node) && node.props.children != null) {
    return cloneElement(node, undefined, replaceTokens(node.props.children, tokens));
  }
  return node;
}

function citationForHref(href, citations = []) {
  const url = normalizeCitationUrl(href);
  if (!url) return null;
  const index = citations.findIndex((item) => normalizeCitationUrl(item.url) === url);
  return index >= 0 ? { citation: citations[index], index: index + 1 } : null;
}

function markdownText(children) {
  if (children == null || typeof children === "boolean") return "";
  if (typeof children === "string" || typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(markdownText).join("");
  if (isValidElement(children)) return markdownText(children.props.children);
  return "";
}

function isFencedCode(className) {
  return /\blanguage-/.test(String(className || ""));
}

function CodeBlock({ children, node: _node, ...props }) {
  const [copyState, setCopyState] = useState("idle");
  useEffect(() => {
    if (copyState === "idle") return undefined;
    const timer = setTimeout(() => setCopyState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [copyState]);
  async function copyCode() {
    try {
      await navigator.clipboard.writeText(markdownText(children));
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }
  return <div className="message__code-block">
    <div className="message__code-toolbar"><button type="button" className="message__code-copy" onClick={copyCode} aria-label="Copy code">
      {copyState === "copied" ? <Check size={14} /> : <Copy size={14} />}<span aria-live="polite">{copyState === "copied" ? "Copied" : copyState === "failed" ? "Try again" : "Copy"}</span>
    </button></div>
    <pre {...props}>{children}</pre>
  </div>;
}

/** Marks a reply whose label is cut off, on hover or focus, so only those show the whole reply in a tip. */
function markReplyCutOff(event) {
  const label = event.currentTarget.querySelector(".message__reply-label");
  event.currentTarget.toggleAttribute("data-cut-off", Boolean(label && label.scrollWidth > label.clientWidth));
}

/**
 * The numbered replies. `is-live` marks the group the composer's number keys
 * click. While it closes it takes no height, so the chat is already in its
 * final layout, and the replies fade where they were, the picked one last.
 */
function ReplyKeys({ options, enabled, onReply }) {
  const open = useMotionOpen();
  return (
    <div className={`message__reply-keys${open && enabled ? " is-live" : ""}${open ? "" : " is-closing"}`} inert={!open || undefined}>
      <div className="message__reply-keys-row" role="group" aria-label="Suggested replies">
        {options.map((text, index) => (
          <Button
            key={text}
            variant="ghost"
            size="sm"
            className="message__reply-key"
            disabled={!enabled}
            data-reply-key={index + 1}
            aria-keyshortcuts={String(index + 1)}
            onPointerEnter={markReplyCutOff}
            onFocus={markReplyCutOff}
            onClick={(event) => {
              event.currentTarget.setAttribute("data-picked", "");
              onReply(text);
            }}
          >
            <kbd aria-hidden="true">{index + 1}</kbd>
            <span className="message__reply-label">{text}</span>
            <span className="message__reply-tip" aria-hidden="true">{text}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}

/**
 * A ```reply block: each line is a numbered button that sends that line as the
 * user's reply, and its number sends it from an empty composer. The replies go
 * away once the turn is answered. Without a chat to send to, it stays a plain
 * code block.
 */
function ReplyButtons({ source, options, complete }) {
  const reply = useContext(MessageReplyContext);
  if (!reply?.onReply || !options.length) return <CodeBlock><code className="language-text">{source}</code></CodeBlock>;
  return (
    <MotionPresence exitToken="--duration-medium">
      {reply.answered ? null : <ReplyKeys options={options} enabled={Boolean(reply.enabled && complete)} onReply={reply.onReply} />}
    </MotionPresence>
  );
}

const FILE_ICONS = { image: ImageSquare, pdf: FilePdf };

export function FileLink({ path, root = "", placement, onOpenCodeFile, onPreview, className, children }) {
  const kind = chatFileKind(path);
  const Icon = FILE_ICONS[kind] || FileText;
  const menu = useInlineCodeMenu(path, onOpenCodeFile, true);
  const menuProps = {
    onContextMenu: menu.openMenu,
    onKeyDown(event) {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) menu.openMenu(event);
    },
  };
  if (kind === "audio" || kind === "video") {
    const label = markdownText(children) || path.split("/").at(-1);
    if (placement === "label") return <><span {...menuProps}>{label}</span>{menu.element}</>;
    return <>
      <span className="chat-media" {...menuProps}>
        {placement !== "controls" && <span className="chat-media__caption">{label}</span>}
        <ChatMediaPlayer key={root + "\n" + path} path={path} root={root} kind={kind} label={label} />
      </span>
      {menu.element}
    </>;
  }
  function open(event) {
    if (onOpenCodeFile && kind === "source") {
      onOpenCodeFile(path);
      return;
    }
    onPreview({ path, kind, opener: event.currentTarget, onOpenCodeFile });
  }
  return <>
    <button
      type="button"
      className={["message__file-link", className].filter(Boolean).join(" ")}
      title={path}
      onClick={open}
      {...menuProps}
    >
      <Icon size={16} className="message__file-link-icon" aria-hidden="true" />{children}
    </button>
    {menu.element}
  </>;
}

function MarkdownLink({ href, children, onOpenCodeFile, onOpenLink, onPreview, fileRoot = "", className, ...props }) {
  const filePath = markdownFilePath(href, markdownText(children));
  if (filePath && onPreview && (onOpenCodeFile || fileRoot || /^(?:~?\/|file:)/i.test(filePath))) {
    return <FileLink path={filePath} root={fileRoot} placement={props["data-media"]} onOpenCodeFile={onOpenCodeFile} onPreview={onPreview} className={className}>{children}</FileLink>;
  }
  if (props["data-media"] && props["data-media"] !== "label") return null;
  // Web links go to the host so they open in Outpost's Browser; Electron drops a bare http:// target="_blank".
  const openInHost = onOpenLink && /^https?:\/\//i.test(String(href || ""))
    ? (event) => { event.preventDefault(); onOpenLink(href, event); }
    : undefined;
  return <a href={href} target="_blank" rel="noreferrer" className={className} onClick={openInHost} {...props}>{children}</a>;
}

const localImageReads = new Map();

// A slide and its thumbnail mount together. Share their read only during this
// batch of effects, since a later reply can replace the file at the same path.
function readLocalImage(key, fileRoot, localPath) {
  if (!localImageReads.size) queueMicrotask(() => localImageReads.clear());
  if (!localImageReads.has(key)) {
    localImageReads.set(key, readCodeImage({ path: fileRoot, file: localPath }));
  }
  return localImageReads.get(key);
}

/**
 * Web and data URLs pass through. Each mounted preview keeps its own local
 * image until the path or retryKey changes, even as the reply streams.
 */
export function useLocalImageSource(src, fileRoot = "", retryKey = "") {
  const localPath = localImagePath(src);
  const [loaded, setLoaded] = useState({ key: "", dataUrl: "", failed: false });
  const key = localPath && (fileRoot || localPath.startsWith("/")) ? `${fileRoot}\n${localPath}` : "";
  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    readLocalImage(key, fileRoot, localPath).then((result) => {
      if (cancelled) return;
      setLoaded(result?.ok && result.dataUrl ? { key, dataUrl: result.dataUrl, failed: false } : { key, dataUrl: "", failed: true });
    });
    return () => {
      cancelled = true;
    };
  }, [key, fileRoot, localPath, retryKey]);
  if (!localPath) return { source: String(src || ""), localPath: "", failed: !src };
  if (!key) return { source: "", localPath, failed: true };
  return { source: loaded.key === key ? loaded.dataUrl : "", localPath, failed: loaded.key === key && loaded.failed };
}

/**
 * Shows markdown images. Web and inline images load directly; paths inside the
 * chat's folder load through the code host, since the renderer cannot read local files.
 */
function MessageImage({ src, alt, title, fileRoot, className = "", imageRef, onExpand, lifted = false }) {
  const { source, localPath, failed } = useLocalImageSource(src, fileRoot);
  const [brokenSource, setBrokenSource] = useState(null);
  const classes = ["message__image", className].filter(Boolean).join(" ");
  if (failed || brokenSource === source) {
    return <span className={["message__image-missing", className].filter(Boolean).join(" ")}>{alt || localPath || "Image"}</span>;
  }
  if (!source) return <span className={`${classes} message__image--loading`} role="img" aria-label={alt || "Loading image"} />;
  const image = <img ref={imageRef} className={classes} src={source} alt={alt || ""} title={title} loading="lazy" onError={() => setBrokenSource(source)} />;
  if (!onExpand) return image;
  return (
    <span className={`message__image-frame${lifted ? " is-lifted" : ""}`}>
      <button type="button" className="message__image-open" aria-label={alt ? `View ${alt} full size` : "View image full size"} onClick={onExpand}>
        {image}
      </button>
      <ThreadImageActions onExpand={onExpand} image={() => ({ src: source, localPath, fileRoot })} />
    </span>
  );
}

/** The thread image as it is shown, so the lightbox opens on exactly what loaded. */
function lightboxImage(element, image, fileRoot) {
  const localPath = localImagePath(image.src);
  const shown = element?.currentSrc || element?.getAttribute?.("src") || "";
  return { src: shown || (localPath ? "" : String(image.src || "")), alt: image.alt, localPath, fileRoot };
}

/** A lone markdown image that opens full window on click. */
function ExpandableMessageImage({ src, alt, title, fileRoot }) {
  const lightbox = useImageLightbox();
  const [shown, setShown] = useState(null);
  function expand() {
    const image = lightboxImage(lightbox.getSource(0), { src, alt }, fileRoot);
    if (!image.src) return;
    setShown(image);
    lightbox.open(0);
  }
  return (
    <>
      <MessageImage src={src} alt={alt} title={title} fileRoot={fileRoot} imageRef={lightbox.register(0)} onExpand={expand} lifted={lightbox.openIndex === 0} />
      {lightbox.openIndex === 0 && shown ? (
        <ImageLightbox images={[shown]} index={0} onIndex={() => {}} getSource={lightbox.getSource} onClose={lightbox.close} />
      ) : null}
    </>
  );
}

/**
 * A proof picture captured from a live page: the crop, then what it proves and the page
 * and time it came from, so the reader can check the claim at its source.
 * Spans, not a figure, because markdown can put it inside a paragraph.
 */
function ProofImage({ src, caption, proof, fileRoot, onOpenLink }) {
  const when = proof.capturedAt ? formatCanvasTimestamp(proof.capturedAt) : "";
  return (
    <span className="message__proof" role="figure" aria-label={caption || "Proof"}>
      <ExpandableMessageImage src={src} alt={caption} fileRoot={fileRoot} />
      <span className="message__proof-caption">
        {caption ? <span className="message__proof-claim">{caption}</span> : null}
        <span className="message__proof-source">
          <SealCheck size={14} weight="fill" aria-hidden="true" />
          <span>
            {proof.url ? (
              <MarkdownLink href={proof.url} onOpenLink={onOpenLink} className="message__proof-link">{proof.host}</MarkdownLink>
            ) : "Captured"}
            {when ? ` · ${when}` : ""}
          </span>
        </span>
      </span>
    </span>
  );
}

const GALLERY_KEYS = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

/**
 * Two or more images in a row: the selected image on a fixed-size stage, and a
 * thumbnail strip on the right that switches it. Every image stays mounted on
 * the stage, so switching never reloads or resizes anything, and only the strip
 * scrolls, never the conversation.
 */
function MessageImageGallery({ images, fileRoot }) {
  const [selected, setSelected] = useState(0);
  const strip = useRef(null);
  const thumbs = useRef([]);
  const index = Math.min(selected, images.length - 1);
  const currentPath = localImagePath(images[index].src);
  const lightbox = useImageLightbox();
  const [shown, setShown] = useState([]);

  function expand(imageIndex) {
    const list = images.map((image, itemIndex) => lightboxImage(lightbox.getSource(itemIndex), image, fileRoot));
    if (!list[imageIndex]?.src) return;
    setShown(list);
    lightbox.open(imageIndex);
  }

  function revealThumb(thumbIndex) {
    const list = strip.current;
    const thumb = thumbs.current[thumbIndex];
    if (!list || !thumb) return;
    const top = thumb.offsetTop;
    const bottom = top + thumb.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  function select(next, { focus = false } = {}) {
    const wrapped = (next + images.length) % images.length;
    setSelected(wrapped);
    revealThumb(wrapped);
    if (focus) thumbs.current[wrapped]?.focus({ preventScroll: true });
  }

  return (
    <div
      className="message__gallery"
      role="group"
      aria-label={`${images.length} images`}
      onKeyDown={(event) => {
        const step = GALLERY_KEYS[event.key];
        if (!step) return;
        event.preventDefault();
        select(index + step, { focus: event.target?.getAttribute?.("role") === "tab" });
      }}
    >
      <div className="message__gallery-stage">
        {images.map((image, imageIndex) => (
          <div
            key={`${imageIndex}:${image.src}`}
            className={`message__gallery-slide${imageIndex === index ? " is-active" : ""}`}
            aria-hidden={imageIndex !== index}
          >
            <MessageImage
              {...image}
              fileRoot={fileRoot}
              imageRef={lightbox.register(imageIndex)}
              className={lightbox.openIndex === imageIndex ? "is-lifted" : ""}
            />
          </div>
        ))}
        <button type="button" className="message__gallery-open" aria-label="View full size" tabIndex={-1} onClick={() => expand(index)} />
        <button type="button" className="message__gallery-nav message__gallery-nav--prev" aria-label="Previous image" onClick={() => select(index - 1)}>
          <CaretLeft size={16} weight="bold" />
        </button>
        <button type="button" className="message__gallery-nav message__gallery-nav--next" aria-label="Next image" onClick={() => select(index + 1)}>
          <CaretRight size={16} weight="bold" />
        </button>
        <span className="message__gallery-count" aria-live="polite">{index + 1} / {images.length}</span>
        <ThreadImageActions
          onExpand={() => expand(index)}
          image={() => ({ src: lightboxImage(lightbox.getSource(index), images[index], fileRoot).src, localPath: currentPath, fileRoot })}
        >
          {currentPath.startsWith("/") ? (
            <button type="button" className="message__gallery-action" aria-label="Open image" title="Open image" onClick={() => openPath(currentPath).catch(() => {})}>
              <ArrowSquareOut size={16} />
            </button>
          ) : null}
        </ThreadImageActions>
      </div>
      <div className="message__gallery-strip">
        <div ref={strip} className="message__gallery-thumbs" role="tablist" aria-orientation="vertical">
          {images.map((image, imageIndex) => (
            <button
              key={`${imageIndex}:${image.src}`}
              ref={(element) => { thumbs.current[imageIndex] = element; }}
              type="button"
              role="tab"
              className="message__gallery-thumb"
              aria-selected={imageIndex === index}
              aria-label={image.alt ? `Show ${image.alt}` : `Show image ${imageIndex + 1}`}
              tabIndex={imageIndex === index ? 0 : -1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => select(imageIndex)}
            >
              <MessageImage {...image} fileRoot={fileRoot} className="message__gallery-thumb-image" />
            </button>
          ))}
        </div>
      </div>
      {lightbox.openIndex >= 0 && shown.length ? (
        <ImageLightbox
          images={shown}
          index={lightbox.openIndex}
          onIndex={(next) => {
            select(next);
            lightbox.open(next);
          }}
          getSource={lightbox.getSource}
          onClose={lightbox.close}
        />
      ) : null}
    </div>
  );
}

function galleryImages(node) {
  return (node?.children || [])
    .filter((child) => child.type === "element" && child.tagName === "img")
    .map((child) => ({
      src: child.properties?.src || "",
      alt: child.properties?.alt || "",
      title: child.properties?.title || undefined,
    }));
}

/**
 * Right-click menu for inline code. Paths resolve against the chat's folder and
 * are checked on disk before the menu opens, so it never offers actions on a
 * missing file.
 */
function useInlineCodeMenu(text, onOpenCodeFile, fileLink = false) {
  const fileRoot = useContext(MessageFileRootContext);
  const codeActions = useContext(MessageCodeActionsContext);
  const [menu, setMenu] = useState(null);
  const request = useRef(0);

  async function openMenu(event) {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const point = event.type === "keydown" ? { x: rect.left, y: rect.bottom + 4 } : { x: event.clientX, y: event.clientY };
    const id = ++request.current;
    const target = fileLink || looksLikeLocalPath(text) ? await inspectLocalPath({ path: text, root: fileRoot }) : null;
    const editors = !fileLink && target?.exists ? await listLocalEditors() : [];
    if (id !== request.current) return;
    const items = fileLink ? fileLinkMenuItems(text, target) : inlineCodeMenuItems({
      text,
      target,
      root: fileRoot,
      editors,
      canOpenInOutpost: Boolean(onOpenCodeFile),
      canAddToMessage: Boolean(codeActions?.onAddToMessage),
    });
    setMenu({ point, target, items });
  }

  function runItem(item) {
    const path = menu?.target?.path || "";
    if (item.action === "copy") navigator.clipboard?.writeText(item.value).catch(() => {});
    if (item.action === "open") openPath(path).catch(() => {});
    if (item.action === "open-in-outpost") onOpenCodeFile?.(path);
    if (item.action === "reveal") revealLocalPath({ path });
    if (item.action === "editor") openLocalPathWith({ path, editorId: item.editorId });
    if (item.action === "add-to-message") codeActions?.onAddToMessage?.(item.value);
  }

  function menuItems(items) {
    return items.map((item) => ({
      id: item.id,
      label: item.label,
      icon: inlineCodeMenuIcon(item),
      separatorBefore: item.separatorBefore,
      submenu: item.submenu ? menuItems(item.submenu) : undefined,
      onSelect: () => runItem(item),
    }));
  }

  const element = <ContextMenu
    label={`${text} menu`}
    point={menu?.point || null}
    items={menu ? menuItems(menu.items) : []}
    onRequestClose={() => setMenu(null)}
  />;
  return { openMenu, element };
}

function FileAwareCode({ className, children, onOpenCodeFile, ...props }) {
  const text = markdownText(children);
  const inline = !isFencedCode(className);
  const menu = useInlineCodeMenu(text, onOpenCodeFile);
  if (onOpenCodeFile && inline && looksLikeCodebaseFile(text)) {
    return (
      <>
        <code
          {...props}
          className={[className, "message__file-code"].filter(Boolean).join(" ")}
          role="link"
          tabIndex={0}
          aria-haspopup="menu"
          onClick={(event) => {
            event.preventDefault();
            onOpenCodeFile(text);
          }}
          onContextMenu={menu.openMenu}
          onKeyDown={(event) => {
            if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
              menu.openMenu(event);
              return;
            }
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onOpenCodeFile(text);
            }
          }}
        >
          {children}
        </code>
        {menu.element}
      </>
    );
  }
  if (!inline) return <code className={className} {...props}>{children}</code>;
  return <>
    <code className={className} {...props} onContextMenu={menu.openMenu}>{children}</code>
    {menu.element}
  </>;
}

/**
 * Builds one stable set of markdown component types per MarkdownText instance.
 * The components read tokens, citations, and the file-open handler from `live`
 * at render time, so streaming updates reconcile the existing DOM instead of
 * remounting the whole markdown tree on every token.
 */
function withTokenComponents(live) {
  const wrap = (tag, Existing) => {
    const Tag = tag;
    return function TokenMarkdown({ children, node: _node, ...props }) {
      const next = replaceTokens(children, live.current.tokens);
      return Existing ? <Existing {...props}>{next}</Existing> : <Tag {...props}>{next}</Tag>;
    };
  };
  return {
    pre: CodeBlock,
    a: wrap("a", function CitationAwareLink({ href, children, node: _node, ...props }) {
      const match = citationForHref(href, live.current.citations);
      if (match) return <CitationBadge citations={[match.citation]} />;
      return <MarkdownLink href={href} onOpenCodeFile={live.current.onOpenCodeFile} onOpenLink={live.current.onOpenLink} onPreview={live.current.onPreview} fileRoot={live.current.fileRoot} {...props}>{children}</MarkdownLink>;
    }),
    table: function TokenTable({ children, node, ...props }) {
      return <MessageTable node={node} {...props}>{replaceTokens(children, live.current.tokens)}</MessageTable>;
    },
    p: wrap("p"),
    li: wrap("li"),
    strong: wrap("strong"),
    em: wrap("em"),
    h1: wrap("h1"),
    h2: wrap("h2"),
    h3: wrap("h3"),
    h4: wrap("h4"),
    blockquote: wrap("blockquote"),
    td: wrap("td"),
    th: wrap("th"),
    code: wrap("code", function TokenCode({ node: _node, ...props }) {
      return <FileAwareCode onOpenCodeFile={live.current.onOpenCodeFile} {...props} />;
    }),
    img: function MarkdownImage({ src, alt, title }) {
      const proof = proofSource(title);
      if (proof && isProofVideoSource(src)) {
        const link = proof.url ? <MarkdownLink href={proof.url} onOpenLink={live.current.onOpenLink} className="message__proof-link">{proof.host}</MarkdownLink> : null;
        return <ProofVideo src={proofVideoUrl(src)} caption={alt} when={proof.capturedAt ? formatCanvasTimestamp(proof.capturedAt) : ""} source={link} steps={proof.steps} />;
      }
      if (proof) return <ProofImage src={src} caption={alt} proof={proof} fileRoot={live.current.fileRoot} onOpenLink={live.current.onOpenLink} />;
      return <ExpandableMessageImage src={src} alt={alt} title={title} fileRoot={live.current.fileRoot} />;
    },
    [IMAGE_GALLERY_TAG]: function MarkdownImageGallery({ node }) {
      return <MessageImageGallery images={galleryImages(node)} fileRoot={live.current.fileRoot} />;
    },
    [INLINE_CANVAS_TAG]: function MarkdownInlineCanvas({ node }) {
      const { source, complete } = inlineCanvasProps(node);
      return <InlineCanvas source={source} complete={complete} fallback={<CodeBlock><code className="language-tsx">{source}</code></CodeBlock>} />;
    },
    [REPLY_BUTTONS_TAG]: function MarkdownReplyButtons({ node }) {
      return <ReplyButtons {...replyButtonsProps(node)} />;
    },
  };
}

const EMPTY_LIST = [];
const REHYPE_PLUGINS = [rehypeMedia];
const REMARK_PLUGINS = [remarkGfm, remarkImageGallery, remarkCodeLinks, remarkInlineCanvas, remarkReplyButtons];

/**
 * One part of a reply. A part whose text has not changed is not parsed again.
 * The other props are what its components read from `live` while they render,
 * so a change to any of them draws the part again.
 */
const MarkdownBlock = memo(function MarkdownBlock({ text, components }) {
  return (
    <Markdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} urlTransform={markdownUrlTransform} components={components}>
      {text}
    </Markdown>
  );
});

function MarkdownText({ text, tokens = EMPTY_LIST, citations = EMPTY_LIST, onOpenCodeFile, onOpenLink }) {
  const live = useRef(null);
  const fileRoot = useContext(MessageFileRootContext);
  const { open, preview } = useChatFilePreview(fileRoot);
  const openPreview = useRef(open);
  openPreview.current = open;
  const onPreview = useMemo(() => (...args) => openPreview.current(...args), []);
  live.current = { tokens, citations, onOpenCodeFile, onOpenLink, fileRoot, onPreview };
  const components = useMemo(() => withTokenComponents(live), []);
  const blocks = useMemo(() => splitMarkdownBlocks(normalizeMarkdownTables(text)), [text]);
  return (
    <div className="message__markdown">
      {blocks.map((block, index) => (
        <MarkdownBlock key={index} text={block} components={components} tokens={tokens} citations={citations} onOpenCodeFile={onOpenCodeFile} onOpenLink={onOpenLink} fileRoot={fileRoot} />
      ))}
      {preview}
    </div>
  );
}

function inlineReplacements(message, bots) {
  const text = String(message.text || "");
  const tone = message.author === "user" ? "light" : "dark";
  const inlineMentions = resolveInlineMentions(message, bots);
  if (inlineMentions.length) {
    const replacements = [];
    let cursor = 0;
    inlineMentions.forEach((mention) => {
      if (mention.start < cursor) return;
      const punctuation = trailingPunctuationAt(text, mention.end);
      replacements.push({
        start: mention.start,
        end: mention.end + punctuation.length,
        node: mentionUnit(mention, bots, tone, punctuation),
      });
      cursor = mention.end + punctuation.length;
    });
    return replacements;
  }
  const replacements = [];
  const { mentions, capabilities } = composerChipEntities(message);
  mentions.forEach((mention) => {
    const offset = mention.offset ?? 0;
    const punctuation = trailingPunctuationAt(text, offset);
    replacements.push({
      start: offset,
      end: offset + punctuation.length,
      node: mentionUnit(mention, bots, tone, punctuation),
    });
  });
  capabilities.forEach((capability) => {
    const offset = capability.offset ?? 0;
    replacements.push({
      start: offset,
      end: offset,
      node: (
        <span className="message__mention-unit">
          <ComposerCapabilityChip capability={capability} tone={tone} />
        </span>
      ),
    });
  });
  return replacements;
}

function citationReplacements(text, citations = []) {
  return groupCitationMarkerRanges(citationMarkerRanges(text, citations)).map((item) => ({
    start: item.start,
    end: item.end,
    node: <CitationBadge citations={item.citations} />,
  }));
}

function MessageTextView({ message = {}, bots = EMPTY_LIST, onOpenCodeFile, onOpenLink }) {
  const citations = Array.isArray(message.citations) ? message.citations : EMPTY_LIST;
  const text = withTrailingCitationMarkers(String(message.text || ""), citations);
  if (!text) return null;
  const { text: tokenized, tokens } = embedInlineTokens(text, [
    ...inlineReplacements({ ...message, text }, bots),
    ...citationReplacements(text, citations),
  ]);
  return <MarkdownText text={tokenized} tokens={tokens.length ? tokens : EMPTY_LIST} citations={citations} onOpenCodeFile={onOpenCodeFile} onOpenLink={onOpenLink} />;
}

export const MessageText = memo(MessageTextView, (previous, next) => (
  previous.message === next.message
  && previous.onOpenCodeFile === next.onOpenCodeFile
  && previous.onOpenLink === next.onOpenLink
  && sameMentionBots(previous.bots, next.bots)
));

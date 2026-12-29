import { useEffect, useRef, useState } from "react";
import { Check, CopySimple, DownloadSimple, GitBranch } from "@phosphor-icons/react";
import { botReplyImagePaths, botReplyMarkdown } from "./botReplyCopy";
import { copyChatImage, saveChatImages } from "./codeHost";
import { activityHeadingTimestamp } from "./messageTime";

/**
 * Reply actions. A reply with exactly one image copies the image itself; any
 * other reply copies its markdown. Replies with images also get a download
 * button that saves every image in the reply. `trailing` follows the actions,
 * such as the goal note on the reply that met a `/goal`.
 */
export function BotMessageFooter({ message, leading = null, trailing = null, onBranch, fileRoot = "" }) {
  const markdown = botReplyMarkdown(message);
  const images = botReplyImagePaths(markdown);
  const copiesImage = images.length === 1;
  const time = activityHeadingTimestamp(message);
  const [copied, setCopied] = useState(false);
  const [saveError, setSaveError] = useState("");
  const timerRef = useRef(0);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  if (!leading && !trailing && !markdown.trim() && !time) return null;

  async function copyResponse() {
    if (!markdown) return;
    try {
      if (copiesImage) {
        const result = await copyChatImage({ path: fileRoot, file: images[0] });
        if (!result?.ok) return;
      } else {
        await navigator.clipboard.writeText(markdown);
      }
    } catch {
      return;
    }
    setCopied(true);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1500);
  }

  async function downloadImages() {
    const result = await saveChatImages({ path: fileRoot, files: images });
    setSaveError(result?.ok ? "" : result?.error || "Could not save the images.");
  }

  const downloadLabel = images.length === 1 ? "Download image" : `Download ${images.length} images`;

  return (
    <div className="message__footer">
      {leading}
      {markdown.trim() ? (
        <button
          type="button"
          className={`icon-button message__copy${copied ? " is-copied" : ""}`}
          onClick={copyResponse}
          aria-label={copied ? "Copied" : copiesImage ? "Copy image" : "Copy response"}
          title={copiesImage ? "Copy image" : undefined}
        >
          <span className="message__copy-icon t-icon-swap" data-state={copied ? "b" : "a"} aria-hidden="true">
            <span className="t-icon" data-icon="a"><CopySimple size={14} /></span>
            <span className="t-icon" data-icon="b"><Check size={14} /></span>
          </span>
        </button>
      ) : null}
      {images.length ? (
        <button
          type="button"
          className="icon-button message__copy"
          onClick={downloadImages}
          aria-label={saveError ? `${downloadLabel}. ${saveError}` : downloadLabel}
          title={saveError || downloadLabel}
        >
          <DownloadSimple size={14} aria-hidden="true" />
        </button>
      ) : null}
      {onBranch && <button type="button" className="message__branch" onClick={onBranch} title="Start a separate conversation from this response" aria-label="Branch from here"><GitBranch size={14} /><span>Branch</span></button>}
      {trailing}
      {time ? <span className="message__time">{time}</span> : null}
    </div>
  );
}

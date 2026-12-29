import { useState } from "react";
import { citationDisplayName, citationFaviconUrl } from "../electron/ai/search-citations.mjs";

export function CitationBadge({ citations, citation }) {
  const sources = (Array.isArray(citations) && citations.length ? citations : citation ? [citation] : []).filter((item) => item?.url);
  const primary = sources[0];
  if (!primary) return null;
  const extra = Math.max(0, sources.length - 1);
  const name = citationDisplayName(primary);
  const icon = citationFaviconUrl(primary);
  const [iconFailed, setIconFailed] = useState(false);
  const detail = sources.map((item) => citationDisplayName(item)).join(", ");

  return (
    <a
      className="citation-badge"
      href={primary.url}
      target="_blank"
      rel="noreferrer"
      title={detail}
      aria-label={extra ? `${name} and ${extra} more sources` : `Source: ${name}`}
    >
      {icon && !iconFailed ? (
        <img className="citation-badge__icon" src={icon} alt="" onError={() => setIconFailed(true)} />
      ) : (
        <span className="citation-badge__icon citation-badge__icon--fallback" aria-hidden="true">{name.slice(0, 1)}</span>
      )}
      <span className="citation-badge__name">{name}</span>
      {extra > 0 ? <span className="citation-badge__more">+{extra}</span> : null}
    </a>
  );
}

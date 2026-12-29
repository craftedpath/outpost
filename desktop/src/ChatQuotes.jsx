import { Quotes, X } from "@phosphor-icons/react";
import { chatQuoteKey, chatQuoteLabel, normalizeChatQuotes } from "./chatQuotes.js";
import "./chatSelection.css";

/** One rendering for removable draft quotes and the context retained on messages. */
export function ChatQuotes({ quotes, onRemove, compact = false, disabled = false }) {
  const items = normalizeChatQuotes(quotes);
  if (!items.length) return null;
  return <div className={`chat-quotes${compact ? " is-compact" : ""}`} aria-label="Quoted context">
    {items.map((quote) => <div key={chatQuoteKey(quote)} className="chat-quotes__quote">
      <Quotes size={16} aria-hidden="true" />
      <div><span>{chatQuoteLabel(quote)}</span><p>{quote.text}</p></div>
      {onRemove && <button type="button" disabled={disabled} aria-label={`Remove quote: ${quote.text}`} onClick={() => onRemove(quote)}><X size={14} /></button>}
    </div>)}
  </div>;
}

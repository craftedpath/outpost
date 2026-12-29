import { InlineEvent } from "./InlineEvent";
import { modelFallbackNoticeCopy } from "./modelFallback.js";

export function ModelFallbackNotice({ message }) {
  const copy = modelFallbackNoticeCopy(message);
  return (
    <InlineEvent label={copy.label} value={copy.value} className="model-fallback-event" kind={message.fallbackAction === "switched" ? "fallback" : "fallback-used"} detailsLabel="Model fallback details">
      <p>{copy.detail}</p>
    </InlineEvent>
  );
}

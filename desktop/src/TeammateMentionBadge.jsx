import { X } from "@phosphor-icons/react";

export function TeammateMentionBadge({ bot = null, onRemove, tone = "dark" }) {
  if (!bot) return null;
  return (
    <span className={`mention-chip mention-chip--${tone}`} data-teammate-id={bot.id}>
      <span>{bot.name}</span>
      {onRemove && <button type="button" onClick={onRemove} aria-label={`Remove ${bot.name}`}><X size={12} weight="bold" /></button>}
    </span>
  );
}

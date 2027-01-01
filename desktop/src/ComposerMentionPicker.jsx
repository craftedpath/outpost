import { Cube, Infinity as Loop, Target, Plug, PuzzlePiece, Users, X } from "@phosphor-icons/react";
import { PopupSurface } from "./PopupSurface";
import { TeammateMentionBadge } from "./TeammateMentionBadge";

function SuggestionIcon({ item }) {
  if (item.kind === "command") return item.name === "/persistent" ? <Loop size={14} /> : <Target size={14} />;
  if (item.kind === "bot") return <Users size={14} />;
  if (item.kind === "skill") return <Cube size={14} />;
  if (item.kind === "mcp") return <Plug size={14} />;
  return <PuzzlePiece size={14} />;
}

export function ComposerMentionPicker({ sections = [], activeIndex = 0, onSelect, onClose, label = "Composer suggestions" }) {
  const populatedSections = sections.filter((section) => section.items?.length);
  if (!populatedSections.length) return null;
  let itemIndex = -1;

  return (
    <PopupSurface origin="bottom-left"
      className="composer-mention-picker"
      role="listbox"
      aria-label={label}
      onRequestClose={onClose}
    >
      {populatedSections.map((section) => <div className="composer-mention-picker__section" key={section.id}>
        <div className="composer-mention-picker__heading">{section.label}</div>
        {section.items.map((item) => {
          itemIndex += 1;
          const index = itemIndex;
          return <button
            key={`${item.kind}:${item.id}`}
            type="button"
            role="option"
            aria-selected={index === activeIndex}
            className={index === activeIndex ? "is-selected" : ""}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onSelect(item)}
          >
            <span className={`composer-mention-picker__avatar is-${item.kind}`}><SuggestionIcon item={item} /></span>
            <span className="composer-mention-picker__copy">
              <strong>{item.name}</strong>
              {item.description && <small>{item.description}</small>}
            </span>
          </button>;
        })}
      </div>)}
    </PopupSurface>
  );
}

export function ComposerMentionChip({ bot, onRemove, tone = "dark" }) {
  return <TeammateMentionBadge bot={bot} onRemove={onRemove} tone={tone} />;
}

export function ComposerCapabilityChip({ capability, onRemove, tone = "dark" }) {
  if (!capability) return null;
  // Composer entities carry kind; capabilities stored on sent messages carry type.
  const kind = capability.kind || capability.type;
  return <span className={`mention-chip mention-chip--capability mention-chip--${tone}`} data-capability-id={capability.id}>
    <span className="mention-chip__avatar">{kind === "skill" ? <Cube size={16} /> : kind === "mcp" ? <Plug size={16} /> : <PuzzlePiece size={16} />}</span>
    <span>{capability.name}</span>
    {onRemove && <button type="button" onClick={onRemove} aria-label={`Remove ${capability.name}`}><X size={12} weight="bold" /></button>}
  </span>;
}

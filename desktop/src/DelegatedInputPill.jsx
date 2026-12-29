import { PopupMenu } from "./PopupMenu";
import { delegatedInputPillLabel } from "./delegatedInput";

export function DelegatedInputPill({ items = [] }) {
  if (!items.length) return null;
  const label = delegatedInputPillLabel(items);
  if (items.length === 1) {
    return (
      <span className="workspace-header__input-need">
        <span className="workspace-header__input-need-dot" aria-hidden="true" />
        {label}
      </span>
    );
  }
  return (
    <PopupMenu
      label={label}
      portal
      placement="bottom-start"
      items={items.map((item) => ({
        id: item.id,
        label: `${item.askingBotName} needs input`,
      }))}
      trigger={(triggerProps, open) => (
        <button
          type="button"
          className={`workspace-header__input-need${open ? " is-open" : ""}`}
          aria-label={label}
          {...triggerProps}
        >
          <span className="workspace-header__input-need-dot" aria-hidden="true" />
          {label}
        </button>
      )}
    />
  );
}

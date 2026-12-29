/** Preserve Todo cards on messages saved before the menu bar popover was retired. */
export function WorkspaceBindingCard({ binding }) {
  if (!binding?.focus?.recordId) return null;
  const card = binding.display?.title ? binding.display : {
    title: binding.focus.title || binding.focus.recordId,
    meta: (binding.context || []).map((record) => record.title).filter(Boolean).join(" · "),
  };
  return (
    <div className="workspace-binding-card is-message" title={card.title}>
      <span className="workspace-binding-card__body">
        <span className="workspace-binding-card__title">{card.title}</span>
        {card.meta && <span className="workspace-binding-card__meta">{card.meta}</span>}
      </span>
    </div>
  );
}

/**
 * Shared pieces of a Settings page, taken from Settings > Models: a quiet
 * uppercase group heading with no divider, and rows with the title and one
 * line of detail on the left and a 220px control column on the right.
 */

/** A row's select has no room for option descriptions; the row's own line explains the choice. */
export function labelOnly(options) {
  return options.map(({ value, label }) => ({ value, label }));
}

/** A small set of choices shown side by side, for a row's control column. `options` are { value, label }. */
export function SettingsSegmented({ label, value, options, onChange, disabled = false }) {
  return (
    <div className="settings-segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          className={option.value === value ? "is-selected" : ""}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function SettingsGroupHeading({ id, action = null, children }) {
  return (
    <div className="settings-group-heading">
      <h2 id={id}>{children}</h2>
      {action}
    </div>
  );
}

export function SettingsGroup({ id, title, action = null, className = "", children }) {
  return (
    <section className={`app-settings-section settings-group ${className}`.trim()} aria-labelledby={id}>
      <SettingsGroupHeading id={id} action={action}>{title}</SettingsGroupHeading>
      {children}
    </section>
  );
}

export function SettingRow({ title, detail, className = "", children }) {
  return (
    <div className={`app-setting-row ${className}`.trim()}>
      <span><strong>{title}</strong>{detail ? <small>{detail}</small> : null}</span>
      <span className="settings-control">{children}</span>
    </div>
  );
}

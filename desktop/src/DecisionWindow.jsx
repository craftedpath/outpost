import { useEffect, useRef, useState } from "react";
import { ArrowElbowDownLeft, ArrowLeft, X } from "@phosphor-icons/react";
import { choiceLetter, CUSTOM_CHOICE_LABEL, isCustomChoiceLabel } from "./choicePrompt";
import { Input } from "./Input";
import { scheduleMotionExit } from "./motionTiming";

export function DecisionWindow({
  title,
  children = null,
  onDismiss,
  dismissible = true,
  dismissLabel = "Dismiss",
  options = [],
  allowCustom = false,
  customPlaceholder = "Type your own answer",
  onCustomSubmit,
  fields = [],
  busy = false,
  cancelable = false,
  error,
  docked = false,
  label = "Question from Outpost",
  confirmPick = false,
}) {
  const [custom, setCustom] = useState("");
  const [customOpen, setCustomOpen] = useState(false);
  const customInputRef = useRef(null);
  const writeInButtonRef = useRef(null);
  // confirmPick: a picked answer fills and draws a check, then answers after --decision-pick-dur (at once under reduced motion).
  const [pickedKey, setPickedKey] = useState("");
  const cancelPickRef = useRef(null);
  useEffect(() => () => cancelPickRef.current?.(), []);
  const [values, setValues] = useState(() => Object.fromEntries((fields || []).map((field) => [field.name, field.value || ""])));
  const hasWriteIn = options.some((option) => isCustomChoiceLabel(option.label));
  const visibleOptions = allowCustom && !hasWriteIn
    ? [...options, { key: choiceLetter(options.length), label: CUSTOM_CHOICE_LABEL }]
    : options;

  useEffect(() => {
    if (customOpen) customInputRef.current?.focus();
  }, [customOpen]);

  function fieldValues() {
    return Object.fromEntries((fields || []).map((field) => [field.name, String(values[field.name] || "").trim()]));
  }

  function closeCustom() {
    setCustomOpen(false);
    queueMicrotask(() => writeInButtonRef.current?.focus());
  }

  function submitCustom(event) {
    event.preventDefault();
    const value = custom.trim();
    if (!value || busy || !onCustomSubmit) return;
    onCustomSubmit(value);
  }

  function chooseOption(option) {
    if (allowCustom && isCustomChoiceLabel(option.label)) {
      setCustomOpen(true);
      return;
    }
    if (!confirmPick) {
      option.onClick?.(fieldValues());
      return;
    }
    if (pickedKey) return;
    const values = fieldValues();
    setPickedKey(option.key);
    cancelPickRef.current = scheduleMotionExit(() => option.onClick?.(values), "--decision-pick-dur");
  }

  function handleCardKeyDown(event) {
    if (event.key !== "Escape" || !customOpen) return;
    event.preventDefault();
    event.stopPropagation();
    closeCustom();
  }

  const optionButtons = (
    <div className="decision-window__options">
      {visibleOptions.map((option) => {
        const writeIn = allowCustom && isCustomChoiceLabel(option.label);
        return (
          <button
            key={option.key}
            ref={writeIn ? writeInButtonRef : undefined}
            type="button"
            className={`decision-window__option${option.danger ? " is-danger" : ""}${pickedKey === option.key ? " is-picked" : ""}`}
            onClick={() => chooseOption(option)}
            disabled={busy && !option.cancelable}
          >
            <span className="decision-window__badge" aria-hidden="true">{option.key}</span>
            <span className="decision-window__label">{busy && option.busyLabel ? option.busyLabel : option.label}</span>
          </button>
        );
      })}
    </div>
  );

  const card = (
    <div className={`decision-window${pickedKey ? " is-answering" : ""}`} onKeyDown={handleCardKeyDown}>
      <header className={`decision-window__header${customOpen ? " is-writing" : ""}`}>
        <p className="decision-window__title">{title}</p>
        {allowCustom ? (
          <button
            type="button"
            className="decision-window__back"
            onClick={closeCustom}
            disabled={busy || !customOpen}
            tabIndex={customOpen ? 0 : -1}
            aria-hidden={!customOpen}
            aria-label="Back to choices"
          >
            <ArrowLeft size={14} weight="bold" />
          </button>
        ) : null}
        {dismissible ? (
          <button
            type="button"
            className="decision-window__close"
            onClick={onDismiss}
            disabled={busy && !cancelable}
            aria-label={dismissLabel}
          >
            <X size={14} weight="bold" />
          </button>
        ) : null}
      </header>
      {children ? <div className="decision-window__content">{children}</div> : null}
      {fields.length ? (
        <div className="decision-window__fields">
          {fields.map((field) => (
            <label key={field.name} className="decision-window__field">
              {field.label ? <span className="decision-window__field-label">{field.label}</span> : null}
              {field.hint ? <span className="decision-window__hint">{field.hint}</span> : null}
              <Input
                kind="short"
                className="decision-window__input"
                type={field.type || "text"}
                value={values[field.name] || ""}
                onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))}
                placeholder={field.placeholder}
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                {...(field.type === "password" ? { "data-1p-ignore": "true", "data-lpignore": "true", "data-protonpass-ignore": "true", "data-bwignore": "true" } : {})}
                aria-label={field.label || field.placeholder || field.name}
              />
            </label>
          ))}
        </div>
      ) : null}
      {allowCustom ? (
        <div className={`decision-window__swap${customOpen ? " is-writing" : ""}`}>
          <div className="decision-window__pane decision-window__pane--choices" inert={customOpen || undefined} aria-hidden={customOpen || undefined}>
            <div className="decision-window__pane-inner">{optionButtons}</div>
          </div>
          <div className="decision-window__pane decision-window__pane--write" inert={!customOpen || undefined} aria-hidden={!customOpen || undefined}>
            <div className="decision-window__pane-inner">
              <form className="decision-window__custom" onSubmit={submitCustom}>
                <Input
                  ref={customInputRef}
                  kind="short"
                  className="decision-window__input"
                  value={custom}
                  onChange={(event) => setCustom(event.target.value)}
                  placeholder={customPlaceholder}
                  disabled={busy}
                  autoComplete="off"
                  aria-label={customPlaceholder}
                />
                <button
                  type="submit"
                  className="decision-window__enter"
                  disabled={busy || !custom.trim()}
                  tabIndex={-1}
                  aria-label="Press Enter to send"
                >
                  <ArrowElbowDownLeft size={14} weight="bold" />
                </button>
              </form>
            </div>
          </div>
        </div>
      ) : optionButtons}
      {error ? <p className="decision-window__error" role="alert">{error}</p> : null}
    </div>
  );

  if (!docked) return card;
  return (
    <article className="composer-choice" aria-label={label}>
      {card}
    </article>
  );
}

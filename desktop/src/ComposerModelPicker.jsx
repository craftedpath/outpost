import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CaretDown, CaretRight, Check, Lightning } from "@phosphor-icons/react";
import { ModelCatalog, compactModelLabel } from "./ModelCatalog";
import { MotionPresence } from "./Motion";
import { smartPopupPosition } from "./popupPlacement";
import { PopupSurface } from "./PopupSurface";
import { MODEL_EFFORTS, modelEffortOptions } from "./modeModels.js";
import { modelSpeedAvailability } from "./modelSpeed.js";

export { MODEL_EFFORTS };

export const MODEL_SPEEDS = [
  { value: "standard", label: "Standard", detail: "Default model throughput" },
  { value: "fast", label: "Fast", detail: "Prioritize response speed" },
];

const EXPANDED_WIDTH = 210;

export function ComposerModelPicker({
  providerId,
  providerLabel,
  value,
  groups = [],
  favoriteModels = [],
  onToggleFavorite = null,
  modelMenuActions = null,
  effort = "medium",
  speed = "standard",
  speedAvailability = null,
  onModelChange,
  onEffortChange,
  onSpeedChange,
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [requestedPane, setPane] = useState(null);
  const [portalPosition, setPortalPosition] = useState(null);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const wasOpenRef = useRef(false);
  const popupGroupId = useId();
  const selected = useMemo(() => groups.flatMap((group) => group.models.map((model) => ({ ...model, providerId: group.id, providerLabel: group.label }))).find((option) => option.providerId === providerId && option.value === value) || null, [groups, providerId, value]);
  const availability = speedAvailability || selected?.speedAvailability || modelSpeedAvailability(selected || {});
  const supportsFast = availability.status === "supported";
  const showSpeed = Boolean(selected) && supportsFast;
  const effortOptions = modelEffortOptions(selected);
  const showEffort = effortOptions.length > 0;
  const pane = (requestedPane === "speed" && !showSpeed) || (requestedPane === "effort" && !showEffort) ? null : requestedPane;
  const effectiveSpeed = supportsFast ? speed : "standard";
  const showLightning = supportsFast && speed === "fast";

  useEffect(() => {
    function close(event) {
      if (event.target?.closest?.(`[data-popup-group="${popupGroupId}"]`)) return;
      if (!rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
    }
    function escape(event) {
      if (event.key !== "Escape") return;
      if (document.querySelector(`.context-menu[data-popup-group="${popupGroupId}"]`)) return;
      setOpen(false);
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [popupGroupId]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const trigger = triggerRef.current;
    const justClosed = wasOpenRef.current && !open;
    wasOpenRef.current = open;
    if (!root || !trigger || open) return undefined;

    function measureHug() {
      root.style.removeProperty("--composer-model-picker-hug");
      const styles = window.getComputedStyle(trigger);
      const gap = Number.parseFloat(styles.columnGap || styles.gap) || 0;
      const padding = Number.parseFloat(styles.paddingLeft) + Number.parseFloat(styles.paddingRight);
      const children = [...trigger.children];
      const content = children.reduce((sum, node) => sum + node.getBoundingClientRect().width, 0);
      const width = Math.ceil(padding + content + Math.max(0, children.length - 1) * gap);
      root.style.setProperty("--composer-model-picker-hug", `${width}px`);
      root.style.setProperty("--composer-model-picker-open", `${Math.max(EXPANDED_WIDTH, width)}px`);
    }

    if (!justClosed) measureHug();
    // A measure taken before the app font loads is too narrow, so measure again once it has.
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled && !justClosed) measureHug();
    });
    window.addEventListener("resize", measureHug);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", measureHug);
    };
  }, [open, selected, showLightning, effort]);

  useLayoutEffect(() => {
    if (!open) return undefined;

    function positionPortal() {
      const rect = triggerRef.current?.getBoundingClientRect() || rootRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!rect || !menu) return;
      const width = Math.max(EXPANDED_WIDTH, Math.round(rect.width));
      setPortalPosition({
        ...smartPopupPosition(rect, {
          width,
          height: menu.scrollHeight || menu.getBoundingClientRect().height,
        }, {
          placement: "top-end",
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          maxHeight: 420,
        }),
        overflowY: "visible",
      });
    }

    positionPortal();
    window.addEventListener("resize", positionPortal);
    window.addEventListener("scroll", positionPortal, true);
    return () => {
      window.removeEventListener("resize", positionPortal);
      window.removeEventListener("scroll", positionPortal, true);
    };
  }, [open, pane, showSpeed]);

  useEffect(() => {
    if (selected && !supportsFast && speed === "fast") onSpeedChange("standard");
  }, [selected, supportsFast, speed, onSpeedChange]);

  const activeOptions = pane === "effort" ? effortOptions : MODEL_SPEEDS;
  const activeValue = pane === "effort" ? effort : effectiveSpeed;
  const effortLabel = effortOptions.find((item) => item.value === effort)?.label || (selected?.providerId === "grok-build" ? "Default" : "Medium");

  return (
    <div className={`composer-model-picker${open ? " is-open" : ""}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="composer-model-picker__trigger"
        disabled={disabled || !selected}
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setPane(null);
          setOpen((current) => !current);
        }}
        aria-label={`Choose model and provider${selected ? `, current model ${selected.label} on ${selected.providerLabel}${showEffort ? `, ${effortLabel} effort` : ""}${showSpeed ? `, ${effectiveSpeed === "fast" ? "Fast speed requested" : "Standard speed"}` : ""}` : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        {showLightning && <Lightning size={12} weight="fill" />}
        <strong>{selected ? compactModelLabel(selected.name || selected.label) : "No model"}</strong>
        {showEffort && <span className="composer-model-picker__effort">{effortLabel}</span>}
        <CaretDown size={14} weight="bold" />
      </button>

      <MotionPresence exitToken="--dropdown-close-dur">{open && createPortal((
        <PopupSurface ref={menuRef} className="composer-model-picker__menu is-portaled" role="dialog" aria-label="Model options" groupId={popupGroupId} onRequestClose={() => { setOpen(false); setPane(null); }} style={portalPosition || { visibility: "hidden" }}>
          <div className="composer-model-picker__body">
            <div className="composer-model-picker__sections" role="tablist" aria-label="Model controls">
              <button type="button" className={pane === "model" ? "is-selected" : ""} onPointerEnter={() => setPane("model")} onFocus={() => setPane("model")} onClick={() => setPane("model")}><strong>Model</strong><span>{selected ? compactModelLabel(selected.label) : "None"}<CaretRight size={14} /></span></button>
              {showEffort && <button type="button" className={pane === "effort" ? "is-selected" : ""} onPointerEnter={() => setPane("effort")} onFocus={() => setPane("effort")} onClick={() => setPane("effort")}><strong>Effort</strong><span>{effortLabel}<CaretRight size={14} /></span></button>}
              {showSpeed && <button type="button" className={pane === "speed" ? "is-selected" : ""} onPointerEnter={() => setPane("speed")} onFocus={() => setPane("speed")} onClick={() => setPane("speed")}><strong>Speed</strong><span>{MODEL_SPEEDS.find((item) => item.value === effectiveSpeed)?.label}<CaretRight size={14} /></span></button>}
            </div>

            <MotionPresence exitToken="--dropdown-close-dur">{pane && <PopupSurface className={`composer-model-picker__options${pane === "model" ? " is-models" : pane === "speed" ? " is-speed" : ""}`} groupId={popupGroupId} onRequestClose={() => { setOpen(false); setPane(null); }}>
              {pane === "model" ? (
                <ModelCatalog
                  groups={groups}
                  providerId={providerId}
                  value={value}
                  favoriteModels={favoriteModels}
                  onToggleFavorite={onToggleFavorite}
                  modelMenuActions={modelMenuActions}
                  popupGroupId={popupGroupId}
                  onSelect={(nextProviderId, nextModel) => { onModelChange(nextProviderId, nextModel); setOpen(false); }}
                />
              ) : <div className="composer-model-picker__option-list">{activeOptions.map((option) => (
                <button key={option.value} type="button" className={option.value === activeValue ? "is-selected" : ""} onClick={() => { pane === "effort" ? onEffortChange(option.value) : onSpeedChange(option.value); setOpen(false); }}><span><strong>{option.label}</strong><small>{option.detail}</small></span>{option.value === activeValue && <Check size={16} weight="bold" />}</button>
              ))}</div>}
            </PopupSurface>}</MotionPresence>
          </div>
        </PopupSurface>
      ), document.body)}</MotionPresence>
    </div>
  );
}

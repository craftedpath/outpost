import { Component, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowSquareOut, ArrowsClockwise, Cpu } from "@phosphor-icons/react";
import { MotionPresence, MotionTabs } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { ComposerToolbarButton } from "./ComposerToolbarButton";
import { UsageMeterList, UsageMeterSkeleton } from "./UsageMeter";
import { ProviderIcon } from "./ProviderIcon";
import { smartPopupPosition } from "./popupPlacement";
import { codexResetMessage, consumeCodexReset, expectedUsageRowCount, updatedAgo } from "./usageCheck";
import * as browserAiProvider from "./browserAiProviderClient";
import { cachedUsageSummary, useProviderUsage } from "./useProviderUsage";
import { codexSetupState } from "./codexSetup";
import { CodexSetupSteps } from "./CodexSetupSteps";

const RING_RADIUS = 7;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
const POPOVER_WIDTH = 340;

/** A small ring that fills with the tightest limit, or a dot when there is only spend. */
export function UsageRing({ percent, size = 18 }) {
  const filled = percent == null ? 0 : (Math.min(100, Math.max(0, percent)) / 100) * RING_LENGTH;
  return (
    <svg className="composer-usage__ring" width={size} height={size} viewBox="0 0 18 18" aria-hidden="true">
      <circle className="composer-usage__ring-track" cx="9" cy="9" r={RING_RADIUS} />
      {percent == null
        ? <circle className="composer-usage__ring-dot" cx="9" cy="9" r="2" />
        : <circle className="composer-usage__ring-fill" cx="9" cy="9" r={RING_RADIUS} strokeDasharray={`${filled} ${RING_LENGTH}`} transform="rotate(-90 9 9)" />}
    </svg>
  );
}

const RESET_CONFIRM_MS = 4000;

/**
 * The line under a provider's limits: the limit note, plus Codex's Reset
 * button or Claude Code's Extra usage link. Reset asks once by turning into
 * Confirm? in place; it goes back to Reset after four seconds or when the
 * popover closes or changes provider. One idempotency key covers an attempt
 * until Codex answers, so retrying after a timeout never spends two resets.
 */
function UsageLimitLine({ summary, providerId, applyData, refresh }) {
  const [step, setStep] = useState("idle");
  const [result, setResult] = useState(null);
  const attemptKey = useRef("");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const resetCredits = providerId === "openai-codex" ? summary?.resetCredits || 0 : 0;
  const extraUsageUrl = providerId === "claude-code" ? summary?.extraUsageUrl || "" : "";
  const text = result?.text || summary?.note || "";
  if (!text && !resetCredits && !extraUsageUrl) return null;

  function arm() {
    clearTimeout(timer.current);
    setStep("confirm");
    timer.current = setTimeout(() => setStep("idle"), RESET_CONFIRM_MS);
  }

  async function confirm() {
    clearTimeout(timer.current);
    setStep("working");
    if (!attemptKey.current) attemptKey.current = globalThis.crypto.randomUUID();
    try {
      const response = await consumeCodexReset(attemptKey.current, { browserClient: browserAiProvider });
      attemptKey.current = "";
      if (response?.usage) applyData(response.usage);
      else refresh({ force: true });
      setResult(codexResetMessage(response?.outcome, response?.usage));
    } catch (error) {
      setResult({ tone: "danger", text: error?.message || "Codex didn't answer the reset. Try again." });
    } finally {
      setStep("idle");
    }
  }

  function openExtraUsage() {
    if (globalThis.window?.outpost?.openExternal) globalThis.window.outpost.openExternal(extraUsageUrl);
    else globalThis.window?.open(extraUsageUrl, "_blank", "noopener");
  }

  const tone = result?.tone || summary?.noteTone || "neutral";
  const showReset = resetCredits > 0 && (!result || step !== "idle" || result.tone === "danger");
  return (
    <div className={`usage-popover__limit is-${tone}`}>
      {text && <p className="composer-usage__note">{text}</p>}
      {showReset && (step === "working"
        ? <button type="button" className="usage-popover__action" disabled><ArrowsClockwise size={12} weight="bold" className="is-spinning" aria-hidden="true" />Resetting</button>
        : step === "confirm"
          ? <button type="button" className="usage-popover__action is-primary" onClick={confirm} aria-label={`Confirm reset, uses 1 of ${resetCredits} ${resetCredits === 1 ? "reset" : "resets"}`}>Confirm?</button>
          : <button type="button" className="usage-popover__action" onClick={arm} aria-label={`Use a reset, ${resetCredits} left`}>Reset<small>{resetCredits}</small></button>)}
      {extraUsageUrl && <button type="button" className="usage-popover__action" onClick={openExtraUsage}>Extra usage<ArrowSquareOut size={12} aria-hidden="true" /></button>}
    </div>
  );
}

function samePosition(current, next) {
  if (!current || !next) return false;
  return Object.keys(next).every((key) => current[key] === next[key]) && Object.keys(current).length === Object.keys(next).length;
}

function usageStatus(usage) {
  if (usage.loading) return "Checking…";
  if (usage.error) return "Refresh failed";
  if (usage.fromPrintedLimits) return "Last known usage";
  return updatedAgo(usage.loadedAt);
}

/**
 * Keeps a usage failure inside the gauge: if anything in it throws, the ring
 * disappears for this session instead of taking the whole window down.
 */
class UsageGaugeBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error("Usage gauge failed", error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function ComposerUsageCheck(props) {
  return <UsageGaugeBoundary><ComposerUsageGauge {...props} /></UsageGaugeBoundary>;
}

/**
 * The composer usage gauge. The ring shows the tightest limit for the selected
 * run model's provider. Clicking it opens a popover laid out like the model
 * picker: a provider icon rail on the left and that provider's limits as bars
 * on the right, with Refresh and a link to Settings → Usage.
 */
function ComposerUsageGauge({ usage, providers = [], refreshKey = 0, onOpenDetails }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState(usage?.providerId || "");
  const [position, setPosition] = useState(null);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const popupGroupId = useId();
  const skeletonShownRef = useRef(false);
  const currentInList = providers.some((provider) => provider.id === usage?.providerId);
  const activeTab = providers.some((provider) => provider.id === tab) ? tab : (currentInList ? usage.providerId : providers[0]?.id || "");
  const tabUsage = useProviderUsage(activeTab, { available: open && Boolean(activeTab), refreshKey, model: activeTab === usage?.providerId ? usage?.model : null });

  useEffect(() => {
    if (!open) return undefined;
    function close(event) {
      if (!rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
    }
    function escape(event) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    function positionPopover() {
      const rect = triggerRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!rect || !menu) return;
      const next = smartPopupPosition(rect, { width: POPOVER_WIDTH, height: menu.scrollHeight || menu.getBoundingClientRect().height }, {
        placement: "top-end",
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        maxHeight: 440,
      });
      setPosition((current) => (samePosition(current, next) ? current : next));
    }
    positionPopover();
    window.addEventListener("resize", positionPopover);
    window.addEventListener("scroll", positionPopover, true);
    return () => {
      window.removeEventListener("resize", positionPopover);
      window.removeEventListener("scroll", positionPopover, true);
    };
  }, [open, activeTab, tabUsage.loadedAt, tabUsage.loading]);

  if (!providers.length) return null;
  // The user's codex can't report (not installed, signed out, or too old): hide the ring rather than show an empty one.
  if (usage?.providerId === "openai-codex" && !usage.summary && codexSetupState(usage.error)) return null;
  const ringSummary = usage?.supported ? usage.summary : null;
  const tone = ringSummary?.tone || "neutral";
  const ringLabel = usage?.supported ? usage.label : "Usage";
  const tabTone = tabUsage.summary?.tone || "neutral";
  const firstCheck = !tabUsage.summary && !tabUsage.error && (tabUsage.loading || !tabUsage.loadedAt);
  if (open && firstCheck) skeletonShownRef.current = true;
  const arriving = Boolean(tabUsage.summary) && skeletonShownRef.current;

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setTab(currentInList ? usage.providerId : activeTab);
    skeletonShownRef.current = false;
    setPosition(null);
    setOpen(true);
  }

  return (
    <div className={`composer-usage is-${tone}${usage?.loading ? " is-loading" : ""}`} ref={rootRef}>
      <ComposerToolbarButton
        ref={triggerRef}
        className="composer-usage__trigger"
        active={open}
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${ringSummary?.title || "Usage"}: ${ringLabel}. Show usage.`}
      >
        <UsageRing percent={ringSummary?.percent} />
      </ComposerToolbarButton>

      <MotionPresence exitToken="--dropdown-close-dur">{open && createPortal((
        <PopupSurface
          ref={menuRef}
          className="usage-popover"
          role="dialog"
          aria-label="Usage"
          groupId={popupGroupId}
          onRequestClose={() => setOpen(false)}
          style={position || { position: "fixed", visibility: "hidden" }}
        >
          <div className="usage-popover__body">
            {providers.length > 1 && (
              <MotionTabs className="usage-popover__rail" role="tablist" aria-label="Provider">
                {providers.map((provider) => {
                  const selected = provider.id === activeTab;
                  const inUse = provider.id === usage?.providerId;
                  const cachedTone = cachedUsageSummary(provider.id, { model: inUse ? usage?.model : null })?.tone;
                  return (
                    <button
                      key={provider.id}
                      type="button"
                      role="tab"
                      className={selected ? "is-selected" : ""}
                      aria-selected={selected}
                      aria-label={`${provider.label}${inUse ? ", in use" : ""}`}
                      title={`${provider.label}${inUse ? " (in use)" : ""}`}
                      onClick={() => { skeletonShownRef.current = false; setTab(provider.id); }}
                    >
                      <ProviderIcon providerId={provider.id} fallback={<Cpu size={20} aria-hidden="true" />} />
                      {(cachedTone === "warn" || cachedTone === "danger") && <span className={`usage-popover__alert is-${cachedTone}`} aria-hidden="true" />}
                    </button>
                  );
                })}
              </MotionTabs>
            )}
            <section className={`usage-popover__content is-${tabTone}`} aria-label={`${tabUsage.summary?.title || "Usage"}`} aria-busy={tabUsage.loading}>
              <header className="usage-popover__header">
                <span>
                  <strong>{providers.find((provider) => provider.id === activeTab)?.label || "Usage"}</strong>
                  {tabUsage.summary?.plan && <span className="usage-popover__plan">{tabUsage.summary.plan}</span>}
                </span>
                {activeTab === usage?.providerId && <small>In use</small>}
              </header>
              {firstCheck && <UsageMeterSkeleton count={expectedUsageRowCount(activeTab)} />}
              {tabUsage.summary?.rows?.length > 0 && <div className={arriving ? "usage-popover__rows is-arriving" : "usage-popover__rows"}><UsageMeterList rows={tabUsage.summary.rows} compact /></div>}
              {tabUsage.summary && <UsageLimitLine key={activeTab} summary={tabUsage.summary} providerId={activeTab} applyData={tabUsage.applyData} refresh={tabUsage.refresh} />}
              {!tabUsage.summary && !tabUsage.error && !firstCheck && <p className="composer-usage__note">No usage reported yet.</p>}
              {codexSetupState(tabUsage.error) && activeTab === "openai-codex"
                ? <CodexSetupSteps state={codexSetupState(tabUsage.error)} />
                : tabUsage.error && !tabUsage.summary && <p className="composer-usage__error">{tabUsage.error}</p>}
              <footer className="usage-popover__footer">
                <span role="status" title={tabUsage.error || undefined}>{usageStatus(tabUsage)}</span>
                <span>
                  <button type="button" className={tabUsage.loading ? "is-spinning" : ""} onClick={() => tabUsage.refresh({ force: true })} disabled={tabUsage.loading} aria-label="Refresh usage"><ArrowsClockwise size={14} weight="bold" /></button>
                  <button type="button" onClick={() => { onOpenDetails?.(activeTab); setOpen(false); }}>Full usage</button>
                </span>
              </footer>
            </section>
          </div>
        </PopupSurface>
      ), document.body)}</MotionPresence>
    </div>
  );
}

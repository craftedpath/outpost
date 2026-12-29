import { useCallback, useEffect, useState } from "react";
import { CaretRight, CheckCircle } from "@phosphor-icons/react";
import { Button } from "./Button";
import { MotionToggle } from "./Motion";

/** The macOS permissions Cua Driver needs, and the System Settings pane for each. */
const PERMISSIONS = [
  { key: "accessibility", pane: "Accessibility", title: "Accessibility", detail: "Lets Outpost click and type in other apps." },
  { key: "screenRecording", pane: "ScreenCapture", title: "Screen Recording", detail: "Lets Outpost see other apps' windows. macOS may ask you to reopen Outpost after you allow it." },
];

/** The settings page and first run share the saved switch and live macOS permissions. */
export function useComputerUse(api) {
  const [state, setState] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    if (!api?.computerUseState) return;
    try {
      setState(await api.computerUseState());
      setError("");
    } catch (failure) {
      setError(failure.message || "Could not read computer use.");
    }
  }, [api]);

  useEffect(() => {
    refresh();
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  async function run(action) {
    setSaving(true);
    setError("");
    try {
      return await action();
    } catch (failure) {
      setError(failure.message || "Computer use could not be changed.");
    } finally {
      setSaving(false);
    }
  }

  function setEnabled(enabled) {
    return run(async () => {
      const next = await api.setComputerUse({ enabled });
      setState(next);
      return next;
    });
  }

  function allow(pane) {
    return run(async () => {
      await api.requestCuaPermissions();
      await api.openCuaPermissionSettings(pane);
      await refresh();
    });
  }

  return { state, saving, error, setEnabled, allow, refresh };
}

export function ComputerUsePermissions({ computer: { state, saving, allow } }) {
  return PERMISSIONS.map((permission) => {
    const granted = Boolean(state.permissions?.[permission.key]);
    return (
      <div className="app-setting-row" key={permission.key}>
        <span><strong>{permission.title}</strong><small>{permission.detail}</small></span>
        {granted
          ? <span className="computer-use-settings__granted"><CheckCircle size={16} weight="fill" aria-hidden="true" />Allowed</span>
          : (
            <Button size="sm" disabled={saving} aria-label={`Allow ${permission.title}`} onClick={() => allow(permission.pane)}>Allow</Button>
          )}
      </div>
    );
  });
}

/**
 * Settings > Computer Use: one switch for letting agents control other apps
 * through Cua Driver, off by default because it reaches past Outpost's browser.
 * While it is on, the rows show what macOS has granted.
 */
export function ComputerUseSettings({ onOpenPermissions }) {
  const computer = useComputerUse(window.outpost);
  const { state, saving, error } = computer;
  if (!state) return <header><h1>Computer Use</h1>{error && <p role="alert">{error}</p>}</header>;
  const enabled = Boolean(state.enabled);
  return (
    <>
      <header><h1>Computer Use</h1><p>Let agents use the other apps on this Mac the way you would. Browser Use covers web pages; this goes further.</p></header>
      <section className="app-settings-section app-settings-section--rows-only computer-use-settings">
        <div className="app-setting-row">
          <span>
            <strong>Allow computer use</strong>
            <small>Agents can see your screen and click and type in any app except Outpost, including apps where one click sends, buys, or deletes. Outpost asks before bringing an app to the front.</small>
          </span>
          <MotionToggle
            className={`toggle${enabled ? " is-on" : ""}`}
            disabled={saving || !state.available}
            onClick={() => computer.setEnabled(!enabled)}
            aria-label="Toggle Allow computer use"
            aria-pressed={enabled}
          ><span /></MotionToggle>
        </div>
        {!state.available ? <p className="ai-model-settings__error" role="alert">{state.error || "Computer use is not available on this computer."}</p> : null}
        {error ? <p className="ai-model-settings__error" role="alert">{error}</p> : null}
        {enabled && state.available ? <ComputerUsePermissions computer={computer} /> : null}
        {enabled ? (
          <button type="button" className="app-setting-row app-setting-row--link" onClick={onOpenPermissions}>
            <span><strong>Approvals</strong><small>Choose when Outpost asks before an agent controls another app.</small></span>
            <CaretRight size={16} aria-hidden="true" />
          </button>
        ) : null}
      </section>
    </>
  );
}

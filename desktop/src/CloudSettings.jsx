import { useCallback, useEffect, useState } from "react";
import { Button } from "./Button";
import { CodeTerminalPanel } from "./CodeTerminalPanel";
import { Input } from "./Input";
import { SettingRow, SettingsGroup, SettingsSegmented } from "./SettingsLayout";
import { PASSWORD_MANAGER_IGNORE } from "./SecretsSettings";
import { openExternal } from "./canvasClient";
import { cloudStatus, deleteCloudMachine, onCloudChanged, onCloudSignInPhase, saveCloudKey, setCloudCodex, setCloudLimit, setCloudPi, setCloudPiLimit, signInToCloud, signOutOfCloud } from "./cloudClient.js";

const LIMITS = [10, 25, 50, 100].map((usd) => ({ value: usd, label: `$${usd}` }));
const MESSAGE_LIMITS = [1, 5, 10, 25].map((usd) => ({ value: usd, label: `$${usd}` }));
const MACHINE_STATES = { running: "Running", paused: "Asleep, not billed for running time", missing: "Gone. The next message starts a new one" };

const day = (time) => new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** Settings > Cloud. Sets up threads that run on the user's own E2B machines, and shows what they cost. */
export function CloudSettings() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [key, setKey] = useState("");
  const [replacingKey, setReplacingKey] = useState(false);
  const [busy, setBusy] = useState("");
  const [signInId, setSignInId] = useState("");
  const [phase, setPhase] = useState("");
  const [confirming, setConfirming] = useState("");

  const refresh = useCallback(async () => {
    try { setStatus(await cloudStatus({ refresh: true })); } catch (failure) { setError(failure.message); }
  }, []);
  useEffect(() => {
    void refresh();
    return onCloudChanged(refresh);
  }, [refresh]);
  useEffect(() => onCloudSignInPhase(setPhase), []);

  async function act(name, task) {
    setBusy(name);
    setError("");
    try {
      await task();
      await refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy("");
    }
  }

  const startSignIn = useCallback(async (request) => {
    try { return await signInToCloud(request); } catch (failure) { return { ok: false, error: failure.message }; } finally { setPhase(""); }
  }, []);

  const signedInAt = status?.signedInAt;
  // A finished sign-in closes its terminal.
  useEffect(() => { setSignInId(""); }, [signedInAt]);

  if (!status) return <header><h1>Cloud</h1>{error ? <p role="alert">{error}</p> : <p>Loading…</p>}</header>;
  const editingKey = !status.hasKey || replacingKey;

  return (
    <>
      <header>
        <h1>Cloud</h1>
        <p>Run a thread on its own Linux machine so it keeps working while your Mac sleeps. Machines run on your E2B account and hold a copy of the thread's project. Changes come back to the thread's branch after each turn.</p>
      </header>
      <div className="cloud-settings">
        {error || status.problem ? <p className="secrets-settings__error cloud-settings__error" role="alert">{error || status.problem}</p> : null}

        <SettingsGroup id="cloud-setup" className="secrets-settings" title="Setup">
          <SettingRow title="E2B key" detail={editingKey ? "Create one at e2b.dev under API Keys. It is encrypted on this Mac." : "Saved, encrypted on this Mac."}>
            {editingKey ? (
              <form className="cloud-settings__key" autoComplete="off" onSubmit={(event) => {
                event.preventDefault();
                void act("key", async () => { await saveCloudKey(key); setKey(""); setReplacingKey(false); });
              }}>
                <Input type="password" aria-label="E2B key" value={key} onChange={(event) => setKey(event.target.value)} placeholder="Paste the key" autoComplete="off" spellCheck={false} {...PASSWORD_MANAGER_IGNORE} />
                <Button type="submit" size="sm" variant="primary" disabled={!key.trim() || busy === "key"}>Save</Button>
                {replacingKey ? <Button size="sm" onClick={() => setReplacingKey(false)}>Cancel</Button> : null}
              </form>
            ) : <Button size="sm" onClick={() => setReplacingKey(true)}>Replace</Button>}
          </SettingRow>
          <SettingRow title="Claude Code" detail={signedInAt ? `Signed in ${day(signedInAt)}. The sign-in is kept on your cloud machines and lasts a year.` : "Sign in once with your own Claude account, in a terminal on your cloud machine. Outpost does not receive the sign-in."}>
            {signedInAt && !signInId ? <Button size="sm" disabled={busy === "sign-out"} onClick={() => act("sign-out", signOutOfCloud)}>Sign out</Button> : null}
            {signInId
              ? <Button size="sm" onClick={() => { setSignInId(""); setPhase(""); }}>Cancel</Button>
              : <Button size="sm" variant={signedInAt ? undefined : "primary"} disabled={!status.hasKey} onClick={() => { setPhase("Starting a cloud machine"); setSignInId(`cloud-sign-in-${Date.now()}`); }}>{signedInAt ? "Sign in again" : "Sign in"}</Button>}
          </SettingRow>
          <SettingRow title="Codex" detail="Uses your ChatGPT sign-in from Settings › Models, which your Mac keeps up to date. A temporary pass is stored in your E2B account, which adds it to requests to ChatGPT. Your cloud machines never see it. Turning this off deletes it.">
            <Button size="sm" variant={status.codexAt ? undefined : "primary"} disabled={!status.hasKey || busy === "codex"} onClick={() => act("codex", () => setCloudCodex(!status.codexAt))}>{status.codexAt ? "Turn off" : "Turn on"}</Button>
          </SettingRow>
          <SettingRow title="API keys" detail="Uses your keys from Settings › Models, such as OpenRouter or OpenAI. A thread's key is stored in your E2B account, which adds it to requests to that provider during a turn. Your cloud machines never see it. Turning this off deletes the stored keys.">
            <Button size="sm" variant={status.piAt ? undefined : "primary"} disabled={!status.hasKey || busy === "pi"} onClick={() => act("pi", () => setCloudPi(!status.piAt))}>{status.piAt ? "Turn off" : "Turn on"}</Button>
          </SettingRow>
          {signInId ? (
            <div className="cloud-settings__terminal">
              {phase ? <p role="status">{phase}…</p> : null}
              <CodeTerminalPanel cloudSignIn key={signInId} sessionId={signInId} startSession={startSignIn} onOpenLink={(href) => { void openExternal(href); }} />
            </div>
          ) : null}
        </SettingsGroup>

        <SettingsGroup id="cloud-spending" title="Spending">
          <SettingRow title="This month" detail="Outpost's estimate from running time at E2B's list price, about $0.33 an hour. Your E2B bill is the exact figure.">${status.monthUsd.toFixed(2)}</SettingRow>
          <SettingRow title="Monthly limit" detail="New cloud turns stop at this amount.">
            <SettingsSegmented label="Monthly limit" value={status.limitUsd} options={LIMITS} onChange={(usd) => act("limit", () => setCloudLimit(usd))} />
          </SettingRow>
          {status.piAt ? (
            <SettingRow title="API key limit per message" detail="A cloud message on your own API key stops when its model calls reach this amount. Models without a listed price are not counted, and your provider's bill is the exact figure.">
              <SettingsSegmented label="API key limit per message" value={status.piLimitUsd} options={MESSAGE_LIMITS} onChange={(usd) => act("pi-limit", () => setCloudPiLimit(usd))} />
            </SettingRow>
          ) : null}
        </SettingsGroup>

        <SettingsGroup id="cloud-machines" className="secrets-settings" title="Machines">
          {status.machines.length ? status.machines.map((machine) => (
            <SettingRow key={machine.root} title={machine.project} detail={`${machine.branch} · ${MACHINE_STATES[machine.state] || machine.state}`}>
              {confirming === machine.root ? (
                <>
                  <Button size="sm" onClick={() => setConfirming("")}>Keep</Button>
                  <Button size="sm" variant="danger" disabled={busy === machine.root} onClick={() => act(machine.root, () => deleteCloudMachine(machine.root))}>{busy === machine.root ? "Deleting…" : "Delete machine"}</Button>
                </>
              ) : <Button size="sm" onClick={() => setConfirming(machine.root)}>Delete</Button>}
            </SettingRow>
          )) : <p className="secrets-settings__empty">No machines. A cloud thread starts one, and it goes away when you merge or discard the thread's branch.</p>}
        </SettingsGroup>
      </div>
    </>
  );
}

import { ArrowSquareOut, CaretRight, CheckCircle, Cloud, DeviceMobile, GlobeHemisphereWest, LockSimple, WifiHigh } from "@phosphor-icons/react";
import qrcode from "qrcode-generator";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "./Button";
import { MotionToggle } from "./Motion";
import { SettingRow, SettingsGroup } from "./SettingsLayout";
import { openExternal } from "./canvasClient";
import { mobileSocketUrl } from "./mobileConnection";
import { powerHints } from "./mobilePowerHints";
import "./mobileSettings.css";

const METHODS = [
  { id: "lan", title: "Same Wi-Fi", detail: "On this network only", icon: WifiHigh },
  { id: "tailscale", title: "Tailscale", detail: "Wi-Fi and cellular", icon: GlobeHemisphereWest },
  { id: "relay", title: "Cloudflare", detail: "Your own relay, no VPN", icon: Cloud },
];

/** SVG path for a QR code, one square per dark module, drawn in currentColor. */
export function qrModulePath(text) {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const count = qr.getModuleCount();
  let path = "";
  for (let row = 0; row < count; row += 1) {
    for (let column = 0; column < count; column += 1) {
      if (qr.isDark(row, column)) path += `M${column} ${row}h1v1h-1z`;
    }
  }
  return { path, count };
}

function QrCode({ text, label }) {
  const { path, count } = useMemo(() => qrModulePath(text), [text]);
  const quiet = 4;
  return (
    <svg className="mobile-pairing__qr" viewBox={`${-quiet} ${-quiet} ${count + quiet * 2} ${count + quiet * 2}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect x={-quiet} y={-quiet} width={count + quiet * 2} height={count + quiet * 2} fill="var(--guest-paper)" />
      <path d={path} fill="var(--document-ink)" />
    </svg>
  );
}

export function lastSeenText(device, now = Date.now()) {
  if (device.connected) {
    const via = { lan: "Wi-Fi / LAN", tailscale: "Tailscale", relay: "relay" }[device.connection];
    return via ? `Connected via ${via}` : "Connected now";
  }
  const seen = Date.parse(device.lastSeenAt || device.pairedAt || "");
  if (!Number.isFinite(seen)) return "Not connected yet";
  const minutes = Math.round((now - seen) / 60_000);
  if (minutes < 1) return "Seen just now";
  if (minutes < 60) return `Seen ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Seen ${hours} h ago`;
  return `Seen ${new Date(seen).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

function countdown(expiresAt, now) {
  const seconds = Math.max(0, Math.round((expiresAt - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function PairingCode({ pairing, method, cancel, busy }) {
  const [now, setNow] = useState(Date.now);
  const [copied, setCopied] = useState("");
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (now >= pairing.expiresAt) return <p role="status">This code expired.</p>;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(pairing.link);
      setCopied("Copied");
    } catch {
      setCopied("Copy failed");
    }
  }

  return <div className="mobile-pairing__card">
    <QrCode text={pairing.link} label="Outpost pairing code" />
    <div className="mobile-pairing__copy">
      <strong>Pair your iPhone</strong>
      <p>{method === "lan" ? "Join the same Wi-Fi network as this Mac. " :
        method === "tailscale" ? "Keep Tailscale on for both devices. " : "Your relay is ready. "}
        Open Outpost on your iPhone and scan this code.</p>
      <small>One-time code expires in <span className="mobile-pairing__timer">{countdown(pairing.expiresAt, now)}</span></small>
      <div className="mobile-pairing__actions">
        <Button size="sm" onClick={copyLink}>{copied || "Copy link"}</Button>
        <Button variant="text" onClick={cancel} disabled={busy}>Cancel</Button>
      </div>
    </div>
  </div>;
}

function RelaySetup({ saved, busy, onSave, run }) {
  const [url, setUrl] = useState(saved);
  const [folder, setFolder] = useState("");
  const [copied, setCopied] = useState(false);
  const command = `cd '${folder.replaceAll("'", "'\\''")}' && npx wrangler@4.149.0 deploy`;
  return <form className="mobile-guide" onSubmit={event => {
    event.preventDefault();
    onSave({ mode: "relay", relayUrl: url });
  }}>
    <h2>Set up your Cloudflare relay</h2>
    {folder ? <>
      <p>Run this command in Terminal to deploy the relay to your Cloudflare account. Sign in when prompted, then paste the Worker URL below.</p>
      <code>{command}</code>
      <div className="mobile-actions">
        <Button disabled={busy} onClick={() => run(async () => {
          await navigator.clipboard.writeText(command);
          setCopied(true);
        })}>{copied ? "Copied" : "Copy deploy command"}</Button>
      </div>
    </> : <>
      <p>Save the relay files to this Mac, then deploy them with Node.js and a Cloudflare account. Already have a relay? Paste its address below.</p>
      <div className="mobile-actions">
        <Button disabled={busy} onClick={() => run(async () => {
          const directory = await window.outpost.exportRemoteRelay();
          if (directory) setFolder(directory);
        })}>Save relay files</Button>
      </div>
    </>}
    <label htmlFor="mobile-relay">Worker URL</label>
    <div className="mobile-actions">
      <input id="mobile-relay" className="ow-input ow-input--short" value={url} spellCheck={false}
        placeholder="https://relay.example.workers.dev" onChange={event => setUrl(event.target.value)} />
      <Button variant="primary" type="submit" disabled={busy || !url.trim()}>Use relay</Button>
    </div>
  </form>;
}

function DirectOptions({ status, method, busy, onSave }) {
  const [address, setAddress] = useState(method === status.directKind ? status.directUrl : "");
  const [port, setPort] = useState(String(status.port));
  const candidates = status.candidates.filter(candidate => candidate.kind === method);
  return <form onSubmit={event => {
    event.preventDefault();
    onSave({ mode: "direct", directKind: method, directUrl: address, port: Number(port) });
  }}>
    <SettingRow title="Port" detail="Outpost listens on this port for your iPhone.">
      <input aria-label="Port" className="ow-input ow-input--short" type="number" required min="1024" max="65535"
        value={port} onChange={event => setPort(event.target.value)} />
    </SettingRow>
    <SettingRow title="Connection address" detail="Leave blank for automatic detection. A custom address overrides the address in the pairing code.">
      <input className="ow-input ow-input--short" value={address} aria-label="Connection address" spellCheck={false}
        placeholder={candidates[0]?.url || "ws:// or wss://"} onChange={event => setAddress(event.target.value)} />
    </SettingRow>
    <div className="mobile-actions">
      {candidates.length > 1 && candidates.map(candidate => <Button key={candidate.url} size="sm"
        onClick={() => setAddress(candidate.url)}>{candidate.label}</Button>)}
      <Button size="sm" type="submit" disabled={busy}>Save connection</Button>
    </div>
  </form>;
}

function Toggle({ label, value, disabled, onClick }) {
  return <MotionToggle className={value ? "toggle is-on" : "toggle"} aria-label={label} disabled={disabled} onClick={onClick} />;
}

export function MobileSettings() {
  const [status, setStatus] = useState(null);
  const [draft, setDraft] = useState(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [requestCode, setRequestCode] = useState(false);
  const previousCount = useRef(null);

  function receive(next) {
    if (!next.enabled || (previousCount.current !== null && next.devices.length > previousCount.current)) {
      setEditing(false);
      setDraft(null);
      setRequestCode(false);
    }
    previousCount.current = next.devices.length;
    setStatus(next);
  }

  useEffect(() => {
    if (!window.outpost?.remoteStatus) return;
    let cancelled = false;
    window.outpost.remoteStatus().then(next => {
      if (!cancelled) receive(next);
    }).catch(reason => { if (!cancelled) setError(reason.message); });
    const unsubscribe = window.outpost.onRemoteStatus(receive);
    return () => { cancelled = true; unsubscribe(); };
  }, []);

  async function run(action) {
    setBusy(true);
    setError("");
    try {
      const next = await action();
      if (next?.devices) receive(next);
    } catch (reason) {
      setError(reason.message || "Could not update phone access.");
    } finally {
      setBusy(false);
    }
  }

  const ready = status?.enabled && status.relay === "connected" && Boolean(status.activeAddress);
  // Only an explicit setup action may issue a code. Status updates, including
  // expiry, removal of a phone and reconnects, must never renew one.
  useEffect(() => {
    if (!busy && requestCode && ready) {
      setRequestCode(false);
      void run(() => window.outpost.createRemotePairing());
    }
  }, [busy, requestCode, ready]);

  const pairing = status?.pairing;
  useEffect(() => {
    if (!pairing) return;
    const timeout = window.setTimeout(() => {
      setStatus(current => current.pairing?.link === pairing.link ? { ...current, pairing: null } : current);
    }, Math.max(0, pairing.expiresAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [pairing]);

  const active = status?.mode === "relay" ? "relay" : status?.directKind;
  const method = draft || active;
  const paired = Boolean(status?.devices.length);
  const showSetup = status?.enabled && (editing || !paired || Boolean(pairing));
  const power = status?.enabled && status.power;
  const hints = power && powerHints(power);
  const needsSetup = Boolean(draft || !status?.activeAddress);
  const showRelay = method === "relay" && !status.relayLocked && (needsSetup || status.relayError);
  const showDirect = method !== "relay" && needsSetup;
  const available = Boolean(window.outpost?.remoteStatus);

  function open(url) {
    return run(async () => {
      if (await openExternal(url) === false) throw new Error("Could not open the setup page.");
    });
  }

  async function cancelCode() {
    setRequestCode(false);
    if (pairing) await window.outpost.cancelRemotePairing();
  }

  async function apply(config) {
    if (config.mode === "relay" && config.relayUrl !== undefined) config = { ...config, relayUrl: mobileSocketUrl(config.relayUrl, true) };
    const next = await window.outpost.setRemoteConfig(config);
    setDraft(null);
    setRequestCode(true);
    return next;
  }

  function selectMethod(id) {
    return run(async () => {
      if (id === active && ready && !draft && pairing) return;
      await cancelCode();
      if (id === active && ready) {
        setDraft(null);
        setRequestCode(true);
      } else if (id !== "relay" && !paired && status.candidates.some(candidate => candidate.kind === id)) {
        return apply({ mode: "direct", directKind: id, directUrl: "" });
      } else {
        setDraft(id);
      }
    });
  }

  function checkDirect() {
    return run(async () => {
      const next = await window.outpost.remoteStatus();
      receive(next);
      if (!next.candidates.some(candidate => candidate.kind === method)) {
        throw new Error(method === "tailscale" ? "Tailscale wasn't detected on this Mac. Sign in and turn it on, then check again."
          : "No local network detected. Connect this Mac to Wi-Fi or Ethernet and check again.");
      }
      return apply({ mode: "direct", directKind: method, directUrl: "" });
    });
  }

  function editConnection(value) {
    return run(async () => {
      await cancelCode();
      setEditing(value);
      setDraft(null);
      if (value && ready) setRequestCode(true);
    });
  }

  return <>
    <header className="mobile-heading">
      <h1>Mobile</h1>
      <p>Read chats, send messages and approve requests from your iPhone.</p>
    </header>
    <div className="mobile-settings">
      <div className="app-settings-section">
        <SettingRow title="Allow phone access" detail={available ? "Keep this Mac awake with Outpost running." : "Open Outpost on your Mac to pair a phone."}>
          <Toggle label="Allow phone access" value={status?.enabled} disabled={!status || busy}
            onClick={() => run(async () => {
              const next = await window.outpost.setRemoteEnabled(!status.enabled);
              setRequestCode(next.enabled && !next.devices.length);
              return next;
            })} />
        </SettingRow>
      </div>

      {paired && <SettingsGroup id="mobile-phones" title="Paired phones"
        action={status.enabled && <Button variant="text" disabled={busy} onClick={() => editConnection(!showSetup)}>
          {showSetup ? "Done" : "Pair another phone"}</Button>}>
        {status.devices.map(device => <div key={device.id} className="mobile-device">
          <DeviceMobile size={24} />
          <div><strong>{device.name}</strong><small>{device.connected && <CheckCircle size={14} weight="fill" />}{lastSeenText(device)}</small></div>
          <Button size="sm" disabled={busy} onClick={() => run(() => window.outpost.revokeRemoteDevice(device.id))}>Remove</Button>
        </div>)}
      </SettingsGroup>}

      {showSetup && <SettingsGroup id="mobile-connection" title="Connection">
        <div className="mobile-methods" role="group" aria-labelledby="mobile-connection">
          {METHODS.map(({ id, title, detail, icon: Icon }) => <button key={id} type="button" aria-pressed={method === id}
            disabled={busy || status.relayLocked} onClick={() => selectMethod(id)}>
            <Icon size={24} />
            {method === id && <CheckCircle className="mobile-check" weight="fill" size={18} />}
            <strong>{title}</strong><small>{detail}</small>
          </button>)}
        </div>
        {paired && (draft || showRelay) && <p className="mobile-note">Changing the connection can disconnect other phones. Update their connection address in Outpost on each iPhone.</p>}
        {showRelay ? <RelaySetup saved={status.relayUrl} busy={busy} run={run} onSave={config => run(() => apply(config))} />
          : showDirect ? <section className="mobile-guide">
            {method === "tailscale" ? <>
              <h2>Connect from anywhere with Tailscale</h2>
              <p>Install Tailscale on this Mac and your iPhone. Sign in to the same account on both devices, then turn on the VPN.</p>
            </> : <>
              <h2>Connect over Wi-Fi</h2>
              <p>Connect your iPhone to the same network as this Mac.</p>
            </>}
            <div className="mobile-actions">
              <Button variant="primary" onClick={checkDirect} disabled={busy}>Check connection</Button>
              {method === "tailscale" && <Button onClick={() => open("https://tailscale.com/download")}>Get Tailscale <ArrowSquareOut size={14} /></Button>}
            </div>
            {method === "tailscale" && <small>Recommended for remote access</small>}
          </section>
          : ready && pairing ? <PairingCode key={pairing.expiresAt} pairing={pairing} method={method} busy={busy}
            cancel={() => run(cancelCode)} />
          : ready ? <Button variant="primary" disabled={busy} onClick={() => run(() => window.outpost.createRemotePairing())}>Show pairing code</Button>
          : <div className="mobile-actions" role="status">
            <small>{status.relayError || (method === "relay" ? "Connecting to your relay…" : "Starting phone access…")}</small>
            {status.relay === "offline" && !status.relayLocked && <Button disabled={busy}
              onClick={() => run(() => apply({ mode: status.mode }))}>Retry</Button>}
          </div>}
      </SettingsGroup>}
      {error && <p className="mobile-error" role="alert">{error}</p>}
      {status?.enabled && <>
        {status.relayError && (!draft || draft === active) && (showRelay || !showSetup) && <p className="mobile-error" role="alert">{status.relayError}</p>}
        <div className="mobile-privacy"><LockSimple size={16} />End-to-end encrypted between your iPhone and this Mac.</div>
        <div className="app-settings-section mobile-power">
          {power && <SettingRow title="Keep this Mac awake" detail={hints.keepAwake}>
            <Toggle label="Keep this Mac awake" value={power.keepAwake} disabled={busy}
              onClick={() => run(() => window.outpost.setRemoteKeepAwake(!power.keepAwake))} />
          </SettingRow>}
          {power?.lidSupported && (power.keepAwake || power.lidClosed) && <SettingRow title="Stay awake with the lid closed" detail={hints.lidClosed}>
            <Toggle label="Stay awake with the lid closed" value={power.lidClosed} disabled={busy}
              onClick={() => run(() => window.outpost.setRemoteLidClosedAwake(!power.lidClosed))} />
          </SettingRow>}
          <details>
            <summary><CaretRight size={14} />Advanced</summary>
            {status.relayLocked ? <p className="mobile-note">The relay is set by ORBIT_RELAY_URL.</p>
              : paired && !showSetup ? <SettingRow title="Connection address" detail={status.activeAddress}>
                <Button size="sm" disabled={busy} onClick={() => { setEditing(true); setDraft(active); }}>Change connection</Button>
              </SettingRow>
              : method === "relay" ? <SettingRow title="Relay address" detail={status.relayUrl || "No relay configured"}>
                {!showRelay && <Button size="sm" disabled={busy} onClick={() => run(async () => { await cancelCode(); setDraft("relay"); })}>Change relay</Button>}
              </SettingRow>
              : <DirectOptions key={`${method}-${status.port}-${status.directUrl}`} status={status} method={method} busy={busy}
                onSave={config => run(() => apply(config))} />}
          </details>
        </div>
      </>}
    </div>
  </>;
}

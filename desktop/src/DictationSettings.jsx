import { useEffect, useState } from "react";
import { CheckCircle } from "@phosphor-icons/react";
import { Button } from "./Button";
import { CustomSelect } from "./CustomSelect";
import { Input } from "./Input";
import { MotionToggle } from "./Motion";
import { SettingRow, SettingsGroup, SettingsSegmented } from "./SettingsLayout";
import { DICTATION_KEYS, DICTATION_SOUNDS, DICTATION_VOLUMES, dictationKeyLabel } from "./dictationOptions.js";
import { DICTATION_LANGUAGES } from "./dictationLanguages.js";

const LANGUAGE_OPTIONS = DICTATION_LANGUAGES.map(({ code, name }) => ({ value: code, label: name }));
const megabytes = (bytes) => Math.round(bytes / 1_000_000);

function Toggle({ title, detail, on, onChange }) {
  return (
    <div className="app-setting-row">
      <span><strong>{title}</strong><small>{detail}</small></span>
      <MotionToggle className={`toggle${on ? " is-on" : ""}`} onClick={() => onChange(!on)} aria-label={`Toggle ${title}`} aria-pressed={on}><span /></MotionToggle>
    </div>
  );
}

function Permission({ title, detail, granted, onAllow }) {
  return (
    <div className="app-setting-row">
      <span><strong>{title}</strong><small>{detail}</small></span>
      {granted
        ? <span className="computer-use-settings__granted"><CheckCircle size={16} weight="fill" aria-hidden="true" />Allowed</span>
        : <Button size="sm" aria-label={`Allow ${title}`} onClick={onAllow}>Allow</Button>}
    </div>
  );
}

function CustomWords({ words, onSave }) {
  const saved = words.join(", ");
  const [value, setValue] = useState(saved);
  useEffect(() => setValue(saved), [saved]);
  const save = () => { if (value !== saved) onSave(value); };
  return (
    <SettingRow title="Custom words" detail="Names and terms to spell your way, separated by commas.">
      <Input value={value} placeholder="Outpost, Anya" aria-label="Custom words" onChange={(event) => setValue(event.target.value)} onBlur={save} onKeyDown={(event) => { if (event.key === "Enter") save(); }} />
    </SettingRow>
  );
}

/** Settings > Dictation. */
export function DictationSettings() {
  const api = window.outpost;
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!api?.dictationState) return undefined;
    const read = () => api.dictationState().then(setState, (failure) => setError(failure.message));
    read();
    const stop = api.onDictationStatus(setState);
    window.addEventListener("focus", read);
    return () => { stop(); window.removeEventListener("focus", read); };
  }, [api]);

  const run = (action) => action.then((next) => { if (next) setState(next); setError(""); }, (failure) => setError(failure.message));
  const update = (patch) => run(api.updateDictation(patch));
  const preview = () => api.previewDictationSound().catch((failure) => setError(failure.message));
  const updateSound = (patch) => update(patch).then(preview);
  const header = <header><h1>Dictation</h1><p>Talk instead of typing, in Outpost and in every other app. Speech is turned into text on this Mac and is not saved.</p></header>;
  if (!state) return <>{header}{error ? <p className="ai-model-settings__error" role="alert">{error}</p> : null}</>;
  if (!state.available) return <>{header}<p className="ai-model-settings__error" role="alert">Dictation is not available on this computer.</p></>;

  const { settings, download, permissions } = state;
  const key = dictationKeyLabel(settings.key);
  const microphones = [{ value: "", label: "System default" }, ...state.devices.map(({ id, name }) => ({ value: id, label: name }))];
  if (settings.microphone && !microphones.some((item) => item.value === settings.microphone)) microphones.push({ value: settings.microphone, label: "Not connected" });
  return (
    <>
      {header}
      <section className="app-settings-section app-settings-section--rows-only">
        <Toggle title="Dictation" detail={state.watching ? `Hold ${key} and talk, or press the microphone in a chat. Escape cancels.` : "Press the microphone in a chat to talk. Escape cancels."} on={settings.enabled} onChange={(enabled) => update({ enabled })} />
        {error || state.error ? <p className="ai-model-settings__error" role="alert">{error || state.error}</p> : null}
        {settings.enabled && !state.ready ? (
          <SettingRow title="Speech model" detail={`A one-time ${megabytes(state.bytes)} MB download. Dictation works offline after that.`}>
            {download
              ? <span className="dictation-setup"><progress max={download.total} value={download.received} aria-label="Speech model download" />{megabytes(download.received)} of {megabytes(download.total)} MB</span>
              : <span className="dictation-setup dictation-setup--action"><Button size="sm" onClick={() => api.downloadDictation()}>Download</Button></span>}
          </SettingRow>
        ) : null}
      </section>
      {settings.enabled ? <>
        <SettingsGroup id="dictation-input" title="Talking">
          <SettingRow title="Hold to talk" detail="Works in every app. Let go to finish.">
            <CustomSelect label="Hold to talk" variant="plain" value={settings.key} options={DICTATION_KEYS} onChange={(value) => update({ key: value })} />
          </SettingRow>
          <SettingRow title="Language" detail="The language you speak.">
            <CustomSelect label="Language" variant="plain" searchable value={settings.language} options={LANGUAGE_OPTIONS} onChange={(language) => update({ language })} />
          </SettingRow>
          <SettingRow title="Microphone" detail="Uses the system default if this one is unplugged.">
            <CustomSelect label="Microphone" variant="plain" value={settings.microphone} options={microphones} onChange={(microphone) => update({ microphone })} />
          </SettingRow>
          <CustomWords words={settings.words} onSave={(words) => update({ words })} />
        </SettingsGroup>
        <SettingsGroup id="dictation-sound" title="Sound">
          <Toggle title="Start and stop sounds" detail="A short cue when Outpost starts and stops listening." on={settings.sounds} onChange={(sounds) => update({ sounds })} />
          {settings.sounds ? <>
            <SettingRow title="Sound" detail="One plays when you start, one when you stop." className="completion-sound-row">
              <CustomSelect label="Sound" variant="plain" value={settings.sound} options={DICTATION_SOUNDS} onChange={(sound) => updateSound({ sound })} />
              <Button size="sm" disabled={!state.ready} onClick={preview}>Preview</Button>
            </SettingRow>
            <SettingRow title="Volume" detail="How loud the start and stop sounds are." className="dictation-volume">
              <SettingsSegmented label="Volume" value={settings.volume} options={DICTATION_VOLUMES} onChange={(volume) => updateSound({ volume })} />
            </SettingRow>
          </> : null}
          <Toggle title="Mute other sound" detail="Mutes this Mac's speakers while you talk, then turns them back on." on={settings.mute} onChange={(mute) => update({ mute })} />
        </SettingsGroup>
        <SettingsGroup id="dictation-access" title="Access">
          <Permission title="Microphone" detail="Lets Outpost hear you while you dictate." granted={permissions.microphone === "granted"} onAllow={() => run(api.allowDictation("microphone"))} />
          <Permission title="Accessibility" detail={`Lets ${key} work in every app, and lets Outpost paste your words there.`} granted={permissions.accessibility} onAllow={() => run(api.allowDictation("accessibility"))} />
          <Toggle title="Open Outpost at login" detail="Outpost has to be running for dictation to work in other apps." on={state.openAtLogin} onChange={(open) => run(api.setDictationOpenAtLogin(open))} />
        </SettingsGroup>
        {state.last ? (
          <SettingsGroup id="dictation-last" title="Last dictation" action={<Button size="sm" variant="text" onClick={() => navigator.clipboard.writeText(state.last).then(() => setCopied(true), () => setError("The text could not be copied."))}>{copied ? "Copied" : "Copy"}</Button>}>
            <p className="dictation-last">{state.last}</p>
          </SettingsGroup>
        ) : null}
      </> : null}
    </>
  );
}

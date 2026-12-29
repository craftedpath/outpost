import { useCallback, useEffect, useState } from "react";
import { Button } from "./Button";
import { Field, Input } from "./Input";
import { SettingRow, SettingsGroup } from "./SettingsLayout";
import { deleteSecret, listSecrets, parseHostList, saveSecret } from "./secretsClient";

/** Keeps browser password managers from offering to save an API key as a site login. */
export const PASSWORD_MANAGER_IGNORE = { "data-1p-ignore": "true", "data-lpignore": "true", "data-protonpass-ignore": "true", "data-bwignore": "true" };

const EMPTY_FORM = { name: "", value: "", env: "", hosts: "", description: "" };

/** "FAL_KEY · fal.run, queue.fal.run · …a91f · Used Nov 19". */
export function secretDetail(secret = {}) {
  const parts = [secret.env];
  parts.push(secret.hosts?.length ? secret.hosts.join(", ") : "No allowed hosts");
  if (secret.masked && secret.masked !== "…") parts.push(secret.masked);
  const used = Date.parse(secret.lastUsedAt || "");
  if (Number.isFinite(used)) parts.push(`Used ${new Date(used).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`);
  return parts.filter(Boolean).join(" · ");
}

function SecretForm({ initial, editing = false, busy, error, onSubmit, onCancel }) {
  const [form, setForm] = useState(initial);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  return (
    <form
      className="secrets-settings__form"
      autoComplete="off"
      data-protonpass-ignore="true"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({ ...form, hosts: parseHostList(form.hosts) });
      }}
    >
      {!editing ? (
        <Field label="Name">
          <Input value={form.name} onChange={set("name")} placeholder="fal" autoComplete="off" spellCheck={false} disabled={busy} />
        </Field>
      ) : null}
      <Field label={editing ? "New value (leave empty to keep the saved one)" : "Value"}>
        <Input type="password" value={form.value} onChange={set("value")} placeholder="Paste the key" autoComplete="off" spellCheck={false} disabled={busy} {...PASSWORD_MANAGER_IGNORE} />
      </Field>
      <Field label="Environment variable">
        <Input mono value={form.env} onChange={set("env")} placeholder={form.name ? `${form.name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_API_KEY` : "SERVICE_API_KEY"} autoComplete="off" spellCheck={false} disabled={busy} />
      </Field>
      <Field label="Allowed hosts">
        <Input value={form.hosts} onChange={set("hosts")} placeholder="api.example.com, *.example.com" autoComplete="off" spellCheck={false} disabled={busy} />
      </Field>
      <Field label="Note">
        <Input value={form.description} onChange={set("description")} placeholder="What it is for" autoComplete="off" disabled={busy} />
      </Field>
      {error ? <p className="secrets-settings__error" role="alert">{error}</p> : null}
      <div className="secrets-settings__actions">
        <Button type="submit" variant="primary" size="sm" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Save secret"}</Button>
        {onCancel ? <Button size="sm" onClick={onCancel} disabled={busy}>Cancel</Button> : null}
      </div>
    </form>
  );
}

/**
 * Settings > Secrets. API keys agents use, kept encrypted on this Mac. Values
 * can be replaced but never shown again.
 */
export function SecretsSettings() {
  const [secrets, setSecrets] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState({ key: "", text: "" });
  const [confirmingDelete, setConfirmingDelete] = useState("");

  const refresh = useCallback(async () => {
    try {
      setSecrets(await listSecrets());
      setLoadError("");
    } catch (failure) {
      setLoadError(failure.message);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function submit(key, request) {
    setBusy(key);
    setError({ key: "", text: "" });
    try {
      await saveSecret(request);
      setEditing("");
      setAdding(false);
      await refresh();
    } catch (failure) {
      setError({ key, text: failure.message });
    } finally {
      setBusy("");
    }
  }

  async function remove(name) {
    setBusy(name);
    try {
      await deleteSecret(name);
      setConfirmingDelete("");
      await refresh();
    } catch (failure) {
      setError({ key: name, text: failure.message });
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <header>
        <h1>Secrets</h1>
        <p>API keys your agent can use, encrypted on this Mac. Each one is set as its environment variable in the agent's shell commands and is sent only to its allowed hosts. Values are never shown in chat or sent to the model.</p>
      </header>

      <SettingsGroup
        id="secrets-saved"
        className="secrets-settings"
        title="Saved"
        action={!adding ? <Button variant="text" onClick={() => { setAdding(true); setEditing(""); setError({ key: "", text: "" }); }}>Add secret</Button> : null}
      >
        {adding ? (
          <SecretForm
            initial={EMPTY_FORM}
            busy={busy === "new"}
            error={error.key === "new" ? error.text : ""}
            onSubmit={(form) => submit("new", form)}
            onCancel={() => setAdding(false)}
          />
        ) : null}
        {loadError ? <p className="secrets-settings__error" role="alert">{loadError}</p> : null}
        {loaded && !loadError && !secrets.length && !adding ? (
          <p className="secrets-settings__empty">No secrets yet. Add one here, or let an agent ask for one in chat when it needs it.</p>
        ) : null}
        {secrets.map((secret) => (
          editing === secret.name ? (
            <div key={secret.name} className="secrets-settings__editing">
              <strong>{secret.name}</strong>
              <SecretForm
                editing
                initial={{ name: secret.name, value: "", env: secret.env, hosts: secret.hosts.join(", "), description: secret.description || "" }}
                busy={busy === secret.name}
                error={error.key === secret.name ? error.text : ""}
                onSubmit={(form) => submit(secret.name, { ...form, name: secret.name, value: form.value || undefined })}
                onCancel={() => setEditing("")}
              />
            </div>
          ) : (
            <SettingRow key={secret.name} title={secret.name} detail={secret.description ? `${secretDetail(secret)} · ${secret.description}` : secretDetail(secret)}>
              {confirmingDelete === secret.name ? (
                <>
                  <Button size="sm" variant="danger" disabled={busy === secret.name} onClick={() => remove(secret.name)}>{busy === secret.name ? "Deleting…" : "Delete"}</Button>
                  <Button size="sm" disabled={busy === secret.name} onClick={() => setConfirmingDelete("")}>Keep</Button>
                </>
              ) : (
                <>
                  <Button size="sm" onClick={() => { setEditing(secret.name); setAdding(false); setError({ key: "", text: "" }); }}>Edit</Button>
                  <Button size="sm" variant="text" onClick={() => setConfirmingDelete(secret.name)}>Delete</Button>
                </>
              )}
              {error.key === secret.name && editing !== secret.name ? <small className="secrets-settings__error" role="alert">{error.text}</small> : null}
            </SettingRow>
          )
        ))}
      </SettingsGroup>
    </>
  );
}

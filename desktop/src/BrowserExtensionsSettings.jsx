import { useEffect, useState } from "react";
import { MagnifyingGlass, PuzzlePiece } from "@phosphor-icons/react";
import { Button } from "./Button";
import { Input } from "./Input";
import { CHROME_WEB_STORE_URL, filterBrowserExtensions } from "./browserExtensions";

/**
 * Settings > Extensions, modeled on Chrome's extensions page: a searchable grid of
 * installed extensions, a Web Store link field to add one, and a store link when empty.
 */
export function BrowserExtensionsSettings({ onOpenInBrowser } = {}) {
  const [state, setState] = useState({ extensions: [], installing: false });
  const [query, setQuery] = useState("");
  const [link, setLink] = useState("");
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!window.outpost?.listBrowserExtensions) return undefined;
    let mounted = true;
    const apply = (value) => { if (mounted && value) setState(value); };
    window.outpost.listBrowserExtensions().then(apply).catch(() => {});
    const unsubscribe = window.outpost.onBrowserExtensions?.(apply);
    return () => { mounted = false; unsubscribe?.(); };
  }, []);

  async function run(id, action) {
    setError("");
    setBusyId(id);
    try {
      const next = await action();
      if (next) setState(next);
      return next;
    } catch (failure) {
      setError(String(failure?.message || failure).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
      return null;
    } finally {
      setBusyId("");
    }
  }

  async function add(event) {
    event.preventDefault();
    const result = await run("install", () => window.outpost.installBrowserExtension(link.trim()));
    if (result?.added) setLink("");
  }

  const available = Boolean(window.outpost?.listBrowserExtensions);
  const shown = filterBrowserExtensions(state.extensions, query);
  // The store opens in Outpost's own browser, where its Add button installs through Outpost.
  const openStore = () => (onOpenInBrowser ? onOpenInBrowser(CHROME_WEB_STORE_URL) : window.outpost?.openExternal?.(CHROME_WEB_STORE_URL)?.catch?.(() => {}));

  return (
    <div className="extensions-page">
      <header className="extensions-page__header">
        <h1>Extensions</h1>
        <label className="extensions-page__search">
          <MagnifyingGlass size={16} aria-hidden="true" />
          <Input kind="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search extensions" aria-label="Search extensions" spellCheck={false} />
        </label>
      </header>
      {!available ? (
        <p className="extensions-page__note">Extensions are available in Outpost desktop.</p>
      ) : (
        <>
          <form className="extensions-page__add" onSubmit={add}>
            <Input kind="short" value={link} onChange={(event) => setLink(event.target.value)} placeholder="Paste a Chrome Web Store link" aria-label="Chrome Web Store link" spellCheck={false} autoComplete="off" />
            <Button variant="primary" type="submit" disabled={!link.trim() || state.installing || Boolean(busyId)}>{busyId === "install" || state.installing ? "Adding…" : "Add"}</Button>
          </form>
          <p className="extensions-page__note">Browse the <button type="button" className="extensions-page__store" onClick={openStore}>Chrome Web Store</button> in Outpost's browser and choose Add, or paste a link here. Outpost checks that each extension is signed by the Chrome Web Store and shows what it can access before adding it. Extensions run only in Outpost's browser, and Outpost's agent cannot open or read their windows.</p>
          {error ? <p className="ai-model-settings__error" role="alert">{error}</p> : null}
          {shown.length ? (
            <div className="extensions-page__grid">
              {shown.map((extension) => (
                <article key={extension.id} className="extensions-page__card" aria-label={extension.name}>
                  <div className="extensions-page__card-head">
                    <span className="extensions-page__icon" aria-hidden="true">
                      {extension.icon ? <img src={extension.icon} alt="" /> : <PuzzlePiece size={20} />}
                    </span>
                    <span className="extensions-page__identity">
                      <strong>{extension.name}</strong>
                      {extension.version ? <small>{extension.version}</small> : null}
                    </span>
                  </div>
                  <p className="extensions-page__description">
                    {extension.error ? `Could not load: ${extension.error}` : extension.description || extension.access[0] || "No special access."}
                  </p>
                  {extension.updateNeedsApproval ? (
                    <p className="extensions-page__update">Version {extension.updateNeedsApproval.version} asks for more access: {extension.updateNeedsApproval.access.join("; ")}.</p>
                  ) : null}
                  <div className="extensions-page__actions">
                    {extension.updateNeedsApproval ? (
                      <Button size="sm" disabled={Boolean(busyId)} onClick={() => run(`update:${extension.id}`, () => window.outpost.approveBrowserExtensionUpdate(extension.id))}>Review update</Button>
                    ) : null}
                    {extension.hasOptions && window.outpost?.openBrowserExtensionOptions ? (
                      <Button size="sm" disabled={Boolean(busyId) || Boolean(extension.error)} onClick={() => run(`options:${extension.id}`, () => window.outpost.openBrowserExtensionOptions(extension.id).then(() => null))}>Options</Button>
                    ) : null}
                    <Button size="sm" disabled={Boolean(busyId)} onClick={() => run(`remove:${extension.id}`, () => window.outpost.removeBrowserExtension(extension.id))}>
                      {busyId === `remove:${extension.id}` ? "Removing…" : "Remove"}
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className="extensions-page__empty">
              {state.extensions.length ? `No extensions match "${query.trim()}".` : (
                <>Find extensions in the <button type="button" className="extensions-page__store" onClick={openStore}>Chrome Web Store</button></>
              )}
            </p>
          )}
        </>
      )}
    </div>
  );
}

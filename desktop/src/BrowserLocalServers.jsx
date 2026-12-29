import { useEffect, useState } from "react";
import { ArrowUpRight } from "@phosphor-icons/react";
import { listNodeProcesses } from "./codeHost";
import { localServers } from "./codeProcesses";

const POLL_MS = 4000;

/**
 * Under the empty Browser stage: local dev servers that are listening right now,
 * this codebase first. Clicking one opens it in this tab. Renders nothing when
 * no server is running, so the empty stage stays as it was.
 */
export function BrowserLocalServers({ codebase = "", active = true, onOpen }) {
  const [servers, setServers] = useState([]);

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    let timer = 0;
    async function read() {
      const result = await listNodeProcesses({ path: codebase, gpu: false });
      if (!cancelled && result?.ok !== false) setServers(localServers(result?.processes, codebase));
    }
    async function tick() {
      if (document.visibilityState === "visible" && document.hasFocus()) await read();
      if (!cancelled) timer = window.setTimeout(tick, POLL_MS);
    }
    read().finally(() => { if (!cancelled) timer = window.setTimeout(tick, POLL_MS); });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, codebase]);

  return <LocalServerList servers={servers} onOpen={onOpen} />;
}

/**
 * The Running locally list itself, shared with /__qa/local-servers. The folder
 * name gives way first, then the address; the tool hides on a narrow pane.
 * `codebaseStyle` picks how this codebase's servers stand out and `toolStyle`
 * how the tool name (vite, next, php) reads.
 */
export function LocalServerList({ servers = [], onOpen, codebaseStyle = "tint", toolStyle = "text" }) {
  if (!servers.length) return null;
  const grouped = codebaseStyle === "grouped";
  const groups = grouped
    ? [{ id: "codebase", label: "This codebase", items: servers.filter((server) => server.inCodebase) }, { id: "elsewhere", label: "Elsewhere", items: servers.filter((server) => !server.inCodebase) }].filter((group) => group.items.length)
    : [{ id: "all", label: "", items: servers }];
  return (
    <section className={`browser-local-servers is-${codebaseStyle} tool-${toolStyle}`} aria-labelledby="browser-local-servers-heading">
      <h3 id="browser-local-servers-heading" className="browser-local-servers__heading">Running locally</h3>
      {groups.map((group) => (
        <div key={group.id} className="browser-local-servers__group">
          {group.label && <h4 className="browser-local-servers__subheading">{group.label}</h4>}
          <ul className="browser-local-servers__grid">
            {group.items.map((server) => (
              <li key={server.id}>
                <button
                  type="button"
                  className={`browser-local-servers__card${server.inCodebase ? " is-codebase" : ""}`}
                  onClick={() => onOpen?.(server.url)}
                  title={`Open ${server.url} · running for ${server.uptime}`}
                  aria-label={`Open ${server.address}, ${server.tool} in ${server.folder || "an unknown folder"}${server.inCodebase ? ", this codebase" : ""}`}
                >
                  <span className="browser-local-servers__live" aria-hidden="true" />
                  <span className="browser-local-servers__label">
                    <strong className="browser-local-servers__name">{server.folder || server.tool}</strong>
                    <span className="browser-local-servers__tool" data-tool={server.tool.toLowerCase()}>{server.tool}</span>
                  </span>
                  {server.inCodebase && !grouped && <span className="browser-local-servers__badge">This codebase</span>}
                  <span className="browser-local-servers__address">{server.address}</span>
                  <ArrowUpRight className="browser-local-servers__arrow" size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

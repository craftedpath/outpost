import { FolderOpen, GitDiff, Globe, Hash, Stack, TerminalWindow } from "@phosphor-icons/react";
import { spaceIconComponent } from "./spaceAppearance.jsx";

const TOOLS = {
  changes: { label: "Changes", Icon: GitDiff },
  terminal: { label: "Terminal", Icon: TerminalWindow, keys: "⌘T" },
  files: { label: "Files", Icon: FolderOpen, keys: "⌘F" },
  browser: { label: "Browser", Icon: Globe, keys: "⌘B" },
  canvas: { label: "Canvases", Icon: Stack },
};

function hostOf(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
}

/**
 * An empty side-panel tab. It lists the tools this chat can open, the linked
 * Project's databases (or every Project for Agent), and recent Browser pages.
 * Picking one turns this tab into it.
 */
export function CodePaneLauncher({ tools = [], project = null, spaces = [], projects = [], recentUrls = [], onPickTool, onPickSpace, onPickProject, onPickUrl }) {
  const available = tools.filter((kind) => TOOLS[kind]);
  return (
    <div className="code-pane-launcher">
      {available.length ? (
        <section className="code-pane-launcher__section" aria-label="Tools">
          <h2>Tools</h2>
          <div className="code-pane-launcher__grid">
            {available.map((kind) => {
              const { label, Icon, keys } = TOOLS[kind];
              return (
                <button key={kind} type="button" className="code-pane-launcher__tile" onClick={() => onPickTool(kind)}>
                  <Icon size={16} aria-hidden="true" />
                  <span>{label}</span>
                  {keys ? <kbd>{keys}</kbd> : null}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {project && spaces.length ? (
        <section className="code-pane-launcher__section" aria-label={project.name}>
          <h2>{project.name}</h2>
          <div className="code-pane-launcher__grid">
            {spaces.map((space) => {
              const Icon = spaceIconComponent(space.icon) || Hash;
              return (
                <button key={space.id} type="button" className="code-pane-launcher__tile" onClick={() => onPickSpace(space)}>
                  <Icon size={16} aria-hidden="true" />
                  <span>{space.title}</span>
                  <span className="code-pane-launcher__count">{space.count}</span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {!project && projects.length ? (
        <section className="code-pane-launcher__section" aria-label="Projects">
          <h2>Projects</h2>
          <div className="code-pane-launcher__grid">
            {projects.map((item) => (
              <button key={`${item.providerId}:${item.id}`} type="button" className="code-pane-launcher__tile" onClick={() => onPickProject(item)}>
                <Hash size={16} aria-hidden="true" />
                <span>{item.name}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {recentUrls.length && tools.includes("browser") ? (
        <section className="code-pane-launcher__section" aria-label="Recent pages">
          <h2>Recent pages</h2>
          <div className="code-pane-launcher__grid">
            {recentUrls.slice(0, 6).map((url) => (
              <button key={url} type="button" className="code-pane-launcher__tile" title={url} onClick={() => onPickUrl(url)}>
                <Globe size={16} aria-hidden="true" />
                <span>{hostOf(url)}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

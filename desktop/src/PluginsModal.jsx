import { AppHeader } from "./AppHeader";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft, ArrowRight, BookOpenText, CaretDown, CaretRight, ChatCircle, Check, CircleNotch, Cube, Globe, MagnifyingGlass, PencilSimple, Plug, Plus, PuzzlePiece, SquaresFour, Trash, Wrench,
} from "@phosphor-icons/react";
import { MotionBackdrop, MotionPresence, MotionToggle } from "./Motion";
import { catalogProviderDefinition, filterCatalogItems } from "../electron/plugins/catalog-providers.mjs";
import { COMPOSIO_MAX_ACCOUNTS_PER_TOOLKIT, toolkitAllowsMultipleAccounts } from "../electron/plugins/composio-enable.mjs";
import { Button } from "./Button";
import { Field, Input } from "./Input";
import { Popup } from "./Popup";
import { smartPopupPosition } from "./popupPlacement";
import { PopupSurface } from "./PopupSurface";
import { SectionHeading } from "./SectionHeading";
import * as agentPlugins from "./agentPluginClient";
import { groupMcpConnectors, mcpConnectorEndpoint, mcpConnectorState } from "./pluginMcpTab";
import { deleteWorkspaceSkill, getWorkspaceSkill, listWorkspaceSkills, saveWorkspaceSkill } from "./workspaceProviderClient";
import { groupLocalSkillsBySource, localSkillDirectoryLabels, localSkillDuplicatesWorkspace, normalizeWorkspaceSkill, normalizeWorkspaceSkills, workspaceSkillEditableFields, workspaceSkillMatchesQuery } from "./workspaceSkillCatalog";

const emptyStatus = { plugins: [], mcps: [], errors: [], sources: [], standard: "Agent Plugins 1.0.0", supports: { skills: true, mcp: false } };
const emptyCatalog = { provider: "none", connected: false, apiKeyMask: null };
const ICONS = { mcp: Plug, skill: Cube, workspace: BookOpenText };
const GENERIC_PLUGIN_ICON = { generic: true };
const SKILL_PLUGIN_ICON = { generic: true, icon: "skill" };
const MCP_PLUGIN_ICON = { generic: true, icon: "mcp" };
/** Inner sidebar sections. Plugins and Skills are separate pages; Composio and MCP keep their own. */
const PLUGIN_SECTIONS = [
  { id: "plugins", label: "Plugins", icon: PuzzlePiece },
  { id: "skills", label: "Skills", icon: Cube },
  { id: "composio", label: "Composio", icon: SquaresFour },
  { id: "mcp", label: "MCP", icon: Plug },
];

function displayName(name = "") {
  return name.split(/[._-]/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

function catalogMeta(item) {
  return [item.authMode, item.categories?.[0], item.toolCount > 0 ? `${item.toolCount} tools` : null].filter(Boolean).join(" · ");
}

function PluginIcon({ plugin, size = 22 }) {
  const Icon = ICONS[plugin.icon] || PuzzlePiece;
  return <span className={`catalog-plugin-icon${plugin.generic ? " is-generic" : ""}`}><Icon size={size} weight="duotone" /></span>;
}

function CatalogLogo({ item }) {
  const [failed, setFailed] = useState(false);
  if (!item.logo || failed) return <PluginIcon plugin={MCP_PLUGIN_ICON} />;
  return <span className="catalog-plugin-icon is-logo"><img src={item.logo} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} /></span>;
}

function CatalogAdded({ className = "" }) {
  return (
    <span className={`catalog-plugin-added${className ? ` ${className}` : ""}`}>
      <Check size={12} weight="regular" />
      Added
    </span>
  );
}

function CatalogRowSkeleton() {
  return (
    <article className="catalog-plugin-row is-skeleton" aria-hidden="true">
      <div className="catalog-plugin-row__main">
        <span className="catalog-plugin-icon" />
        <span><strong /><small /></span>
      </div>
    </article>
  );
}

function SkillSourceHeading({ id, label, plugins = [], sourceId = "" }) {
  const directories = localSkillDirectoryLabels(plugins, sourceId);
  return <div className="plugin-source-group__heading">
    <div className="plugin-source-group__identity"><h3 id={id}>{label}</h3>{directories.length > 0 && <code>{directories.join(" · ")}</code>}</div>
    <span>{plugins.length} {plugins.length === 1 ? "skill" : "skills"}</span>
  </div>;
}

function composioCacheKey(query = "") {
  return String(query || "").trim();
}

function AccordionRow({ label, count, open, onToggle, children }) {
  return <section className={`plugin-detail-accordion${open ? " is-open" : ""}`}>
    <button onClick={onToggle} aria-expanded={open}><span>{count} {label.toLowerCase()}</span><CaretDown size={16} /></button>
    {open && <div className="plugin-detail-accordion__body">{children}</div>}
  </section>;
}

function CompactMenu({ className, triggerClassName, triggerLabel, ariaLabel, heading, value, options, onChange, children }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const menuClass = `${className}__menu`;

  useLayoutEffect(() => {
    if (!open) return undefined;

    function place() {
      const rect = triggerRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!rect || !menu) return;
      const width = 200;
      setPosition(smartPopupPosition(rect, {
        width,
        height: menu.scrollHeight || menu.getBoundingClientRect().height,
      }, {
        placement: "bottom-end",
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        maxHeight: 320,
      }));
    }

    function close(event) {
      if (!rootRef.current?.contains(event.target) && !event.target.closest(`.${menuClass}`)) setOpen(false);
    }

    function escape(event) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [menuClass, open]);

  return (
    <div className={`${className}${open ? " is-open" : ""}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`${triggerClassName}${open ? " is-active" : ""}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {children}
      </button>
      <MotionPresence exitToken="--dropdown-close-dur">{open && createPortal(
        <PopupSurface
          ref={menuRef}
          className={menuClass}
          role="listbox"
          aria-label={heading || triggerLabel}
          onRequestClose={() => setOpen(false)}
          style={position || { visibility: "hidden" }}
        >
          {heading && <strong>{heading}</strong>}
          {options.map((item) => (
            <button
              key={item.id || item.value}
              type="button"
              role="option"
              aria-selected={(item.id || item.value) === value}
              className={(item.id || item.value) === value ? "is-selected" : ""}
              onClick={() => {
                onChange(item.id || item.value);
                setOpen(false);
              }}
            >
              <span>{item.label}</span>
              {(item.id || item.value) === value && <Check size={14} weight="bold" />}
            </button>
          ))}
        </PopupSurface>,
        document.body,
      )}</MotionPresence>
    </div>
  );
}

/** Opens the Plugins catalog as a workspace page from the sidebar's pages. */
export function PluginsPage({ onTryPlugin }) {
  return <PluginsModal open variant="page" onTryPlugin={onTryPlugin} />;
}

export function PluginsModal({ open, onClose, variant = "modal", onTryPlugin }) {
  const isOpen = variant === "page" || open;
  const [status, setStatus] = useState(emptyStatus);
  const [workspaceSkills, setWorkspaceSkills] = useState([]);
  const [workspaceSkillsError, setWorkspaceSkillsError] = useState("");
  const [workspaceSkillEdit, setWorkspaceSkillEdit] = useState(null);
  const [workspaceSkillDelete, setWorkspaceSkillDelete] = useState(null);
  const [catalog, setCatalog] = useState(emptyCatalog);
  const [catalogItems, setCatalogItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState("plugins");
  const [expanded, setExpanded] = useState({});
  const [apiKey, setApiKey] = useState("");
  const [editingKey, setEditingKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingBySlug, setPendingBySlug] = useState({});
  const [catalogTools, setCatalogTools] = useState({ slug: "", items: [], loading: false });
  const [catalogAccounts, setCatalogAccounts] = useState({ slug: "", items: [], loading: false });
  const [pendingAccountBySlug, setPendingAccountBySlug] = useState({});
  const [catalogLoading, setCatalogLoading] = useState(false);
  const lastComposioQuery = useRef(null);
  const catalogRequestId = useRef(0);
  const pollTokens = useRef(new Map());
  const composioCache = useRef(new Map());
  const catalogToolsCache = useRef(new Map());
  const provider = catalogProviderDefinition(catalog.provider);
  const isBroker = provider.value !== "none";

  async function update(action) {
    setBusy(true); setError("");
    try { const next = await action(); setStatus(next); return next; }
    catch (caught) { setError(caught.message || "Could not update plugins."); return null; }
    finally { setBusy(false); }
  }

  async function refreshStatus({ silent = false } = {}) {
    if (!silent) setBusy(true);
    try {
      const next = await agentPlugins.listAgentPlugins();
      setStatus(next);
      return next;
    } catch (caught) {
      if (!silent) setError(caught.message || "Could not refresh plugins.");
      return null;
    } finally {
      if (!silent) setBusy(false);
    }
  }

  async function refreshWorkspaceSkills({ silent = false } = {}) {
    try {
      const next = await listWorkspaceSkills();
      const skills = normalizeWorkspaceSkills(next.skills);
      setWorkspaceSkills(skills);
      setWorkspaceSkillsError("");
      return skills;
    } catch (caught) {
      if (!silent) setWorkspaceSkillsError(caught.message || "Could not load workspace procedures.");
      return null;
    }
  }

  function rememberComposio(search, items, catalogStatus) {
    const current = composioCache.current.get(composioCacheKey(search)) || {};
    composioCache.current.set(composioCacheKey(search), {
      items: items || current.items || [],
      catalog: catalogStatus ? {
        provider: "composio",
        connected: catalogStatus.connected,
        apiKeyMask: catalogStatus.apiKeyMask,
      } : current.catalog,
    });
  }

  function restoreComposio(search = "") {
    return composioCache.current.get(composioCacheKey(search)) || null;
  }

  function patchComposioCache(slug, patch) {
    for (const [key, entry] of composioCache.current) {
      if (!entry.items?.some((item) => item.slug === slug)) continue;
      composioCache.current.set(key, {
        ...entry,
        items: entry.items.map((item) => item.slug === slug ? { ...item, ...patch } : item),
      });
    }
  }

  async function loadCatalogItems(providerId, search = "", { silent = false, force = false } = {}) {
    const cached = restoreComposio("");
    if (!force && cached?.items) {
      setError("");
      setCatalogItems(filterCatalogItems(cached.items, search));
      if (cached.catalog) setCatalog((current) => ({ ...current, ...cached.catalog, provider: "composio" }));
      setCatalogLoading(false);
      return { items: filterCatalogItems(cached.items, search) };
    }
    if (!silent) setCatalogLoading(true);
    try {
      const next = await agentPlugins.listCatalogProvider({ provider: providerId });
      const items = next.items || [];
      setCatalog(next);
      setCatalogItems(filterCatalogItems(items, search));
      rememberComposio("", items, next);
      setError("");
      return { ...next, items: filterCatalogItems(items, search) };
    } catch (caught) {
      setError(caught.message || "Could not load that catalog.");
      return null;
    } finally {
      setCatalogLoading(false);
    }
  }

  useEffect(() => {
    if (!isOpen) return undefined;
    const requestId = ++catalogRequestId.current;
    async function boot() {
      setError("");
      setSelected(null);
      setWorkspaceSkillEdit(null);
      setWorkspaceSkillDelete(null);
      setEditingKey(false);
      setApiKey("");
      try {
        const next = await agentPlugins.catalogProviderStatus();
        if (requestId !== catalogRequestId.current) return;
        setCatalog(next);
        setView((current) => (next.provider === "composio" ? "composio" : current === "composio" ? "plugins" : current));
        if (next.provider === "none") await Promise.all([refreshStatus(), refreshWorkspaceSkills()]);
        else await refreshStatus({ silent: true });
      } catch (caught) {
        if (requestId === catalogRequestId.current) setError(caught.message || "Could not open plugins.");
      }
    }
    boot();
    return () => {
      catalogRequestId.current += 1;
      for (const token of pollTokens.current.values()) token.cancelled = true;
      pollTokens.current.clear();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || catalog.provider !== "none") return undefined;
    const interval = window.setInterval(() => {
      refreshStatus({ silent: true });
      refreshWorkspaceSkills({ silent: true });
    }, 3_000);
    return () => window.clearInterval(interval);
  }, [isOpen, catalog.provider]);

  useEffect(() => {
    if (!isOpen || catalog.provider !== "composio" || !catalog.connected) return undefined;
    const nextQuery = query.trim();
    if (lastComposioQuery.current === nextQuery && restoreComposio("")?.items) return undefined;
    const cached = restoreComposio("");
    if (cached?.items) {
      setError("");
      setCatalogItems(filterCatalogItems(cached.items, nextQuery));
      lastComposioQuery.current = nextQuery;
      setCatalogLoading(false);
      return undefined;
    }
    const delay = lastComposioQuery.current == null ? 0 : 300;
    const timeout = window.setTimeout(() => {
      const silent = lastComposioQuery.current != null;
      lastComposioQuery.current = nextQuery;
      loadCatalogItems("composio", nextQuery, { silent });
    }, delay);
    return () => window.clearTimeout(timeout);
  }, [isOpen, catalog.provider, catalog.connected, query]);

  const matchesQuery = (plugin) => !query || `${plugin.displayName || plugin.name} ${plugin.description} ${plugin.sources?.map((source) => source.label).join(" ")}`.toLowerCase().includes(query.toLowerCase());
  const visibleWorkspaceSkills = useMemo(() => workspaceSkills.filter((skill) => workspaceSkillMatchesQuery(skill, query)), [query, workspaceSkills]);
  const liveSkills = useMemo(() => status.plugins.filter((plugin) => plugin.federated && plugin.kind === "skill" && matchesQuery(plugin)), [query, status.plugins]);
  const localSkillGroups = useMemo(() => groupLocalSkillsBySource(liveSkills), [liveSkills]);
  const livePackages = useMemo(() => status.plugins.filter((plugin) => plugin.federated && plugin.kind !== "skill" && plugin.kind !== "mcp" && matchesQuery(plugin)), [query, status.plugins]);
  const officialPackages = useMemo(() => livePackages.filter((plugin) => plugin.bundled), [livePackages]);
  const livePackageGroups = useMemo(() => status.sources.map((source) => ({
    source,
    plugins: livePackages.filter((plugin) => !plugin.bundled && plugin.sources?.some((candidate) => candidate.id === source.id)),
  })).filter((group) => group.plugins.length), [livePackages, status.sources]);
  const mcpGroups = useMemo(() => groupMcpConnectors(status.plugins, query), [query, status.plugins]);
  const mcpCount = useMemo(() => mcpGroups.reduce((total, group) => total + group.connectors.length, 0), [mcpGroups]);
  const visibleCatalogItems = catalogItems;

  const composioView = view === "composio" && isBroker;
  const showSkills = view === "skills";
  const showPlugins = view === "plugins";
  /** Every installed plugin package for the sidebar, official first, ignoring the search box. */
  const installedPlugins = useMemo(() => status.plugins
    .filter((plugin) => plugin.federated && plugin.kind !== "skill" && plugin.kind !== "mcp")
    .sort((left, right) => Number(Boolean(right.bundled)) - Number(Boolean(left.bundled)) || (left.displayName || left.name).localeCompare(right.displayName || right.name)), [status.plugins]);
  const showMcp = view === "mcp";
  const showConnectForm = composioView && (editingKey || (!catalogLoading && !catalog.connected));

  function changeView(nextView) {
    setView(nextView);
    setSelected(null);
    if (nextView === "composio") {
      if (!isBroker) changeProvider("composio");
      return;
    }
    if (isBroker) changeProvider("none");
    else if (nextView === "mcp") refreshStatus({ silent: true });
  }

  async function changeProvider(nextProvider) {
    const requestId = ++catalogRequestId.current;
    setSelected(null);
    setError("");
    setApiKey("");
    setEditingKey(false);
    setQuery("");
    if (nextProvider === "composio") {
      const cached = restoreComposio("");
      if (cached?.items) {
        setCatalogItems(cached.items);
        setCatalog({
          provider: "composio",
          connected: cached.catalog?.connected !== false,
          apiKeyMask: cached.catalog?.apiKeyMask || null,
        });
        lastComposioQuery.current = "";
        setCatalogLoading(false);
      } else {
        setCatalog((current) => ({ provider: "composio", connected: current.connected, apiKeyMask: current.apiKeyMask }));
        setCatalogLoading(true);
        lastComposioQuery.current = null;
      }
    } else {
      setCatalog((current) => ({ ...current, provider: "none" }));
      setCatalogLoading(false);
    }
    try {
      const next = await agentPlugins.selectCatalogProvider({ provider: nextProvider });
      if (requestId !== catalogRequestId.current) return;
      setCatalog((current) => current.provider !== next.provider ? current : { ...current, ...next });
      if (next.provider === "none") await Promise.all([refreshStatus(), refreshWorkspaceSkills()]);
      if (next.provider === "composio" && !next.connected) setCatalogLoading(false);
    } catch (caught) {
      if (requestId === catalogRequestId.current) {
        setCatalogLoading(false);
        setError(caught.message || "Could not switch catalog provider.");
      }
    }
  }

  async function connectCatalog(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const next = await agentPlugins.configureCatalogProvider({ provider: provider.value, apiKey });
      setCatalog(next);
      setApiKey("");
      setEditingKey(false);
      lastComposioQuery.current = null;
      composioCache.current.delete("");
    } catch (caught) {
      setError(caught.message || "Could not connect that catalog.");
    } finally {
      setBusy(false);
    }
  }

  function openPlugin(type, plugin) {
    setSelected({ type, plugin });
    setExpanded({ tools: false, connectors: false });
    if (type === "catalog") {
      loadCatalogTools(plugin.slug);
      if (plugin.enabled && toolkitAllowsMultipleAccounts(plugin.authMode)) loadCatalogAccounts(plugin.slug);
    }
  }

  async function openWorkspaceSkill(skill) {
    setWorkspaceSkillEdit(null);
    setWorkspaceSkillDelete(null);
    setSelected({ type: "workspace", plugin: skill, loading: true });
    setExpanded({});
    setError("");
    try {
      const next = await getWorkspaceSkill(skill.providerId, skill.id);
      const current = normalizeWorkspaceSkill({ ...next.skill, providerId: skill.providerId });
      if (!current) throw new Error("Outpost returned an invalid workspace procedure.");
      setWorkspaceSkills((skills) => skills.map((candidate) => candidate.id === current.id && candidate.providerId === current.providerId ? current : candidate));
      setSelected((selectedSkill) => selectedSkill?.type === "workspace" && selectedSkill.plugin.id === current.id
        ? { type: "workspace", plugin: current, loading: false }
        : selectedSkill);
    } catch (caught) {
      setSelected((selectedSkill) => selectedSkill?.type === "workspace" && selectedSkill.plugin.id === skill.id
        ? { ...selectedSkill, loading: false, error: caught.message || "Could not read that workspace procedure." }
        : selectedSkill);
    }
  }
  function closeDetails() { setSelected(null); setExpanded({}); setWorkspaceSkillEdit(null); setWorkspaceSkillDelete(null); }

  function beginWorkspaceSkillEdit(skill) {
    setWorkspaceSkillEdit({ ...workspaceSkillEditableFields(skill), busy: false, error: "" });
  }

  async function submitWorkspaceSkillEdit(skill) {
    if (!workspaceSkillEdit || workspaceSkillEdit.busy) return;
    const description = workspaceSkillEdit.description.trim();
    const instructions = workspaceSkillEdit.instructions.trim();
    if (!description || !instructions) {
      setWorkspaceSkillEdit((current) => ({ ...current, error: "Add a description and instructions before saving." }));
      return;
    }

    setWorkspaceSkillEdit((current) => ({ ...current, busy: true, error: "" }));
    try {
      const result = await saveWorkspaceSkill(skill.providerId, {
        name: skill.name,
        description,
        instructions,
        always_apply: workspaceSkillEdit.alwaysApply,
        replace: true,
      });
      const updated = normalizeWorkspaceSkill({ ...result.skill, providerId: result.providerId || skill.providerId });
      if (!updated) throw new Error("Outpost returned an invalid workspace skill.");
      setWorkspaceSkills((skills) => skills.map((candidate) => candidate.id === updated.id && candidate.providerId === updated.providerId ? updated : candidate));
      setSelected({ type: "workspace", plugin: updated, loading: false });
      setWorkspaceSkillEdit(null);
      await Promise.all([refreshWorkspaceSkills({ silent: true }), refreshStatus({ silent: true })]);
    } catch (caught) {
      setWorkspaceSkillEdit((current) => current ? { ...current, busy: false, error: caught.message || "Could not update that skill." } : current);
    }
  }

  async function confirmWorkspaceSkillDelete() {
    const skill = workspaceSkillDelete?.skill;
    if (!skill || workspaceSkillDelete.busy) return;
    setWorkspaceSkillDelete((current) => ({ ...current, busy: true, error: "" }));
    try {
      await deleteWorkspaceSkill(skill.providerId, skill.id, skill.file.revision);
      setWorkspaceSkills((skills) => skills.filter((candidate) => candidate.id !== skill.id || candidate.providerId !== skill.providerId));
      setWorkspaceSkillDelete(null);
      closeDetails();
      await refreshStatus({ silent: true });
    } catch (caught) {
      setWorkspaceSkillDelete((current) => current ? { ...current, busy: false, error: caught.message || "Could not delete that skill." } : current);
    }
  }

  async function loadCatalogAccounts(slug) {
    if (!slug) return;
    setCatalogAccounts((current) => ({ slug, items: current.slug === slug ? current.items : [], loading: true }));
    try {
      const next = await agentPlugins.listCatalogItemAccounts({ slug });
      setCatalogAccounts({ slug, items: next.accounts || [], loading: false });
    } catch (caught) {
      setCatalogAccounts((current) => ({ slug, items: current.slug === slug ? current.items : [], loading: false }));
      setError(caught.message || "Could not load those accounts.");
    }
  }

  async function loadCatalogTools(slug, { force = false } = {}) {
    if (!slug) return;
    const cached = catalogToolsCache.current.get(slug);
    if (!force && cached) {
      setCatalogTools({ slug, items: cached, loading: false });
      return;
    }
    setCatalogTools({ slug, items: cached || [], loading: !cached });
    try {
      const next = await agentPlugins.listCatalogItemTools({ slug });
      const tools = next.tools || [];
      catalogToolsCache.current.set(slug, tools);
      setCatalogTools({ slug, items: tools, loading: false });
    } catch (caught) {
      setCatalogTools({ slug, items: cached || [], loading: false });
      setError(caught.message || "Could not load those tools.");
    }
  }

  function catalogItemState(item) {
    const live = catalogItems.find((candidate) => candidate.slug === item.slug) || item;
    return { ...live, pending: Boolean(pendingBySlug[live.slug]) };
  }

  function markCatalogItem(slug, patch) {
    setCatalogItems((items) => {
      const next = items.map((item) => item.slug === slug ? { ...item, ...patch } : item);
      patchComposioCache(slug, patch);
      return next;
    });
    setSelected((current) => current?.type === "catalog" && current.plugin.slug === slug
      ? { ...current, plugin: { ...current.plugin, ...patch } }
      : current);
  }

  function openAuthUrl(url) {
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  function setCatalogPending(slug, value) {
    setPendingBySlug((current) => {
      if (!value) {
        const next = { ...current };
        delete next[slug];
        return next;
      }
      return { ...current, [slug]: value };
    });
  }

  async function pollCatalogVerify(item, enable) {
    const token = { cancelled: false };
    const previous = pollTokens.current.get(item.slug);
    if (previous) previous.cancelled = true;
    pollTokens.current.set(item.slug, token);
    const startedAt = Date.now();
    try {
      while (!token.cancelled && Date.now() - startedAt < 120_000) {
        await new Promise((resolve) => window.setTimeout(resolve, 2_000));
        if (token.cancelled) return;
        const next = await agentPlugins.verifyCatalogItem({
          slug: item.slug,
          name: item.name,
          connectedAccountId: enable.connectedAccountId,
        });
        if (next.enable?.status === "on") {
          markCatalogItem(item.slug, { enabled: true });
          await refreshStatus({ silent: true });
          await loadCatalogTools(item.slug, { force: true });
          if (toolkitAllowsMultipleAccounts(item.authMode)) await loadCatalogAccounts(item.slug);
          return;
        }
      }
      if (!token.cancelled) throw new Error("That Composio sign-in timed out. Try again.");
    } finally {
      if (pollTokens.current.get(item.slug) === token) pollTokens.current.delete(item.slug);
    }
  }

  async function toggleCatalogItem(item, event) {
    event?.preventDefault();
    event?.stopPropagation();
    if (pendingBySlug[item.slug]) return;
    setError("");
    if (item.enabled) {
      setBusy(true);
      try {
        await agentPlugins.disableCatalogItem({ slug: item.slug });
        markCatalogItem(item.slug, { enabled: false });
        setCatalogAccounts({ slug: item.slug, items: [], loading: false });
        await refreshStatus({ silent: true });
        await loadCatalogTools(item.slug, { force: true });
      } catch (caught) {
        setError(caught.message || "Could not turn that toolkit off.");
      } finally {
        setBusy(false);
      }
      return;
    }
    setCatalogPending(item.slug, { status: "connecting" });
    try {
      const next = await agentPlugins.enableCatalogItem({ slug: item.slug, name: item.name, authMode: item.authMode });
      const enable = next.enable || {};
      if (enable.status === "on") {
        markCatalogItem(item.slug, { enabled: true });
        await refreshStatus({ silent: true });
        await loadCatalogTools(item.slug, { force: true });
        if (toolkitAllowsMultipleAccounts(item.authMode)) await loadCatalogAccounts(item.slug);
        return;
      }
      if (enable.status === "needs_auth") {
        setCatalogPending(item.slug, { status: "needs_auth" });
        openAuthUrl(enable.redirectUrl);
        await pollCatalogVerify(item, enable);
      }
    } catch (caught) {
      setError(caught.message || "Could not turn that toolkit on.");
    } finally {
      setCatalogPending(item.slug, null);
    }
  }

  function setAccountPending(slug, value) {
    setPendingAccountBySlug((current) => {
      if (!value) {
        const next = { ...current };
        delete next[slug];
        return next;
      }
      return { ...current, [slug]: value };
    });
  }

  async function addCatalogAccount(item) {
    if (pendingAccountBySlug[item.slug] || pendingBySlug[item.slug]) return;
    const attached = catalogAccounts.slug === item.slug ? catalogAccounts.items : [];
    if (attached.length >= COMPOSIO_MAX_ACCOUNTS_PER_TOOLKIT) return;
    setError("");
    setAccountPending(item.slug, { status: "connecting" });
    try {
      const next = await agentPlugins.enableCatalogItem({
        slug: item.slug,
        name: item.name,
        authMode: item.authMode,
        addAccount: true,
      });
      const enable = next.enable || {};
      if (enable.status === "needs_auth") {
        openAuthUrl(enable.redirectUrl);
        await pollCatalogVerify(item, enable);
      }
    } catch (caught) {
      setError(caught.message || "Could not add that account.");
    } finally {
      setAccountPending(item.slug, null);
    }
  }

  async function removeCatalogAccount(item, account) {
    if (pendingAccountBySlug[item.slug]) return;
    setError("");
    setBusy(true);
    try {
      const next = await agentPlugins.removeCatalogItemAccount({ slug: item.slug, connectedAccountId: account.id });
      const remaining = next.accounts || [];
      setCatalogAccounts({ slug: item.slug, items: remaining, loading: false });
      if (!remaining.length) {
        markCatalogItem(item.slug, { enabled: false });
        await refreshStatus({ silent: true });
      }
    } catch (caught) {
      setError(caught.message || "Could not remove that account.");
    } finally {
      setBusy(false);
    }
  }

  function addCatalogItem(item, event) {
    event?.preventDefault();
    event?.stopPropagation();
    if (selected?.type !== "catalog" || selected.plugin.slug !== item.slug) openPlugin("catalog", item);
    if (!item.enabled && !item.pending) toggleCatalogItem(item);
  }

  async function toggleCatalogTool(item, tool) {
    if (!item.enabled || catalogTools.loading) return;
    const currentItems = catalogTools.slug === item.slug ? catalogTools.items : [];
    const nextItems = currentItems.map((candidate) => candidate.slug === tool.slug ? { ...candidate, enabled: !candidate.enabled } : candidate);
    setCatalogTools({ slug: item.slug, items: nextItems, loading: false });
    try {
      const next = await agentPlugins.updateCatalogItemTools({
        slug: item.slug,
        disabledToolSlugs: nextItems.filter((candidate) => !candidate.enabled).map((candidate) => candidate.slug),
      });
      const tools = next.tools || nextItems;
      catalogToolsCache.current.set(item.slug, tools);
      setCatalogTools({ slug: item.slug, items: tools, loading: false });
    } catch (caught) {
      setCatalogTools({ slug: item.slug, items: currentItems, loading: false });
      setError(caught.message || "Could not update those tools.");
    }
  }

  function renderCatalogToggle(item) {
    const live = catalogItemState(item);
    if (live.pending) return <span className="catalog-plugin-row__local-state"><em>Connecting…</em></span>;
    if (!live.enabled) {
      return (
        <span className="catalog-plugin-row__local-state">
          <Button variant="text" onClick={(event) => addCatalogItem(live, event)}>Add</Button>
        </span>
      );
    }
    return <CatalogAdded className="catalog-plugin-row__local-state" />;
  }

  function renderPluginIcon(plugin, size = 22) {
    return <PluginIcon plugin={plugin.kind === "skill" ? SKILL_PLUGIN_ICON : GENERIC_PLUGIN_ICON} size={size} />;
  }

  function renderSkillList(plugin) {
    const skills = plugin.skills || [];
    const visible = expanded.tools ? skills : skills.slice(0, 5);
    const hidden = skills.slice(5);
    return <>
      {visible.map((skill) => <div className="plugin-page-row" key={skill.id || skill.name}>
        <span className="plugin-page-row__icon"><Cube size={18} weight="duotone" /></span>
        <span><strong>{skill.name}</strong><small>{skill.description}</small></span>
      </div>)}
      {!expanded.tools && hidden.length > 0 && <button type="button" className="plugin-page-more" onClick={() => setExpanded((current) => ({ ...current, tools: true }))}>
        See {hidden.slice(0, 2).map((skill) => skill.name).join(", ")}{hidden.length > 2 ? `, and ${hidden.length - 2} more` : ""}
      </button>}
    </>;
  }

  function renderLocalDetails(plugin) {
    const pluginName = plugin.displayName || displayName(plugin.name);
    const details = plugin.details || {};
    const canTry = Boolean(onTryPlugin);
    const prompts = details.examplePrompts || [];
    const mcpServers = plugin.mcp?.servers || [];
    const facts = [
      ["Developer", details.developer || (plugin.bundled ? "Outpost" : "")],
      ["Category", details.category],
      ["Version", plugin.version],
    ].filter(([, value]) => value);
    return <div className="plugin-detail-page plugin-page">
      <AppHeader className="plugin-detail-page__topbar" shellTitlebar={variant === "page"}>
        <nav className="workspace-header__identity workspace-provider-crumb" aria-label="Breadcrumb">
          <button type="button" className="workspace-provider-crumb__parent" onClick={closeDetails}>Plugins</button>
          <CaretRight size={12} className="workspace-provider-crumb__sep" aria-hidden="true" />
          <strong aria-current="page">{pluginName}</strong>
        </nav>
      </AppHeader>
      <div className="plugin-detail-page__content">
        <div className="plugin-page__column">
          <span className="plugin-page__logo is-generic"><PuzzlePiece size={32} weight="duotone" /></span>
          <header className="plugin-page__title">
            <span><h1>{pluginName}</h1><p>{details.shortDescription || (plugin.bundled ? "Official Outpost plugin" : `From ${plugin.sources.map((source) => source.label).join(", ")}`)}</p></span>
            <span className="plugin-page__actions">
              {canTry && <Button variant="primary" onClick={() => onTryPlugin(plugin)}><ChatCircle size={16} />Try now</Button>}
            </span>
          </header>
          <p className="plugin-page__description">{details.longDescription || plugin.description || "A local Agent Plugins package."}</p>
          {prompts.length > 0 && <section className="plugin-try" aria-label="Example prompts">
            {prompts.map((prompt) => <button type="button" key={prompt} className="plugin-try__prompt" disabled={!canTry} title={canTry ? undefined : `Connect ${pluginName} to try this`} onClick={() => onTryPlugin(plugin, prompt)}>
              <span className="plugin-try__icon" aria-hidden="true"><PuzzlePiece size={14} weight="duotone" /></span>
              <span className="plugin-try__text">{prompt}</span>
              <span className="plugin-try__go">{canTry ? "Ask Outpost" : "Connect to try"}<ArrowRight size={14} weight="bold" aria-hidden="true" /></span>
            </button>)}
          </section>}
          {mcpServers.length > 0 && <section className="plugin-page__section">
            <h2>MCP servers <span>{mcpServers.length}</span></h2>
            {mcpServers.map((server) => <div className="plugin-page-row" key={server}>
              <span className="plugin-page-row__icon"><Plug size={18} /></span>
              <span><strong>{server}</strong><small>Starts with this plugin and gives the agent its tools.</small></span>
            </div>)}
          </section>}
          {/* Official plugins' skills are agent instructions, not something to browse. */}
          {!plugin.bundled && (plugin.skills || []).length > 0 && <section className="plugin-page__section">
            <h2>Skills <span>{plugin.skills.length}</span></h2>
            {renderSkillList(plugin)}
          </section>}
          <section className="plugin-page__section">
            <h2>Information</h2>
            <dl className="plugin-page__facts">
              {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              {details.website && <div><dt>Website</dt><dd><a href={details.website} target="_blank" rel="noreferrer"><Globe size={14} />{details.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}</a></dd></div>}
              {!plugin.bundled && <div><dt>Location</dt><dd className="is-mono">{plugin.root}</dd></div>}
            </dl>
          </section>
        </div>
      </div>
    </div>;
  }

  function renderMcpDetails(mcp) {
    const state = mcpConnectorState(mcp);
    const endpoint = mcpConnectorEndpoint(mcp);
    const auth = mcp.needsOauth ? (mcp.authorized ? "OAuth · signed in" : "OAuth · sign-in required") : mcp.hasApiKey ? "API key stored" : "None";
    const verifiedAt = mcp.verification?.verifiedAt ? new Date(mcp.verification.verifiedAt) : null;
    return <div className="plugin-detail-page">
      <AppHeader className="plugin-detail-page__topbar" shellTitlebar={variant === "page"}><button className="icon-button" onClick={closeDetails} aria-label="Back to MCP"><ArrowLeft size={18} /></button><strong>{mcp.displayName}</strong></AppHeader>
      <div className="plugin-detail-page__content">
        <section className="plugin-detail-hero"><PluginIcon plugin={MCP_PLUGIN_ICON} size={34} /><span><h1>{mcp.displayName}</h1><small>From {mcp.source?.label || "Outpost"}</small></span><span className={`catalog-plugin-row__local-state is-mcp-${state.id}`}>{state.label}</span></section>
        <p className="plugin-detail-description">{mcp.description || "An MCP connector available to Outpost."}</p>
        <section className="plugin-detail-section"><SectionHeading>Details</SectionHeading><div className="plugin-mcp-facts">
          <div><span>Source</span><strong>{mcp.source?.label || "Outpost"}</strong></div>
          {endpoint && <div><span>{mcp.command ? "Command" : mcp.url ? "URL" : "Manifest"}</span><strong className="is-endpoint">{endpoint}</strong></div>}
          <div><span>Auth</span><strong>{auth}</strong></div>
          <div><span>Outpost runtime</span><strong className={`is-mcp-${state.id}`}>{state.label}</strong></div>
          {verifiedAt && !Number.isNaN(verifiedAt.getTime()) && <div><span>Last checked</span><strong>{verifiedAt.toLocaleString()}</strong></div>}
        </div></section>
        {state.detail && <p className="plugins-popup__error" role="alert">{state.detail}</p>}
        <p className="plugin-mcp-detail-note">{mcp.federated
          ? "Outpost found this server in an Agent Plugins 1.0 mcp.json manifest. Credentials stay in that package and are not copied."
          : mcp.source?.id === "composio"
            ? "This toolkit was added from Composio. Manage its accounts and tools from the Composio tab."
            : "Outpost added this connector in chat. Ask Outpost to change its URL or command, or to remove it."}</p>
      </div>
    </div>;
  }

  function renderCatalogDetails(item) {
    const live = catalogItemState(item);
    const tools = catalogTools.slug === live.slug ? catalogTools.items : [];
    const accounts = catalogAccounts.slug === live.slug ? catalogAccounts.items : [];
    const addingAccount = Boolean(pendingAccountBySlug[live.slug]);
    const canManageAccounts = live.enabled && toolkitAllowsMultipleAccounts(live.authMode);
    const enabledCount = tools.filter((tool) => tool.enabled !== false).length;
    return <div className="plugin-detail-page">
      <AppHeader className="plugin-detail-page__topbar" shellTitlebar={variant === "page"}><button className="icon-button" onClick={closeDetails} aria-label="Back to catalog"><ArrowLeft size={18} /></button><strong>{live.name}</strong></AppHeader>
      <div className="plugin-detail-page__content">
        <section className="plugin-detail-hero">
          <CatalogLogo key={live.logo} item={live} />
          <span><h1>{live.name}</h1><small>Live from {provider.label}</small></span>
          {live.enabled ? <CatalogAdded /> : <Button variant="primary" onClick={() => addCatalogItem(live)} disabled={live.pending}>{live.pending ? "Connecting…" : "Add"}</Button>}
        </section>
        <p className="plugin-detail-description">{live.description || "Ready-made tools from Composio."}</p>
        <section className="plugin-detail-section"><SectionHeading>Details</SectionHeading><div className="plugin-mcp-facts">
          <div><span>Auth</span><strong>{live.authMode || "Unknown"}</strong></div>
          {live.categories?.length > 0 && <div><span>Category</span><strong>{live.categories.join(", ")}</strong></div>}
        </div></section>
        {canManageAccounts && <section className="plugin-detail-section">
          <SectionHeading action={<Button variant="text" className="plugin-catalog-accounts__add" onClick={() => addCatalogAccount(live)} disabled={addingAccount || accounts.length >= COMPOSIO_MAX_ACCOUNTS_PER_TOOLKIT}>{addingAccount ? "Connecting…" : "Add account"}</Button>}>Accounts</SectionHeading>
          <div className="plugin-catalog-accounts">
            {catalogAccounts.loading && catalogAccounts.slug === live.slug && !accounts.length && <small className="plugin-catalog-accounts__empty">Loading accounts…</small>}
            {accounts.map((account) => (
              <div className="plugin-catalog-accounts__row" key={account.id}>
                <span>
                  <strong>{account.label}</strong>
                  {account.email && account.label !== account.email ? <small>{account.email}</small> : null}
                </span>
                {accounts.length > 1 && <Button variant="text" onClick={() => removeCatalogAccount(live, account)} disabled={busy || addingAccount}>Remove</Button>}
              </div>
            ))}
            {!catalogAccounts.loading && !accounts.length && <small className="plugin-catalog-accounts__empty">No connected accounts yet.</small>}
          </div>
        </section>}
        <section className="plugin-detail-section"><SectionHeading>Tools</SectionHeading>
          <AccordionRow
            label="enabled"
            count={catalogTools.loading && catalogTools.slug === live.slug ? "…" : `${enabledCount} of ${tools.length}`}
            open={expanded.tools}
            onToggle={() => setExpanded((current) => ({ ...current, tools: !current.tools }))}
          >
            {catalogTools.loading && catalogTools.slug === live.slug && <small>Loading tools…</small>}
            {tools.map((tool) => (
              <div className="plugin-detail-accordion__tool" key={tool.slug}>
                <span>{tool.name}</span>
                {live.enabled && <MotionToggle type="button" className={`toggle${tool.enabled ? " is-on" : ""}`} onClick={() => toggleCatalogTool(live, tool)} aria-pressed={tool.enabled} aria-label={`${tool.enabled ? "Disable" : "Enable"} ${tool.name}`}><span /></MotionToggle>}
              </div>
            ))}
            {!catalogTools.loading && !tools.length && <small>No tools returned for this toolkit.</small>}
          </AccordionRow>
        </section>
        {live.enabled && <footer className="plugin-local-footer"><span>On</span><MotionToggle type="button" className="toggle is-on" onClick={(event) => toggleCatalogItem(live, event)} aria-pressed="true"><span /></MotionToggle></footer>}
        {error && <p className="plugins-popup__error" role="alert">{error}</p>}
      </div>
    </div>;
  }

  function renderLiveRow(plugin, source) {
    const additionalSources = plugin.sources.filter((candidate) => candidate.id !== source.id);
    const duplicate = plugin.kind === "skill" && localSkillDuplicatesWorkspace(plugin, workspaceSkills);
    return <article className="catalog-plugin-row" key={`${source.id}:${plugin.id || plugin.root}`}>
      <button className="catalog-plugin-row__main" onClick={() => openPlugin("local", plugin)}>{renderPluginIcon(plugin)}<span><strong>{plugin.displayName || displayName(plugin.name)}</strong><small>{plugin.description || plugin.root}</small></span></button>
      {duplicate ? <span className="catalog-plugin-row__local-state is-duplicate">Local duplicate</span> : additionalSources.length > 0 && <span className="plugin-source-badges">{additionalSources.map((additionalSource) => <span key={`${additionalSource.id}:${additionalSource.scope}`}>Also {additionalSource.label}</span>)}</span>}
    </article>;
  }

  function renderWorkspaceSkillRow(skill) {
    return <article className="catalog-plugin-row" key={`${skill.providerId}:${skill.id}`}>
      <button className="catalog-plugin-row__main" onClick={() => openWorkspaceSkill(skill)}><PluginIcon plugin={{ generic: true, icon: "workspace" }} /><span><strong>{skill.title}</strong><small>{skill.description || skill.name}</small></span></button>
      <span className="catalog-plugin-row__local-state is-workspace">Revision {skill.file.revision}</span>
    </article>;
  }

  function renderWorkspaceSkillDetails(skill, loading, loadError) {
    const editing = workspaceSkillEdit !== null;
    return <><div className="plugin-detail-page">
      <AppHeader className="plugin-detail-page__topbar" shellTitlebar={variant === "page"}><button className="icon-button" onClick={closeDetails} aria-label="Back to plugins"><ArrowLeft size={18} /></button><strong>{skill.title}</strong></AppHeader>
      <div className="plugin-detail-page__content">
        <section className="plugin-detail-hero"><span className="catalog-plugin-icon is-generic"><BookOpenText size={32} weight="duotone" /></span><span><h1>{skill.title}</h1><small>From Outpost workspace</small></span><span className="workspace-skill-revision">Revision {skill.file.revision}</span></section>
        {editing ? <form className="workspace-skill-editor" onSubmit={(event) => { event.preventDefault(); submitWorkspaceSkillEdit(skill); }}>
          <Field label="Description"><Input value={workspaceSkillEdit.description} onChange={(event) => setWorkspaceSkillEdit((current) => ({ ...current, description: event.target.value, error: "" }))} disabled={workspaceSkillEdit.busy} /></Field>
          <Field label="Instructions"><Input kind="long" mono rows={14} value={workspaceSkillEdit.instructions} onChange={(event) => setWorkspaceSkillEdit((current) => ({ ...current, instructions: event.target.value, error: "" }))} disabled={workspaceSkillEdit.busy} /></Field>
          {workspaceSkillEdit.error && <p className="plugins-popup__error" role="alert">{workspaceSkillEdit.error}</p>}
          <footer className="workspace-skill-editor__actions"><Button disabled={workspaceSkillEdit.busy} onClick={() => setWorkspaceSkillEdit(null)}>Cancel</Button><Button type="submit" variant="primary" disabled={workspaceSkillEdit.busy}>{workspaceSkillEdit.busy ? "Saving…" : "Save changes"}</Button></footer>
        </form> : <>
          <p className="plugin-detail-description">{skill.description || "A shared procedure available to this Outpost workspace."}</p>
          <section className="plugin-detail-section"><SectionHeading>Details</SectionHeading><div className="plugin-mcp-facts">
            <div><span>Source</span><strong>Outpost workspace</strong></div>
            <div><span>Skill name</span><strong>{skill.name}</strong></div>
            <div><span>File</span><strong>{skill.file.path}</strong></div>
            <div><span>Revision</span><strong>{skill.file.revision}</strong></div>
          </div></section>
          <section className="plugin-detail-section"><SectionHeading>Current instructions</SectionHeading>
            {loading ? <div className="workspace-skill-source is-loading">Loading current revision…</div>
              : loadError ? <p className="plugins-popup__error" role="alert">{loadError}</p>
                : <pre className="workspace-skill-source">{skill.file.content}</pre>}
          </section>
          <footer className="plugin-local-footer"><span>Saved in your local Outpost workspace</span>{skill.archivable && !loading && !loadError ? <div className="workspace-skill-actions"><Button variant="text" size="sm" onClick={() => beginWorkspaceSkillEdit(skill)}><PencilSimple size={16} />Edit</Button><Button variant="text" size="sm" className="workspace-skill-delete" onClick={() => setWorkspaceSkillDelete({ skill, busy: false, error: "" })}><Trash size={16} />Delete</Button></div> : null}</footer>
        </>}
      </div>
    </div><MotionPresence exitToken="--modal-close-dur">{workspaceSkillDelete ? createPortal(<MotionBackdrop className="modal-backdrop teammate-delete-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !workspaceSkillDelete.busy) setWorkspaceSkillDelete(null); }}>
      <PopupSurface variant="modal" as="section" className="teammate-delete-dialog section-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-workspace-skill-title">
        <div><h2 id="delete-workspace-skill-title">Delete {workspaceSkillDelete.skill.title}?</h2><p>Outpost will stop sharing this skill with your agents. This cannot be undone.</p>{workspaceSkillDelete.error ? <p className="teammate-delete-dialog__error" role="alert">{workspaceSkillDelete.error}</p> : null}</div>
        <div className="teammate-delete-dialog__actions"><Button disabled={workspaceSkillDelete.busy} onClick={() => setWorkspaceSkillDelete(null)}>Cancel</Button><Button variant="danger" disabled={workspaceSkillDelete.busy} onClick={confirmWorkspaceSkillDelete}>{workspaceSkillDelete.busy ? "Deleting…" : "Delete skill"}</Button></div>
      </PopupSurface>
    </MotionBackdrop>, document.body) : null}</MotionPresence></>;
  }

  function renderMcpRow(mcp) {
    const state = mcpConnectorState(mcp);
    return <article className="catalog-plugin-row" key={mcp.id}>
      <button className="catalog-plugin-row__main" onClick={() => openPlugin("mcp", mcp)}><PluginIcon plugin={MCP_PLUGIN_ICON} /><span><strong>{mcp.displayName}</strong><small>{mcpConnectorEndpoint(mcp) || mcp.description}</small></span></button>
      <span className={`catalog-plugin-row__local-state is-mcp-${state.id}`}>{state.label}</span>
    </article>;
  }

  function renderCatalogRow(item) {
    return <article className="catalog-plugin-row" key={item.id}>
      <button className="catalog-plugin-row__main" onClick={() => openPlugin("catalog", item)}><CatalogLogo key={item.logo} item={item} /><span><strong>{item.name}</strong><small>{item.description || catalogMeta(item) || item.slug}</small></span></button>
      {renderCatalogToggle(item)}
    </article>;
  }

  const searchPlaceholder = composioView ? "Search Composio" : view === "mcp" ? "Search MCP" : view === "skills" ? "Search skills" : "Search plugins";
  const sectionLabel = PLUGIN_SECTIONS.find((section) => section.id === view)?.label || "Plugins";

  function openInstalledPlugin(plugin) {
    if (view !== "plugins") changeView("plugins");
    openPlugin("local", plugin);
  }

  const sidebar = <aside className="plugins-sidebar" aria-label="Customize">
    <h2 className="plugins-sidebar__title">Customize</h2>
    <nav className="plugins-sidebar__nav" aria-label="Plugin sections">
      {PLUGIN_SECTIONS.map(({ id, label, icon: Icon }) => {
        const active = view === id && !selected;
        return <button key={id} type="button" className={`sidebar-rail${active ? " is-open" : ""}`} aria-current={active ? "page" : undefined} onClick={() => changeView(id)}>
          <Icon size={16} />
          <span>{label}</span>
          {id === "mcp" && mcpCount > 0 && <em className="plugins-sidebar__count">{mcpCount}</em>}
        </button>;
      })}
    </nav>
    {installedPlugins.length > 0 && <section className="plugins-sidebar__installed" aria-labelledby="plugins-installed-heading">
      <h3 className="plugins-sidebar__heading" id="plugins-installed-heading">Installed</h3>
      {installedPlugins.map((plugin) => {
        const active = selected?.type === "local" && selected.plugin.id === plugin.id;
        return <button key={plugin.id} type="button" className={`sidebar-rail plugins-sidebar__plugin${active ? " is-open" : ""}`} aria-current={active ? "page" : undefined} onClick={() => openInstalledPlugin(plugin)}>
          <PuzzlePiece size={16} />
          <span>{plugin.displayName || displayName(plugin.name)}</span>
        </button>;
      })}
    </section>}
  </aside>;

  const body = <>
    {selected?.type === "local" ? renderLocalDetails(selected.plugin) : selected?.type === "workspace" ? renderWorkspaceSkillDetails(selected.plugin, selected.loading, selected.error) : selected?.type === "mcp" ? renderMcpDetails(selected.plugin) : selected?.type === "catalog" ? renderCatalogDetails(selected.plugin) : <>
      <AppHeader className="plugins-marketplace__title" shellTitlebar={variant === "page"}>
        <h1>{sectionLabel}</h1>
        <div className="plugins-marketplace__search">
          {(!composioView || catalog.connected) && <label><MagnifyingGlass size={16} /><Input kind="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={searchPlaceholder} aria-label={searchPlaceholder} /></label>}
        </div>
      </AppHeader>
      <main className="plugins-marketplace__content">
        {composioView && catalog.connected && <div className="plugins-source-bar">
          {composioView && catalog.connected && (editingKey
            ? <Button variant="text" onClick={() => { setEditingKey(false); setApiKey(""); }}>Cancel</Button>
            : <Button variant="text" onClick={() => setEditingKey(true)}>Update API key</Button>)}
        </div>}
        {composioView && <section className="catalog-section">
          {showConnectForm && <form className="ai-provider-form plugins-catalog-connect" onSubmit={connectCatalog}>
            <label>
              <span>API key</span>
              <Input kind="short" type="password" mono value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={catalog.apiKeyMask || provider.apiKeyPlaceholder} autoComplete="off" />
            </label>
            <Button variant="primary" type="submit" disabled={busy || (!apiKey.trim() && !catalog.apiKeyMask)}>{catalog.connected ? "Update" : "Connect"}</Button>
          </form>}
          {(catalog.connected || catalogLoading) && !editingKey && <>
            <div className="catalog-grid">
              {catalogLoading && !visibleCatalogItems.length
                ? Array.from({ length: 8 }, (_, index) => <CatalogRowSkeleton key={`skeleton-${index}`} />)
                : visibleCatalogItems.map(renderCatalogRow)}
            </div>
            {!catalogLoading && !visibleCatalogItems.length && <div className="plugin-folder-empty"><Plug size={18} /><span>{query ? `No ${provider.label} results match “${query}”.` : `No ${provider.label} APIs returned.`}</span></div>}
          </>}
        </section>}
        {(showSkills || showPlugins) && <>
          {showSkills && <section className="catalog-section">
            {visibleWorkspaceSkills.length > 0 && <section className="plugin-source-group" aria-labelledby="workspace-procedures-heading"><div className="plugin-source-group__heading"><h3 id="workspace-procedures-heading">Outpost workspace</h3><span>{visibleWorkspaceSkills.length} {visibleWorkspaceSkills.length === 1 ? "procedure" : "procedures"}</span></div><div className="catalog-grid">{visibleWorkspaceSkills.map(renderWorkspaceSkillRow)}</div></section>}
            {workspaceSkillsError && <p className="plugin-load-error" role="status">Workspace procedures unavailable: {workspaceSkillsError}</p>}
            {localSkillGroups.agents.length > 0 && <section className="plugin-source-group" aria-labelledby="agents-local-skills-heading"><SkillSourceHeading id="agents-local-skills-heading" label=".agents" plugins={localSkillGroups.agents} sourceId="agents" /><div className="catalog-grid">{localSkillGroups.agents.map((plugin) => renderLiveRow(plugin, plugin.sources.find((source) => source.id === "agents") || plugin.source))}</div></section>}
            {localSkillGroups.other.length > 0 && <section className="plugin-source-group"><div className="plugin-source-group__heading"><h3>Other local skills</h3><span>{localSkillGroups.other.length} {localSkillGroups.other.length === 1 ? "skill" : "skills"}</span></div><div className="catalog-grid">{localSkillGroups.other.map((plugin) => renderLiveRow(plugin, plugin.source))}</div></section>}
            {!visibleWorkspaceSkills.length && !liveSkills.length && <div className="plugin-folder-empty"><Cube size={18} /><span>{query ? `No skills match “${query}”.` : "Outpost workspace and .agents skills appear here."}</span></div>}
          </section>}
          {showPlugins && <section className="catalog-section">
            {officialPackages.length > 0 && <section className="plugin-source-group" aria-labelledby="plugin-source-official">
              <div className="plugin-source-group__heading"><h3 id="plugin-source-official">Official</h3><span>{officialPackages.length} {officialPackages.length === 1 ? "plugin" : "plugins"}</span></div>
              <div className="catalog-grid">{officialPackages.map((plugin) => renderLiveRow(plugin, plugin.source))}</div>
            </section>}
            {livePackageGroups.map(({ source, plugins }) => <section className="plugin-source-group" key={source.id} aria-labelledby={`plugin-source-${source.id}`}>
              <div className="plugin-source-group__heading"><h3 id={`plugin-source-${source.id}`}>{source.label}</h3><span>{plugins.length} {plugins.length === 1 ? "plugin" : "plugins"}</span></div>
              <div className="catalog-grid">{plugins.map((plugin) => renderLiveRow(plugin, source))}</div>
            </section>)}
            {!livePackages.length && <div className="plugin-folder-empty"><PuzzlePiece size={18} /><span>{query ? `No plugins match “${query}”.` : "Standard plugin.json packages from ~/.outpost/plugins or other clients appear here."}</span></div>}
          </section>}
        </>}
        {showMcp && <section className="catalog-section">
          {mcpGroups.map(({ source, connectors }) => <section className="plugin-source-group plugin-mcp-source" key={source.id} aria-labelledby={`mcp-source-${source.id}`}><div className="plugin-source-group__heading"><h3 id={`mcp-source-${source.id}`}>{source.label}</h3><span>{connectors.length} {connectors.length === 1 ? "connector" : "connectors"}</span></div><div className="catalog-grid">{connectors.map(renderMcpRow)}</div></section>)}
          {!mcpCount && <div className="plugin-folder-empty"><Plug size={18} /><span>{query ? `No MCP connectors match “${query}”.` : "Connectors Outpost adds in chat, Composio toolkits, and Agent Plugins mcp.json servers appear here. Ask Outpost to connect a service to add one."}</span></div>}
        </section>}
        {error && <p className="plugins-popup__error" role="alert">{error}</p>}
      </main>
    </>}
  </>;

  const layout = <>{sidebar}<div className="plugins-pane">{body}</div></>;

  if (variant === "page") {
    return <section className="plugins-popup plugins-page" aria-label="Plugins">{layout}</section>;
  }
  return <Popup open={open} title="Plugins" className="plugins-popup" onClose={onClose}>{layout}</Popup>;
}

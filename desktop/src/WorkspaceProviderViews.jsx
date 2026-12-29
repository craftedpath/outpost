import { ProjectData } from "./ProjectData";
import { AppHeader } from "./AppHeader";
import {
  ArrowClockwise,
  ArrowRight,
  ArrowSquareOut,
  Briefcase,
  CalendarBlank,
  CaretDown,
  Check,
  CircleNotch,
  Clock,
  FileText,
  Flag,
  FolderSimple,
  Hash,
  LinkBreak,
  Plus,
  WarningCircle,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { Button } from "./Button";
import { Field, Input } from "./Input";
import { Popup } from "./Popup";
import { PopupMenu } from "./PopupMenu";
import { RecordMemoryDialog } from "./RecordMemoryDialog";
import { spaceIconComponent } from "./spaceAppearance.jsx";
import { openExternal } from "./canvasClient";
import { formatDocumentDate, isMarkdownDocumentDatabase, newestDocumentsFirst } from "./markdownDocument";
import { recordPriorityValue, recordStatusValue, selectTone, workColumnLabels } from "./propertyTone";
import { FormBuilderPage, MarkdownDocumentPage, RecordModal } from "./lazyPanels.jsx";
import { createDatabaseRecord, deleteDatabaseRecord, getDatabase, getDatabaseRecord, publishDatabaseRecordForm, relateDatabaseRecord, unpublishDatabaseRecordForm, updateDatabaseRecord, updateDatabaseRecordFormDestinations } from "./workspaceProviderClient";
import { requiredSelectDefaults } from "./workspaceRecord";
import { isPersistentProjectSpace, isWorkDatabase, mergeProjectSpaces, projectSpaces, projectWorkSections, workDatabase } from "./projectSpaces";
import { PageBlank } from "./PageBlank.jsx";
import { groupTodayItemsByProject, todayPriorityItems } from "./todayWork";
import { workSessionLabel } from "./workSessions";

const EMPTY_RECORD_EDITOR = { record: { title: "", data: {} }, relations: [], relationTypes: [], events: [] };

function isFormBuilderDatabase(database) {
  return (database?.capabilities || []).some((capability) => (capability?.name || capability) === "form_builder");
}

function WorkspacePageHeader({
  icon,
  title,
  detail,
  parentTitle = "",
  onParent = null,
  parentLabel = "",
  sidebarToggle = null,
  onRefresh,
  refreshing = false,
  actions = null,
}) {
  const identity = parentTitle && onParent ? (
    <nav className="workspace-header__identity workspace-provider-header__identity workspace-provider-crumb" aria-label="Breadcrumb">
      <span className="workspace-provider-header__icon" aria-hidden="true">{icon}</span>
      <button type="button" className="workspace-provider-crumb__parent" onClick={onParent} aria-label={parentLabel || `Back to ${parentTitle}`}>
        {parentTitle}
      </button>
      <span className="workspace-provider-crumb__sep" aria-hidden="true">/</span>
      <strong>{title}</strong>
    </nav>
  ) : (
    <div className="workspace-header__identity workspace-provider-header__identity">
      <span className="workspace-provider-header__icon" aria-hidden="true">{icon}</span>
      <strong>{title}</strong>
      {detail && <span>{detail}</span>}
    </div>
  );

  return (
    <AppHeader className="workspace-header workspace-provider-header">
      {sidebarToggle}
      {identity}
      {actions}
      {onRefresh && (
        <button type="button" className="icon-button" onClick={onRefresh} disabled={refreshing} aria-label="Refresh workspace data" title="Refresh">
          <ArrowClockwise size={16} className={refreshing ? "is-spinning" : undefined} />
        </button>
      )}
    </AppHeader>
  );
}

function EmptyWorkspace({ title, detail, action = null }) {
  return <PageBlank icon={Briefcase} title={title} detail={detail} className="workspace-provider-empty">{action}</PageBlank>;
}

function WorkHeading({ column, children }) {
  return <span className="workspace-work-heading" data-column={column}>{children}</span>;
}

/**
 * A list's column labels. `named` means a heading above already names the
 * database, so the title column stays blank instead of repeating it, and the
 * row hides where the other columns are hidden.
 */
function WorkHead({ labels, showProject = true, showPriority = false, named = false }) {
  return (
    <div className={`workspace-work-row workspace-table-head${named ? " is-named" : ""}`} role="row">
      {showProject ? <WorkHeading column="project">{labels.project}</WorkHeading> : null}
      <WorkHeading column="title">{named ? "" : labels.title}</WorkHeading>
      {showPriority ? <WorkHeading column="priority">{labels.priority}</WorkHeading> : null}
      <WorkHeading column="status">{labels.status}</WorkHeading>
      <WorkHeading column="due">{labels.due}</WorkHeading>
      <span />
    </div>
  );
}

export function WorkRow({ item, columnLabels = null, projectName, onOpenProject, onOpenRecord, onRun, sessions = null, onOpenSession = null, agentName = "Outpost", showProject = true, showPriority = false }) {
  const name = item.project?.name || projectName || "No project";
  const assignLabel = item.title ? `Have ${agentName} work on ${item.title}` : `Have ${agentName} work on this row`;
  const session = sessions?.[workRowKey(item)] || null;
  const sessionLabel = workSessionLabel(session?.status);
  const canOpen = Boolean(item.url || (onOpenRecord && item.database));
  const labels = columnLabels || workColumnLabels(item.database);
  const priorityValue = recordPriorityValue(item);
  const statusValue = recordStatusValue(item);
  const statusLabel = statusValue ? `${labels.status}: ${statusValue}` : `${labels.status} not set`;

  function openRow() {
    if (onOpenRecord && item.database) {
      onOpenRecord(item.database, item);
      return;
    }
    if (item.url) {
      openExternal(item.url).catch(() => {});
    }
  }

  return (
    <article className="workspace-work-row">
      {showProject ? (
        onOpenProject && item.project ? (
          <button type="button" className="workspace-work-row__project" onClick={() => onOpenProject(item.project)}>{name}</button>
        ) : (
          <span className="workspace-work-row__project">{name}</span>
        )
      ) : null}
      {canOpen ? (
        <button type="button" className="workspace-work-row__title" onClick={openRow}>
          <span>{item.title}</span>
          {item.url && !(onOpenRecord && item.database) ? <ArrowSquareOut size={16} className="workspace-work-row__link" aria-hidden="true" /> : null}
        </button>
      ) : (
        <strong className="workspace-work-row__title"><span>{item.title}</span></strong>
      )}
      {showPriority ? (
        <span className="workspace-work-row__priority" aria-label={priorityValue ? `${labels.priority}: ${priorityValue}` : `${labels.priority} not set`}>
          {priorityValue ? <Flag size={14} weight="fill" className={`ow-flag is-${selectTone(priorityValue)}`} aria-hidden="true" /> : null}
          <span>{priorityValue || "—"}</span>
        </span>
      ) : null}
      <span
        className={`workspace-work-row__status is-${selectTone(statusValue)}`}
        aria-label={statusLabel}
        title={statusLabel}
      />
      <span className="workspace-work-row__due">{item.dueLabel || item.state}</span>
      {session ? (
        <button
          type="button"
          className={`workspace-work-row__session is-${session.status}`}
          onClick={() => (onOpenSession || onRun)?.(item)}
          aria-label={`${sessionLabel}: ${agentName} on ${item.title || "this row"}. Open the chat.`}
          title={`${agentName} · ${sessionLabel}`}
        >
          {session.status === "queued" || session.status === "working" ? <CircleNotch size={12} className="is-spinning" aria-hidden="true" /> : null}
          {session.status === "done" ? <Check size={12} weight="bold" aria-hidden="true" /> : null}
          {session.status === "needs-input" || session.status === "failed" ? <WarningCircle size={12} weight="fill" aria-hidden="true" /> : null}
          <span>{sessionLabel}</span>
        </button>
      ) : (
        <button
          type="button"
          className="icon-button workspace-work-row__run"
          onClick={() => onRun?.(item)}
          disabled={!onRun}
          aria-label={assignLabel}
          title={assignLabel}
        >
          <ArrowRight size={16} />
        </button>
      )}
    </article>
  );
}

function workRowKey(item) {
  return item.providerId ? `${item.providerId}:${item.id}` : item.id;
}

function WorkRows({ items, ...props }) {
  return items.map((item) => <WorkRow key={workRowKey(item)} item={item} {...props} />);
}

function WorkSectionTitle({ title, count, variant = "section", onOpen = null }) {
  const heading = onOpen ? (
    <button type="button" className="workspace-work-row__project" onClick={onOpen}>{title}</button>
  ) : title;
  return (
    <div className={`workspace-provider-section__heading${variant === "space" ? " is-space" : ""}`}>
      {variant === "space" ? (
        <div className="workspace-provider-section__identity">
          <h2>{heading}</h2>
        </div>
      ) : (
        <h2>{heading}</h2>
      )}
      <span>{count}</span>
    </div>
  );
}

function databasesMatch(left, right) {
  return Boolean(left && right && ((left.id && left.id === right.id) || (left.slug && left.slug === right.slug)));
}

function detailedWorkDatabase(items, workspaces, fallback) {
  const recordDatabase = items.find((item) => item.database)?.database || null;
  const reference = fallback || recordDatabase;
  const providerId = items.find((item) => item.providerId)?.providerId;
  const catalogs = providerId
    ? workspaces.filter((workspace) => workspace.providerId === providerId)
    : workspaces;
  const database = catalogs
    .flatMap((catalog) => catalog.databases || [])
    .find((candidate) => databasesMatch(candidate, reference));

  return database || fallback || recordDatabase;
}

function WorkList({ items, sections, database = null, workspaces = [], showTitles, showProject = true, showPriority = false, titleVariant = "section", titleLabel = "", named = false, onOpenProject, ...props }) {
  const groups = (sections || [{ title: "", items }]).filter((section) => section.items?.length);
  if (!groups.length) return null;
  const titles = showTitles ?? groups.length > 1;
  const layout = showProject ? "" : "is-nested";
  return (
    <div className={["workspace-provider-work", layout, showPriority ? "has-priority" : ""].filter(Boolean).join(" ")}>
      {groups.map((section) => {
        const labels = workColumnLabels(detailedWorkDatabase(section.items, workspaces, database), { titleLabel });
        return (
          <div className="workspace-work-section" key={section.id || section.title || "work"}>
            {titles && section.title ? (
              <WorkSectionTitle
                variant={titleVariant}
                title={section.title}
                count={section.items.length}
                onOpen={onOpenProject && section.project ? () => onOpenProject(section.project) : null}
              />
            ) : null}
            <div className="workspace-provider-list" role="table">
              <WorkHead labels={labels} showProject={showProject} showPriority={showPriority} named={named} />
              <WorkRows items={section.items} columnLabels={labels} showProject={showProject} showPriority={showPriority} onOpenProject={onOpenProject} {...props} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** A document database's rows. Inside a Project its heading or page title names it, so there is no Document column row. */
function DocumentList({ database, items, onOpenRecord, showHeading = true, headingVariant = "section", title = "", named = false }) {
  return (
    <div className="workspace-provider-documents">
      {showHeading ? <WorkSectionTitle variant={headingVariant} title={title || database.pluralName || database.name} count={items.length} /> : null}
      <div className="workspace-provider-list workspace-document-list" role="table">
        {named ? null : (
          <div className="workspace-document-row workspace-table-head" role="row">
            <span>Document</span>
            <span>Updated</span>
            <span />
          </div>
        )}
        {newestDocumentsFirst(items).map((item) => (
          <article className="workspace-document-row" key={workRowKey(item)}>
            <button type="button" className="workspace-document-row__title" onClick={() => onOpenRecord?.(database, item)}>
              <FileText size={16} aria-hidden="true" />
              <span>{item.title}</span>
            </button>
            <time className="workspace-document-row__meta" dateTime={item.updatedAt}>{formatDocumentDate(item.updatedAt)}</time>
            <button type="button" className="icon-button workspace-document-row__open" onClick={() => onOpenRecord?.(database, item)} aria-label={`Open ${item.title}`}>
              <ArrowRight size={16} />
            </button>
          </article>
        ))}
      </div>
    </div>
  );
}

export function TodayWorkspace({ state, sidebarToggle, onRefresh, onOpenProject, onRun, sessions = null, onOpenSession = null, agentName = "Outpost" }) {
  const [modal, setModal] = useState({ open: false, database: null, editor: EMPTY_RECORD_EDITOR, providerId: "" });
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const todayIso = state.today?.sources?.[0]?.date?.iso || "";
  const items = todayPriorityItems(state.today?.items || [], todayIso);
  const sections = groupTodayItemsByProject(items);

  function closeModal() {
    setModal({ open: false, database: null, editor: EMPTY_RECORD_EDITOR, providerId: "" });
    setModalError("");
  }

  async function openTodayRecord(database, record) {
    const providerId = record?.providerId || database?.providerId;
    const identifier = database?.slug || database?.id;
    if (!providerId || !identifier || !record?.id) return;
    setModalBusy(true);
    setModalError("");
    try {
      const [schema, payload] = await Promise.all([
        getDatabase(providerId, identifier).catch(() => ({ database })),
        getDatabaseRecord(providerId, identifier, record.id),
      ]);
      setModal({
        open: true,
        database: schema.database || database,
        editor: payload.openRecord,
        providerId,
      });
    } catch (caught) {
      setModalError(caught.message || `That ${database?.name || "row"} could not open.`);
    } finally {
      setModalBusy(false);
    }
  }

  async function saveTodayRecord({ title, data }) {
    const database = modal.database;
    const identifier = database?.slug || database?.id;
    const record = modal.editor?.record;
    if (!modal.providerId || !identifier || !record?.id) return;
    setModalBusy(true);
    setModalError("");
    try {
      await updateDatabaseRecord(modal.providerId, identifier, record.id, {
        title,
        data,
        revision: record.revision,
      });
      closeModal();
      onRefresh?.();
    } catch (caught) {
      setModalError(caught.message || `Could not save that ${database?.name || "row"}.`);
    } finally {
      setModalBusy(false);
    }
  }

  async function deleteTodayRecord() {
    const database = modal.database;
    const identifier = database?.slug || database?.id;
    const record = modal.editor?.record;
    if (!modal.providerId || !identifier || !record?.id) return;
    setModalBusy(true);
    setModalError("");
    try {
      await deleteDatabaseRecord(modal.providerId, identifier, record.id, record.revision);
      closeModal();
      onRefresh?.();
    } catch (caught) {
      setModalError(caught.message || `Could not delete that ${database?.name || "row"}.`);
    } finally {
      setModalBusy(false);
    }
  }

  return (
    <div className="workspace-provider-page">
      <WorkspacePageHeader
        icon={<CalendarBlank size={16} />}
        title="Today"
        detail={state.today?.sources?.[0]?.date?.label || "Work across your workspace"}
        sidebarToggle={sidebarToggle}
        onRefresh={onRefresh}
        refreshing={state.loading}
      />
      <div className="workspace-provider-scroll">
        {state.loading && !state.loaded ? <div className="workspace-provider-loading"><span /><span /><span /></div>
          : state.todayError ? <EmptyWorkspace title="Today could not load" detail={state.todayError} action={<Button onClick={onRefresh}>Try again</Button>} />
            : !items.length ? <EmptyWorkspace title="Nothing due this week" detail="No work is overdue or due later this week." />
                : <>
                  <div className="workspace-provider-summary" aria-label="Today summary">
                    <span><WarningCircle size={14} /> <strong>{state.today.summary?.overdue || 0}</strong> overdue</span>
                    <span><Clock size={14} /> <strong>{state.today.summary?.due_today || 0}</strong> due today</span>
                    <span><CalendarBlank size={14} /> <strong>{state.today.summary?.due_this_week || 0}</strong> this week</span>
                  </div>
                  <WorkList
                    sections={sections}
                    workspaces={state.workspaces || []}
                    showTitles
                    showProject={false}
                    showPriority
                    onOpenProject={onOpenProject}
                    onOpenRecord={openTodayRecord}
                    onRun={onRun}
                    sessions={sessions}
                    onOpenSession={onOpenSession}
                    agentName={agentName}
                  />
                </>}
        {modalError && !modal.open ? <p className="workspace-database-error">{modalError}</p> : null}
      </div>
      <RecordModal
        open={modal.open}
        database={modal.database}
        providerId={modal.providerId}
        editor={modal.editor}
        creating={false}
        busy={modalBusy}
        error={modal.open ? modalError : ""}
        onClose={closeModal}
        onSave={saveTodayRecord}
        onDelete={deleteTodayRecord}
      />
    </div>
  );
}

function recordsAsWorkspaceItems(records, database, project) {
  return (records || []).map((record) => ({
    ...record,
    title: record.title || "Untitled",
    providerId: record.providerId || project?.providerId,
    database,
    projectId: record.projectId || project?.id,
    project: record.project || project,
  }));
}

function ProjectModule({ module, project, onOpenRecord, onRun, sessions = null, onOpenSession = null, agentName = "Outpost", showHeading = true, headingVariant = "section", title = "" }) {
  const items = recordsAsWorkspaceItems(module.records, module.database, project);
  const showPriority = isWorkDatabase(module.database) || items.some((item) => Boolean(recordPriorityValue(item)));
  if (!items.length) return null;
  if (isMarkdownDocumentDatabase(module.database)) {
    return (
      <DocumentList
        database={module.database}
        items={items}
        onOpenRecord={onOpenRecord}
        showHeading={showHeading}
        headingVariant={headingVariant}
        title={title}
        named
      />
    );
  }
  return (
    <WorkList
      sections={[{ title: title || module.database.pluralName || module.database.name, items }]}
      database={module.database}
      showTitles={showHeading}
      titleVariant={headingVariant}
      showProject={false}
      showPriority={showPriority}
      named
      projectName={project?.name}
      onOpenRecord={onOpenRecord}
      onRun={onRun}
      sessions={sessions}
      onOpenSession={onOpenSession}
      agentName={agentName}
    />
  );
}

async function relateCreatedRecord(providerId, database, record, openRecord, project) {
  const identifier = database?.slug || database?.id;
  if (!providerId || !identifier || !record?.id) return;
  const types = openRecord?.relationTypes || [];
  const projectDatabase = project?.database;
  const projectType = types.find((type) => {
    const target = type.targetDatabase || {};
    return target.id === projectDatabase?.id
      || target.slug === projectDatabase?.slug
      || target.templateKey === "agency.client"
      || target.slug === "client";
  });
  if (projectType) {
    await relateDatabaseRecord(providerId, identifier, record.id, { relationTypeId: projectType.id, targetRecordId: project.id });
  }
}

/** The folders linked to a Project, by name, in its Projects page row. */
function ProjectFolderNames({ folders }) {
  if (!folders.length) return <span className="workspace-project-row__folders" />;
  const names = folders.map((folder) => folder.name);
  return (
    <span className="workspace-project-row__folders" title={folders.map((folder) => folder.workspace || folder.name).join("\n")}>
      <FolderSimple size={14} aria-hidden="true" />
      <span>{names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ")}</span>
    </span>
  );
}

/**
 * A Project page's Folders section: each linked folder opens its chats or is
 * removed from the Project (the folder itself stays open), and Link a folder
 * attaches one of the open folders that is not linked yet.
 */
function ProjectFolders({ folders, unlinkedFolders = [], onOpenFolder, onLinkFolder, onUnlinkFolder }) {
  const linkMenu = unlinkedFolders.length && onLinkFolder ? (
    <PopupMenu
      label="Link a folder"
      portal
      placement="bottom-end"
      items={unlinkedFolders.map((folder) => ({ id: `link-${folder.id}`, label: folder.name, icon: FolderSimple, onSelect: () => onLinkFolder(folder.id) }))}
      trigger={(props) => (
        <Button {...props} variant="text">
          <Plus size={14} /> Link a folder
        </Button>
      )}
    />
  ) : null;
  return (
    <section className="workspace-provider-section workspace-project-folders" aria-label="Folders">
      <ProjectSectionHeading title="Folders" count={folders.length} action={linkMenu} />
      {folders.map((folder) => (
        <div key={folder.id} className="workspace-project-folders__item">
          <button type="button" className="workspace-project-folders__row" onClick={() => onOpenFolder(folder.id)} title={`Open ${folder.name}`}>
            <FolderSimple size={16} aria-hidden="true" />
            <span>{folder.name}</span>
            <span className="workspace-project-folders__path">{folder.workspace}</span>
          </button>
          {onUnlinkFolder ? (
            <button type="button" className="icon-button workspace-project-folders__remove" onClick={() => onUnlinkFolder(folder.id)} aria-label={`Remove ${folder.name} from this Project`} title="Remove from Project">
              <LinkBreak size={16} />
            </button>
          ) : null}
        </div>
      ))}
      {!folders.length && <p className="workspace-provider-note">No folders linked yet. Link one to give its chats this Project's databases.</p>}
    </section>
  );
}

/** The same large heading as a Project's databases, with an optional action left of the count. */
function ProjectSectionHeading({ title, count, action = null }) {
  return (
    <div className="workspace-provider-section__heading is-space">
      <div className="workspace-provider-section__identity">
        <h2>{title}</h2>
      </div>
      <span className="workspace-project-section__trail">
        {action}
        <span>{count}</span>
      </span>
    </div>
  );
}

/** A Project page's newest threads across its folders. Each row names its folder and opens that thread. */
function ProjectThreads({ threads, onOpenThread }) {
  return (
    <section className="workspace-provider-section workspace-project-folders" aria-label="Recent threads">
      <ProjectSectionHeading title="Recent threads" count={threads.length} />
      {threads.map((thread) => (
        <button key={`${thread.folderId}:${thread.id}`} type="button" className={`workspace-project-folders__row workspace-project-threads__row${thread.working ? " is-working" : ""}${thread.awaiting || thread.unread ? " is-waiting" : ""}`} onClick={() => onOpenThread(thread)} title={`Open ${thread.title}`}>
          <span className="workspace-project-threads__dot" aria-hidden="true" />
          <span>{thread.title}</span>
          <span className="workspace-project-folders__path">{thread.folderName}{thread.age ? ` · ${thread.age}` : ""}</span>
        </button>
      ))}
    </section>
  );
}

export function ProjectsWorkspace({
  state,
  catalog = null,
  sidebarToggle,
  onRefresh,
  onOpenProject,
  onProjectContextMenu,
  foldersFor = null,
  startCreating = false,
  onCreatingChange,
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState("");

  useEffect(() => {
    if (!startCreating) return;
    setCreating(true);
    setName("");
    setCreateError("");
  }, [startCreating]);

  function closeCreate() {
    setCreating(false);
    onCreatingChange?.(false);
  }

  const projectDatabase = catalog?.projectDatabase || null;
  const plural = projectDatabase?.pluralName || "Projects";
  const singular = projectDatabase?.name || "Project";
  const providerId = catalog?.providerId || projectDatabase?.providerId || "";

  async function submit() {
    if (!providerId || !name.trim()) return;
    if (!projectDatabase?.slug && !projectDatabase?.id) {
      setCreateError(`Could not create that ${singular}.`);
      return;
    }
    setBusy(true);
    setCreateError("");
    try {
      const payload = await createDatabaseRecord(providerId, projectDatabase.slug || projectDatabase.id, {
        title: name.trim(),
        data: requiredSelectDefaults(projectDatabase),
      });
      const record = payload.record || {};
      closeCreate();
      setName("");
      onRefresh?.();
      onOpenProject?.({
        id: record.id,
        providerId,
        name: record.title || name.trim(),
        database: projectDatabase,
      });
    } catch (caught) {
      setCreateError(caught.message || "Could not create that.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="workspace-provider-page">
      <WorkspacePageHeader
        icon={<Hash size={16} weight="bold" />}
        title={plural}
        sidebarToggle={sidebarToggle}
        onRefresh={onRefresh}
        refreshing={state.loading}
        actions={(
          <div className="workspace-header__actions">
            <Button variant="text" onClick={() => { setCreating(true); setName(""); setCreateError(""); }}>
              <Plus size={14} /> New {singular}
            </Button>
          </div>
        )}
      />
      <div className="workspace-provider-scroll">
        {state.projectsError ? <EmptyWorkspace title={`${plural} could not load`} detail={state.projectsError} action={<Button onClick={onRefresh}>Try again</Button>} />
          : state.loading && !state.loaded ? <div className="workspace-provider-loading"><span /><span /><span /></div>
            : <>
              {!state.projects.length ? (
                <EmptyWorkspace
                  title={`No ${plural} yet`}
                  detail={`A ${singular} keeps the work, documents and chats for one thing together.`}
                  action={<Button onClick={() => { setCreating(true); setName(""); setCreateError(""); }}><Plus size={14} />New {singular}</Button>}
                />
              ) : (
                <div className="workspace-project-index">
                  {state.projects.map((project) => (
                    <button
                      type="button"
                      className="workspace-project-index__row"
                      key={`${project.providerId}:${project.id}`}
                      onClick={() => onOpenProject(project)}
                      onContextMenu={(event) => onProjectContextMenu?.(project, event)}
                      onKeyDown={(event) => {
                        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) onProjectContextMenu?.(project, event);
                      }}
                      aria-haspopup={onProjectContextMenu ? "menu" : undefined}
                    >
                      <span className="workspace-project-row__mark" aria-hidden="true">#</span>
                      <span>{project.name}</span>
                      <ProjectFolderNames folders={foldersFor?.(project) || []} />
                      <span className={`workspace-project-row__health is-${project.health}`} title={project.health.replaceAll("_", " ")} aria-label={project.health.replaceAll("_", " ")} />
                    </button>
                  ))}
                </div>
              )}
            </>}
      </div>
      <Popup open={creating} title={`New ${singular}`} className="workspace-database-create" showTitle onClose={closeCreate}>
        <div className="workspace-database-popup__body">
          <Field label="Name"><Input kind="short" value={name} onChange={(event) => setName(event.target.value)} autoFocus /></Field>
          {createError && <p className="workspace-database-error">{createError}</p>}
        </div>
        <footer className="workspace-database-popup__footer">
          <Button onClick={closeCreate}>Cancel</Button>
          <Button variant="primary" disabled={busy || !name.trim()} onClick={submit}>Create {singular}</Button>
        </footer>
      </Popup>
    </div>
  );
}

export function ProjectWorkspace({
  resolveDataRun,
  state,
  project,
  catalog = null,
  spaceId = "",
  pinnedSpaces = [],
  sidebarToggle,
  onRefresh,
  onOpenProject,
  onOpenCanvas = null,
  onRun,
  sessions = null,
  onOpenSession = null,
  agentName = "Outpost",
  startCreatingSpaceId = "",
  onStartCreatingConsumed,
  folders = null,
  unlinkedFolders = [],
  onOpenFolder = null,
  onLinkFolder = null,
  onUnlinkFolder = null,
  threads = [],
  onOpenThread = null,
}) {
  const [modal, setModal] = useState({ open: false, creating: false, database: null, editor: EMPTY_RECORD_EDITOR, space: null });
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const [publishState, setPublishState] = useState("idle");
  const [publishError, setPublishError] = useState("");
  const [dataPage, setDataPage] = useState(null);
  useEffect(() => setDataPage(null), [project.id, spaceId]);
  const [memoryRecordId, setMemoryRecordId] = useState("");
  const memoryTriggerRef = useRef(null);
  const projectDatabase = catalog?.databases?.find((database) => databasesMatch(database, project.database)) || catalog?.projectDatabase || project.database;
  const memoryEnabled = (projectDatabase?.capabilities || []).some((capability) => (capability.name || capability) === "agent_memory");
  const detail = state.projectDetails[`${project.providerId}:${project.id}`];
  const error = state.projectErrors[`${project.providerId}:${project.id}`];
  const work = workDatabase(detail, catalog);
  const workPlural = work?.pluralName || "Work";
  const workSections = projectWorkSections(detail?.tasks, workPlural);
  const spaces = mergeProjectSpaces(projectSpaces(detail, catalog), pinnedSpaces);
  const nestedSpaces = spaces.filter((space) => (
    (space.kind === "database" || space.kind === "canvases")
    && space.database
    && space.database.id !== work?.id
    && space.database.slug !== work?.slug
  ));
  const focused = spaces.find((space) => space.id === spaceId) || null;
  // On the overview, New offers every database the Project shows: its work first, then the others.
  const createTargets = [
    ...(work ? [{ id: "work", kind: "database", title: workPlural, database: work, icon: spaces.find((space) => databasesMatch(space.database, work))?.icon || "" }] : []),
    ...nestedSpaces.filter((space) => space.kind === "database"),
  ];
  const canvasesFocused = focused?.kind === "canvases";
  const headerDatabase = focused?.database || work;
  const singular = headerDatabase?.name || "row";
  const modalDatabase = modal.database || headerDatabase;
  const modalIdentifier = modalDatabase?.slug || modalDatabase?.id;

  async function beginCreate(space = focused) {
    const target = space?.database ? space : { kind: "database", title: space?.title || "", database: work };
    const identifier = target.database?.slug || target.database?.id;
    if (!project.providerId || !identifier) return;
    setModal({ open: true, creating: true, database: target.database, editor: EMPTY_RECORD_EDITOR, space: target });
    setModalError("");
    try {
      const payload = await getDatabase(project.providerId, identifier);
      if (payload.database) setModal((current) => ({ ...current, database: payload.database }));
    } catch {
      setModal((current) => ({ ...current, database: target.database }));
    }
  }

  function closeModal() {
    setModal({ open: false, creating: false, database: null, editor: EMPTY_RECORD_EDITOR, space: null });
    setModalError("");
    setPublishState("idle");
    setPublishError("");
    onStartCreatingConsumed?.();
  }

  async function openProjectRecord(database, record) {
    const identifier = database?.slug || database?.id;
    if (!project.providerId || !identifier || !record?.id) return;
    setModalBusy(true);
    setModalError("");
    try {
      const [schema, payload] = await Promise.all([
        getDatabase(project.providerId, identifier).catch(() => ({ database })),
        getDatabaseRecord(project.providerId, identifier, record.id),
      ]);
      setModal({
        open: true,
        creating: false,
        database: schema.database || database,
        editor: payload.openRecord,
        space: focused,
      });
    } catch (caught) {
      setModalError(caught.message || `That ${database?.name || "row"} could not open.`);
    } finally {
      setModalBusy(false);
    }
  }

  function openCanvasRecord(database, record) {
    onOpenCanvas?.(record);
  }

  useEffect(() => {
    if (!startCreatingSpaceId || !detail) return;
    if (modal.open && modal.creating && modal.space?.id === startCreatingSpaceId) return;
    const space = spaces.find((item) => item.id === startCreatingSpaceId) || { kind: "work", database: work, title: "" };
    beginCreate(space);
  }, [startCreatingSpaceId, detail]);

  async function saveRecord({ title, data }, destinations = []) {
    const database = modal.database || headerDatabase;
    const identifier = database?.slug || database?.id;
    if (!project.providerId || !identifier) return;
    setModalBusy(true);
    setModalError("");
    try {
      if (modal.creating) {
        if (!title.trim()) return;
        const payload = await createDatabaseRecord(project.providerId, identifier, { title: title.trim(), data });
        try {
          await relateCreatedRecord(project.providerId, database, payload.record, payload.openRecord, project);
        } catch {
          // Keep the created row even if relating to the Project fails.
        }
        onRefresh?.(project);
        if (payload.openRecord && (isFormBuilderDatabase(database) || isMarkdownDocumentDatabase(database))) {
          let openRecord = payload.openRecord;
          setModal({ open: true, creating: false, database, editor: openRecord, space: modal.space });

          if (isFormBuilderDatabase(database) && destinations.length) {
            const routed = await updateDatabaseRecordFormDestinations(project.providerId, identifier, payload.record.id, destinations);
            openRecord = routed.openRecord || openRecord;
            setModal({ open: true, creating: false, database, editor: openRecord, space: modal.space });
          }
        } else {
          closeModal();
        }
        return payload.openRecord || null;
      } else {
        const saved = await updateDatabaseRecord(project.providerId, identifier, modal.editor.record.id, {
          title,
          data,
          revision: modal.editor.record.revision,
        });
        setModal((current) => ({ ...current, editor: saved.openRecord || current.editor }));
        onRefresh?.(project);
        if (!isFormBuilderDatabase(database) && !isMarkdownDocumentDatabase(database)) closeModal();
        return saved.openRecord || modal.editor;
      }
    } catch (caught) {
      const message = caught.message || `Could not save that ${database?.name || singular}.`;
      setModalError(message);
      return { error: message };
    } finally {
      setModalBusy(false);
    }
  }

  async function deleteRecord() {
    if (!project.providerId || !modalIdentifier || !modal.editor?.record?.id) return;
    setModalBusy(true);
    setModalError("");
    try {
      await deleteDatabaseRecord(project.providerId, modalIdentifier, modal.editor.record.id, modal.editor.record.revision);
      closeModal();
      onRefresh?.(project);
    } catch (caught) {
      setModalError(caught.message || `Could not delete that ${modalDatabase?.name || singular}.`);
    } finally {
      setModalBusy(false);
    }
  }

  async function publishForm(payload) {
    if (!project.providerId || !modalIdentifier || !modal.editor?.record?.id) return;
    setPublishState("publishing");
    setPublishError("");
    try {
      const saved = await updateDatabaseRecord(project.providerId, modalIdentifier, modal.editor.record.id, {
        ...payload,
        revision: modal.editor.record.revision,
      });
      setModal((current) => ({ ...current, editor: saved.openRecord || current.editor }));
      const published = await publishDatabaseRecordForm(project.providerId, modalIdentifier, modal.editor.record.id);
      setModal((current) => ({ ...current, editor: published.openRecord || current.editor }));
      setPublishState("idle");
      onRefresh?.(project);
    } catch (caught) {
      setPublishState("error");
      setPublishError(caught.message || "Could not publish that form.");
    }
  }

  async function unpublishForm() {
    if (!project.providerId || !modalIdentifier || !modal.editor?.record?.id) return;
    setPublishState("unpublishing");
    setPublishError("");
    try {
      const payload = await unpublishDatabaseRecordForm(project.providerId, modalIdentifier, modal.editor.record.id);
      setModal((current) => ({ ...current, editor: payload.openRecord || current.editor }));
      setPublishState("idle");
      onRefresh?.(project);
    } catch (caught) {
      setPublishState("error");
      setPublishError(caught.message || "Could not unpublish that form.");
    }
  }

  async function refreshFormResponses() {
    const activeRecordId = modal.editor?.record?.id;
    if (!project.providerId || !modalIdentifier || !activeRecordId) return;
    try {
      const payload = await getDatabaseRecord(project.providerId, modalIdentifier, activeRecordId);
      setModal((current) => current.editor?.record?.id === activeRecordId
        ? { ...current, editor: payload.openRecord || current.editor }
        : current);
    } catch {
      return;
    }
  }

  async function saveFormDestinations(destinations) {
    if (!project.providerId || !modalIdentifier || !modal.editor?.record?.id) return null;
    setModalBusy(true);
    setModalError("");
    try {
      const payload = await updateDatabaseRecordFormDestinations(project.providerId, modalIdentifier, modal.editor.record.id, destinations);
      setModal((current) => ({ ...current, editor: payload.openRecord || current.editor }));
      return payload.openRecord || modal.editor;
    } catch (caught) {
      setModalError(caught.message || "Could not save response destinations.");
      throw caught;
    } finally {
      setModalBusy(false);
    }
  }

  if (modal.open && isFormBuilderDatabase(modalDatabase)) {
    return (
      <FormBuilderPage
        database={modalDatabase}
        editor={modal.editor}
        creating={modal.creating}
        busy={modalBusy}
        error={modalError}
        publishState={publishState}
        publishError={publishError}
        sidebarToggle={sidebarToggle}
        parentTitle={project.name}
        onBack={closeModal}
        onBackLabel={`Back to ${project.name}`}
        onSave={saveRecord}
        onDelete={modal.creating ? null : deleteRecord}
        onPublish={publishForm}
        onUnpublish={unpublishForm}
        onRefreshResponses={refreshFormResponses}
        onSaveDestinations={saveFormDestinations}
        destinationSpaces={catalog?.databases || []}
      />
    );
  }

  if (dataPage?.project === project.id && !focused) {
    return <div className="workspace-provider-page">
      <WorkspacePageHeader icon={<Hash size={16}/>} title="Data" parentTitle={project.name} onParent={()=>setDataPage(null)}
        sidebarToggle={sidebarToggle} onRefresh={()=>setDataPage({project:project.id,refresh:Date.now()})}/>
      <div className="workspace-provider-scroll">
        <ProjectData resolveDataRun={resolveDataRun} key={dataPage.refresh || project.id} project={project.id} initialCreate={dataPage.create} onRefresh={()=>onRefresh(project)}/>
      </div>
    </div>;
  }

  if (modal.open && isMarkdownDocumentDatabase(modalDatabase)) {
    return (
      <MarkdownDocumentPage
        database={modalDatabase}
        editor={modal.editor}
        creating={modal.creating}
        busy={modalBusy}
        error={modalError}
        sidebarToggle={sidebarToggle}
        parentTitle={project.name}
        onBack={closeModal}
        onBackLabel={`Back to ${project.name}`}
        onSave={saveRecord}
        onDelete={modal.creating ? null : deleteRecord}
      />
    );
  }

  return (
    <div className="workspace-provider-page">
      <WorkspacePageHeader
        icon={<Hash size={16} weight="bold" />}
        title={focused ? (isPersistentProjectSpace(focused) ? focused.title : (focused.database?.pluralName || focused.title)) : project.name}
        parentTitle={focused ? project.name : ""}
        onParent={focused ? () => onOpenProject?.(project) : null}
        parentLabel={focused ? `Back to ${project.name}` : ""}
        sidebarToggle={sidebarToggle}
        onRefresh={() => onRefresh(project)}
        refreshing={state.loadingProjects[`${project.providerId}:${project.id}`]}
        actions={canvasesFocused ? null : (
          <div className="workspace-header__actions">
            {!focused && detail?.scopedDatabases && window.outpost?.projectData && (
              <Button onClick={() => setDataPage({project:project.id, create:!detail.scopedDatabases.length})}>
                {detail.scopedDatabases.length ? "Data" : "New database"}
              </Button>
            )}
            {!focused && memoryEnabled ? <Button ref={memoryTriggerRef} onClick={() => setMemoryRecordId(project.id)}>Agent memory</Button> : null}
            {focused || createTargets.length < 2 ? (
              <Button disabled={!headerDatabase} onClick={() => beginCreate(focused)}>
                <Plus size={14} /> New {singular}
              </Button>
            ) : (
              <PopupMenu
                label="New"
                portal
                placement="bottom-end"
                items={createTargets.map((target) => ({
                  id: `new-${target.id}`,
                  label: target.database.name || target.title,
                  icon: spaceIconComponent(target.icon) || Plus,
                  onSelect: () => beginCreate(target),
                }))}
                trigger={(props) => (
                  <Button {...props}>
                    <Plus size={14} /> New <CaretDown size={12} weight="bold" />
                  </Button>
                )}
              />
            )}
          </div>
        )}
      />
      <div className="workspace-provider-scroll">
        {error ? <EmptyWorkspace title="Project could not load" detail={error} action={<Button onClick={() => onRefresh(project)}>Try again</Button>} />
          : !detail ? <div className="workspace-provider-loading"><span /><span /><span /></div>
            : focused?.kind === "canvases" ? (
              focused.items?.length ? (
                <ProjectModule
                  module={{ database: focused.database, records: focused.items }}
                  project={project}
                  onOpenRecord={openCanvasRecord}
                  onRun={onRun}
                  sessions={sessions}
                  onOpenSession={onOpenSession}
                  agentName={agentName}
                  showHeading={false}
                />
              ) : <p className="workspace-provider-note">No Canvases in this project yet.</p>
            ) : focused?.kind === "database" ? (
              focused.items?.length ? (
                <ProjectModule
                  module={{ database: focused.database, records: focused.items }}
                  project={project}
                  onOpenRecord={openProjectRecord}
                  onRun={onRun}
                  sessions={sessions}
                  onOpenSession={onOpenSession}
                  agentName={agentName}
                  showHeading={false}
                />
              ) : <p className="workspace-provider-note">No {focused.title || focused.database?.pluralName} in this project yet.</p>
            ) : <>
              {folders && onOpenFolder ? (
                <ProjectFolders folders={folders} unlinkedFolders={unlinkedFolders} onOpenFolder={onOpenFolder} onLinkFolder={onLinkFolder} onUnlinkFolder={onUnlinkFolder} />
              ) : null}
              {threads.length && onOpenThread ? <ProjectThreads threads={threads} onOpenThread={onOpenThread} /> : null}
              {workSections.length ? (
                <WorkList
                  sections={workSections}
                  workspaces={catalog ? [catalog] : []}
                  showTitles
                  titleVariant="space"
                  showProject={false}
                  showPriority
                  named
                  projectName={project.name}
                  onOpenRecord={openProjectRecord}
                  onRun={onRun}
                  sessions={sessions}
                  onOpenSession={onOpenSession}
                  agentName={agentName}
                />
              ) : (
                <section className="workspace-provider-section">
                  <WorkSectionTitle variant="space" title={workPlural} count={0} />
                  <p className="workspace-provider-note">No open {workPlural} in this project.</p>
                </section>
              )}
              {nestedSpaces.map((space) => (
                <ProjectModule
                  key={space.id}
                  module={{ database: space.database, records: space.items }}
                  project={project}
                  onOpenRecord={space.kind === "canvases" ? openCanvasRecord : openProjectRecord}
                  onRun={onRun}
                  sessions={sessions}
                  onOpenSession={onOpenSession}
                  agentName={agentName}
                  headingVariant="space"
                  title={space.title}
                />
              ))}
            </>}
      </div>
      {memoryRecordId === project.id ? (
        <RecordMemoryDialog
          key={`${project.providerId}:${project.id}`}
          providerId={project.providerId}
          recordId={project.id}
          title={project.name}
          onClose={() => {
            setMemoryRecordId("");
            memoryTriggerRef.current?.focus();
          }}
          onSaved={() => onRefresh?.(project)}
        />
      ) : null}
      <RecordModal
        open={modal.open}
        database={modal.database}
        providerId={project.providerId}
        editor={modal.editor}
        creating={modal.creating}
        busy={modalBusy}
        error={modalError}
        onClose={closeModal}
        onSave={saveRecord}
        onDelete={modal.creating ? null : deleteRecord}
      />
    </div>
  );
}

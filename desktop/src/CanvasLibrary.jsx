import { useMemo, useState } from "react";
import { ArrowLeft, Browsers, ChartBar, Stack, Table, TextAlignLeft, Trash, TrendUp, Warning } from "@phosphor-icons/react";
import { AppHeader } from "./AppHeader";
import { CanvasInspector } from "./CanvasView";
import { Button } from "./Button";
import { Input } from "./Input";
import { SectionHeading } from "./SectionHeading";
import { CANVAS_KINDS, canvasKindLabel, canvasPublicationIsLive, filterCanvasRecords, listWorkspaceCanvases } from "./canvas";
import { formatCanvasTimestamp } from "./messageTime";

function KindIcon({ kind, size = 14 }) {
  if (kind === "canvas") return <Browsers size={size} weight="bold" />;
  if (kind === "markdown") return <TextAlignLeft size={size} weight="bold" />;
  if (kind === "table") return <Table size={size} weight="bold" />;
  if (kind === "findings") return <Warning size={size} weight="bold" />;
  if (kind === "chart") return <TrendUp size={size} weight="bold" />;
  return <ChartBar size={size} weight="bold" />;
}

const KIND_FILTERS = [{ id: "", label: "All" }, ...CANVAS_KINDS.map((kind) => ({ id: kind, label: canvasKindLabel(kind) }))];

export function CanvasLibrary({
  conversations = [],
  conversationId = "",
  query,
  onQueryChange,
  onOpen,
  onDelete,
  publications = {},
  showScope = true,
}) {
  const [kind, setKind] = useState("");
  const [scope, setScope] = useState("bot");
  const [confirmId, setConfirmId] = useState("");
  const records = useMemo(() => listWorkspaceCanvases(conversations).reverse(), [conversations]);
  const botRecords = filterCanvasRecords(records, { conversationId });
  const visible = filterCanvasRecords(botRecords, {
    query,
    kind,
    chatId: scope === "chat" ? conversationId : "",
  });

  return (
    <div className="canvas-library">
      <div className="canvas-library__toolbar">
        <SectionHeading
          action={showScope && (
            <Button
              variant="text"
              className="canvas-library__scope"
              onClick={() => setScope((current) => current === "chat" ? "bot" : "chat")}
            >{scope === "chat" ? "All chats" : "This chat"}</Button>
          )}
        >Search</SectionHeading>
        <label className="canvas-library__search">
          <Input
            kind="search"
            value={query}
            onChange={(event) => onQueryChange?.(event.target.value)}
            placeholder="Title, source, or chat"
            aria-label="Search canvases"
          />
        </label>
        <div className="canvas-library__kinds" role="group" aria-label="Filter by type">
          {KIND_FILTERS.map((item) => (
            <button
              key={item.id || "all"}
              type="button"
              className={kind === item.id ? "is-selected" : ""}
              aria-pressed={kind === item.id}
              onClick={() => setKind(item.id)}
            >{item.label}</button>
          ))}
        </div>
      </div>
      <div className="canvas-library__items" role="list" aria-label="Canvases">
        {visible.length ? visible.map((record) => {
          const confirming = confirmId === record.message.id;
          const time = record.message.createdAt ? formatCanvasTimestamp(record.message.createdAt) : "";
          const fileId = record.canvas.file?.id || record.canvas.id || "";
          const meta = [canvasKindLabel(record.canvas.kind), canvasPublicationIsLive(publications[fileId]) ? "Live" : "", scope === "bot" ? record.chatName : "", time].filter(Boolean).join(" · ");
          return (
            <div className={`canvas-library__row${confirming ? " is-confirming" : ""}`} role="listitem" key={record.message.id}>
              <button
                type="button"
                className="canvas-library__open"
                onClick={() => onOpen?.(record.message, record)}
              >
                <span className="canvas-library__icon" aria-hidden="true"><KindIcon kind={record.canvas.kind} /></span>
                <span>
                  <strong>{record.canvas.title}</strong>
                  <small>{meta}</small>
                </span>
              </button>
              {confirming ? (
                <span className="canvas-library__confirm">
                  <Button variant="text" onClick={() => setConfirmId("")}>Cancel</Button>
                  <Button variant="danger" size="sm" onClick={() => { setConfirmId(""); onDelete?.(record); }}>Delete</Button>
                </span>
              ) : (
                <span className="canvas-library__actions">
                  <button
                    type="button"
                    className="canvas-library__delete"
                    aria-label={`Delete ${record.canvas.title}`}
                    onClick={() => setConfirmId(record.message.id)}
                  ><Trash size={16} /></button>
                </span>
              )}
            </div>
          );
        }) : (
          <p className="canvas-library__empty">
            {botRecords.length && (query || kind || scope === "chat")
              ? "No canvases match this search."
              : "No canvases yet. Outpost adds them when data is the deliverable."}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Every canvas in the workspace, opened from the sidebar's pages. Opening one
 * shows it full-page here, without leaving for its chat.
 */
export function CanvasesPage({ conversations = [], query, onQueryChange, onOpen, onDelete, publications = {}, record = null, controls = null, onBack, onCanvasAction }) {
  if (record?.canvas) {
    return (
      <>
        <AppHeader className="workspace-header">
          <div className="workspace-header__identity">
            <button type="button" className="icon-button" onClick={onBack} aria-label="Back to canvases"><ArrowLeft size={18} /></button>
            <strong title={record.canvas.title || "Canvas"}>{record.canvas.title || "Canvas"}</strong>
          </div>
          {controls && <div className="workspace-header__actions">{controls}</div>}
        </AppHeader>
        <section key={record.message.id} className="canvases-page canvases-page--canvas" aria-label={record.canvas.title || "Canvas"}>
          <CanvasInspector canvas={record.canvas} onCanvasAction={onCanvasAction} />
        </section>
      </>
    );
  }
  return (
    <>
      <AppHeader className="workspace-header">
        <div className="workspace-header__identity">
          <Stack size={16} />
          <strong>Canvases</strong>
        </div>
      </AppHeader>
      <section className="canvases-page" aria-label="Canvases">
        <CanvasLibrary
          conversations={conversations}
          query={query}
          onQueryChange={onQueryChange}
          onOpen={(message, record) => onOpen?.(record)}
          onDelete={onDelete}
          publications={publications}
          showScope={false}
        />
      </section>
    </>
  );
}

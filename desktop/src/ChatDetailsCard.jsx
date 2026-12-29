import { DotsThree, Folder, GitBranch, Hash, LinkSimple, PlusMinus } from "@phosphor-icons/react";
import { useMotionOpen } from "./Motion";
import { PopupMenu } from "./PopupMenu";
import { spaceIconComponent } from "./spaceAppearance.jsx";

/**
 * Floating details in the top right of a folder's chat. `run` is the Run a
 * command row, first in the card and only passed when the folder has something
 * to run. A git folder shows its changes and branch. A folder linked to a Project adds that Project's
 * databases and any other folders linked to it; an unlinked folder offers to
 * link one. Its ... menu only changes the linked Project; folder and thread
 * actions live in the header ... menu. The chat hides the card while the side
 * panel narrows the conversation.
 */
export function ChatDetailsCard({
  folder,
  branch = "",
  changeStats = null,
  project = null,
  spaces = [],
  loading = false,
  siblings = [],
  onOpenChanges,
  onOpenProject,
  onOpenSpace,
  onOpenFolder,
  projectMenuItems = [],
  projectSearchLabel = "Find a Project",
  run = null,
}) {
  // Inside MotionPresence: open while shown, closing while it plays its exit before unmounting.
  const open = useMotionOpen();
  const insertions = changeStats?.insertions || 0;
  const deletions = changeStats?.deletions || 0;
  return (
    <aside className={`chat-details ${open ? "is-open" : "is-closing"}`} aria-label={`${folder.name} details`} inert={!open || undefined} aria-hidden={!open || undefined}>
      <div className="chat-details__head">
        <span className="chat-details__title" title={folder.workspace}>{folder.name}</span>
        {project && projectMenuItems.length ? (
          <PopupMenu
            label="Project"
            portal
            placement="left-start"
            openOnHover
            searchLabel={projectSearchLabel}
            items={projectMenuItems}
            trigger={(props) => (
              <button {...props} type="button" className="chat-details__more" aria-label="Change Project" title="Change Project">
                <DotsThree size={16} weight="bold" />
              </button>
            )}
          />
        ) : null}
      </div>
      {run}
      {branch ? (
        <>
          <button type="button" className="chat-details__row" onClick={onOpenChanges}>
            <PlusMinus size={16} aria-hidden="true" />
            <span>Changes</span>
            <span className="chat-details__diff">
              <span className="is-plus">+{insertions}</span>
              <span className="is-minus">-{deletions}</span>
            </span>
          </button>
          <div className="chat-details__row is-static">
            <GitBranch size={16} aria-hidden="true" />
            <span className="chat-details__mono">{branch}</span>
          </div>
        </>
      ) : null}
      {project ? (
        <>
          <button type="button" className="chat-details__label" onClick={onOpenProject} title={`Open ${project.name}`}>
            <Hash size={12} weight="bold" aria-hidden="true" />
            <span>{project.name}</span>
          </button>
          {spaces.map((space) => {
            const Icon = spaceIconComponent(space.icon);
            return (
              <button key={space.id} type="button" className="chat-details__row" onClick={() => onOpenSpace(space)}>
                {Icon ? <Icon size={16} aria-hidden="true" /> : <span className="chat-details__dot" aria-hidden="true" />}
                <span>{space.title}</span>
                <span className="chat-details__count">{space.count}</span>
              </button>
            );
          })}
          {!spaces.length && loading ? <div className="chat-details__row is-static is-quiet"><span /><span>Loading…</span></div> : null}
          {siblings.map((sibling) => (
            <button key={sibling.id} type="button" className="chat-details__row" onClick={() => onOpenFolder(sibling.id)} title={sibling.workspace}>
              <Folder size={16} aria-hidden="true" />
              <span className="chat-details__mono">{sibling.name}</span>
            </button>
          ))}
        </>
      ) : projectMenuItems.length ? (
        <PopupMenu
          label="Link a Project"
          portal
          placement="left-start"
          openOnHover
          searchLabel={projectSearchLabel}
          items={projectMenuItems}
          trigger={(props) => (
            <button {...props} type="button" className="chat-details__row chat-details__link">
              <LinkSimple size={16} aria-hidden="true" />
              <span>Link a Project</span>
            </button>
          )}
        />
      ) : null}
    </aside>
  );
}

import { GitBranch } from "@phosphor-icons/react";

export function ConversationBranchNotice({ origin, source, code = false, onOpenSource }) {
  if (!origin) return null;
  return <div className="conversation-branch" role="note">
    <GitBranch size={16} aria-hidden="true" />
    <div><span>Branched from </span>{source
      ? <button type="button" onClick={onOpenSource}>{source.title}</button>
      : <span>{origin.title} · source unavailable</span>}
      <p>Continue from this point.{code ? " Both chats use the same folder; files stay as they are." : " The original conversation is unchanged."}</p>
    </div>
  </div>;
}

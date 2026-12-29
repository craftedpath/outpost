import { ArrowsInSimple, ArrowsOutSimple } from "@phosphor-icons/react";
import { useState } from "react";
import { learningProposalOutcomeText } from "./learningProposal";
import { InlineEvent } from "./InlineEvent";

function changedLines(original, proposed) {
  const before = String(original || "").split("\n");
  const after = String(proposed || "").split("\n");
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < before.length - prefix
    && suffix < after.length - prefix
    && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) suffix += 1;
  return {
    removed: before.slice(prefix, before.length - suffix),
    added: after.slice(prefix, after.length - suffix),
  };
}

export function LearningProposalReview({ proposal }) {
  const diff = changedLines(proposal.original_content, proposal.proposed_content);
  const [expanded, setExpanded] = useState(false);

  return (
    <div className={`learning-proposal-review${expanded ? " is-expanded" : ""}`}>
      <button
        type="button"
        className="learning-proposal-review__expand"
        onClick={() => setExpanded((current) => !current)}
        aria-expanded={expanded}
        aria-label={expanded ? "Collapse exact changes" : "Expand exact changes"}
        title={expanded ? "Collapse exact changes" : "Expand exact changes"}
      >
        {expanded
          ? <ArrowsInSimple size={16} weight="bold" aria-hidden="true" />
          : <ArrowsOutSimple size={16} weight="bold" aria-hidden="true" />}
      </button>
      <div className="learning-proposal-review__diff-lines">
        {diff.removed.map((line, index) => <code className="is-removed" key={`removed-${index}`}>− {line || " "}</code>)}
        {diff.added.map((line, index) => <code className="is-added" key={`added-${index}`}>+ {line || " "}</code>)}
      </div>
    </div>
  );
}

export function LearningProposalEvent({ proposal }) {
  if (proposal.status === "approved") {
    return <SkillSaveEvent message={{ updated: true, skillName: proposal.skill?.name || proposal.skill?.title, changes: proposal }} />;
  }
  const text = learningProposalOutcomeText(proposal);
  return <InlineEvent label={text} className="learning-proposal-event" kind="learning-proposal" />;
}

export function SkillSaveEvent({ message }) {
  const text = message.updated ? "Skill updated" : "Skill created";
  const hasChanges = typeof message.changes?.original_content === "string" && typeof message.changes?.proposed_content === "string";
  return (
    <InlineEvent label={text} value={message.skillName} valueClassName="skill-save-event__name" className="skill-save-event" kind="skill-save" detailsLabel="Saved skill changes">
      {hasChanges ? (
        message.changes.original_content === message.changes.proposed_content
          ? <p>No content changes.</p>
          : <LearningProposalReview proposal={message.changes} />
      ) : <p>Changes weren't recorded for this update.</p>}
    </InlineEvent>
  );
}

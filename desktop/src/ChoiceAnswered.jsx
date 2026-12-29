import { Check } from "@phosphor-icons/react";

/** An answered question stays in the chat as Outpost's question, then your answer as a selected chip. */
export function ChoiceAnswered({ message }) {
  const answer = String(message.answer || "").trim();
  if (!answer) {
    return (
      <article className="message message--choice is-resolved">
        <div className="message__bubble">{message.text}</div>
      </article>
    );
  }
  const question = String(message.question || "").trim();
  // Only an answer given moments ago springs in; reopening a chat shows it settled.
  const fresh = Date.now() - Number(message.answeredAt || 0) < 2000;
  return (
    <>
      {question ? (
        <article className="message message--bot message--choice-question">
          <div className="message__bubble">{question}</div>
        </article>
      ) : null}
      <article className="message message--choice-answer">
        <p className={`choice-answer${fresh ? " is-fresh" : ""}`}><Check size={14} weight="bold" aria-hidden="true" />{answer}</p>
      </article>
    </>
  );
}

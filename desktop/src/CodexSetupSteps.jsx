import { useEffect, useRef, useState } from "react";
import { Copy } from "@phosphor-icons/react";

function CommandRow({ item }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div className="codex-setup__command">
      <span>{item.label}</span>
      <code>{item.command}</code>
      <button
        type="button"
        aria-label={`Copy ${item.command}`}
        title="Copy"
        onClick={() => {
          navigator.clipboard?.writeText(item.command).catch(() => {});
          setCopied(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? "Copied" : <Copy size={14} />}
      </button>
    </div>
  );
}

/** Why Codex can't report usage, and the command that fixes it. Preview at /__qa/codex-usage. */
export function CodexSetupSteps({ state }) {
  if (!state) return null;
  return (
    <div className="codex-setup" role="status">
      <p className="codex-setup__message">{state.message}</p>
      {state.commands.map((item) => <CommandRow key={item.id} item={item} />)}
    </div>
  );
}

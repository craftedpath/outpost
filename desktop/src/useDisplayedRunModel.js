import { useEffect, useState } from "react";
import { resolveDisplayedRunModel } from "./modelFallback.js";

/** Refresh an idle composer's model when the preferred model's limit resets. */
export function useDisplayedRunModel(conversation, preferred) {
  const [revision, setRevision] = useState(0);
  const resetsAt = conversation?.modelFallback?.resetsAt;
  useEffect(() => {
    const remaining = resetsAt - Date.now();
    if (!(remaining > 0)) return undefined;
    const timer = setTimeout(() => setRevision((value) => value + 1), Math.min(remaining, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [resetsAt, revision]);
  return resolveDisplayedRunModel(conversation, preferred);
}

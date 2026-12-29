# Plan: what happens, in what order

Question: What should a new user do in their first session?
Shape: plan

First screen: the whole flow with its phases. Decisions branch with labeled edges; failure paths loop back and are dashed. The user edits the board and sends changes back, so keep node ids and the Board `id` stable.

Use `Steps` instead only for a short plan with no branches.

Mistakes to avoid: labels longer than six words, coordinates (Outpost lays it out), a flow with no frames when it has phases.

```tsx
import { Board } from "orbit/canvas";

export default function Onboarding() {
  return (
    <Board
      id="onboarding"
      title="First session"
      layout="flow"
      frames={[
        { id: "account", label: "1. Account" },
        { id: "setup", label: "2. Setup" },
        { id: "win", label: "3. First win", tone: "success" },
      ]}
      nodes={[
        { id: "signup", label: "Create account", shape: "terminal", frame: "account" },
        { id: "verify", label: "Verify email", frame: "account" },
        { id: "pick", label: "How to start?", shape: "decision", frame: "setup" },
        { id: "import", label: "Import contacts", tone: "info", frame: "setup" },
        { id: "template", label: "Start from a template", tone: "info", frame: "setup" },
        { id: "send", label: "First campaign sent", detail: "22% drop off before this", frame: "win" },
        { id: "publish", label: "First page published", frame: "win" },
        { id: "done", label: "Activated", shape: "terminal", tone: "success", frame: "win" },
      ]}
      edges={[
        { from: "signup", to: "verify" },
        { from: "verify", to: "pick" },
        { from: "pick", to: "import", label: "Import" },
        { from: "pick", to: "template", label: "Template" },
        { from: "import", to: "send" },
        { from: "template", to: "publish" },
        { from: "send", to: "done" },
        { from: "publish", to: "done" },
        { from: "import", to: "pick", label: "Import failed", dashed: true, tone: "danger" },
      ]}
    />
  );
}
```

```json
{}
```

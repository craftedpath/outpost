---
name: present-canvas
description: Ship or replace an Outpost Canvas through present_canvas. Read the canvas skill first.
---

# Present canvas

Read the `canvas` skill before you write. This skill is only the delivery tool.

## Read before you write

- `list_canvases` lists cards in this chat (`scope` defaults to `chat`) or across the workspace (`scope: "all"`). It returns ids, titles, kinds, shapes, questions, and summaries, not the full payload. Filter with `shape` to find canvases of one kind.
- `get_canvas` takes the list `id` or the stable `canvas_id` and returns the full card: `canvas_source`, `datasets`, `data_sources`, the user's hand-drawn markup, and `user_edits` from boards.
- To refresh a card, call `present_canvas` again with that same `id`. Do not invent a new title for a refresh. To refresh the data, re-run the tool calls in `data_sources` and pass the new rows as `datasets`.

## Call

```tsx
import { H1, PeriodReport, Stack, useDataset } from "orbit/canvas";

export default function InvoiceAging() {
  return (
    <Stack>
      <H1>Invoice aging</H1>
      <PeriodReport rows={useDataset("invoices")} dimension="client" metrics={[{ key: "overdue", label: "Overdue", format: "currency", goodDirection: "down" }]} verdict="Overdue balances fell for every client but one." />
    </Stack>
  );
}
```

Pass that module as `canvas_source` with a specific `title`, a stable `id`, the `question` it answers, its `shape`, and the rows as `datasets` (here `{ "invoices": [...] }`). Outpost checks that every `useDataset` name was passed, typechecks, compiles the data into the canvas, and writes `<id>.canvas.tsx`.

Outpost renders the canvas before saving it. A render error rejects the call and keeps the previous version. A successful call returns warnings and screenshots at the canvas pane width; fix the warnings, check the screenshots against the question, and present again with the same `id`.

Do not emit the old JSON `sections` / `stats` / `chart` protocol. Do not dump the same table or chart in chat after the tool succeeds.

# Queue: which of these to approve

Question: Which search terms should be added as negative keywords?
Shape: queue

First screen: the items with the evidence for each, preselected where you are sure. The `prompt` is the full instruction the agent runs on the selection.

Mistakes to avoid: preselecting items that brought results, a prompt that says only "Approve", evidence the reader cannot check.

```tsx
import { ApprovalList, H1, Stack, Text, useDataset } from "orbit/canvas";

export default function NegativeKeywords() {
  const terms = useDataset("terms");
  return (
    <Stack gap={16}>
      <H1>Negative keyword candidates, First Aid Courses</H1>
      <Text tone="secondary">Terms with no leads are selected. Untick any you want to keep.</Text>
      <ApprovalList
        items={terms.map((row) => ({
          id: row.term,
          label: row.term,
          detail: `${row.searches} searches, ${row.leads} ${row.leads === 1 ? "lead" : "leads"}`,
          meta: `$${row.cost}`,
          tone: row.leads ? "neutral" : "danger",
          selected: row.leads === 0,
        }))}
        prompt="Add these as phrase-match negative keywords to the First Aid Courses campaign:"
        actionLabel="Add as negatives"
        stateKey="negatives"
      />
    </Stack>
  );
}
```

```json
{
  "terms": [
    { "term": "free first aid course", "searches": 48, "cost": 112, "leads": 0 },
    { "term": "nurse jobs", "searches": 33, "cost": 58, "leads": 0 },
    { "term": "first aid course near me", "searches": 90, "cost": 410, "leads": 9 }
  ]
}
```

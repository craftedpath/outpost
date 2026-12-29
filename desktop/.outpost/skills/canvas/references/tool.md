# Tool: what if I change X

Question: What happens to leads if I move budget between campaigns?
Shape: tool

First screen: the inputs and the results they drive, side by side. Inputs persist with `useCanvasState`. Results are computed from the data, never typed.

Mistakes to avoid: a slider with no visible result, results that ignore the data's real rates, missing the baseline to compare against.

```tsx
import { Grid, H1, Slider, Stack, Stat, Text, useCanvasState, useDataset } from "orbit/canvas";

export default function BudgetWhatIf() {
  const campaigns = useDataset("campaigns");
  const target = campaigns.find((row) => row.campaign === "Forklift Certification");
  const source = campaigns.find((row) => row.campaign === "Performance Max");
  const [moved, setMoved] = useCanvasState("moved", 20);
  const baseline = (target.daily_budget / target.cpl + source.daily_budget / source.cpl) * 30;
  const projected = ((target.daily_budget + moved) / target.cpl + (source.daily_budget - moved) / source.cpl) * 30;
  const spend = (target.daily_budget + source.daily_budget) * 30;
  return (
    <Stack gap={18}>
      <H1>Move budget into Forklift Certification</H1>
      <Slider label="Daily budget moved" value={moved} min={0} max={source.daily_budget} step={2} format="currency" onChange={setMoved} />
      <Grid columns={2} minColumnWidth={150} gap={12}>
        <Stat variant="tile" label="Leads a month" value={projected} previous={baseline} format={{ type: "number", decimals: 0 }} />
        <Stat variant="tile" label="Cost per lead" value={spend / projected} previous={spend / baseline} format="currency" goodDirection="down" />
      </Grid>
      <Text tone="tertiary" size="small">Assumes each campaign keeps its current cost per lead.</Text>
    </Stack>
  );
}
```

```json
{
  "campaigns": [
    { "campaign": "Forklift Certification", "daily_budget": 104, "cpl": 60 },
    { "campaign": "Performance Max", "daily_budget": 46, "cpl": 153 }
  ]
}
```

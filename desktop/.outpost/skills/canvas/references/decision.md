# Decision: which option

Question: Which pricing model should the app launch with?
Shape: decision

First screen: the recommended option and the one reason it wins. Then the options side by side on the criteria that decided it, and the action to take.

For prioritizing many items by two measures (impact and effort), use `Board` with `layout="matrix"` instead of a table, so the user can drag items between quadrants and send the result back. See the plan and map references for Board props.

Mistakes to avoid: listing pros and cons without a pick, criteria the reader cannot compare, a recommendation with no `prompt`.

```tsx
import { H1, Recommendation, Stack, Table, Verdict, useDataset } from "orbit/canvas";

export default function PricingDecision() {
  const options = useDataset("options");
  return (
    <Stack gap={20}>
      <H1>Launch pricing</H1>
      <Verdict title="Launch with two tiers: it earns the most and the risk is manageable." />
      <Table
        columns={[
          { key: "option", label: "Option" },
          { key: "expected_mrr", label: "Expected MRR", type: "currency" },
          { key: "conversion_risk", label: "Risk", type: "status" },
          { key: "simplicity", label: "Simplicity (of 5)", type: "number" },
        ]}
        rows={options.map((row) => ({
          ...row,
          id: row.option,
          conversion_risk: { label: row.conversion_risk, tone: row.conversion_risk === "high" ? "danger" : row.conversion_risk === "medium" ? "warning" : "success" },
          detail: row.notes,
        }))}
        stateKey="options"
      />
      <Recommendation title="Ship two tiers at $8 and $20" impact="high" effort="medium" owner="Product" prompt="Draft the pricing page copy for two tiers at $8 and $20 a month, with study tools on Pro.">
        Revisit after 60 days of conversion data.
      </Recommendation>
    </Stack>
  );
}
```

```json
{
  "options": [
    { "option": "Single plan $12/mo", "expected_mrr": 1450, "conversion_risk": "low", "simplicity": 5, "notes": "One price, annual discount" },
    { "option": "Two tiers $8 / $20", "expected_mrr": 1720, "conversion_risk": "medium", "simplicity": 3, "notes": "Exports and teams on Pro" },
    { "option": "Usage based", "expected_mrr": 1180, "conversion_risk": "high", "simplicity": 2, "notes": "Credits per AI run" }
  ]
}
```

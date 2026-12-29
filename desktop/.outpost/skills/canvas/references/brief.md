# Brief: what to say on a call

Question: What should I tell the client on this month's call?
Shape: brief

One finding per slide, in the order you would say it: the headline, what drove it, and the one decision you need from them. Numbers come from the data.

Mistakes to avoid: more than five slides, a slide that is a whole report, ending without the decision.

```tsx
import { Grid, H2, Recommendation, Slides, Stack, Stat, Verdict, WaterfallChart, comparePeriods, useDataset } from "orbit/canvas";

export default function MonthlyCall() {
  const { totals, rows } = comparePeriods(useDataset("campaigns"), { by: "campaign", metrics: ["leads", { key: "cpl", ratio: ["spend", "leads"] }] });
  return (
    <Slides title="Monthly ads review" stateKey="call">
      <Stack gap={14}>
        <Verdict label="Headline" title="More leads this month, and each one cost less." />
        <Grid columns={2} minColumnWidth={150} gap={12}>
          <Stat label="Leads" value={totals.current.leads} previous={totals.previous.leads} format="number" />
          <Stat label="Cost per lead" value={totals.current.cpl} previous={totals.previous.cpl} format="currency" goodDirection="down" />
        </Grid>
      </Stack>
      <Stack gap={10}>
        <H2>What drove it</H2>
        <WaterfallChart
          start={{ label: "Last month", value: totals.previous.leads }}
          steps={rows.map((row) => ({ label: row.campaign, value: row.leads - row.leads_previous }))}
          end={{ label: "This month" }}
          format="number"
          height={220}
        />
      </Stack>
      <Recommendation title="Approve moving the Performance Max budget into Forklift Certification" impact="high" effort="low" prompt="Draft the follow-up email to the client confirming the budget move.">
        Performance Max lost leads while its spend rose.
      </Recommendation>
    </Slides>
  );
}
```

```json
{
  "campaigns": [
    { "campaign": "Forklift Certification", "period": "current", "spend": 3120, "leads": 52 },
    { "campaign": "Forklift Certification", "period": "previous", "spend": 3300, "leads": 40 },
    { "campaign": "Performance Max", "period": "current", "spend": 1380, "leads": 9 },
    { "campaign": "Performance Max", "period": "previous", "spend": 980, "leads": 11 }
  ]
}
```

# Report: what changed and why

Question: Why did leads change this month, and where should budget go next?
Shape: report

First screen: the verdict and the totals against the prior period. Then the chart that explains the change, the trend if timing matters, the table by campaign, and the recommended action.

Mistakes to avoid: totals typed by hand, a Stat with no `previous`, a chart that restates the table, a verdict that describes instead of answers ("Here is the report").

```tsx
import { H1, LineChart, PeriodReport, Recommendation, Stack, Text, useDataset } from "orbit/canvas";

export default function MonthlyAds() {
  const daily = useDataset("daily");
  return (
    <Stack gap={20}>
      <Stack gap={6}>
        <H1>Google Ads, October</H1>
        <Text tone="tertiary" size="small">Oct 1 to Oct 30 vs Sep 1 to Sep 30</Text>
      </Stack>
      <PeriodReport
        rows={useDataset("campaigns")}
        dimension="campaign"
        dimensionLabel="Campaign"
        metrics={[
          { key: "leads", label: "Leads", format: "number" },
          { key: "cpl", label: "Cost per lead", ratio: ["spend", "leads"], format: "currency", goodDirection: "down" },
        ]}
        verdict="Leads rose 19% and each cost less, all from Forklift Certification."
        source="Google Ads"
        timeRange="October vs September"
        stateKey="campaigns"
      />
      <LineChart
        title="Leads per day"
        categories={daily.map((row) => row.date.slice(5))}
        series={[{ name: "Leads", data: daily.map((row) => row.leads), tone: "success" }]}
        yLabel="leads"
        annotations={[{ category: "10-15", label: "New landing page" }]}
        source="Google Ads"
        timeRange="October"
      />
      <Recommendation title="Move the Performance Max budget into Forklift Certification" impact="high" effort="low" owner="Outpost" prompt="Pause Performance Max and move its daily budget to Forklift Certification.">
        Performance Max lost leads while its spend rose. Forklift Certification is the campaign that grew.
      </Recommendation>
    </Stack>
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
  ],
  "daily": [
    { "date": "2026-10-14", "leads": 2 },
    { "date": "2026-10-15", "leads": 3 },
    { "date": "2026-10-16", "leads": 4 }
  ]
}
```

---
name: canvas
description: >-
  An Orbit Canvas is a live React module the user opens beside the chat.
  You MUST use a canvas when the agent produces a standalone analytical
  artifact: quantitative analyses, period comparisons, ads and search
  reports, billing investigations, audits, architecture reviews, timelines,
  charts, tables, what-if tools, approval lists, or any response that benefits
  from visual layout. If you catch yourself about to write a markdown table
  or a long report in chat, stop and present a canvas instead. You MUST also
  read this skill whenever you create, edit, or debug canvas_source.
---

An Orbit Canvas is one TSX module. Orbit typechecks it against `orbit/artifact`, compiles it, and renders it in the artifact pane. Domain recipes (ads, billing, and so on) may live in other skills. This file stays general.

## 1. Decide whether to use a canvas

The trigger is user intent, not response shape. Would the user want to open this output as its own artifact, separate from the chat? If the output is a means to an end (a drafted message, a code fix, a dashboard in another product), skip the canvas.

Use a canvas for:

- Quantitative analyses, KPI reviews, and period-over-period reports
- Billing or account investigations with structured findings
- Audits and reviews with categorized findings and recommended actions
- Structured tool data when the data is the deliverable
- Small tools: scenario calculators, approval lists, read-aloud briefs
- Tables with more than a handful of rows that the user asked to see

Do not use a canvas for:

- Work the user wants in a specific other product. Give them that product.
- A specific deliverable such as a drafted reply, a code fix, or a PR
- Short factual answers, clarifying questions, or confirmations (use `ask_user`)
- Work that needs a live logged-in site or files on a computer
- Tool queries that are an intermediate step toward something else

## 2. Shape the data before you write

Gather raw numbers, not formatted strings. Keep `62.3`, not `"$62.30"`, and `0.064`, not `"6.4%"`. Percent formats take a ratio. Keep the prior period next to the current one for every metric you report. The components format, compare, color, and sort for you only when they get numbers.

Decide the one thing the reader should take away. That sentence becomes the `Verdict`.

## 3. Pick components by job

Import only from `orbit/artifact`. Using an export that does not exist is the most common failure, so stay inside this list.

| Job | Use |
|---|---|
| State the answer first | `Verdict` with a one-sentence `title` and a short body |
| Headline KPIs | `Stat` in a `Grid` with `value` as a number, `format`, `previous`, `goodDirection`, optional `trend`. `change="both"` reads `16 (26.2%)`; `variant="tile"` gives each its own surface. Use `Grid minColumnWidth={150}` so tiles drop to fewer columns in the side pane |
| Inline change or trend | `Delta`, `Sparkline` |
| Rows of data | `Table` with `columns` objects and a `type` per column, plus `totals` (with `totalsLabel`), `groupBy`, `filterable`, `stateKey`, and `detail` on rows to make them expandable |
| Current vs prior per row | A `type: "change"` column with `current` and `previous` naming two other columns. It shows "New" for a zero prior and compares the totals. `placeholder: "N/A"` fills empty cells |
| A value over time | `LineChart` or `AreaChart`, with `referenceLines` for targets and `annotations` for events |
| Two metrics on different scales | `ComboChart` (bars on the left axis, lines on the right) |
| Why a total changed | `WaterfallChart` |
| Stage drop-off | `FunnelChart` |
| Two metrics per item, find outliers | `ScatterChart` with `xReference`, `yReference`, `quadrantLabels` |
| Discrete categories | `BarChart`; `BarList` for ranked shares |
| Part of a whole | `DonutChart`, or `UsageBar` for a fixed budget |
| Weekday by hour, or any grid | `Heatmap` |
| Pacing toward a goal | `ProgressToTarget` with `expected` for where it should be today |
| Facts that do not need a table | `KeyValue` |
| A plan or timeline | `Steps` with `status` done, current, or upcoming |
| Recommended actions | `Recommendation` with `impact`, `effort`, `owner`, and a `prompt` the user can send |
| Prioritizing options | `Matrix2x2` |
| Process or dependencies | `FlowDiagram` (switches to vertical when the pane is narrow) |
| Sources | `Source` under a chart or table, `Cite` inline, `Sources` at the end |
| Several views of one report | `Tabs` with a `stateKey` |
| What-if inputs | `Slider` and `useCanvasState`, with `Stat` outputs computed from them |
| User picks items for you to act on | `ApprovalList` with a `prompt` |
| Follow-up question the user may ask | `AskButton` with the full prompt |
| Copyable deliverable (ad copy, keyword list) | `CopyBlock` |
| Read-aloud brief for a call | `Slides`, one finding per child |
| Layout and text | `Stack`, `Row`, `Grid`, `H1`, `H2`, `H3`, `Text`, `Callout` for one short caveat |

Formats are `"number"`, `"currency"`, `"percent"`, `"points"`, `"compact"`, `"duration"` (seconds), and `"multiplier"`, or an object such as `{ type: "currency", decimals: 0 }`. Set `goodDirection: "down"` for costs, CPA, CPL, and bounce rate, and `"neutral"` for spend. A percent-format `Stat` compares in points automatically. For rate columns in a totals row, set `total: "none"` or pass the real value, because averages must not be summed. A zero prior always reads "New"; never zero-fill or hand-write change text.

## 4. Example

```tsx
import { Grid, H1, H2, Stack, Stat, Table, Text, Verdict, WaterfallChart, Recommendation, Sources, Source } from "orbit/artifact";

const campaigns = [
  { id: "NFPA 70E Training", spend: 3120, leads: 52, cpl: 60, change: -0.18, status: { label: "Scaling", tone: "success" }, detail: "61% of leads came from exact match." },
  { id: "Electrical Safety PMax", spend: 1380, leads: 9, cpl: 153, change: 0.41, status: { label: "Cut", tone: "danger" } },
];

export default function AdsReport() {
  return (
    <Stack gap={22}>
      <Stack gap={6}>
        <H1>Google Ads, last 30 days</H1>
        <Text tone="tertiary" size="small">Sep 6 to Oct 5, 2026 vs the 30 days before</Text>
      </Stack>
      <Verdict title="Leads are up 30% and each one costs 19% less. Performance Max is the one leak." />
      <Grid columns={4} gap={16}>
        <Stat label="Leads" value={120} previous={92} format="number" trend={[9, 8, 11, 14, 13, 16]} />
        <Stat label="Cost per lead" value={62.3} previous={76.9} format="currency" goodDirection="down" />
        <Stat label="Spend" value={7480} previous={7075} format="currency" goodDirection="neutral" />
        <Stat label="Conversion rate" value={0.064} previous={0.051} format="percent" />
      </Grid>
      <WaterfallChart title="Why leads rose from 92 to 120" start={{ label: "Prior 30d", value: 92 }} steps={[{ label: "NFPA 70E", value: 19 }, { label: "Arc Flash", value: 9 }, { label: "PMax", value: -3 }, { label: "Other", value: 3 }]} end={{ label: "Last 30d" }} format="number" source="Google Ads" timeRange="Sep 6 to Oct 5" />
      <Stack gap={10}>
        <H2>Campaigns</H2>
        <Table
          columns={[
            { key: "id", label: "Campaign" },
            { key: "spend", label: "Spend", type: "currency" },
            { key: "leads", label: "Leads", type: "number" },
            { key: "cpl", label: "CPL", type: "currency", total: 62.3 },
            { key: "change", label: "CPL vs prior", type: "delta", goodDirection: "down" },
            { key: "status", label: "Status", type: "status" },
          ]}
          rows={campaigns}
          totals
          stateKey="campaigns"
        />
        <Source>Google Ads campaign report, Sep 6 to Oct 5, 2026</Source>
      </Stack>
      <Recommendation title="Pause Electrical Safety PMax" impact="high" effort="low" prompt="Pause Electrical Safety PMax and move its budget to NFPA 70E Training.">
        $1,380 for 2 qualified leads.
      </Recommendation>
      <Sources items={[{ label: "Google Ads account 482-118-0931", detail: "Campaign report, Sep 6 to Oct 5" }]} />
    </Stack>
  );
}
```

## 5. Let the user act

Canvases can hand work back to you. `AskButton`, `Recommendation` with a `prompt`, and `ApprovalList` send a message to this chat when the user clicks. The message includes the canvas title and artifact id, so you can reread the canvas with `get_artifact` and act on it. Write prompts as complete instructions ("Add these as phrase-match negatives to the Arc Flash campaign:"), not labels. Sends only fire from a real click, so never try to send from an effect or on load.

Add actions when the report ends in a decision: negatives to approve, budget to move, a follow-up question the user will obviously ask. Do not add them to purely informational canvases.

## 6. File rules

- Exactly one module. No helper files, style files, or supporting modules.
- Import only from `orbit/artifact`. No relative imports, npm packages, or Node APIs.
- Default-export the top-level component.
- Embed all data inline. No `fetch()`, network calls, or browser storage. Use `useCanvasState` for state that should persist.
- Keep the source under 256 KB. Aggregate or trim rows if needed.
- Do not emit the old JSON `sections` / `stats` / `chart` protocol.

**Never render empty states.** If a section has no data, omit it. Do not render placeholders, "No data" messages, zeroed rows, or empty chart frames. If the whole canvas would be empty, do not present one. Say what is missing.

**Label every chart.** Give each one a title naming the specific metric, axis labels with units (`yLabel`, `xLabel`, or `barLabel` and `lineLabel` on `ComboChart`), a legend when there are several series (automatic), and `source` plus `timeRange`. Say when a value is a mean, p95, or other transformation.

## 7. Design

Orbit canvases are flat, minimal, and purposeful. Colors come from components and `useHostTheme()` tokens, never hardcoded hex. Canvases render in dark and light themes.

Primary content gets more space and comes first: verdict, then KPIs, then the chart that explains the change, then detail tables, then actions and sources. Supporting content stays compact.

Forbidden patterns. If two or more are present, redesign:

- Gradients, emojis, or box shadows
- Every section wrapped in the same `Card`. Mix open sections with cards; never wrap a `Table` or a `Stat` in a `Card` (use `variant="tile"`).
- A markdown memo: long `Markdown` or `Text` plus one table instead of a composed layout
- Numbered lists or recommendations packed into a `Callout` or `Text` string. Use `Steps` or `Recommendation`.
- Numbers pre-formatted as strings in `Stat` or `Table`, or change text and colors built by hand in a `span`
- A different color on every element
- Text larger than `H1`, or bold text stuffed into `CardHeader`

## 8. After it ships

Orbit typechecks the source, then renders it at the artifact pane width (440 px) in dark and light themes. A canvas that throws or renders nothing is rejected and nothing is saved; the error says why. Otherwise the result carries `warnings` (content cut off at the pane edge, values spilling out of grid cells, truncated text, empty tables, text too faint to read) and screenshots of the canvas top to bottom.

Look at the screenshots before you reply. Fix anything cramped, cut off, empty, misaligned, or hard to read, and present again with the same `id`. Orbit then shows a compact chip in chat, and the user opens it in the artifact pane. Do not repeat the table or chart in your reply. One short sentence about the canvas is enough.

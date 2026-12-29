---
name: canvas
description: >-
  An Outpost Canvas is a live React module the user opens beside the chat.
  You MUST use a canvas when the agent produces a standalone canvas:
  reports and period comparisons, decisions between options, plans and
  flows, site maps, what-if tools, approval queues, or briefs for a call.
  If you catch yourself about to write a markdown table or a long report in
  chat, stop and present a canvas instead. You MUST also read this skill
  whenever you create, edit, or debug canvas_source.
---

A canvas is one TSX module plus the data it reads. Outpost typechecks it against `orbit/canvas`, compiles it with its datasets, renders it at the canvas pane width, and hands you warnings and screenshots. A good canvas answers one question on its first screen and gives the reader something to act on.

## 1. Decide whether to use a canvas

Use one when the user would open the output as its own thing: a report, a decision, a plan, a map, a tool, a queue to approve, or a brief to read on a call. Skip it for short answers, drafted messages, code fixes, and work that belongs in another product. Ask with `ask_user` when the scope is unclear.

### Inline in a reply

For a small visual that belongs between paragraphs of the answer, such as three headline numbers or one chart, skip `present_canvas` and write a fenced block with the language `canvas`. Outpost compiles it once the closing fence arrives and renders it in place, on the chat background, at the reply's width.

```canvas
<Grid columns={3} minColumnWidth={140}>
  <Stat label="Leads" value={182} previous={141} goodDirection="up" />
  <Stat label="Spend" value={4210} format="currency" previous={3980} goodDirection="down" />
  <Stat label="Cost per lead" value={23.13} format="currency" previous={28.23} goodDirection="down" />
</Grid>
```

- Use one whenever a reply compares numbers, shows a change over time, or ranks items, instead of a markdown table or a list of figures. One number in a sentence, word lists, and code stay plain markdown.
- Write bare JSX. Every `orbit/canvas` export is in scope, so there is no import or export. A full module with `export default` also works.
- Put the numbers in the props as raw values. There are no datasets, and `useCanvasState` does not persist.
- Keep each block under about 40 lines and keep the prose outside it. Buttons that send a prompt (`AskButton`, `useCanvasAction` with `send`) post to this chat.
- Outpost typechecks and renders each block when the reply finishes. A block that fails is sent back for one fix before the user sees it, so stick to the props below and to the component table in section 4.
- Use `present_canvas` when the visual is the deliverable, runs long, needs datasets, or is something the user will reopen.

| Component | Props for inline use |
|---|---|
| `Grid` | `columns={3}`, `minColumnWidth={140}`; holds `Stat`s |
| `Stat` | `label`, `value`, `format` (`number`, `currency`, `percent` where 0.12 is 12%, `compact`, `duration`, `multiplier`), `previous`, `goodDirection` (`up` or `down`) |
| `BarChart`, `LineChart` | `categories` (string labels), `series` as `[{ name, data: [numbers] }]`; optional `stacked`, `horizontal`, `height`, `valuePrefix`, `valueSuffix` |
| `DonutChart` | `data` as `[{ label, value }]` |
| `BarList` | `data` as `[{ name, value }]`, optional `format` |
| `Table` | `columns`, each a string or `{ label, type, total }` with type `text`, `number`, `currency`, `percent`, or `status`; `rows` as arrays of raw values in column order |
| `Callout` | `tone`, `title`, children |
| `Verdict` | `title` |
| `Steps` | `items` as `[{ title, detail, status }]`, status `done`, `current`, or `upcoming` |
| `Stack`, `Row` | `gap` |
| `AskButton` | `prompt`, label as children |

## 2. Plan before code

1. **Name the question.** One sentence the reader needs answered, such as "Why did leads rise this month, and where should budget go?" Write it from their side: what do they know or decide after reading?
2. **Pick the shape.** It decides what the first screen shows.

| Shape | Answers | First screen | Core pieces |
|---|---|---|---|
| report | What changed and why | The verdict, then the totals vs the prior period | `PeriodReport`, or `Verdict` + `Stat` + the chart that explains the change + `Table` |
| decision | Which option | The recommended option and why | `Recommendation`, a `Table` of options by criteria, or `Board` with `layout="matrix"` |
| plan | What happens, in what order | The flow with its phases and branches | `Board` with `layout="flow"`, or `Steps` for a short linear plan |
| map | What exists and how it connects | The whole structure | `Board` with `layout="sitemap"` or `"flow"` |
| tool | What if I change X | The inputs and the result they drive | `Slider`, `Select`, `useCanvasState`, computed `Stat`s |
| queue | Which of these to approve | The items, preselected where sure | `ApprovalList` with a `prompt` |
| brief | What to say on a call | One finding per screen | `Slides` |
| other | None of the above | The answer | Whatever the question needs |

3. **Read the example for that shape** in `references/<shape>.md` (relative to this skill's folder). Copy its structure, not its numbers.
4. **Outline in five lines or fewer** before writing code: each section, the component it uses, and the question it answers. Cut any section that answers nothing.

## 3. Data: pass rows, compute everything

- Pass the numbers in `present_canvas` `datasets`: named arrays of row objects with raw values (`62.3`, not `"$62.30"`; `0.064`, not `"6.4%"`). For period comparisons, add a `period` column with `"current"` and `"previous"`.
- Read them in the canvas with `useDataset("name")`. Never paste data arrays into the source; a canvas that inlines more than 40 rows gets a warning.
- Compute totals, rates, and changes with `summarize`, `groupRows`, and `comparePeriods`. A rate such as cost per lead is `{ key: "cpl", ratio: ["spend", "leads"] }`, which divides the sums, so totals come out right. Never calculate a number in your head or type it into a label.
- Pass `data_sources` with the tool call that produced each dataset, so "refresh this" can re-run the same calls.
- To change only the layout later, present again with the same `id` and leave `datasets` out: Outpost keeps the last datasets.

## 4. Components by job

Import only from `orbit/canvas`. Using an export that does not exist is the most common failure, so stay inside this list.

| Job | Use |
|---|---|
| Whole period report from rows | `PeriodReport` with `dimension`, `metrics`, `verdict` |
| State the answer first | `Verdict` with a one-sentence `title` |
| Headline numbers | `Stat` in a `Grid minColumnWidth={150}` with `value`, `format`, `previous`, `goodDirection`; `variant="tile"` for surfaces |
| Why a total changed | `WaterfallChart` |
| A value over time | `LineChart` or `AreaChart`, with `annotations` for events |
| Two metrics on different scales | `ComboChart` |
| Discrete categories or ranked shares | `BarChart`, `BarList` |
| Two metrics per item, outliers | `ScatterChart` with quadrant labels |
| Stage drop-off | `FunnelChart` |
| Rows of data | `Table` with typed `columns`, `totals`, `stateKey`, a `type: "change"` column naming `current` and `previous` |
| Flows, decision matrices, site maps the user can edit | `Board` |
| A short linear plan | `Steps` |
| Pacing toward a goal | `ProgressToTarget` |
| Facts that need no table | `KeyValue` |
| Recommended action | `Recommendation` with `impact`, `effort`, `owner`, `prompt` |
| Items to approve and hand back | `ApprovalList` with `prompt` |
| Follow-up the user will ask | `AskButton` |
| Copyable deliverable | `CopyBlock` |
| What-if inputs | `Slider`, `Select`, `useCanvasState` |
| Read-aloud brief | `Slides`, one finding per child |
| Several views | `Tabs` with `stateKey` |
| Sources | `Source` under a chart or table, `Sources` at the end |
| Layout and text | `Stack`, `Row`, `Grid`, `H1`, `H2`, `H3`, `Text`, `Callout` for one short caveat |

Formats are `"number"`, `"currency"`, `"percent"`, `"points"`, `"compact"`, `"duration"`, and `"multiplier"`, or an object such as `{ type: "currency", decimals: 0 }`. Use `goodDirection: "down"` for costs and cost per lead and `"neutral"` for spend.

## 5. Boards

`Board` draws a diagram from data. You write nodes and edges; Outpost lays them out, and the user drags, renames, connects, and adds notes, then sends the changes back with "Send to Outpost".

- `layout="flow"`: nodes in order, `frames` for phases, `shape: "decision"` for a branch with labeled edges, `shape: "terminal"` for start and end. Edges that loop back are routed around the outside.
- `layout="matrix"`: `quadrants` (top-left, top-right, bottom-left, bottom-right, with tones), `axes`, and each node's `at: [x, y]` from 0 to 1. Cards take their quadrant's color. Build the nodes from the data so positions are never typed by hand: `nodes={useDataset("bets").map((row) => ({ id: row.bet, label: row.bet, at: [row.effort, row.impact] }))}`.
- `layout="sitemap"`: pages with `path` and `blocks` (nav, hero, text, cards, form, image, table, cta, footer, list, pricing, chat); edges form the page tree; `crossLink: true` for calls to action between pages.
- Labels are six words or fewer. Put the rest in `detail`.
- Keep the Board `id` stable across rebuilds so the user's edits survive.
- When the user has edited a board, `get_canvas` returns `user_edits` with a plain list of what changed. Treat it as their instructions: update the plan or data to match, then present again with the same id.

## 6. Example: a report from a dataset

```tsx
import { H1, PeriodReport, Recommendation, Stack, Text, useDataset } from "orbit/canvas";

export default function AdsReport() {
  return (
    <Stack gap={20}>
      <Stack gap={6}>
        <H1>Google Ads, last 30 days</H1>
        <Text tone="tertiary" size="small">Sep 6 to Oct 5, 2026 vs the 30 days before</Text>
      </Stack>
      <PeriodReport
        rows={useDataset("campaigns")}
        dimension="campaign"
        dimensionLabel="Campaign"
        metrics={[
          { key: "leads", label: "Leads", format: "number" },
          { key: "spend", label: "Spend", format: "currency", goodDirection: "neutral" },
          { key: "cpl", label: "Cost per lead", ratio: ["spend", "leads"], format: "currency", goodDirection: "down" },
        ]}
        verdict="Leads rose while each one cost less. Performance Max is the one leak."
        source="Google Ads campaign report"
        stateKey="campaigns"
      />
      <Recommendation title="Move the Performance Max budget into Forklift Certification" impact="high" effort="low" prompt="Pause Performance Max and move its daily budget to Forklift Certification.">
        Performance Max costs the most per lead, and Forklift Certification is limited by budget.
      </Recommendation>
    </Stack>
  );
}
```

```json
{ "campaigns": [
  { "campaign": "Forklift Certification", "period": "current", "spend": 3120, "leads": 52 },
  { "campaign": "Forklift Certification", "period": "previous", "spend": 3300, "leads": 40 },
  { "campaign": "Performance Max", "period": "current", "spend": 1380, "leads": 9 },
  { "campaign": "Performance Max", "period": "previous", "spend": 980, "leads": 11 }
] }
```

Present it with `question: "Why did leads change this month, and where should budget go?"`, `shape: "report"`, and the JSON above as `datasets`.

## 7. Review before you reply

Outpost renders the canvas at 440 px in dark and light themes and returns warnings and screenshots. Fix every warning, then check the screenshots against three questions:

1. Does the first screen answer the question you named?
2. Does each chart answer one question you can say out loud? Cut charts that do not.
3. Can the reader act on it: a `Recommendation` with a prompt, an `ApprovalList`, an `AskButton`, or an editable `Board`?

If any answer is no, fix it and present again with the same `id`. Then reply in one short sentence. Do not repeat the table or chart in chat.

## 8. File and design rules

- One module that default-exports a component and imports only from `orbit/canvas`. No `fetch`, network, browser storage, relative imports, npm packages, or Node APIs. Use `useCanvasState` for state that should persist.
- Never render empty states. If a section has no data, leave it out. If the whole canvas would be empty, say what is missing instead of presenting one.
- Label every chart: a title naming the metric, axis labels with units, `source`, and `timeRange`.
- Flat and minimal. Colors come from components and `useHostTheme()` tokens, never hex values. No gradients, emoji, or box shadows. Do not wrap every section in `Card`, and never wrap a `Table` or a `Stat` in one.
- No markdown memo: long `Markdown` or `Text` plus one table is not a canvas. Lists of actions go in `Steps` or `Recommendation`, not a `Callout` or `Text` string.

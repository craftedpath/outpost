declare namespace JSX {
  interface IntrinsicElements { [name: string]: any }
  interface Element {}
  interface ElementClass { render(): any }
  interface ElementAttributesProperty { props: {} }
  interface ElementChildrenAttribute { children: {} }
  interface IntrinsicAttributes { key?: string | number | null }
}

declare module "orbit/canvas" {
  type CSSProperties = { [key: string]: string | number | undefined };
  type ReactNode = any;

  export type Tone = "neutral" | "info" | "success" | "warning" | "danger";
  export type ChartTone = Tone;
  export type Color = "gray" | "purple" | "green" | "yellow" | "cyan" | "pink" | "blue" | "orange" | "red";
  export type TextTone = "primary" | "secondary" | "tertiary" | "quaternary";
  export type TextWeight = "normal" | "medium" | "semibold" | "bold";
  export type TableColumnAlign = "left" | "center" | "right";
  export type TableRowTone = Tone;
  export type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled";
  export type DiffLineType = "added" | "removed" | "unchanged";

  export type CanvasAction =
    | { type: "compose" | "new-chat" | "newChat" | "newComposerChat"; prompt?: string; title?: string; userPrompt?: string }
    | { type: "open-url" | "openUrl"; href?: string; url?: string }
    | { type: "open-file" | "openFile"; path: string }
    | { type: "send"; prompt: string }
    | { type: "copy"; text: string }
    | { type: "toggle-focus" };

  /** Display format for raw numbers. Percent and points take a ratio (0.12 is 12%). */
  export type FormatType = "number" | "currency" | "percent" | "points" | "compact" | "duration" | "multiplier";
  export type ValueFormat = FormatType | {
    type: FormatType;
    decimals?: number;
    currency?: string;
    compact?: boolean;
    signed?: boolean;
    prefix?: string;
    suffix?: string;
  };
  /** Which direction counts as improvement. Use "down" for costs and CPA. */
  export type GoodDirection = "up" | "down" | "neutral";
  /** How a change is written. "both" reads "16 (26.2%)". Rate metrics (percent format) move in points. */
  export type ChangeDisplay = "percent" | "absolute" | "both";
  export type Annotation = { category: string; label: string; tone?: Tone };

  export type Series = { name: string; data: number[]; tone?: ChartTone };
  export type ChartSeries = Series;
  export type ChartDataPoint = { label: string; value: number; tone?: ChartTone };
  export type ReferenceLine = { value: number; label?: string; tone?: ChartTone };
  export type ChartReferenceLine = ReferenceLine;
  export type TableColumnType = "text" | "number" | "currency" | "percent" | "compact" | "multiplier" | "duration" | "bar" | "delta" | "change" | "status" | "sparkline" | "link";
  /**
   * `delta` cells take a ratio change; `status` takes a string or { label, tone };
   * `sparkline` takes number[]; `link` takes { label, href }.
   * `change` cells hold no data: they compare the columns named by `current` and `previous`,
   * show "New" when the prior is 0, and compare the totals in the totals row.
   */
  export type TableColumn = string | { key?: string; label: string; align?: TableColumnAlign; type?: TableColumnType; format?: ValueFormat; goodDirection?: GoodDirection; tone?: Tone;
    /** Totals row behavior. Use "none" for rates and averages such as CPL, or pass the real value. */
    total?: "sum" | "none" | number;
    /** For `change` columns: the keys of the current and prior value columns. */
    current?: string;
    previous?: string;
    /** For `change` columns. Defaults to "both". */
    show?: ChangeDisplay;
    /** Shown when a cell has no value, such as "N/A" for cost per lead with zero leads. */
    placeholder?: string };
  export type UsageBarSegment = { id: string; value: number; color?: Color };
  export type BarListItem = { name: string; value: number; tone?: Tone | Color; color?: Color };
  export type TrackerItem = { id?: string; tone?: Tone | Color; color?: Color; tooltip?: string; label?: string };
  export type TodoItem = { id?: string; content?: string; label?: string; status?: TodoStatus; done?: boolean };
  export type DiffLineData = { type: DiffLineType; content: string; lineNumber?: number };
  export type SetCanvasState<T> = (action: T | ((prev: T) => T)) => void;

  export type CanvasTokens = {
    bg: { editor: string; elevated: string };
    text: { primary: string; secondary: string; tertiary: string; quaternary: string; link: string; onAccent: string };
    stroke: { primary: string; secondary: string; tertiary: string; focused: string };
    fill: { primary: string; secondary: string; tertiary: string; quaternary: string };
    accent: { primary: string; control: string; controlHover: string };
    diff: { insertedLine: string; removedLine: string; stripAdded: string; stripRemoved: string };
    category: Record<Color, string>;
  };
  export type CanvasHostTheme = CanvasTokens & {
    kind: string;
    tokens: CanvasTokens;
    palette: Record<string, string>;
    background: string;
    raised: string;
    mutedText: string;
  };

  export type DAGLayoutOptions = {
    nodes: Array<{ id: string }>;
    edges: Array<{ from: string; to: string }>;
    direction?: "vertical" | "horizontal";
    nodeWidth?: number;
    nodeHeight?: number;
    rankGap?: number;
    nodeGap?: number;
    padding?: number;
  };
  export type DAGLayoutNode = { id: string; x: number; y: number; rank: number; order: number };
  export type DAGLayoutEdge = { from: string; to: string; sourceX: number; sourceY: number; targetX: number; targetY: number; isBackEdge: boolean };
  export type DAGLayoutRank = { rank: number; x: number; y: number; width: number; height: number; nodeIds: string[] };
  export type DAGLayoutResult = {
    nodes: DAGLayoutNode[];
    edges: Array<DAGLayoutEdge & { fromNode?: DAGLayoutNode; toNode?: DAGLayoutNode; backEdge?: boolean }>;
    ranks: DAGLayoutRank[];
    direction: "vertical" | "horizontal";
    width: number;
    height: number;
  };

  export function mergeStyle(base?: CSSProperties, override?: CSSProperties): CSSProperties;
  export function useCanvasState<T>(key: string, initialValue: T): [T, SetCanvasState<T>];
  /** Returns false when the host refused the action, such as a send without a click. */
  export function useCanvasAction(): (action: CanvasAction) => boolean;
  export function useHostTheme(): CanvasHostTheme;
  /** Shared hover key. Table rows, BarList items, and chart categories with the same key highlight together. */
  export function useCanvasHighlight(): [string | null, (key: string | null) => void];
  export function formatValue(value: number | string | null | undefined, format?: ValueFormat): string;

  /** A column to total. A string sums that column. `ratio` divides two summed columns (cost per lead: ["spend", "leads"]); `scale` multiplies it. */
  export type MetricSpec = string | { key: string; agg?: "sum" | "avg" | "min" | "max" | "count" | "first" | "last"; ratio?: [string, string]; scale?: number; label?: string; format?: ValueFormat; goodDirection?: GoodDirection };
  /**
   * Rows passed to present_canvas `datasets`, by name. Read data this way instead of
   * inlining arrays: `const rows = useDataset("campaigns")`.
   */
  export function useDataset<Row = Record<string, any>>(name: string): Row[];
  /** Totals for rows, keyed by metric. Ratios divide sums, so a rate is right for any group; a zero denominator gives null. */
  export function summarize(rows: any[], metrics: MetricSpec[]): Record<string, number | null>;
  /** One summarized row per value of `by`, largest first metric first. */
  export function groupRows(rows: any[], by: string, metrics: MetricSpec[], options?: { sort?: boolean }): Array<Record<string, any>>;
  /**
   * Splits rows by the `period` column ("current" and "previous" by default) and totals both.
   * With `by`, rows hold each metric as `key` and `key_previous`, ready for a Table `change` column.
   */
  export function comparePeriods(rows: any[], options: { metrics: MetricSpec[]; by?: string; period?: string; current?: string; previous?: string }): {
    totals: { current: Record<string, number | null>; previous: Record<string, number | null> };
    rows: Array<Record<string, any>>;
  };
  /** Splits a chart label into at most `lines` lines of `width` characters, with an ellipsis when it does not fit. */
  export function wrapCategoryLabel(text: string, width: number, lines?: number): string[];
  /** (current - previous) / |previous|, or null when there is no prior. */
  export function changeRatio(current: number, previous: number): number | null;

  export const canvasTokens: CanvasTokens;
  export const canvasSpacing: Record<string, number>;
  export const canvasRadius: Record<string, number>;

  export function Stack(props: { children?: ReactNode; gap?: number; align?: "start" | "center" | "end" | "stretch"; style?: CSSProperties; className?: string }): any;
  export function Row(props: { children?: ReactNode; gap?: number; align?: "start" | "center" | "end" | "stretch"; justify?: "start" | "center" | "end" | "space-between" | "flex-start"; wrap?: boolean; style?: CSSProperties; className?: string }): any;
  /** `minColumnWidth` keeps at most `columns` columns and uses fewer when they would be narrower than it. */
  export function Grid(props: { children?: ReactNode; columns: number | string; gap?: number; align?: "start" | "center" | "end" | "stretch"; minColumnWidth?: number; style?: CSSProperties; className?: string }): any;
  export function Spacer(props?: { size?: number; style?: CSSProperties }): any;
  export function Divider(props?: { style?: CSSProperties }): any;
  /** Page-level heading. Use once at the top. Do not put inside CardHeader. */
  export function H1(props: { children?: ReactNode; style?: CSSProperties }): any;
  /** Section heading between open groups. Do not put inside CardHeader. */
  export function H2(props: { children?: ReactNode; style?: CSSProperties }): any;
  export function H3(props: { children?: ReactNode; style?: CSSProperties }): any;
  export function Text(props: {
    children?: ReactNode;
    tone?: TextTone;
    size?: "body" | "small";
    weight?: TextWeight;
    italic?: boolean;
    truncate?: boolean | "start" | "end";
    as?: "p" | "span";
    muted?: boolean;
    small?: boolean;
    style?: CSSProperties;
  }): any;
  export function Code(props: { children?: ReactNode; style?: CSSProperties }): any;
  export function Link(props: { children?: ReactNode; href?: string; onPress?: () => void; onClick?: () => void; style?: CSSProperties }): any;
  export function Markdown(props: { children?: ReactNode; style?: CSSProperties }): any;
  /** Bordered surface for a labeled unit. Do not wrap every section or a Table. */
  export function Card(props: {
    children?: ReactNode;
    variant?: "default" | "borderless";
    collapsible?: boolean;
    defaultOpen?: boolean;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    style?: CSSProperties;
    className?: string;
  }): any;
  export function CardHeader(props: { children?: ReactNode; trailing?: ReactNode; style?: CSSProperties }): any;
  export function CardBody(props: { children?: ReactNode; style?: CSSProperties }): any;
  /**
   * Pass a raw number with `format` and `previous` to show a colored delta.
   * Percent-format stats compare in points. `trend` adds a sparkline.
   */
  export function Stat(props: {
    label: string;
    value: ReactNode;
    detail?: ReactNode;
    tone?: Tone;
    format?: ValueFormat;
    previous?: number;
    goodDirection?: GoodDirection;
    comparisonLabel?: string;
    /** How the change is written. Defaults to percent, or points for percent-format stats. */
    change?: ChangeDisplay;
    trend?: number[];
    /** "tile" gives the stat its own bordered surface. Use it instead of wrapping Stat in Card. */
    variant?: "plain" | "tile";
    style?: CSSProperties;
  }): any;
  /**
   * Change with an arrow. Pass `value` as a ratio, or `current` and `previous`.
   * With `show`, `format` is the metric's format and a zero prior reads "New".
   */
  export function Delta(props: { value?: number; current?: number; previous?: number; format?: ValueFormat; show?: ChangeDisplay; goodDirection?: GoodDirection; label?: ReactNode; style?: CSSProperties }): any;
  /** Inline trend line without axes. */
  export function Sparkline(props: { data: number[]; tone?: Tone | Color; height?: number; width?: number | string; fill?: boolean; style?: CSSProperties }): any;
  /** Tab bar, filter group, or chip. Set `active` for the selected tab. Pair with useCanvasState. */
  export function Pill(props: {
    children?: ReactNode;
    active?: boolean;
    selected?: boolean;
    tone?: Tone;
    size?: "sm" | "md";
    onClick?: () => void;
    onPress?: () => void;
    disabled?: boolean;
    style?: CSSProperties;
  }): any;
  /** Short rule, disclaimer, or kill/scale note with a tone. Not a full section. */
  export function Callout(props: { children?: ReactNode; title?: ReactNode; tone?: Tone; icon?: ReactNode; style?: CSSProperties }): any;
  export function Button(props: {
    children?: ReactNode;
    variant?: "primary" | "secondary" | "ghost";
    disabled?: boolean;
    onClick?: () => void;
    onPress?: () => void;
    style?: CSSProperties;
  }): any;
  export function IconButton(props: { label?: string; children?: ReactNode; disabled?: boolean; onClick?: () => void; onPress?: () => void; style?: CSSProperties }): any;
  export function CollapsibleSection(props: {
    title: string;
    leading?: ReactNode;
    count?: number;
    trailing?: ReactNode;
    children?: ReactNode;
    defaultOpen?: boolean;
    style?: CSSProperties;
  }): any;
  /** Checklist with status. Use TodoListCard when you need an N of M done header. */
  export function TodoList(props: {
    items?: TodoItem[];
    todos?: TodoItem[];
    dimmedTodoIds?: ReadonlySet<string> | string[];
    onTodoClick?: (item: TodoItem) => void;
    style?: CSSProperties;
  }): any;
  /** Bordered checklist with an N of M done header. Use for a week playbook. */
  export function TodoListCard(props: {
    items?: TodoItem[];
    todos?: TodoItem[];
    dimmedTodoIds?: ReadonlySet<string> | string[];
    defaultExpanded?: boolean;
    onTodoClick?: (item: TodoItem) => void;
    style?: CSSProperties;
  }): any;
  /** Named ranks with a share bar — campaign mix, top pages. Not a time series. */
  export function BarList(props: {
    data?: BarListItem[];
    items?: BarListItem[];
    valuePrefix?: string;
    valueSuffix?: string;
    format?: ValueFormat;
    linked?: boolean;
    style?: CSSProperties;
  }): any;
  /** Compact status blocks in a row — uptime, day health. */
  export function Tracker(props: {
    data?: TrackerItem[];
    items?: TrackerItem[];
    style?: CSSProperties;
  }): any;
  /** Segmented share of a fixed total — budget mix, not a time series. */
  export function UsageBar(props: {
    segments?: UsageBarSegment[];
    total?: number;
    topLeftLabel?: ReactNode;
    topRightLabel?: ReactNode;
    label?: string;
    value?: number;
    max?: number;
    detail?: string;
    tone?: Tone;
    style?: CSSProperties;
  }): any;
  export function Swatch(props: { color?: Color | string; label?: ReactNode; style?: CSSProperties }): any;
  export function TextInput(props: {
    label?: string;
    value?: string;
    onChange?: (value: string) => void;
    onValueChange?: (value: string) => void;
    placeholder?: string;
    disabled?: boolean;
    type?: "text" | "email" | "password" | "number" | "url" | "search";
    style?: CSSProperties;
  }): any;
  export function TextArea(props: {
    label?: string;
    value?: string;
    onChange?: (value: string) => void;
    onValueChange?: (value: string) => void;
    placeholder?: string;
    disabled?: boolean;
    rows?: number;
    style?: CSSProperties;
  }): any;
  export function Select(props: {
    label?: string;
    value?: string;
    options?: Array<string | { value: string; label: string }>;
    onChange?: (value: string) => void;
    onValueChange?: (value: string) => void;
    disabled?: boolean;
    style?: CSSProperties;
  }): any;
  export function Checkbox(props: {
    label?: ReactNode;
    checked?: boolean;
    onChange?: (checked: boolean) => void;
    onValueChange?: (checked: boolean) => void;
    disabled?: boolean;
    style?: CSSProperties;
  }): any;
  export function Toggle(props: {
    label?: ReactNode;
    checked?: boolean;
    onChange?: (checked: boolean) => void;
    onValueChange?: (checked: boolean) => void;
    disabled?: boolean;
    style?: CSSProperties;
  }): any;
  /** Open data table under an H2. Do not wrap in Card. Set framed for a boxed table. */
  export function Table(props: {
    headers?: ReactNode[];
    columns?: TableColumn[];
    /** Object rows may include rich `detail` content, shown in an inset note below that row. Opening a row closes the other detail in this table; clicking it again collapses it. */
    rows?: Array<any[] | { id?: string; cells?: any[]; values?: any[]; tone?: TableRowTone; detail?: ReactNode; [key: string]: any }>;
    columnAlign?: Array<TableColumnAlign | undefined>;
    rowTone?: Array<TableRowTone | undefined>;
    framed?: boolean;
    striped?: boolean;
    stickyHeader?: boolean;
    sortable?: boolean;
    /** Adds a filter box above the table. */
    filterable?: boolean;
    /** `true` sums currency, number, compact, and bar columns. Or pass the row. */
    totals?: boolean | ReactNode[];
    /** First cell of the `totals` row. Defaults to "Total". */
    totalsLabel?: string;
    /** Object-row key to group by, with subtotal rows. */
    groupBy?: string;
    /** Remembers sort and filter across reopen. */
    stateKey?: string;
    /** Hovering a row highlights the same key in charts. Defaults to true. */
    linked?: boolean;
    onRowClick?: (row: any) => void;
    emptyMessage?: ReactNode;
    caption?: ReactNode;
    style?: CSSProperties;
  }): any;
  /** Discrete categories (weeks, buckets). Use two series for spend vs conversions. */
  export function BarChart(props: {
    title?: string;
    categories: string[];
    series: Series[];
    xLabel?: string;
    yLabel?: string;
    valuePrefix?: string;
    valueSuffix?: string;
    stacked?: boolean;
    normalized?: boolean;
    horizontal?: boolean;
    showValues?: boolean;
    beginAtZero?: boolean;
    yMin?: number;
    yMax?: number;
    referenceLines?: ReferenceLine[];
    source?: string;
    timeRange?: string;
    height?: number;
    linked?: boolean;
    style?: CSSProperties;
  }): any;
  /** Compact sparkline. Hide axes — pair with a Stat. */
  export function SparkChart(props: {
    categories: string[];
    series: Series[];
    fill?: boolean;
    height?: number;
    style?: CSSProperties;
  }): any;
  /** Path over categories (pre-formatted dates). Fills under the line by default. Use referenceLines for a cap or target. */
  export function LineChart(props: {
    title?: string;
    categories: string[];
    series: Series[];
    xLabel?: string;
    yLabel?: string;
    valuePrefix?: string;
    valueSuffix?: string;
    fill?: boolean;
    showValues?: boolean;
    showHoverGuide?: boolean;
    beginAtZero?: boolean;
    yMin?: number;
    yMax?: number;
    referenceLines?: ReferenceLine[];
    /** Vertical markers for events, such as a landing page change. */
    annotations?: Annotation[];
    linked?: boolean;
    source?: string;
    timeRange?: string;
    height?: number;
    style?: CSSProperties;
  }): any;
  /** Same as LineChart with fill. Prefer this for a volume trend. */
  export function AreaChart(props: {
    title?: string;
    categories: string[];
    series: Series[];
    xLabel?: string;
    yLabel?: string;
    valuePrefix?: string;
    valueSuffix?: string;
    fill?: boolean;
    showValues?: boolean;
    showHoverGuide?: boolean;
    beginAtZero?: boolean;
    yMin?: number;
    yMax?: number;
    referenceLines?: ReferenceLine[];
    /** Vertical markers for events, such as a landing page change. */
    annotations?: Annotation[];
    linked?: boolean;
    source?: string;
    timeRange?: string;
    height?: number;
    style?: CSSProperties;
  }): any;
  /** Part-to-whole. Pair with UsageBar when the same split is a fixed budget. */
  export function PieChart(props: {
    title?: string;
    data?: ChartDataPoint[];
    slices?: ChartDataPoint[];
    valuePrefix?: string;
    valueSuffix?: string;
    donut?: boolean;
    source?: string;
    timeRange?: string;
    size?: number;
    style?: CSSProperties;
  }): any;
  /** Same as PieChart with a hole. Use for device or channel mix. */
  export function DonutChart(props: {
    title?: string;
    data?: ChartDataPoint[];
    slices?: ChartDataPoint[];
    valuePrefix?: string;
    valueSuffix?: string;
    donut?: boolean;
    source?: string;
    timeRange?: string;
    size?: number;
    style?: CSSProperties;
  }): any;
  export function DiffStats(props: { additions?: number; deletions?: number; files?: number; style?: CSSProperties }): any;
  export function DiffView(props: {
    lines?: DiffLineData[];
    value?: string;
    path?: string;
    language?: string;
    showLineNumbers?: boolean;
    coloredLineNumbers?: boolean;
    showAccentStrip?: boolean;
    style?: CSSProperties;
  }): any;
  /** Bars and lines with separate left and right axes. Spend vs conversions. */
  export function ComboChart(props: {
    title?: string;
    categories: string[];
    bars: Series[];
    lines: Series[];
    barFormat?: ValueFormat;
    lineFormat?: ValueFormat;
    barLabel?: string;
    lineLabel?: string;
    xLabel?: string;
    annotations?: Annotation[];
    source?: string;
    timeRange?: string;
    height?: number;
    linked?: boolean;
    style?: CSSProperties;
  }): any;
  /** How a total moved from start to end, one contributing step at a time. */
  export function WaterfallChart(props: {
    title?: string;
    start: { label: string; value: number };
    steps: Array<{ label: string; value: number }>;
    end?: { label: string };
    format?: ValueFormat;
    goodDirection?: GoodDirection;
    xLabel?: string;
    yLabel?: string;
    source?: string;
    timeRange?: string;
    height?: number;
    style?: CSSProperties;
  }): any;
  /** Stage-by-stage drop-off with step conversion rates. */
  export function FunnelChart(props: { title?: string; steps: Array<{ label: string; value: number; format?: ValueFormat; tone?: Tone }>; format?: ValueFormat; source?: string; timeRange?: string; style?: CSSProperties }): any;
  /** Two metrics per item, with optional quadrant lines and labels. */
  export function ScatterChart(props: {
    title?: string;
    points: Array<{ id?: string; label: string; x: number; y: number; size?: number; tone?: Tone | Color }>;
    xLabel?: string;
    yLabel?: string;
    xFormat?: ValueFormat;
    yFormat?: ValueFormat;
    xReference?: number;
    yReference?: number;
    quadrantLabels?: { topLeft?: string; topRight?: string; bottomLeft?: string; bottomRight?: string };
    showLabels?: boolean;
    source?: string;
    timeRange?: string;
    height?: number;
    linked?: boolean;
    style?: CSSProperties;
  }): any;
  /** Intensity grid. `values[row][column]`. */
  export function Heatmap(props: { title?: string; rows: string[]; columns: string[]; values: number[][]; format?: ValueFormat; tone?: Tone | Color; lowLabel?: string; highLabel?: string; source?: string; timeRange?: string; style?: CSSProperties }): any;
  /** Progress toward a goal. `expected` draws a pace marker. */
  export function ProgressToTarget(props: { label: string; value: number; target: number; expected?: number; format?: ValueFormat; goodDirection?: GoodDirection; detail?: ReactNode; style?: CSSProperties }): any;
  /** The one-sentence answer at the top of a report. */
  export function Verdict(props: { label?: string; title?: ReactNode; children?: ReactNode; tone?: Tone; style?: CSSProperties }): any;
  /** Ordered plan or timeline. */
  export function Steps(props: { items: Array<{ id?: string; title: ReactNode; detail?: ReactNode; meta?: ReactNode; status?: "done" | "current" | "upcoming" }>; style?: CSSProperties }): any;
  export function KeyValue(props: { items: Array<{ label: string; value: ReactNode; detail?: ReactNode }>; columns?: number; style?: CSSProperties }): any;
  /** One recommended action. `prompt` adds a button that hands it to the agent. */
  export function Recommendation(props: { title: ReactNode; children?: ReactNode; impact?: "high" | "medium" | "low"; effort?: "high" | "medium" | "low"; owner?: string; prompt?: string; actionLabel?: string; style?: CSSProperties }): any;
  /** 2x2 matrix. Quadrants are top-left, top-right, bottom-left, bottom-right. Item x and y run 0 to 1. */
  export function Matrix2x2(props: { title?: string; xLabel?: string; yLabel?: string; quadrants?: string[]; items: Array<{ label: string; x: number; y: number; tone?: Tone | Color }>; source?: string; style?: CSSProperties }): any;
  export function Source(props: { children?: ReactNode; href?: string; style?: CSSProperties }): any;
  export function Cite(props: { n: number | string; href?: string; label?: string }): any;
  export function Sources(props: { items: Array<{ n?: number | string; label: string; href?: string; detail?: ReactNode }>; style?: CSSProperties }): any;
  export function Tabs(props: { items: Array<{ id: string; label: ReactNode; count?: number; content: ReactNode }>; stateKey?: string; defaultValue?: string; style?: CSSProperties }): any;
  export function Slider(props: { label?: ReactNode; value?: number; min?: number; max?: number; step?: number; format?: ValueFormat; marks?: number[]; onChange?: (value: number) => void; onValueChange?: (value: number) => void; style?: CSSProperties }): any;
  /** Sends a follow-up prompt to the agent in this chat. */
  export function AskButton(props: { prompt: string; children?: ReactNode; variant?: "primary" | "secondary" | "ghost"; style?: CSSProperties }): any;
  export function CopyButton(props: { text: string; label?: string; variant?: "primary" | "secondary" | "ghost"; style?: CSSProperties }): any;
  /** Copyable deliverable such as ad copy or a keyword list. */
  export function CopyBlock(props: { title: ReactNode; text: string; mono?: boolean; style?: CSSProperties }): any;
  /** Checklist the user approves and sends back to the agent with `prompt`. */
  export function ApprovalList(props: {
    items: Array<{ id?: string; label: string; detail?: ReactNode; meta?: ReactNode; tone?: Tone; selected?: boolean }>;
    prompt?: string;
    actionLabel?: string;
    stateKey?: string;
    defaultSelected?: string[];
    style?: CSSProperties;
  }): any;
  export function FlowDiagram(props: {
    nodes: Array<{ id: string; label?: string; detail?: string; tone?: Tone | Color; rank?: number }>;
    edges: Array<{ from: string; to: string; label?: string }>;
    /** "auto" (default) switches to vertical when the canvas is too narrow. */
    direction?: "auto" | "horizontal" | "vertical";
    nodeWidth?: number;
    nodeHeight?: number;
    title?: string;
    source?: string;
    style?: CSSProperties;
  }): any;
  /** One node on a Board. Keep `label` to six words or fewer and put the rest in `detail`. */
  export type BoardNode = {
    id: string;
    label: string;
    detail?: string;
    /** Flow layouts: "box" (default), "decision" (diamond), "terminal" (start or end pill). */
    shape?: "box" | "decision" | "terminal";
    tone?: Tone | Color;
    /** Id of the frame (phase or group) this node sits in. */
    frame?: string;
    /** Matrix layouts: position from 0 to 1, x left to right and y bottom to top. */
    at?: [number, number];
    /** Site map layouts: the page path and its wireframe, top to bottom. */
    path?: string;
    blocks?: Array<BoardBlockType | { type: BoardBlockType; label?: string }>;
  };
  export type BoardBlockType = "nav" | "hero" | "text" | "cards" | "form" | "image" | "table" | "cta" | "footer" | "list" | "pricing" | "chat";
  export type BoardEdge = {
    from: string;
    to: string;
    label?: string;
    dashed?: boolean;
    tone?: Tone | Color;
    /** Site maps: a link between pages that is not part of the page tree, such as a call to action. */
    crossLink?: boolean;
  };
  /**
   * Editable diagram for plans, flows, decision matrices, and site maps. Write the
   * data; Outpost lays it out. The user drags, renames, connects, and adds notes, and
   * their changes come back to you in get_canvas as user_edits and through
   * "Send to Outpost". Keep `id` stable across rebuilds so their edits survive.
   *
   * - layout "flow": steps in order with `frames` for phases; decisions branch with labeled edges.
   * - layout "matrix": `quadrants` (top-left, top-right, bottom-left, bottom-right) with
   *   optional tones, `axes`, and nodes placed by `at`. Cards take their quadrant's color.
   * - layout "sitemap": pages as low-fi wireframes with `path` and `blocks`; edges form the page tree.
   */
  export function Board(props: {
    id: string;
    title: string;
    layout?: "flow" | "matrix" | "sitemap";
    direction?: "vertical" | "horizontal";
    nodes: BoardNode[];
    edges?: BoardEdge[];
    frames?: Array<{ id: string; label: string; tone?: Tone | Color }>;
    axes?: { x?: { label: string; low?: string; high?: string }; y?: { label: string; low?: string; high?: string } };
    quadrants?: Array<string | { label: string; tone?: Tone | Color }>;
    /** "sketch" (default, hand-drawn) for working drafts, "clean" for client-facing boards. */
    look?: "sketch" | "clean";
    style?: CSSProperties;
  }): any;
  /**
   * Period-over-period report from rows with a `period` column ("current" and "previous").
   * Renders the verdict, one Stat tile per metric, the chart that explains the change
   * (a waterfall by `dimension` for summed metrics, current vs previous bars for rates),
   * and a table with change columns. Pass `rows={useDataset("campaigns")}` or `dataset`.
   */
  export function PeriodReport(props: {
    rows?: any[];
    dataset?: string;
    dimension: string;
    dimensionLabel?: string;
    metrics: MetricSpec[];
    /** The metric the chart explains. Defaults to the first. */
    primary?: string;
    period?: string;
    current?: string;
    previous?: string;
    /** The one-sentence answer. Children add a short body under it. */
    verdict?: ReactNode;
    verdictTone?: Tone;
    children?: ReactNode;
    chartTitle?: string;
    /** Groups shown in the waterfall before the rest become "Other". */
    maxSteps?: number;
    source?: string;
    timeRange?: string;
    stateKey?: string;
    style?: CSSProperties;
  }): any;
  /** Presents each child as one slide with keyboard navigation. */
  export function Slides(props: { children?: ReactNode; title?: ReactNode; stateKey?: string; style?: CSSProperties }): any;
  export function computeDAGLayout(options: DAGLayoutOptions): DAGLayoutResult;
  export function computeDAGLayout(
    nodes: Array<{ id: string; rank?: number }>,
    edges: Array<{ from: string; to: string }>,
    options?: { columnWidth?: number; rowHeight?: number; direction?: "vertical" | "horizontal" },
  ): DAGLayoutResult;
}

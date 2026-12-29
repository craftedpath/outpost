/**
 * Data helpers shared by the canvas SDK, the canvas manager, and the canvas
 * eval. Canvases get their numbers as datasets (named arrays of row objects)
 * and compute totals, ratios, and period changes here, so agents never copy
 * or recalculate numbers by hand.
 *
 * Plain JavaScript with no imports: the SDK bundle, the Electron main process,
 * and Node tests all load this file.
 */

/** What kind of canvas a canvas is. The shape decides what its first screen must show. */
export const CANVAS_SHAPES = ["report", "decision", "plan", "map", "tool", "queue", "brief", "other"];

export const DATASET_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
export const MAX_DATASETS = 40;
export const MAX_DATASET_ROWS = 20000;
export const MAX_DATASET_BYTES = 2 * 1024 * 1024;
export const MAX_DATA_SOURCES = 20;

const AGGREGATES = new Set(["sum", "avg", "min", "max", "count", "last", "first"]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Validates datasets passed to present_canvas: a map of names to arrays of
 * row objects (or scalars). Returns a clean copy or throws an error that tells
 * the agent what to change.
 */
export function normalizeCanvasDatasets(input) {
  if (input === undefined || input === null || input === "") return {};
  let value = input;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error("datasets must be an object that maps dataset names to arrays of rows.");
    }
  }
  if (!isPlainObject(value)) throw new Error("datasets must be an object that maps dataset names to arrays of rows, such as { campaigns: [{ name: \"Brand\", spend: 410 }] }.");
  const names = Object.keys(value);
  if (names.length > MAX_DATASETS) throw new Error(`Pass at most ${MAX_DATASETS} datasets. Combine related rows into one dataset with a column that tells them apart.`);
  const clean = {};
  for (const name of names) {
    if (!DATASET_NAME.test(name)) throw new Error(`Dataset name "${name}" is not allowed. Use letters, numbers, hyphens, or underscores, starting with a letter.`);
    const rows = value[name];
    if (!Array.isArray(rows)) throw new Error(`Dataset "${name}" must be an array of rows.`);
    if (rows.length > MAX_DATASET_ROWS) throw new Error(`Dataset "${name}" has ${rows.length} rows. Aggregate it to at most ${MAX_DATASET_ROWS} rows first.`);
    clean[name] = rows;
  }
  const bytes = new TextEncoder().encode(JSON.stringify(clean)).length;
  if (bytes > MAX_DATASET_BYTES) throw new Error(`Datasets are ${Math.round(bytes / 1024)} KB. Keep them under ${MAX_DATASET_BYTES / 1024 / 1024} MB by aggregating rows or dropping unused columns.`);
  return clean;
}

/**
 * Where each dataset came from, so "refresh this" can re-run the same tool
 * calls: [{ dataset, tool, arguments, note }].
 */
export function normalizeDataSources(input) {
  if (input === undefined || input === null || input === "") return [];
  if (!Array.isArray(input)) throw new Error("data_sources must be an array of { dataset, tool, arguments, note }.");
  return input.slice(0, MAX_DATA_SOURCES).map((entry) => {
    if (!isPlainObject(entry)) throw new Error("Each data_sources entry must be an object with dataset and tool.");
    const dataset = String(entry.dataset || "").trim();
    const tool = String(entry.tool || "").trim();
    if (!dataset || !tool) throw new Error("Each data_sources entry needs the dataset name and the tool that produced it.");
    return {
      dataset,
      tool: tool.slice(0, 160),
      ...(isPlainObject(entry.arguments) ? { arguments: entry.arguments } : {}),
      ...(entry.note ? { note: String(entry.note).slice(0, 400) } : {}),
    };
  });
}

/** The ratio change from previous to current, or null when there is no prior to compare with. */
export function changeRatio(current, previous) {
  const now = Number(current);
  const before = Number(previous);
  if (!Number.isFinite(now) || !Number.isFinite(before) || before === 0) return null;
  return (now - before) / Math.abs(before);
}

function numeric(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.replace(/[$,%\s]/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Normalizes a metric spec. A string is a summed column. An object may set
 * `agg` (sum, avg, min, max, count, first, last) or `ratio: [numerator,
 * denominator]`, which divides the summed columns, so cost per lead and
 * conversion rate come out right for any group. `scale` multiplies a ratio.
 */
export function metricSpec(metric) {
  if (typeof metric === "string") return { key: metric, agg: "sum" };
  if (!isPlainObject(metric) || !metric.key) throw new Error("A metric needs a key.");
  if (Array.isArray(metric.ratio)) {
    if (metric.ratio.length !== 2) throw new Error(`Metric "${metric.key}" ratio must name a numerator and a denominator column.`);
    return { ...metric, ratio: metric.ratio.map(String) };
  }
  const agg = metric.agg || "sum";
  if (!AGGREGATES.has(agg)) throw new Error(`Metric "${metric.key}" uses unknown agg "${agg}".`);
  return { ...metric, agg };
}

function aggregateColumn(rows, key, agg) {
  if (agg === "count") return rows.length;
  const values = rows.map((row) => numeric(row?.[key])).filter((value) => value !== null);
  if (!values.length) return agg === "sum" ? 0 : null;
  if (agg === "sum") return values.reduce((total, value) => total + value, 0);
  if (agg === "avg") return values.reduce((total, value) => total + value, 0) / values.length;
  if (agg === "min") return Math.min(...values);
  if (agg === "max") return Math.max(...values);
  if (agg === "first") return values[0];
  return values[values.length - 1];
}

/** Totals for a set of rows: { [metric.key]: value }. Ratios divide sums and are null when the denominator is 0. */
export function summarize(rows, metrics) {
  const list = Array.isArray(rows) ? rows : [];
  const result = {};
  for (const raw of metrics || []) {
    const metric = metricSpec(raw);
    if (metric.ratio) {
      const [top, bottom] = metric.ratio;
      const numerator = aggregateColumn(list, top, "sum");
      const denominator = aggregateColumn(list, bottom, "sum");
      result[metric.key] = denominator ? (numerator / denominator) * (Number(metric.scale) || 1) : null;
    } else {
      result[metric.key] = aggregateColumn(list, metric.key, metric.agg);
    }
  }
  return result;
}

function groupsOf(rows, by) {
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = row?.[by] ?? "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

/**
 * One summarized row per value of `by`, sorted by the first metric (largest
 * first) unless `sort` is false.
 */
export function groupRows(rows, by, metrics, { sort = true } = {}) {
  const result = [...groupsOf(rows, by)].map(([value, members]) => ({ [by]: value, ...summarize(members, metrics) }));
  const first = metrics?.length ? metricSpec(metrics[0]).key : null;
  if (sort && first) result.sort((a, b) => (Number(b[first]) || 0) - (Number(a[first]) || 0));
  return result;
}

/**
 * Splits rows into the current and previous period by the `period` column and
 * summarizes both. With `by`, also returns one row per group holding each
 * metric as `key` (current) and `key_previous`, which a Table `change`
 * column compares directly.
 */
export function comparePeriods(rows, { metrics = [], by = null, period = "period", current = "current", previous = "previous" } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const now = list.filter((row) => String(row?.[period]) === String(current));
  const before = list.filter((row) => String(row?.[period]) === String(previous));
  const totals = { current: summarize(now, metrics), previous: summarize(before, metrics) };
  if (!by) return { totals, rows: [] };
  const keys = metrics.map((metric) => metricSpec(metric).key);
  const currentGroups = groupsOf(now, by);
  const previousGroups = groupsOf(before, by);
  const names = [...new Set([...currentGroups.keys(), ...previousGroups.keys()])];
  const grouped = names.map((name) => {
    const latest = summarize(currentGroups.get(name) || [], metrics);
    const prior = summarize(previousGroups.get(name) || [], metrics);
    const row = { id: String(name), [by]: name };
    for (const key of keys) {
      row[key] = latest[key];
      row[`${key}_previous`] = prior[key];
    }
    return row;
  });
  if (keys.length) grouped.sort((a, b) => (Number(b[keys[0]]) || 0) - (Number(a[keys[0]]) || 0));
  return { totals, rows: grouped };
}

/** Dataset names a canvas reads with useDataset("name") string literals. */
export function datasetReferences(source) {
  return [...new Set([...String(source || "").matchAll(/\buseDataset\(\s*["'`]([^"'`]+)["'`]\s*\)/g)].map((match) => match[1]))];
}

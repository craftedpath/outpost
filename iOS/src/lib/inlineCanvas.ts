import { parseExpression } from "@babel/parser";
import type { Node } from "@babel/types";

// Read only literal data from the agent's JSX. Never compile or execute a message.
type Value = string | number | boolean | null | Value[] | Props;
type Props = { [key: string]: Value };
export type CanvasNode = { name: string; props: Props; children: CanvasNode[] };
const supported = new Set([
  "Stack", "Row", "Grid", "Stat", "BarChart", "LineChart", "BarList", "DonutChart",
  "Table", "Callout", "Verdict", "Steps", "Pill", "AskButton", "Text", "Heading", "Card",
]);

function literal(node: Node | null, depth = 0): Value {
  if (!node || depth > 10) throw Error("Invalid value");
  switch (node.type) {
    case "StringLiteral":
    case "BooleanLiteral":
    case "NumericLiteral":
      if (typeof node.value !== "number" || Number.isFinite(node.value)) return node.value;
      break;
    case "NullLiteral": return null;
    case "UnaryExpression":
      if (node.operator === "-" && node.argument.type === "NumericLiteral" && Number.isFinite(node.argument.value)) return -node.argument.value;
      break;
    case "ArrayExpression": return node.elements.map(item => literal(item, depth + 1));
    case "ObjectExpression": {
      const result: Props = Object.create(null);
      for (const prop of node.properties) {
        if (prop.type !== "ObjectProperty" || prop.computed) throw Error("Invalid property");
        const key = prop.key;
        if (key.type !== "Identifier" && key.type !== "StringLiteral") throw Error("Invalid key");
        result[key.type === "Identifier" ? key.name : key.value] = literal(prop.value, depth + 1);
      }
      return result;
    }
  }
  throw Error("Expected literal data");
}

function readNode(node: Node, depth: number): CanvasNode[] {
  if (depth > 12) throw Error("Too many nested elements");
  if (node.type === "JSXText" || node.type === "JSXExpressionContainer") {
    if (node.type === "JSXExpressionContainer" && node.expression.type === "JSXEmptyExpression") return [];
    const text = node.type === "JSXText" ? node.value.trim() : literal(node.expression);
    if (typeof text !== "string" && typeof text !== "number") throw Error("Expected text");
    return text === "" ? [] : [{ name: "Text", props: { text }, children: [] }];
  }
  if (node.type !== "JSXElement" && node.type !== "JSXFragment") throw Error("Expected JSX");
  const children = node.children.flatMap(child => readNode(child, depth + 1));
  if (node.type === "JSXFragment") return children;
  const tag = node.openingElement.name;
  if (tag.type !== "JSXIdentifier" || !supported.has(tag.name)) throw Error("Unsupported component");
  const props: Props = Object.create(null);
  for (const attr of node.openingElement.attributes) {
    if (attr.type !== "JSXAttribute" || attr.name.type !== "JSXIdentifier") throw Error("Invalid attribute");
    const value = attr.value;
    props[attr.name.name] = !value || literal(value.type === "JSXExpressionContainer" ? value.expression : value);
  }
  return [{ name: tag.name, props, children }];
}

export function parseCanvas(source: string) {
  if (source.length > 64000) return null;
  try {
    const nodes = readNode(parseExpression(`<>${source.trim().replace(/;$/, "")}</>`, { plugins: ["jsx"] }), 0);
    return nodes.length ? nodes : null;
  } catch {
    return null;
  }
}

export function list(value: Value): Value[] {
  return Array.isArray(value) ? value : [];
}

export function record(value: Value): Props {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function label(value: Value) {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

export function formatValue(value: Value, format?: Value) {
  if (typeof value !== "number") return label(value);
  const spec = record(format ?? null);
  const type = label(spec.type) || label(format ?? null);
  const decimals = typeof spec.decimals === "number" ? Math.max(0, Math.min(10, Math.floor(spec.decimals))) : undefined;
  const n = Math.abs(value);
  let text: string;
  if (type === "duration") {
    const seconds = Math.round(n);
    const minutes = Math.floor(seconds / 60);
    text = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
  } else if (type === "multiplier") text = n.toFixed(decimals ?? 1) + "x";
  else if (type === "points") text = (n * 100).toFixed(decimals ?? 1) + " pts";
  else {
    const currency = type === "currency";
    const percent = type === "percent";
    const digits = decimals ?? (percent ? (n < 0.1 ? 1 : 0) : currency ? (Number.isInteger(n) || n >= 1000 ? 0 : 2) : undefined);
    text = n.toLocaleString("en-US", {
      style: currency ? "currency" : percent ? "percent" : "decimal",
      currency: currency ? label(spec.currency) || "USD" : undefined,
      notation: type === "compact" ? "compact" : "standard",
      minimumFractionDigits: digits ?? 0, maximumFractionDigits: digits ?? (type === "compact" ? 1 : 2),
    });
  }
  return (value < 0 ? "-" : spec.signed && value > 0 ? "+" : "") + label(spec.prefix) + text + label(spec.suffix);
}

/** Grouped bars start at zero. Positive and negative stacks grow separately. */
export function chartData({ name, props }: CanvasNode) {
  const categories = list(props.categories).map(label);
  const series = list(props.series).map(record);
  if (!categories.length || !series.length || categories.length * series.length > 2000 || props.normalized) throw Error("Unsupported chart");
  const stacked = name === "BarChart" && props.stacked;
  const positive = categories.map(() => 0);
  const negative = categories.map(() => 0);
  let min = name === "LineChart" && props.beginAtZero === false ? Infinity : 0;
  let max = min === 0 ? 0 : -Infinity;
  const groups = series.map(item => {
    const data = list(item.data);
    if (data.length !== categories.length) throw Error("Mismatched categories");
    const points = data.map((value, index) => {
      if (typeof value !== "number") throw Error("Expected a number");
      const totals = value < 0 ? negative : positive;
      const start = stacked ? totals[index] : 0;
      const end = start + value;
      totals[index] = end;
      min = Math.min(min, end);
      max = Math.max(max, end);
      return { start, end, value };
    });
    return { name: label(item.name), points };
  });
  if (typeof props.yMin === "number") min = Math.min(min, props.yMin);
  if (typeof props.yMax === "number") max = Math.max(max, props.yMax);
  if (min === max) max += 1;
  if (props.horizontal && categories.length > 100) throw Error("Too many bars");
  if (!Number.isFinite(max - min) || max <= min) throw Error("Invalid range");
  // Round the axis out to readable intervals, including zero for mixed signs.
  const rough = (max - min) / 4;
  const unit = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find(n => n * unit >= rough) ?? 10) * unit;
  const first = Math.floor(min / step);
  const last = Math.ceil(max / step);
  if (!Number.isFinite(step) || !(last > first) || last - first > 10) throw Error("Invalid scale");
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(14)));
  min = ticks[0];
  max = ticks[ticks.length - 1];
  if (!Number.isFinite(max - min) || max <= min) throw Error("Invalid axis");
  return { categories, groups, min, max, ticks };
}

import { memo, useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Polyline, Rect, Text as SvgText } from "react-native-svg";
import { chartData, formatValue, label, list, parseCanvas, record, type CanvasNode } from "@/lib/inlineCanvas";
import { colors, fonts, radius, type } from "@/theme";
import { ReplyButtons } from "./ReplyButtons";

const palette = [colors.focus, colors.success, colors.ink, colors.danger, colors.accent, colors.muted];
const color = (index: number) => palette[index % palette.length];

function table(rows: string[][]) {
  return (
    <ScrollView horizontal>
      <View>
        {rows.map((row, i) => (
          <View key={i} style={styles.row}>
            {row.map((cell, j) => <Text key={j} selectable style={[i ? styles.body : styles.title, styles.cell]}>{cell}</Text>)}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function Chart({ data: { categories, groups, min, max, ticks }, node: { name, props } }: {
  data: ReturnType<typeof chartData>; node: CanvasNode;
}) {
  const [width, setWidth] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const line = name === "LineChart";
  const horizontal = !line && !!props.horizontal;
  const prefix = label(props.valuePrefix);
  const suffix = label(props.valueSuffix);
  const valueText = (n: number) => prefix + n.toLocaleString("en-US", { maximumSignificantDigits: 15 }) + suffix;
  const compact = ticks.map(n => Math.abs(n) >= 10000 ? prefix + formatValue(n, "compact") + suffix : valueText(n));
  const tickLabels = new Set(compact).size === ticks.length ? compact : ticks.map(valueText);
  const left = horizontal ? 92 : Math.min(width / 3, Math.max(...tickLabels.map(t => t.length)) * 7 + 12);
  const plotWidth = Math.max(1, width - left - (horizontal ? 28 : 8));
  const height = horizontal ? Math.max(100, categories.length * 38) : Math.max(120, Math.min(320, Number(label(props.height)) - 40 || 176));
  const size = (horizontal ? height : plotWidth) / categories.length;
  const center = (index: number) => (index + 0.5) * size;
  const scale = (value: number) => (value - min) / (max - min);
  const x = (value: number) => left + scale(value) * plotWidth;
  const y = (value: number) => 12 + (1 - scale(value)) * height;
  const bar = size * 0.72 / (props.stacked ? 1 : groups.length);
  const skip = horizontal ? 1 : Math.max(1, Math.ceil(42 / size));
  const chars = horizontal ? 12 : Math.max(4, Math.floor(size * skip / 7) - 1);
  return (
    <View style={styles.stack} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      <View style={styles.legend}>
        {groups.map((group, i) => <Text key={i} style={styles.note}><Text style={{ color: color(i) }}>● </Text>{group.name}</Text>)}
      </View>
      {width > 0 && (
        <Svg width={width} height={height + 42} accessible accessibilityLabel={name === "LineChart" ? "Line chart" : "Bar chart"}>
          {ticks.map((tick, i) => (
            <Line key={i} x1={horizontal ? x(tick) : left} x2={horizontal ? x(tick) : left + plotWidth}
              y1={horizontal ? 12 : y(tick)} y2={horizontal ? 12 + height : y(tick)} stroke={colors.line} />
          ))}
          {tickLabels.map((text, i) => horizontal && ticks.length > 4 && i % 2 && i !== ticks.length - 1 ? null : (
            <SvgText key={i} x={horizontal ? x(ticks[i]) : left - 8} y={horizontal ? height + 31 : y(ticks[i]) + 4}
              textAnchor={horizontal ? "middle" : "end"} fill={colors.muted} fontSize={11}>{text}</SvgText>
          ))}
          {categories.map((text, i) => i % skip ? null : (
            <SvgText key={i} x={horizontal ? left - 8 : Math.min(width - 18, Math.max(left + 12, left + center(i)))} y={horizontal ? center(i) + 16 : height + 31}
              textAnchor={horizontal ? "end" : "middle"} fill={colors.muted} fontSize={11}>
              {text.length > chars ? text.slice(0, chars - 1) + "…" : text}
            </SvgText>
          ))}
          {groups.map(({ points }, i) => line ? (
            <Polyline key={i} points={points.map(({ end }, j) => `${left + center(j)},${y(end)}`).join(" ")}
              stroke={color(i)} strokeLinejoin="round" strokeWidth={2.5} fill="none" />
          ) : null)}
          {groups.flatMap(({ points }, i) => points.map(({ start, end }, j) => {
            const key = `${i}-${j}`;
            if (line) return size < 12 ? null : <Circle key={key} cx={left + center(j)} cy={y(end)} r={3} fill={color(i)} />;
            const offset = center(j) - size * 0.36 + (props.stacked ? 0 : i * bar);
            const low = Math.min(start, end);
            const high = Math.max(start, end);
            return <Rect key={key} fill={color(i)}
              x={horizontal ? x(low) : left + offset} y={horizontal ? 12 + offset : y(high)}
              width={horizontal ? x(high) - x(low) : bar} height={horizontal ? bar : y(low) - y(high)} />;
          }))}
        </Svg>
      )}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={styles.toggle}>
        <Text style={styles.note}>{expanded ? "Hide values" : "Show values"}</Text>
      </Pressable>
      {expanded && table([["", ...groups.map(g => g.name)], ...categories.map((name, i) => [name, ...groups.map(g => valueText(g.points[i].value))])])}
    </View>
  );
}

function breakdown({ name, props }: CanvasNode) {
  const donut = name === "DonutChart";
  const items = list(props.data ?? props.items ?? props.slices).map(item => {
    const { label: title, name, value } = record(item);
    if (typeof value !== "number" || (donut && value < 0)) throw Error("Invalid value");
    return { title: label(title ?? name), value };
  });
  const total = items.reduce((sum, item) => sum + Math.abs(item.value), 0);
  if (!items.length || !Number.isFinite(total)) throw Error("Invalid data");
  const max = Math.max(...items.map(item => Math.abs(item.value))) || 1;
  const circumference = 2 * Math.PI * 48;
  let offset = 0;
  return (
    <View style={styles.stack}>
      {donut && (
        <Svg width={120} height={120} style={{ alignSelf: "center" }}>
          <Circle cx={60} cy={60} r={48} stroke={colors.line} strokeWidth={18} fill="none" />
          {items.map(({ value }, i) => {
            const length = value / (total || 1) * circumference;
            const start = offset;
            offset += length;
            return length > 0 ? <Circle key={i} cx={60} cy={60} r={48} strokeWidth={18} stroke={color(i)} fill="none"
              strokeDasharray={[length, circumference]} rotation={360 * start / circumference - 90} origin="60,60" /> : null;
          })}
        </Svg>
      )}
      {items.map(({ title, value }, i) => (
        <View key={i} style={{ gap: 5 }}>
          <View style={styles.row}>
            <Text style={[styles.body, { flex: 1 }]}>{donut && <Text style={{ color: color(i) }}>● </Text>}{title}</Text>
            <Text style={styles.title}>{label(props.valuePrefix)}{formatValue(value, props.format)}{label(props.valueSuffix)}</Text>
          </View>
          {!donut && <View style={styles.track}><View style={{ height: 6, width: `${Math.abs(value) / max * 100}%`, backgroundColor: value < 0 ? colors.danger : colors.focus }} /></View>}
        </View>
      ))}
    </View>
  );
}

function content(node: CanvasNode): ReactNode {
  const { name, props, children } = node;
  switch (name) {
    case "LineChart":
    case "BarChart": return <Chart node={node} data={chartData(node)} />;
    case "DonutChart":
    case "BarList": return breakdown(node);
    case "Table": {
      const columns = list(props.columns);
      const rows = list(props.rows);
      if (!columns.length || rows.some(row => list(row).length !== columns.length)) throw Error("Invalid table");
      return table([columns.map(c => label(c) || label(record(c).label)),
        ...rows.map(row => list(row).map((cell, i) => formatValue(cell, record(columns[i]).type)))]);
    }
    case "Stat": {
      const { value, previous, format, goodDirection } = props;
      const diff = typeof value === "number" && typeof previous === "number" ? value - previous : 0;
      const improved = goodDirection === "down" ? diff < 0 : diff > 0;
      const changeColor = !diff || goodDirection === "neutral" ? colors.muted : improved ? colors.success : colors.danger;
      return (
        <View style={{ gap: 4 }}>
          <Text style={styles.note}>{label(props.label)}</Text>
          <Text style={styles.stat} adjustsFontSizeToFit numberOfLines={1}>{formatValue(value, format)}</Text>
          {typeof previous === "number" && <Text style={[styles.note, { color: changeColor }]}>vs {formatValue(previous, format)}</Text>}
          {!!label(props.detail) && <Text style={styles.note}>{label(props.detail)}</Text>}
        </View>
      );
    }
    case "Steps": return list(props.items).map((step, i) => {
      const { status, title, detail } = record(step);
      return <Text key={i} style={styles.body}>{status === "done" ? "✓" : status === "current" ? "→" : "○"} {label(title)} {label(detail)}</Text>;
    });
    case "AskButton": {
      const prompt = label(props.prompt).trim();
      if (!prompt) throw Error("Missing prompt");
      return <ReplyButtons complete options={[prompt]} />;
    }
    default: {
      const grid = (name === "Grid" || name === "Row") && props.columns !== 1 && children.every(c => c.name === "Stat");
      return (
        <View style={grid ? styles.grid : styles.stack}>
          {!!label(props.text) && <Text style={styles.body}>{label(props.text)}</Text>}
          {children.map((child, i) => <View key={i} style={grid && styles.tile}>{renderNode(child)}</View>)}
        </View>
      );
    }
  }
}

function renderNode(node: CanvasNode) {
  const title = label(node.props.title);
  return (
    <View style={styles.stack}>
      {!!title && <Text style={styles.title}>{title}</Text>}
      {content(node)}
    </View>
  );
}

export const InlineCanvas = memo(function InlineCanvas({ source, fallback }: { source: string; fallback: ReactNode }) {
  const body = useMemo(() => {
    try {
      return parseCanvas(source)?.map((node, i) => <View key={i}>{renderNode(node)}</View>);
    } catch {
      return null;
    }
  }, [source]);
  return body ? <View style={styles.canvas}>{body}</View> : fallback;
});

const styles = StyleSheet.create({
  canvas: { gap: 16, padding: 14, backgroundColor: colors.fillQuiet, borderRadius: radius.md },
  stack: { gap: 8 },
  row: { flexDirection: "row", gap: 8 },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 12, columnGap: "4%" },
  tile: { width: "48%" },
  title: { color: colors.ink, fontFamily: fonts.semibold, fontSize: type.body },
  body: { color: colors.inkSoft, fontFamily: fonts.regular, fontSize: type.body },
  note: { color: colors.muted, fontFamily: fonts.medium, fontSize: type.caption },
  stat: { color: colors.ink, fontFamily: fonts.bold, fontSize: type.display },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  track: { borderRadius: radius.base, overflow: "hidden", backgroundColor: colors.lineFaint },
  toggle: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
  cell: { width: 112, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
});

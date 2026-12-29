import ActivityKit
import SwiftUI
import WidgetKit

// WidgetKit can't mount the React Native DomeMark. This is its `small` layout
// from src/lib/domeTiles.ts, for every size used here. Widgets can't run the
// pulse, so the ball rests dim around a lit door and brightens while Outpost waits.
private struct DomeMark: View {
  let size: CGFloat
  let waiting: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private struct Tile {
    let corners: [CGPoint]
    let shade: Double
    let door: Bool
  }

  private static let tiles: [Tile] = {
    let floor = -0.74, rows = 6, half = 0.4, gap = 0.36, arch = -0.02
    let step = (Double.pi / 2 - asin(floor)) / Double(rows)
    let facing = { (turn: Double) in min(.pi / 2, max(-.pi / 2, turn)) }
    var tiles: [Tile] = []
    for row in 0..<rows {
      let lat = Double.pi / 2 - (Double(row) + 0.5) * step
      let ring = cos(lat)
      let y = sin(lat)
      let count = max(4, Int((Double.pi * ring / step).rounded()) * 2)
      let wide = 2 * Double.pi / Double(count)
      for index in 0..<count {
        let turn = (Double(index) + 0.5) * wide - .pi
        let x = sin(turn) * ring
        let z = cos(turn) * ring
        if z <= 0 { continue }
        let side = wide * (1 - gap) / 2
        let rise = step * (1 - gap) / 2
        let corners = [(-1.0, 1.0), (1, 1), (1, -1), (-1, -1)].map { across, up in
          let at = lat + up * rise
          // The logo's view box: the ball is 92 wide in a 96 square, centered on 48, 54.
          return CGPoint(
            x: (48 + sin(facing(turn + across * side)) * cos(at) * 46) / 96,
            y: (54 - sin(at) * 46) / 96)
        }
        let door = y < arch ? abs(x) < half : hypot(x, y - arch) < half
        tiles.append(
          Tile(corners: corners, shade: door ? 0.35 + 0.65 * sqrt(z) : 0.42 + 0.58 * z, door: door))
      }
    }
    return tiles
  }()

  private func layer(door: Bool) -> some View {
    Canvas { context, area in
      for tile in Self.tiles where tile.door == door {
        var path = Path()
        path.addLines(tile.corners.map { CGPoint(x: $0.x * area.width, y: $0.y * area.height) })
        path.closeSubpath()
        context.opacity = tile.shade
        context.fill(path, with: .foreground)
      }
    }
  }

  var body: some View {
    ZStack {
      layer(door: false).opacity(waiting ? 0.8 : 0.46)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.6), value: waiting)
      layer(door: true)
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

struct Snapshot: TimelineEntry {
  let date = Date()
  let running, waiting: Int
  let synced: Double
}
struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> Snapshot {
    Snapshot(running: 2, waiting: 1, synced: Date().timeIntervalSince1970)
  }
  func current() -> Snapshot {
    let d = PhoneStore.read("stats")
    return Snapshot(
      running: d["running"] as? Int ?? 0, waiting: d["waiting"] as? Int ?? 0,
      synced: d["synced"] as? Double ?? 0)
  }
  func getSnapshot(in context: Context, completion: @escaping (Snapshot) -> Void) {
    completion(current())
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<Snapshot>) -> Void) {
    completion(Timeline(entries: [current()], policy: .never))
  }
}
struct Overview: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "OrbitOverview", provider: Provider()) { item in
      VStack(alignment: .leading, spacing: 6) {
        HStack {
          HStack(spacing: 4) {
            DomeMark(size: 26, waiting: item.waiting > 0)
            Text("Outpost").font(.headline)
          }
          Spacer()
          Link(destination: URL(string: "orbit:///?compose=1")!) {
            Image(systemName: "square.and.pencil").padding(5)
          }
        }
        if item.synced > 0 {
          Text("\(item.waiting) waiting").font(.title3.bold()).foregroundStyle(
            item.waiting > 0 ? Color.mint : .primary)
          Text("\(item.running) running")
          Text(Date(timeIntervalSince1970: item.synced), style: .relative).font(.caption2)
            .foregroundStyle(.secondary)
        } else {
          Text("Open Outpost to sync").font(.caption)
        }
      }.containerBackground(.background, for: .widget).widgetURL(URL(string: "orbit:///"))
    }.configurationDisplayName("Outpost").description("Last synced decisions and runs.")
      .supportedFamilies([.systemSmall, .systemMedium])
  }
}
struct ProgressWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: OrbitRun.self) { ctx in
      HStack {
        DomeMark(size: 40, waiting: ctx.state.waiting > 0)
        VStack(alignment: .leading) {
          Text("Outpost").bold()
          Text(
            ctx.isStale
              ? "Open to refresh" : "\(ctx.state.running) running · \(ctx.state.waiting) waiting")
        }
        Spacer()
        Text(ctx.attributes.start, style: .timer).monospacedDigit().multilineTextAlignment(
          .trailing)
      }.padding().widgetURL(URL(string: "orbit:///"))
    } dynamicIsland: { ctx in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 4) {
            DomeMark(size: 28, waiting: ctx.state.waiting > 0)
            Text("Outpost")
          }
        }
        DynamicIslandExpandedRegion(.trailing) {
          Text(ctx.attributes.start, style: .timer).monospacedDigit()
        }
        DynamicIslandExpandedRegion(.bottom) {
          Text(
            ctx.isStale
              ? "Open to refresh" : "\(ctx.state.running) running · \(ctx.state.waiting) waiting")
        }
      } compactLeading: {
        DomeMark(size: 22, waiting: ctx.state.waiting > 0)
      } compactTrailing: {
        Text(
          ctx.isStale
            ? "…" : ctx.state.waiting > 0 ? "\(ctx.state.waiting)?" : "\(ctx.state.running)")
      } minimal: {
        DomeMark(size: 22, waiting: ctx.state.waiting > 0)
          .accessibilityHidden(false).accessibilityLabel(
            ctx.state.waiting > 0 ? "Outpost needs you" : "Outpost running")
      }
      .widgetURL(URL(string: "orbit:///"))
    }
  }
}
@main struct OrbitWidgets: WidgetBundle {
  var body: some Widget {
    Overview()
    ProgressWidget()
  }
}

import WidgetKit
import SwiftUI

// Widget: nächster Block + Restzeit, Top-Todo. Daten kommen über die App Group von der App.

struct JimmyEntry: TimelineEntry {
    let date: Date
    let snap: WidgetSnapshot?
}

struct JimmyProvider: TimelineProvider {
    func placeholder(in context: Context) -> JimmyEntry { JimmyEntry(date: Date(), snap: Self.sample) }

    func getSnapshot(in context: Context, completion: @escaping (JimmyEntry) -> Void) {
        completion(JimmyEntry(date: Date(), snap: SharedStore.load() ?? (context.isPreview ? Self.sample : nil)))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<JimmyEntry>) -> Void) {
        let snap = SharedStore.load()
        let now = Date()
        var dates: [Date] = [now]
        let today = TimeUtil.today()
        for b in snap?.blocks ?? [] where b.date == today {
            for m in [b.startMin, b.endMin] {
                let d = DayLogic.dateOf(day: b.date, minute: m)
                if d > now { dates.append(d) }
            }
        }
        dates = Array(Set(dates)).sorted().prefix(40).map { $0 }
        let entries = dates.map { JimmyEntry(date: $0, snap: snap) }
        let next = dates.dropFirst().first ?? now.addingTimeInterval(30 * 60)
        completion(Timeline(entries: entries, policy: .after(min(next, now.addingTimeInterval(60 * 60)))))
    }

    static let sample = WidgetSnapshot(
        saved: Date(),
        blocks: [Block(id: 1, date: TimeUtil.today(), start: "15:00", end: "16:30", title: "Projekte", category: "projekte", note: nil, done: false, source: "app"),
                 Block(id: 2, date: TimeUtil.today(), start: "16:30", end: "17:00", title: "Essen", category: "essen", note: nil, done: false, source: "app")],
        todos: [Todo(id: 1, text: "Bewerbung schreiben", category: "schule", priority: 1, due: TimeUtil.today())])
}

private extension Color {
    static let wIce = Color(red: 156 / 255, green: 220 / 255, blue: 1)
    static let wFg2 = Color.white.opacity(0.7)
    static func cat(_ s: String?) -> Color {
        switch s {
        case "schule": Color(red: 128 / 255, green: 142 / 255, blue: 1)
        case "schlafen": Color(red: 104 / 255, green: 118 / 255, blue: 168 / 255)
        case "projekte": Color(red: 196 / 255, green: 156 / 255, blue: 1)
        case "sport", "gym": Color(red: 126 / 255, green: 214 / 255, blue: 170 / 255)
        case "essen": Color(red: 236 / 255, green: 178 / 255, blue: 112 / 255)
        case "freizeit": Color(red: 1, green: 152 / 255, blue: 170 / 255)
        default: Color(red: 178 / 255, green: 172 / 255, blue: 162 / 255)
        }
    }
}

struct JimmyWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: JimmyEntry

    private var today: [Block] { (entry.snap?.blocks ?? []).filter { $0.date == TimeUtil.dayString(entry.date) } }
    private var minute: Int { TimeUtil.minuteOfDay(entry.date) }
    private var current: Block? { DayLogic.current(today, minute: minute) }
    private var next: Block? { DayLogic.next(today, minute: minute) }
    private var todo: Todo? { entry.snap?.todos.first }

    var body: some View {
        Group {
            switch family {
            case .accessoryRectangular: rectangular
            case .accessoryInline: inline
            case .systemMedium: medium
            default: small
            }
        }
        .widgetURL(URL(string: "jimmy://tag"))
    }

    @ViewBuilder private func blockInfo(_ b: Block?, label: String) -> some View {
        if let b {
            let end = DayLogic.dateOf(day: b.date, minute: b.endMin)
            let start = DayLogic.dateOf(day: b.date, minute: b.startMin)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 5) {
                    Circle().fill(Color.cat(b.category)).frame(width: 7, height: 7)
                    Text(label).font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.wIce)
                }
                Text(b.title).font(.system(size: 17, weight: .bold)).foregroundStyle(.white).lineLimit(2)
                if label == "Jetzt" {
                    Text(timerInterval: entry.date...max(entry.date, end), countsDown: true)
                        .font(.system(size: 22, weight: .bold)).monospacedDigit().foregroundStyle(Color.wIce)
                    ProgressView(timerInterval: start...max(start.addingTimeInterval(60), end), countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() }
                        .tint(Color.wIce)
                } else {
                    Text("\(b.start) – \(b.end)").font(.system(size: 13)).monospacedDigit().foregroundStyle(Color.wFg2)
                }
            }
        } else {
            VStack(alignment: .leading, spacing: 3) {
                Text("Jimmy").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.wIce)
                Text(entry.snap == nil ? "Öffne Jimmy einmal" : "Nichts mehr geplant").font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
            }
        }
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: 6) {
            blockInfo(current ?? next, label: current != nil ? "Jetzt" : "Als Nächstes")
            Spacer(minLength: 0)
            if let t = todo {
                Text(t.text).font(.system(size: 12, weight: .medium)).foregroundStyle(Color.wFg2).lineLimit(2)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var medium: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 8) {
                blockInfo(current ?? next, label: current != nil ? "Jetzt" : "Als Nächstes")
                if current != nil, let n = next {
                    Text("Danach: \(n.title) \(n.start)").font(.system(size: 12)).foregroundStyle(Color.wFg2).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            VStack(alignment: .leading, spacing: 6) {
                Text("Todo").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.wIce)
                ForEach((entry.snap?.todos ?? []).prefix(3)) { t in
                    HStack(alignment: .top, spacing: 6) {
                        Circle().strokeBorder(Color.white.opacity(0.6), lineWidth: 1.2).frame(width: 12, height: 12).padding(.top, 2)
                        Text(t.text).font(.system(size: 13)).foregroundStyle(.white).lineLimit(2)
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            if let b = current {
                Text(b.title).font(.headline).lineLimit(1)
                Text(timerInterval: entry.date...max(entry.date, DayLogic.dateOf(day: b.date, minute: b.endMin)), countsDown: true)
                    .monospacedDigit()
            } else if let n = next {
                Text("Als Nächstes").font(.caption)
                Text("\(n.title) \(n.start)").font(.headline).lineLimit(1)
            } else {
                Text("Jimmy").font(.headline)
            }
            if let t = todo { Text(t.text).font(.caption).lineLimit(1) }
        }
    }

    private var inline: some View {
        if let b = current { return Text("\(b.title) bis \(b.end)") }
        if let n = next { return Text("\(n.start) \(n.title)") }
        return Text("Jimmy")
    }
}

struct JimmyWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "JimmyWidget", provider: JimmyProvider()) { entry in
            JimmyWidgetView(entry: entry)
                .containerBackground(for: .widget) {
                    ZStack {
                        Color(red: 0.03, green: 0.035, blue: 0.04)
                        RadialGradient(colors: [Color.wIce.opacity(0.16), .clear], center: .topLeading, startRadius: 0, endRadius: 220)
                    }
                }
        }
        .configurationDisplayName("Jimmy")
        .description("Laufender Block mit Restzeit und dein wichtigstes Todo.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}

@main
struct JimmyWidgetBundle: WidgetBundle {
    var body: some Widget { JimmyWidget() }
}

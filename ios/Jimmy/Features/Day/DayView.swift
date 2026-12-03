import SwiftUI

struct DayView: View {
    @Environment(AppModel.self) private var app
    @State private var selected: Block?
    @State private var showNew = false
    @State private var proposalSheet: Proposal?

    private var store: DayStore { app.day }
    private var isToday: Bool { store.date == TimeUtil.today() }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    PageHeader(title: "Tag", sub: TimeUtil.longDay(store.date)) {
                        SphereButton(symbol: "plus", size: 44, label: "Neuer Block") { showNew = true }
                    }
                    WeekStrip()
                    if let b = store.state.banner {
                        OfflineBanner(text: b) { Task { await store.load() } }
                    }
                    ForEach(proposalsForDay) { p in
                        ProposalCard(proposal: p, blocks: store.blocks) { Task { await store.load() } }
                    }
                    if store.plan == nil && store.state.loading {
                        ProgressView().tint(.ice).frame(maxWidth: .infinity).padding(.top, 60)
                    } else if store.blocks.isEmpty {
                        EmptyHint(text: "Noch nichts geplant.")
                    } else {
                        DayTimeline(blocks: store.blocks, date: store.date, isToday: isToday) { selected = $0 }
                            .padding(.top, 6)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 120)
            }
            .scrollIndicators(.hidden)
            .refreshable { await store.load() }
            .onChange(of: store.plan?.date) { _, _ in scrollToNow(proxy) }
            .onAppear { scrollToNow(proxy) }
        }
        .sheet(item: $selected) { b in
            BlockSheet(block: b)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
        .sheet(isPresented: $showNew) {
            NewBlockSheet(date: store.date)
                .presentationDetents([.large])
        }
        .sheet(item: $proposalSheet) { p in
            ScrollView {
                ProposalCard(proposal: p, blocks: store.blocks) { proposalSheet = nil }
                    .padding(16)
            }
            .presentationDetents([.medium, .large])
        }
        .onChange(of: app.focusProposal) { _, p in
            if let p { proposalSheet = p; app.focusProposal = nil }
        }
    }

    private var proposalsForDay: [Proposal] {
        var seen = Set<Int>()
        let all = (store.plan?.proposals ?? []) + store.openProposals.filter { ($0.date ?? store.date) == store.date }
        return all.filter { ($0.status ?? "offen") == "offen" && seen.insert($0.id).inserted }
    }

    private func scrollToNow(_ proxy: ScrollViewProxy) {
        Task {
            try? await Task.sleep(for: .milliseconds(120))
            withAnimation(Springs.soft) {
                proxy.scrollTo(isToday ? "now" : "h7", anchor: isToday ? UnitPoint(x: 0.5, y: 0.35) : .top)
            }
        }
    }
}

// MARK: - Wochenleiste

struct WeekStrip: View {
    @Environment(AppModel.self) private var app
    @Namespace private var ns
    @State private var tick = 0

    private var store: DayStore { app.day }

    var body: some View {
        let monday = store.weekStart
        HStack(spacing: 8) {
            SphereButton(symbol: "chevron.left", size: 38, label: "Vorige Woche") { Task { await store.shiftWeek(-1) } }
            HStack(spacing: 0) {
                ForEach(0..<7, id: \.self) { i in
                    let d = TimeUtil.addDays(monday, i)
                    let sel = d == store.date
                    let today = d == TimeUtil.today()
                    Button {
                        tick += 1
                        Task { await store.select(d) }
                    } label: {
                        VStack(spacing: 3) {
                            Text(TimeUtil.weekdayShort[i]).font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(sel ? Color.iceInk.opacity(0.8) : Color.fg3)
                            Text("\(TimeUtil.dayNumber(d))").font(.system(size: 17, weight: sel || today ? .bold : .medium))
                                .monospacedDigit()
                                .foregroundStyle(sel ? Color.iceInk : today ? Color.ice : Color.fg)
                            Circle().fill(dots(d) ? (sel ? Color.iceInk.opacity(0.6) : Color.fg3) : .clear).frame(width: 4, height: 4)
                        }
                        .frame(maxWidth: .infinity, minHeight: 56)
                        .background {
                            if sel {
                                Capsule().fill(LinearGradient(colors: [.iceHi, .ice], startPoint: .top, endPoint: .bottom))
                                    .shadow(color: .ice.opacity(0.4), radius: 8)
                                    .matchedGeometryEffect(id: "thumb", in: ns)
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(TimeUtil.longDay(d))
                }
            }
            .padding(4)
            .glassCard(nil, radius: 30, strength: 0)
            .animation(Springs.lens, value: store.date)
            SphereButton(symbol: "chevron.right", size: 38, label: "Nächste Woche") { Task { await store.shiftWeek(1) } }
        }
        .haptic(.selection, trigger: tick)
    }

    private func dots(_ d: String) -> Bool {
        guard let w = store.week?.days.first(where: { $0.date == d }) else { return false }
        return w.blocks.contains { $0.category != "schlafen" && $0.source != "vorlage" }
    }
}

// MARK: - Zeitachse

struct DayTimeline: View {
    var blocks: [Block]
    var date: String
    var isToday: Bool
    var onTap: (Block) -> Void

    @State private var morningOpen = false
    @State private var eveningOpen = false
    @State private var tick = 0

    private let labelW: CGFloat = 42

    private var folds: [TimeMap.Fold] { TimeMap.nightFolds(blocks, morningOpen: morningOpen, eveningOpen: eveningOpen) }
    private var map: TimeMap { TimeMap(folds: folds) }

    var body: some View {
        let m = map
        GeometryReader { g in
            let barW = g.size.width - labelW - 6
            ZStack(alignment: .topLeading) {
                grid(m, width: g.size.width)
                ForEach(layout(m)) { slot in
                    BlockBar(block: slot.block, isToday: isToday, height: slot.height)
                        .frame(width: barW * slot.width - 3, height: max(18, slot.height - 3))
                        .offset(x: labelW + 6 + barW * slot.x, y: slot.y + 1.5)
                        .onTapGesture { tick += 1; onTap(slot.block) }
                        .transition(.scale(scale: 0.9).combined(with: .opacity))
                }
                ForEach(Array(folds.enumerated()), id: \.offset) { i, f in
                    if f.open < 0.5 {
                        NightStrip(from: f.from, to: f.to) {
                            tick += 1
                            withAnimation(Springs.night) { if i == 0 && f.from == 0 { morningOpen = true } else { eveningOpen = true } }
                        }
                        .frame(width: g.size.width - labelW - 6, height: 30)
                        .offset(x: labelW + 6, y: m.y(f.from) + 2)
                    } else {
                        Button {
                            tick += 1
                            withAnimation(.interpolatingSpring(stiffness: 210, damping: 24)) {
                                if f.from == 0 { morningOpen = false } else { eveningOpen = false }
                            }
                        } label: {
                            Image(systemName: "chevron.up").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.fg3)
                                .frame(width: 28, height: 22)
                        }
                        .offset(x: 6, y: m.y(f.from) + 14)
                        .accessibilityLabel("Nacht zuklappen")
                    }
                }
                if isToday { NowLine(map: m, labelW: labelW).allowsHitTesting(false) }
                // Sprungmarken für ScrollViewReader (echte Layout-Position, kein offset)
                Color.clear.frame(width: 1, height: 1).padding(.top, m.y(420)).id("h7")
                if isToday {
                    Color.clear.frame(width: 1, height: 1).padding(.top, m.y(TimeUtil.minuteOfDay())).id("now")
                }
            }
        }
        .frame(height: m.total + 10)
        .haptic(.selection, trigger: tick)
    }

    @ViewBuilder private func grid(_ m: TimeMap, width: CGFloat) -> some View {
        ForEach(0..<49, id: \.self) { half in
            let minute = half * 30
            if !m.isFolded(minute) || minute == 0 {
                let full = half % 2 == 0
                HStack(spacing: 6) {
                    Text(full ? "\(half / 2)" : "")
                        .font(.system(size: 11, weight: .medium)).monospacedDigit()
                        .foregroundStyle(Color.fg.opacity(0.62))
                        .frame(width: labelW - 8, alignment: .trailing)
                    Rectangle().fill(Color.white.opacity(full ? 0.13 : 0.05)).frame(height: 0.5)
                }
                .frame(width: width, height: 12)
                .offset(y: m.y(minute) - 6)
            }
        }
    }

    struct Slot: Identifiable {
        var block: Block
        var x: CGFloat
        var width: CGFloat
        var y: CGFloat
        var height: CGFloat
        var id: Int { block.id }
    }

    /// Überlappende Blöcke nebeneinander; Schlafen in zugeklappter Nacht wird ausgeblendet.
    private func layout(_ m: TimeMap) -> [Slot] {
        let vis = blocks.filter { b in
            !(b.category == "schlafen" && folds.contains { $0.open < 0.5 && b.startMin >= $0.from && b.endMin <= $0.to })
        }.sorted { ($0.startMin, -$0.endMin) < ($1.startMin, -$1.endMin) }
        var result: [Slot] = []
        var cluster: [(Block, Int)] = []
        var colEnds: [Int] = []
        var clusterEnd = -1
        func flush() {
            let n = max(1, colEnds.count)
            for (b, c) in cluster {
                let y = m.y(b.startMin), h = m.y(b.endMin) - y
                result.append(Slot(block: b, x: CGFloat(c) / CGFloat(n), width: 1 / CGFloat(n), y: y, height: h))
            }
            cluster = []; colEnds = []
        }
        for b in vis {
            if b.startMin >= clusterEnd { flush() }
            if let c = colEnds.firstIndex(where: { $0 <= b.startMin }) { colEnds[c] = b.endMin; cluster.append((b, c)) }
            else { colEnds.append(b.endMin); cluster.append((b, colEnds.count - 1)) }
            clusterEnd = max(clusterEnd, b.endMin)
        }
        flush()
        return result
    }
}

struct NightStrip: View {
    var from: Int
    var to: Int
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: "moon").font(.system(size: 12, weight: .semibold))
                Text("\(TimeUtil.hhmm(from, pad: false)) – \(TimeUtil.hhmm(to, pad: false))  Schlafen")
                    .font(.system(size: 13, weight: .medium)).monospacedDigit()
                Spacer()
                Image(systemName: "chevron.down").font(.system(size: 11, weight: .bold))
            }
            .foregroundStyle(Color.fg.opacity(0.85))
            .padding(.horizontal, 12)
            .frame(maxHeight: .infinity)
            .glassCard(Cat.schlafen.color, radius: 15, strength: 0.3)
        }
        .buttonStyle(.press)
        .accessibilityLabel("Nacht \(TimeUtil.hhmm(from)) bis \(TimeUtil.hhmm(to)), aufklappen")
    }
}

/// Glasbarren: Höhe = Dauer, Kategorie-Ton. Laufender Block füllt sich eisblau.
struct BlockBar: View {
    var block: Block
    var isToday: Bool
    var height: CGFloat

    var body: some View {
        let cat = Cat(block.category)
        let radius: CGFloat = height < 40 ? 10 : 16
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            let sec = TimeUtil.secondOfDay(ctx.date)
            let nowMin = Int(sec / 60)
            let running = isToday && block.startMin <= nowMin && nowMin < block.endMin
            let past = isToday ? block.endMin <= nowMin : block.date < TimeUtil.today()
            let p = DayLogic.progress(block, second: sec)
            ZStack(alignment: .topLeading) {
                if running { RunningFill(progress: p, radius: radius) }
                content(cat: cat, running: running, nowMin: nowMin)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .opacity(past || block.isDone ? 0.66 : 1)
            .glassCard(cat.color, radius: radius, strength: 0.42)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(block.title), \(block.start) bis \(block.end)\(running ? ", läuft" : "")")
            .accessibilityAddTraits(.isButton)
        }
    }

    @ViewBuilder private func content(cat: Cat, running: Bool, nowMin: Int) -> some View {
        let time = "\(TimeUtil.hhmm(block.startMin, pad: false)) – \(TimeUtil.hhmm(block.endMin, pad: false))"
        if height < 40 {
            HStack(spacing: 8) {
                Text(block.title).font(.system(size: 14, weight: .semibold)).foregroundStyle(.white).lineLimit(1)
                Text(time).font(.system(size: 12)).monospacedDigit().foregroundStyle(.white.opacity(0.88)).lineLimit(1)
                Spacer(minLength: 0)
                if block.isDone { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.ice) }
            }
            .padding(.horizontal, 12)
            .frame(maxHeight: .infinity)
            .textShadow()
        } else {
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text(time).font(.system(size: 12, weight: .medium)).monospacedDigit().foregroundStyle(.white.opacity(0.88))
                    Spacer()
                    if running {
                        Text("noch \(max(0, block.endMin - nowMin)) Min.").font(.system(size: 12, weight: .semibold)).monospacedDigit().foregroundStyle(Color.iceHi)
                    } else if block.isDone {
                        Image(systemName: "checkmark").font(.system(size: 12, weight: .bold)).foregroundStyle(Color.ice)
                    }
                }
                Text(block.title).font(.system(size: 16, weight: .semibold)).foregroundStyle(.white).lineLimit(height > 70 ? 2 : 1)
                if let n = block.note, !n.isEmpty, height > 66 {
                    Text(n).font(.system(size: 13)).foregroundStyle(.white.opacity(0.7)).lineLimit(2)
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 9)
            .textShadow()
        }
    }
}

/// Eisblaue Füllung von oben mit Meniskus-Linie und Schimmer.
struct RunningFill: View {
    var progress: Double
    var radius: CGFloat

    var body: some View {
        GeometryReader { g in
            let h = g.size.height * progress
            TimelineView(.animation(minimumInterval: 1 / 30)) { ctx in
                let t = ctx.date.timeIntervalSinceReferenceDate
                let shimmer = (sin(t * 1.6) + 1) / 2
                ZStack(alignment: .top) {
                    LinearGradient(colors: [Color.iceD.opacity(0.10), Color.ice.opacity(0.26 + 0.06 * shimmer)],
                                   startPoint: .top, endPoint: .bottom)
                        .frame(height: max(0, h))
                    Capsule()
                        .fill(Color.iceHi.opacity(0.85))
                        .frame(height: 1.5)
                        .shadow(color: .ice, radius: 4)
                        .offset(y: max(0, h - 1))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
        .allowsHitTesting(false)
    }
}

/// Jetzt-Faden: leuchtender Eisfaden mit Perle und wandernder Lichtwelle.
struct NowLine: View {
    var map: TimeMap
    var labelW: CGFloat

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30)) { ctx in
            let sec = TimeUtil.secondOfDay(ctx.date)
            let y = map.y(sec / 60)
            let wave = (ctx.date.timeIntervalSinceReferenceDate * 0.35).truncatingRemainder(dividingBy: 1)
            GeometryReader { g in
                ZStack(alignment: .topLeading) {
                    Rectangle()
                        .fill(LinearGradient(stops: [
                            .init(color: Color.ice.opacity(0.9), location: 0),
                            .init(color: Color.ice.opacity(0.55), location: max(0, wave - 0.12)),
                            .init(color: Color.iceHi, location: wave),
                            .init(color: Color.ice.opacity(0.55), location: min(1, wave + 0.12)),
                            .init(color: Color.ice.opacity(0.2), location: 1),
                        ], startPoint: .leading, endPoint: .trailing))
                        .frame(width: g.size.width - labelW + 4, height: 1.6)
                        .shadow(color: .ice.opacity(0.8), radius: 4)
                        .offset(x: labelW - 4, y: y - 0.8)
                    Circle().fill(Color.iceHi)
                        .frame(width: 9, height: 9)
                        .shadow(color: .ice, radius: 6)
                        .offset(x: labelW - 8.5, y: y - 4.5)
                }
            }
        }
    }
}

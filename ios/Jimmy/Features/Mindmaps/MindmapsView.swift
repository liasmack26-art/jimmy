import SwiftUI

/// Was gerade als Mindmap offen ist.
enum MapSource: Identifiable, Hashable {
    case aboutMe
    case note(String, String)   // Pfad, Titel
    var id: String {
        switch self {
        case .aboutMe: "about-me"
        case .note(let p, _): p
        }
    }
}

struct MindmapsView: View {
    @Environment(AppModel.self) private var app
    @State private var open: MapSource?
    @State private var exam: Exam?

    private var store: MindStore { app.mind }
    private var visible: [MindmapInfo] {
        store.list.filter { app.mindFilter == nil || $0.group == app.mindFilter }
    }

    struct NoteSection { var title: String; var items: [MindmapInfo] }

    private var sections: [NoteSection] {
        var order: [String] = []
        var map: [String: [MindmapInfo]] = [:]
        for m in visible {
            let g = m.group ?? "Sonstiges"
            if map[g] == nil { order.append(g) }
            map[g, default: []].append(m)
        }
        return order.map { NoteSection(title: $0, items: map[$0] ?? []) }
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 14) {
                PageHeader(title: "Mindmaps", sub: "\(store.list.count) Notizen" + (app.mindFilter.map { " · \($0)" } ?? ""))
                if let b = store.state.banner { OfflineBanner(text: b) { Task { await store.load() } } }

                Button { open = .aboutMe } label: { AboutMeCard(root: store.aboutMe) }
                    .buttonStyle(.press)

                if !app.school.exams.isEmpty {
                    SectionHeader(title: "Klassenarbeiten", detail: "zum Drehen wischen")
                    ScrollView(.horizontal) {
                        LazyHStack(spacing: 12) {
                            ForEach(app.school.exams) { e in
                                Button { exam = e } label: { ExamMini(exam: e) }.buttonStyle(.press)
                            }
                        }
                        .scrollTargetLayout()
                        .padding(.vertical, 4)
                    }
                    .scrollTargetBehavior(.viewAligned)
                    .scrollIndicators(.hidden)
                    .scrollClipDisabled()
                }

                ForEach(sections, id: \.title) { sec in
                    SectionHeader(title: sec.title, detail: "\(sec.items.count)")
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                        ForEach(sec.items) { m in
                            Button { open = .note(m.path, m.title) } label: { NoteTile(info: m) }.buttonStyle(.press)
                        }
                    }
                }
                if store.list.isEmpty && !store.state.loading { EmptyHint(text: "Keine Notizen geladen.") }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 120)
        }
        .scrollIndicators(.hidden)
        .refreshable { await store.load() }
        .fullScreenCover(item: $open) { src in
            MindmapDetail(source: src)
                .environment(app)
                .environment(app.light)
        }
        .sheet(item: $exam) { e in
            ScrollView { ExamCard(exam: e).padding(16) }.presentationDetents([.large])
        }
        .onChange(of: app.focusMindmap) { _, p in
            guard let p else { return }
            open = p == "about-me" ? .aboutMe : .note(p, store.list.first { $0.path == p }?.title ?? p)
            app.focusMindmap = nil
        }
    }
}

struct AboutMeCard: View {
    var root: MindNode?
    var body: some View {
        HStack(spacing: 16) {
            ZStack {
                ForEach(0..<8, id: \.self) { i in
                    let a = Double(i) / 8 * 2 * .pi
                    Bead(color: groupColor(i), size: 12)
                        .offset(x: cos(a) * 34, y: sin(a) * 34)
                }
                Bead(color: .ice, size: 30)
            }
            .frame(width: 90, height: 90)
            VStack(alignment: .leading, spacing: 4) {
                Text("Alles über mich").font(.system(size: 22, weight: .bold)).foregroundStyle(Color.fg)
                Text(root.map { "\($0.kids.count) Äste, \($0.count - 1) Knoten" } ?? "Dein Second Brain als Mindmap")
                    .font(.jSmall).foregroundStyle(Color.fg2)
                Text("Live aus dem Second Brain").font(.jMini).foregroundStyle(Color.ice)
            }
            Spacer()
            Image(systemName: "chevron.right").foregroundStyle(Color.fg3)
        }
        .padding(18)
        .glassCard(.ice, radius: 28, strength: 0.1)
    }

    private func groupColor(_ i: Int) -> Color {
        if let r = root, i < r.kids.count, let c = Color(hexString: r.kids[i].color) { return c }
        return [Cat.schule, .projekte, .sport, .freizeit, .essen, .privat, .schlafen, .sonstiges][i % 8].color
    }
}

struct NoteTile: View {
    let info: MindmapInfo
    var body: some View {
        let c = Color(hexString: info.color) ?? .ice
        VStack(alignment: .leading, spacing: 8) {
            Bead(color: c, size: 22)
            Text(info.title).font(.system(size: 16, weight: .semibold)).foregroundStyle(Color.fg).lineLimit(2)
                .multilineTextAlignment(.leading)
            if let d = info.desc {
                Text(d).font(.system(size: 12)).foregroundStyle(Color.fg2).lineLimit(3).multilineTextAlignment(.leading)
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .frame(maxWidth: .infinity, minHeight: 130, alignment: .topLeading)
        .glassCard(c, radius: 22, strength: 0.18)
    }
}

struct ExamMini: View {
    let exam: Exam
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(exam.subject).font(.system(size: 18, weight: .bold)).foregroundStyle(Color.fg)
            Text(TimeUtil.dueLabel(exam.date) ?? exam.date).font(.jSmall).foregroundStyle(Color.fg2)
            Spacer()
            HStack {
                ReadinessRing(value: exam.readiness ?? 0, size: 50)
                Spacer()
                Countdown(days: exam.daysLeft ?? TimeUtil.daysBetween(TimeUtil.today(), exam.date))
            }
        }
        .padding(14)
        .frame(width: 168, height: 170, alignment: .topLeading)
        .glassCard(Cat.schule.color, radius: 26, strength: 0.2)
    }
}

/// Glasperle (gezeichnet, ohne Schatten/Blur, damit viele Perlen flüssig bleiben).
struct Bead: View {
    var color: Color
    var size: CGFloat
    var body: some View {
        ZStack {
            Circle().fill(color.opacity(0.22)).frame(width: size * 1.35, height: size * 1.35)
            Circle().fill(RadialGradient(colors: [color.opacity(0.6), color.opacity(0.2), Color.black.opacity(0.35)],
                                         center: UnitPoint(x: 0.4, y: 0.35), startRadius: 0, endRadius: size * 0.7))
                .frame(width: size, height: size)
            Circle().strokeBorder(LinearGradient(colors: [.white.opacity(0.75), .white.opacity(0.05), color.opacity(0.6)],
                                                 startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: max(0.8, size * 0.05))
                .frame(width: size, height: size)
            Ellipse().fill(Color.white.opacity(0.8))
                .frame(width: size * 0.22, height: size * 0.15)
                .offset(x: -size * 0.17, y: -size * 0.22)
        }
        .frame(width: size, height: size)
    }
}

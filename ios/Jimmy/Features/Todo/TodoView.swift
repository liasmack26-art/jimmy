import SwiftUI

enum TodoMode: String, CaseIterable, Identifiable {
    case kat = "Kategorie", prio = "Priorität", kal = "Kalender"
    var id: String { rawValue }
}

struct TodoView: View {
    @Environment(AppModel.self) private var app
    @AppStorage("todoMode") private var modeRaw = TodoMode.kat.rawValue
    @State private var showNew = false
    @State private var edit: Todo?
    @State private var leaving: Set<Int> = []
    @State private var calMonth = Date()
    @State private var calSel = TimeUtil.today()
    @State private var showRejected = false

    private var mode: TodoMode { TodoMode(rawValue: modeRaw) ?? .kat }
    private var store: TodoStore { app.todos }

    private var visible: [Todo] {
        store.open.filter { app.todoFilter == nil || Cat($0.category).rawValue == app.todoFilter }
            .sorted { a, b in
                if a.prio != b.prio { return a.prio < b.prio }
                return (a.due ?? "9999") < (b.due ?? "9999")
            }
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    PageHeader(title: "Todo", sub: subtitle) {
                        SphereButton(symbol: "plus", size: 44, label: "Neues Todo") { showNew = true }
                    }
                    if let f = app.todoFilter {
                        Button { withAnimation(Springs.soft) { app.todoFilter = nil } } label: {
                            HStack(spacing: 6) { CatDot(color: Cat(f).color); Text(Cat(f).name); Image(systemName: "xmark").font(.system(size: 11, weight: .bold)) }
                                .font(.system(size: 14, weight: .medium)).foregroundStyle(Color.fg)
                                .padding(.horizontal, 12).frame(height: 32)
                                .glassPill(Cat(f).color, strength: 0.25)
                        }
                        .buttonStyle(.press)
                    }
                    SegmentSwitch(options: TodoMode.allCases, selection: Binding(get: { mode }, set: { modeRaw = $0.rawValue })) { $0.rawValue }
                    if let b = store.state.banner { OfflineBanner(text: b) { Task { await store.load() } } }
                    if let n = nudgeTodo { NudgeCard(todo: n) }

                    Group {
                        switch mode {
                        case .kat: byCategory
                        case .prio: byPriority
                        case .kal: calendar
                        }
                    }
                    .animation(Springs.collapse, value: visible.map(\.id))

                    if !store.rejected.isEmpty { rejectedSection }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 120)
            }
            .scrollIndicators(.hidden)
            .refreshable { await store.load() }
            .onChange(of: app.focusTodo) { _, id in
                guard let id else { return }
                withAnimation(Springs.soft) { proxy.scrollTo("todo-\(id)", anchor: .center) }
                app.focusTodo = nil
            }
        }
        .sheet(isPresented: $showNew) { TodoEditor(todo: nil).presentationDetents([.large]) }
        .sheet(item: $edit) { t in TodoEditor(todo: t).presentationDetents([.large]) }
    }

    private var subtitle: String {
        let n = visible.count
        return "\(n) offen" + (app.todoFilter.map { " in \(Cat($0).name)" } ?? "")
    }

    /// Lange aufgeschobenes wichtiges Todo → Jimmy bietet Hilfe an.
    private var nudgeTodo: Todo? {
        visible.first { ($0.postponed ?? 0) >= store.reminderAfter && $0.prio <= 2 && !UserDefaults.standard.bool(forKey: "nudged-\($0.id)") }
    }

    // MARK: Ansichten

    @ViewBuilder private var byCategory: some View {
        let cats = Cat.todoCats + Cat.allCases.filter { !Cat.todoCats.contains($0) }
        let groups = cats.compactMap { c -> (Cat, [Todo])? in
            let items = visible.filter { Cat($0.category) == c }
            return items.isEmpty ? nil : (c, items)
        }
        if groups.isEmpty { EmptyHint(text: "Nichts offen.") }
        ForEach(groups, id: \.0) { g in
            TodoGroup(title: g.0.name, color: g.0.color, items: g.1, showCat: false, leaving: $leaving, onEdit: { edit = $0 })
        }
    }

    @ViewBuilder private var byPriority: some View {
        let defs: [(Int, String, Color)] = [(1, "Dringend", .warn), (2, "Wichtig", .amber), (3, "Später", Color(white: 0.6))]
        let groups = defs.compactMap { d -> (Int, String, Color, [Todo])? in
            let items = visible.filter { min(3, max(1, $0.prio)) == d.0 }
            return items.isEmpty ? nil : (d.0, d.1, d.2, items)
        }
        if groups.isEmpty { EmptyHint(text: "Nichts offen.") }
        ForEach(groups, id: \.0) { g in
            TodoGroup(title: g.1, color: g.2, items: g.3, showCat: true, leaving: $leaving, onEdit: { edit = $0 })
        }
    }

    @ViewBuilder private var calendar: some View {
        MonthGrid(month: $calMonth, selected: $calSel, todos: visible)
        let list = visible.filter { $0.due == calSel }
        SectionHeader(title: calSel == TimeUtil.today() ? "Heute" : TimeUtil.longDay(calSel), detail: "\(list.count)")
        if list.isEmpty {
            EmptyHint(text: "Nichts fällig.")
        } else {
            TodoGroup(title: nil, color: .ice, items: list, showCat: true, leaving: $leaving, onEdit: { edit = $0 })
        }
        let noDate = visible.filter { $0.due == nil }
        if !noDate.isEmpty {
            SectionHeader(title: "Ohne Datum", detail: "\(noDate.count)")
            TodoGroup(title: nil, color: .ice, items: noDate, showCat: true, leaving: $leaving, onEdit: { edit = $0 })
        }
    }

    private var rejectedSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { withAnimation(Springs.soft) { showRejected.toggle() } } label: {
                HStack {
                    Text("Von Jimmy abgelehnt").font(.jSmall.weight(.semibold))
                    Text("\(store.rejected.count)").font(.jSmall)
                    Image(systemName: "chevron.down").rotationEffect(.degrees(showRejected ? 180 : 0)).font(.system(size: 11, weight: .bold))
                    Spacer()
                }
                .foregroundStyle(Color.fg3)
            }
            .buttonStyle(.plain)
            .padding(.top, 18)
            if showRejected {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(store.rejected.prefix(20)) { t in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(t.text).font(.system(size: 15)).foregroundStyle(Color.fg2)
                            if let r = t.rejectReason { Text(r).font(.jMini).foregroundStyle(Color.fg3) }
                        }
                    }
                }
                .padding(14)
                .glassCard(nil, radius: 20, strength: 0)
                .transition(.opacity)
            }
        }
    }
}

// MARK: - Gruppe + Zeile

struct TodoGroup: View {
    var title: String?
    var color: Color
    var items: [Todo]
    var showCat: Bool
    @Binding var leaving: Set<Int>
    var onEdit: (Todo) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let title {
                HStack(spacing: 8) {
                    CatDot(color: color)
                    Text(title).font(.jHead).foregroundStyle(Color.fg)
                    Text("\(items.count)").font(.jSmall).foregroundStyle(Color.fg3).contentTransition(.numericText())
                    Spacer()
                }
                .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 4)
                .textShadow()
            }
            ForEach(items) { t in
                TodoRow(todo: t, showCat: showCat, leaving: $leaving, onEdit: onEdit)
                    .id("todo-\(t.id)")
                    .transition(.asymmetric(insertion: .opacity, removal: .scale(scale: 1, anchor: .top).combined(with: .opacity)))
            }
        }
        .padding(.bottom, 6)
        .glassCard(color, radius: 24, strength: 0.16)
        .transition(.scale(scale: 0.9, anchor: .top).combined(with: .opacity))
    }
}

struct TodoRow: View {
    @Environment(AppModel.self) private var app
    let todo: Todo
    var showCat: Bool
    @Binding var leaving: Set<Int>
    var onEdit: (Todo) -> Void

    @State private var checked = false
    @State private var strike: CGFloat = 0
    @State private var flyX: CGFloat = 0
    @State private var tick = 0

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Button { check() } label: { CheckCircle(on: checked) }
                .buttonStyle(.plain)
                .accessibilityLabel("Abhaken")
            VStack(alignment: .leading, spacing: 3) {
                Text(todo.text)
                    .font(.jBody)
                    .foregroundStyle(checked ? Color.fg3 : Color.fg)
                    .overlay(alignment: .leading) {
                        GeometryReader { g in
                            Capsule().fill(Color.iceHi)
                                .frame(width: g.size.width * strike, height: 1.6)
                                .shadow(color: .ice, radius: 3)
                                .offset(y: min(11, g.size.height / 2))
                        }
                    }
                if let days = staleDays, days >= 7 {
                    Label("seit \(days) Tagen offen", systemImage: "clock").font(.jMini).foregroundStyle(Color.amber)
                }
                if showCat {
                    HStack(spacing: 5) { CatDot(color: Cat(todo.category).color, size: 6); Text(Cat(todo.category).name) }
                        .font(.jMini).foregroundStyle(Color.fg3)
                }
            }
            Spacer(minLength: 4)
            if let d = TimeUtil.dueLabel(todo.due) {
                Text(d).font(.system(size: 12, weight: .semibold)).monospacedDigit()
                    .foregroundStyle(dueColor)
                    .padding(.horizontal, 9).frame(height: 24)
                    .innerGlass(radius: 12)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .frame(minHeight: 50)
        .contentShape(Rectangle())
        .offset(x: flyX)
        .rotationEffect(.degrees(Double(flyX) / 400 * 6), anchor: .leading)
        .onTapGesture { onEdit(todo) }
        .contextMenu {
            Button { Task { await postpone(nil) } } label: { Label("Auf morgen", systemImage: "arrow.right.circle") }
            Button { Task { await postpone(TimeUtil.addDays(TimeUtil.today(), 7)) } } label: { Label("Nächste Woche", systemImage: "calendar") }
            Button { onEdit(todo) } label: { Label("Bearbeiten", systemImage: "pencil") }
            Button(role: .destructive) { Task { try? await app.todos.delete(todo) } } label: { Label("Löschen", systemImage: "trash") }
        }
        .haptic(.impact(weight: .light), trigger: tick)
        .accessibilityElement(children: .combine)
        .accessibilityAction(named: "Abhaken") { check() }
    }

    private var staleDays: Int? {
        guard let c = TimeUtil.parseISO(todo.created) else { return nil }
        return Int(Date().timeIntervalSince(c) / 86400)
    }

    private var dueColor: Color {
        guard let due = todo.due else { return Color.fg2 }
        let n = TimeUtil.daysBetween(TimeUtil.today(), due)
        return n <= 1 ? .warn : n <= 3 ? .amber : Color.fg2
    }

    private func postpone(_ due: String?) async {
        do { try await app.todos.postpone(todo, to: due); app.showToast("Verschoben") }
        catch { app.showToast(APIError.friendly(error)) }
    }

    /// Haken füllt eisblau → Linie streicht durch → Zeile federt nach rechts raus → Rest rutscht nach.
    private func check() {
        guard !checked else { return }
        tick += 1
        withAnimation(Springs.press) { checked = true }
        withAnimation(.easeOut(duration: 0.32)) { strike = 1 }
        Task {
            let store = app.todos
            let t = todo
            let doneTask = Task { () -> Bool in
                do { try await store.done(t); return true } catch { return false }
            }
            try? await Task.sleep(for: .milliseconds(420))
            if !Springs.reduce {
                withAnimation(Springs.fly) { flyX = 480 }
                try? await Task.sleep(for: .milliseconds(260))
            }
            if await doneTask.value {
                app.todos.remove(todo.id)
                app.showToast("Erledigt: " + (todo.text.split(separator: ":").first.map(String.init) ?? todo.text))
            } else {
                withAnimation(Springs.soft) { checked = false; strike = 0; flyX = 0 }
                app.showToast("Konnte nicht abhaken. Offline?")
            }
        }
    }
}

struct CheckCircle: View {
    var on: Bool
    var body: some View {
        ZStack {
            Circle().strokeBorder(Color.fg.opacity(0.5), lineWidth: 1.5)
            Circle().fill(LinearGradient(colors: [.iceHi, .ice], startPoint: .top, endPoint: .bottom))
                .scaleEffect(on ? 1 : 0.2).opacity(on ? 1 : 0)
                .shadow(color: .ice.opacity(0.7), radius: on ? 6 : 0)
            Image(systemName: "checkmark").font(.system(size: 12, weight: .bold)).foregroundStyle(Color.iceInk)
                .scaleEffect(on ? 1 : 0.4).opacity(on ? 1 : 0)
        }
        .frame(width: 26, height: 26)
        .padding(.top, 1)
    }
}

// MARK: - Umschalter mit Glas-Daumen

struct SegmentSwitch<T: Hashable>: View {
    var options: [T]
    @Binding var selection: T
    var label: (T) -> String
    @Namespace private var ns
    @State private var tick = 0

    var body: some View {
        HStack(spacing: 0) {
            ForEach(options, id: \.self) { o in
                let on = o == selection
                Button {
                    tick += 1
                    withAnimation(Springs.lens) { selection = o }
                } label: {
                    Text(label(o))
                        .font(.system(size: 14, weight: on ? .semibold : .medium))
                        .foregroundStyle(on ? Color.iceInk : Color.fg2)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background {
                            if on {
                                Capsule().fill(LinearGradient(colors: [.iceHi, .ice], startPoint: .top, endPoint: .bottom))
                                    .shadow(color: .ice.opacity(0.35), radius: 6)
                                    .matchedGeometryEffect(id: "seg", in: ns)
                            }
                        }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(4)
        .glassPill(nil, strength: 0)
        .haptic(.selection, trigger: tick)
    }
}

// MARK: - Kalender

struct MonthGrid: View {
    @Binding var month: Date
    @Binding var selected: String
    var todos: [Todo]

    var body: some View {
        let cal = TimeUtil.cal
        let first = cal.date(from: cal.dateComponents([.year, .month], from: month)) ?? month
        let firstStr = TimeUtil.dayString(first)
        let offset = TimeUtil.weekdayIndex(firstStr)
        let days = cal.range(of: .day, in: .month, for: first)?.count ?? 30
        let cells = Int(ceil(Double(offset + days) / 7)) * 7
        let comps = cal.dateComponents([.year, .month], from: first)
        let byDay = Dictionary(grouping: todos.filter { $0.due != nil }, by: { $0.due! })

        VStack(spacing: 10) {
            HStack {
                Button { shift(-1) } label: { Image(systemName: "chevron.left").frame(width: 36, height: 36).innerGlass(radius: 18) }
                    .buttonStyle(.plain).accessibilityLabel("Voriger Monat")
                Spacer()
                Text("\(TimeUtil.monthNames[(comps.month ?? 1) - 1]) \(String(comps.year ?? 2026))").font(.jHead)
                Spacer()
                Button { shift(1) } label: { Image(systemName: "chevron.right").frame(width: 36, height: 36).innerGlass(radius: 18) }
                    .buttonStyle(.plain).accessibilityLabel("Nächster Monat")
            }
            .foregroundStyle(Color.fg)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: 7), spacing: 4) {
                ForEach(TimeUtil.weekdayShort, id: \.self) { Text($0).font(.jMini).foregroundStyle(Color.fg3) }
                ForEach(0..<cells, id: \.self) { i in
                    let d = TimeUtil.addDays(firstStr, i - offset)
                    let inMonth = i >= offset && i < offset + days
                    let items = byDay[d] ?? []
                    let sel = d == selected
                    Button { withAnimation(Springs.lens) { selected = d } } label: {
                        VStack(spacing: 3) {
                            Text("\(TimeUtil.dayNumber(d))").font(.system(size: 15, weight: sel ? .bold : .medium)).monospacedDigit()
                                .foregroundStyle(sel ? Color.iceInk : d == TimeUtil.today() ? Color.ice : inMonth ? Color.fg : Color.fg3.opacity(0.6))
                            HStack(spacing: 2) {
                                ForEach(items.prefix(3)) { t in Circle().fill(sel ? Color.iceInk : Cat(t.category).color).frame(width: 4, height: 4) }
                            }
                            .frame(height: 4)
                        }
                        .frame(maxWidth: .infinity, minHeight: 42)
                        .background(Circle().fill(sel ? Color.ice : .clear).frame(width: 40, height: 40))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(14)
        .glassCard(nil, radius: 24, strength: 0)
    }

    private func shift(_ n: Int) {
        withAnimation(Springs.soft) { month = TimeUtil.cal.date(byAdding: .month, value: n, to: month) ?? month }
    }
}

// MARK: - Jimmy-Nudge

struct NudgeCard: View {
    @Environment(AppModel.self) private var app
    let todo: Todo
    @State private var commenting = false
    @State private var text = ""
    @State private var gone = false

    var body: some View {
        if !gone {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Snail(pixel: 2)
                    Text("Jimmy").font(.jHead).foregroundStyle(Color.fg)
                    Circle().fill(Color.amber).frame(width: 7, height: 7)
                }
                Text("„\(todo.text)“ wartet schon lange (\(todo.postponed ?? 0)× verschoben). Soll ich dir dabei helfen?")
                    .font(.jBody).foregroundStyle(Color.fg)
                HStack(spacing: 8) {
                    Button("Ja") { help("Hilf mir bei meinem Todo „\(todo.text)“. Mach mir einen ersten Entwurf oder einen Plan in kleinen Schritten.") }
                        .buttonStyle(.ice)
                    Button("Nein") { close() }.buttonStyle(.inner)
                    Button("Kommentar") { withAnimation(Springs.soft) { commenting.toggle() } }.buttonStyle(.inner)
                }
                if commenting {
                    HStack {
                        TextField("Was soll Jimmy wissen?", text: $text)
                            .textFieldStyle(.plain).padding(.horizontal, 14).frame(height: 44).innerGlass(radius: 22)
                        Button { help("Zu meinem Todo „\(todo.text)“: \(text)") } label: { Image(systemName: "arrow.up") }
                            .buttonStyle(.ice).disabled(text.isEmpty).accessibilityLabel("Senden")
                    }
                }
            }
            .padding(16)
            .glassCard(.amber, radius: 24, strength: 0.14)
            .transition(.scale(scale: 0.95, anchor: .top).combined(with: .opacity))
        }
    }

    private func close() {
        UserDefaults.standard.set(true, forKey: "nudged-\(todo.id)")
        withAnimation(Springs.soft) { gone = true }
    }

    private func help(_ msg: String) {
        close()
        app.showChat = true
        Task { await app.chat.send(msg) }
    }
}

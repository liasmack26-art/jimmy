import SwiftUI

/// Leiste: klare Glaspille mit 5 Tabs (nur Icons), große gleitende Linse mit der Pixel-Schnecke,
/// Plus als eigene Glaskugel. Todo/Mindmaps gedrückt halten → Kategorie-Menü (Finger kann draufgleiten).
struct DockBar: View {
    @Environment(AppModel.self) private var app
    @Binding var menuOpen: Bool

    // Maße aus DESIGN.md v5
    private let tabW: CGFloat = 56
    private let pillW: CGFloat = 292
    private let pillH: CGFloat = 64
    private let lensW: CGFloat = 70
    private let lensH: CGFloat = 72
    private let plusD: CGFloat = 62
    private let rowH: CGFloat = 46
    private let menuW: CGFloat = 210

    @State private var dragX: CGFloat?
    @State private var stretch: CGFloat = 1
    @State private var menuTab: Tab?
    @State private var hover: Int?
    @State private var pressing = false
    @State private var moved = false
    @State private var holdTask: Task<Void, Never>?
    @State private var tick = 0
    @State private var heavyTick = 0
    @State private var tilt: Double = 0
    @State private var crawl = false
    @State private var appeared = false
    @State private var snailIn: CGFloat = -260

    @State private var plusDown = false
    @State private var plusFired = false
    @State private var plusCharge: CGFloat = 0
    @State private var plusTask: Task<Void, Never>?

    private var inset: CGFloat { (pillW - tabW * CGFloat(Tab.allCases.count)) / 2 }
    private func centerX(_ t: Tab) -> CGFloat { inset + tabW * (CGFloat(t.rawValue) + 0.5) }
    private func tabAt(_ x: CGFloat) -> Tab {
        let i = Int(((x - inset) / tabW).rounded(.down))
        return Tab(rawValue: max(0, min(Tab.allCases.count - 1, i))) ?? .tag
    }
    private var lensCenter: CGFloat {
        let c = dragX ?? centerX(app.tab)
        return max(inset + tabW / 2 - 4, min(pillW - inset - tabW / 2 + 4, c))
    }

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            pill
            plus
        }
        .offset(y: appeared ? 0 : 140)
        .onAppear {
            guard !appeared else { return }
            if Springs.reduce { appeared = true; snailIn = 0; return }
            crawl = true
            withAnimation(.interpolatingSpring(stiffness: 230, damping: 22).delay(0.05)) { appeared = true }
            withAnimation(.interpolatingSpring(stiffness: 150, damping: 24).delay(0.12)) { snailIn = 0 }
            Task { try? await Task.sleep(for: .milliseconds(850)); crawl = false }
        }
        .haptic(.selection, trigger: tick)
        .haptic(.impact(weight: .medium), trigger: heavyTick)
        .onChange(of: menuOpen) { _, open in if !open { menuTab = nil; hover = nil } }
    }

    // MARK: Pille + Linse

    private var pill: some View {
        GlassEffectContainer(spacing: 0) {
            ZStack(alignment: .topLeading) {
                Color.clear
                    .frame(width: pillW, height: pillH)
                    .glassEffect(GlassKit.chrome(interactive: false), in: Capsule())
                Color.clear
                    .frame(width: lensW * stretch, height: lensH / sqrt(stretch))
                    .glassEffect(GlassKit.chrome(Color.ice.opacity(0.08), interactive: false),
                                 in: RoundedRectangle(cornerRadius: 34, style: .continuous))
                    .offset(x: lensCenter - lensW * stretch / 2, y: (pillH - lensH / sqrt(stretch)) / 2)
            }
            .frame(width: pillW, height: pillH, alignment: .topLeading)
        }
        .overlay(alignment: .topLeading) { icons }
        .overlay(alignment: .topLeading) {
            Snail(pixel: 2, crawling: crawl)
                .rotationEffect(.degrees(tilt))
                .offset(x: lensCenter - 12 + snailIn, y: (pillH - lensH) / 2 - 15)
                .allowsHitTesting(false)
        }
        .overlay(alignment: .topLeading) { menu }
        .contentShape(Capsule())
        .gesture(pillGesture)
        .accessibilityElement(children: .contain)
    }

    private var icons: some View {
        HStack(spacing: 0) {
            ForEach(Tab.allCases) { t in
                let d = abs(centerX(t) - lensCenter)
                let mag = 1 + 0.22 * max(0, 1 - d / 46)
                let active = t == app.tab && dragX == nil
                TabIcon(tab: t, active: active || (dragX != nil && tabAt(lensCenter) == t))
                    .scaleEffect(mag * (pressing && t == tabAt(lensCenter) ? 0.92 : 1))
                    .frame(width: tabW, height: pillH)
                    .overlay(alignment: .topTrailing) {
                        if (t == .todo && app.todoFilter != nil) || (t == .mindmaps && app.mindFilter != nil) {
                            Circle().fill(Color.ice).frame(width: 6, height: 6).offset(x: -12, y: 14)
                        }
                    }
                    .accessibilityElement()
                    .accessibilityLabel(t.label + (t.hasMenu ? ", gedrückt halten für Kategorien" : ""))
                    .accessibilityAddTraits(t == app.tab ? [.isButton, .isSelected] : .isButton)
                    .accessibilityAction { select(t) }
                    .accessibilityIdentifier("dock.\(t.label)")
            }
        }
        .padding(.leading, inset)
        .allowsHitTesting(false)
    }

    private func select(_ t: Tab) {
        let dir: Double = t.rawValue > app.tab.rawValue ? 1 : -1
        if t != app.tab {
            tick += 1
            crawl = true
            withAnimation(Springs.lens) { tilt = 9 * dir }
            withAnimation(.interpolatingSpring(stiffness: 420, damping: 18)) { stretch = 1.3 }
            Task {
                try? await Task.sleep(for: .milliseconds(140))
                withAnimation(Springs.lens) { stretch = 1; tilt = 0 }
                try? await Task.sleep(for: .milliseconds(380))
                crawl = false
            }
        }
        withAnimation(Springs.lens) { dragX = nil }
        app.select(t)
    }

    private var pillGesture: some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { v in
                if !pressing {
                    pressing = true
                    moved = false
                    let t = tabAt(v.startLocation.x)
                    if menuTab != nil {
                        // Menü offen und neu angetippt: schließen
                        closeMenu()
                    } else if t.hasMenu {
                        holdTask?.cancel()
                        holdTask = Task {
                            try? await Task.sleep(for: .milliseconds(480))
                            if !Task.isCancelled && pressing && !moved { openMenu(t) }
                        }
                    }
                }
                if let m = menuTab {
                    let h = menuIndex(v.location, m)
                    if h != hover { hover = h; if h != nil { tick += 1 } }
                    return
                }
                if abs(v.translation.width) > 8 || moved {
                    if !moved { moved = true; holdTask?.cancel() }
                    let before = tabAt(lensCenter)
                    withAnimation(.interpolatingSpring(stiffness: 420, damping: 30)) {
                        dragX = v.location.x
                        stretch = 1 + min(0.2, abs(v.velocity.width) / 3000)
                    }
                    if tabAt(lensCenter) != before { tick += 1 }
                }
            }
            .onEnded { v in
                pressing = false
                holdTask?.cancel()
                if let m = menuTab {
                    if let h = hover { applyMenu(m, h) }
                    return
                }
                withAnimation(Springs.lens) { stretch = 1 }
                select(tabAt(moved ? lensCenter : v.location.x))
            }
    }

    // MARK: Kategorie-Menü

    private func entries(_ t: Tab) -> [(String, String?, Color)] {
        switch t {
        case .todo:
            let all: [(String, String?, Color)] = [("Alle", nil, Color.ice)]
            return all + Cat.todoCats.map { c -> (String, String?, Color) in (c.name, c.rawValue, c.color) }
        case .mindmaps:
            let all: [(String, String?, Color)] = [("Alle", nil, Color.ice)]
            return all + app.mind.groups.prefix(8).map { g -> (String, String?, Color) in
                let c = app.mind.list.first { $0.group == g }.flatMap { Color(hexString: $0.color) } ?? .ice
                return (g, g, c)
            }
        default: return []
        }
    }

    private func menuOrigin(_ t: Tab) -> CGPoint {
        let n = CGFloat(entries(t).count)
        let h = n * rowH + 16
        let x = max(0, min(pillW + 12 + plusD - menuW, centerX(t) - menuW / 2))
        return CGPoint(x: x, y: -14 - h)
    }

    private func menuIndex(_ p: CGPoint, _ t: Tab) -> Int? {
        let o = menuOrigin(t)
        guard p.x >= o.x - 20, p.x <= o.x + menuW + 20 else { return nil }
        let i = Int(((p.y - o.y - 8) / rowH).rounded(.down))
        return i >= 0 && i < entries(t).count ? i : nil
    }

    private func openMenu(_ t: Tab) {
        heavyTick += 1
        hover = nil
        withAnimation(Springs.soft) { menuTab = t; menuOpen = true }
    }

    private func closeMenu() {
        withAnimation(Springs.soft) { menuTab = nil; menuOpen = false }
    }

    private func applyMenu(_ t: Tab, _ i: Int) {
        let e = entries(t)
        guard i < e.count else { return }
        tick += 1
        if t == .todo { app.todoFilter = e[i].1 } else { app.mindFilter = e[i].1 }
        closeMenu()
        select(t)
    }

    @ViewBuilder private var menu: some View {
        if let t = menuTab {
            let e = entries(t)
            let o = menuOrigin(t)
            let current = t == .todo ? app.todoFilter : app.mindFilter
            VStack(spacing: 0) {
                ForEach(Array(e.enumerated()), id: \.offset) { i, item in
                    Button { applyMenu(t, i) } label: {
                        HStack(spacing: 12) {
                            CatDot(color: item.2, size: 9)
                            Text(item.0).font(.system(size: 16, weight: .medium)).foregroundStyle(Color.fg)
                            Spacer()
                            if current == item.1 { Image(systemName: "checkmark").font(.system(size: 14, weight: .bold)).foregroundStyle(Color.ice) }
                        }
                        .padding(.horizontal, 14)
                        .frame(height: rowH)
                        .background(RoundedRectangle(cornerRadius: 14).fill(Color.white.opacity(hover == i ? 0.12 : 0)))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(8)
            .frame(width: menuW)
            .glassEffect(GlassKit.content(nil), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
            .offset(x: o.x, y: o.y)
            .transition(.scale(scale: 0.6, anchor: .bottom).combined(with: .opacity))
        }
    }

    // MARK: Plus

    private var plus: some View {
        ZStack {
            Circle()
                .trim(from: 0, to: plusCharge)
                .stroke(Color.ice, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .frame(width: plusD - 4, height: plusD - 4)
                .shadow(color: .ice.opacity(0.7), radius: 5)
            Image(systemName: "plus")
                .font(.system(size: 24, weight: .light))
                .foregroundStyle(Color.fg)
                .scaleEffect(plusDown ? 0.88 : 1)
        }
        .frame(width: plusD, height: plusD)
        .glassEffect(GlassKit.chrome(), in: Circle())
        .contentShape(Circle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in
                    guard !plusDown else { return }
                    withAnimation(Springs.press) { plusDown = true }
                    plusFired = false
                    withAnimation(.linear(duration: 1.0)) { plusCharge = 1 }
                    plusTask?.cancel()
                    plusTask = Task {
                        try? await Task.sleep(for: .milliseconds(1000))
                        guard !Task.isCancelled, plusDown else { return }
                        plusFired = true
                        heavyTick += 1
                        app.showVoice = true
                    }
                }
                .onEnded { _ in
                    plusTask?.cancel()
                    withAnimation(Springs.release) { plusDown = false }
                    withAnimation(Springs.soft) { plusCharge = 0 }
                    if !plusFired { tick += 1; app.showChat = true }
                }
        )
        .accessibilityLabel("Jimmy-Chat, 1 Sekunde halten zum Sprechen")
        .accessibilityIdentifier("dock.plus")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { app.showChat = true }
        .accessibilityAction(named: "Sprechen") { app.showVoice = true }
    }
}

struct TabIcon: View {
    var tab: Tab
    var active: Bool

    var body: some View {
        Group {
            switch tab {
            case .tag: Image(systemName: "calendar").font(.system(size: 25, weight: active ? .semibold : .light))
            case .schule: Image(systemName: active ? "book.fill" : "book").font(.system(size: 24, weight: active ? .semibold : .light))
            case .todo: Image(systemName: active ? "checklist.checked" : "checklist").font(.system(size: 24, weight: active ? .semibold : .light))
            case .mindmaps: MindIcon(active: active).scaleEffect(1.15)
            case .claude: ClaudeIcon(active: active).scaleEffect(1.2)
            }
        }
        .foregroundStyle(active ? Color.ice : Color.fg.opacity(0.86))
        .background { if active { Circle().fill(Color.ice.opacity(0.16)).frame(width: 40, height: 40) } }
        .animation(Springs.lens, value: active)
    }
}

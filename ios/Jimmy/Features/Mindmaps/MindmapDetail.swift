import SwiftUI

/// Echte radiale Mindmap: Mitte, Äste rundherum, Glasperlen + Lichtfäden, zoom- und verschiebbar.
struct MindmapDetail: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let source: MapSource

    @State private var stack: [MapSource] = []
    @State private var root: MindNode?
    @State private var expanded: Set<String> = ["root"]
    @State private var layout = RadialLayout()
    @State private var scale: CGFloat = 1
    @State private var baseScale: CGFloat = 1
    @State private var offset: CGSize = .zero
    @State private var baseOffset: CGSize = .zero
    @State private var error: String?
    @State private var loading = false
    @State private var discuss: MindNode?
    @State private var renameNode: MindNode?
    @State private var addNode: MindNode?
    @State private var deleteNode: MindNode?
    @State private var input = ""
    @State private var tick = 0

    private var current: MapSource { stack.last ?? source }
    private var notePath: String? { if case .note(let p, _) = current { return p }; return nil }

    var body: some View {
        ZStack(alignment: .topLeading) {
            RockBackground()
            GeometryReader { g in
                let center = CGPoint(x: g.size.width / 2, y: g.size.height / 2)
                if let root {
                    map(layout, root: root, center: center)
                        .frame(width: g.size.width, height: g.size.height)
                        .scaleEffect(scale)
                        .offset(offset)
                        .contentShape(Rectangle())
                        .simultaneousGesture(MagnifyGesture()
                            .onChanged { v in scale = max(0.2, min(3, baseScale * v.magnification)) }
                            .onEnded { _ in baseScale = scale })
                        .simultaneousGesture(DragGesture()
                            .onChanged { v in offset = CGSize(width: baseOffset.width + v.translation.width, height: baseOffset.height + v.translation.height) }
                            .onEnded { _ in baseOffset = offset })
                        .onTapGesture(count: 2) { fit(layout, g.size) }
                        .onChange(of: root.id) { _, _ in fit(layout, g.size, animated: false) }
                        .onChange(of: g.size) { _, s in fit(layout, s, animated: false) }
                        .onAppear { fit(layout, g.size, animated: false) }
                } else if loading {
                    ProgressView().tint(.ice).position(center)
                } else if let error {
                    VStack(spacing: 12) {
                        Text(error).font(.jBody).foregroundStyle(Color.fg2).multilineTextAlignment(.center)
                        Button("Nochmal") { Task { await load() } }.buttonStyle(.inner)
                    }
                    .padding(30).position(center)
                }
            }
            .ignoresSafeArea()

            HStack {
                SphereButton(symbol: "chevron.left", size: 46, label: "Zurück") {
                    if stack.count > 1 { stack.removeLast(); Task { await load() } } else { dismiss() }
                }
                Spacer()
                if root != nil {
                    Text(title).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.fg2)
                        .padding(.horizontal, 14).frame(height: 34).glassPill(nil, strength: 0)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
        }
        .preferredColorScheme(.dark)
        .haptic(.selection, trigger: tick)
        .task {
            stack = [source]
            await load()
        }
        .sheet(item: $discuss) { n in
            DiscussSheet(node: n, mapTitle: title, path: notePath, trail: trail(n)) { Task { await load() } }
                .presentationDetents([.medium, .large])
        }
        .alert("Umbenennen", isPresented: Binding(get: { renameNode != nil }, set: { if !$0 { renameNode = nil } })) {
            TextField("Text", text: $input)
            Button("Sichern") { if let n = renameNode { Task { await edit { try await app.mind.rename($0, id: n.id, text: input) } } } }
            Button("Abbrechen", role: .cancel) {}
        }
        .alert("Neuer Unterast", isPresented: Binding(get: { addNode != nil }, set: { if !$0 { addNode = nil } })) {
            TextField("Text", text: $input)
            Button("Hinzufügen") {
                if let n = addNode {
                    expanded.insert(n.id)
                    relayout()
                    Task { await edit { try await app.mind.addChild($0, parent: n.id, text: input) } }
                }
            }
            Button("Abbrechen", role: .cancel) {}
        }
        .confirmationDialog("Ast löschen (mit Unterästen)?", isPresented: Binding(get: { deleteNode != nil }, set: { if !$0 { deleteNode = nil } }), titleVisibility: .visible) {
            Button("Löschen", role: .destructive) { if let n = deleteNode { Task { await edit { try await app.mind.remove($0, id: n.id) } } } }
        }
    }

    private var title: String {
        switch current {
        case .aboutMe: "Alles über mich"
        case .note(_, let t): t
        }
    }

    // MARK: Karte

    @ViewBuilder private func map(_ layout: RadialLayout, root: MindNode, center: CGPoint) -> some View {
        let byId = Dictionary(layout.items.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        ZStack {
            ForEach(layout.items.filter { $0.parent != nil }, id: \.id) { it in
                if let p = byId[it.parent!] {
                    let c = color(it.id, root: root)
                    LightThread(from: CGPoint(x: center.x + p.x, y: center.y + p.y), to: CGPoint(x: center.x + it.x, y: center.y + it.y))
                        .stroke(c.opacity(0.22), style: StrokeStyle(lineWidth: 6, lineCap: .round))
                        .blur(radius: 3)
                        .overlay(
                            LightThread(from: CGPoint(x: center.x + p.x, y: center.y + p.y), to: CGPoint(x: center.x + it.x, y: center.y + it.y))
                                .stroke(c.opacity(0.85), style: StrokeStyle(lineWidth: 1.4, lineCap: .round))
                        )
                        .transition(.opacity)
                }
            }
            ForEach(layout.items, id: \.id) { it in
                if let node = root.find(it.id) {
                    let parent = it.parent.flatMap { byId[$0] }
                    NodeBead(node: node, item: it, color: color(it.id, root: root))
                        .position(x: center.x + it.x, y: center.y + it.y + (it.depth == 0 ? 0 : (it.labelHeight + 4) / 2))
                        .transition(.modifier(active: FlowOut(dx: (parent?.x ?? 0) - it.x, dy: (parent?.y ?? 0) - it.y, s: 0.2),
                                              identity: FlowOut(dx: 0, dy: 0, s: 1)))
                        .onTapGesture { tap(node) }
                        .contextMenu { menu(node) }
                }
            }
        }
        .animation(Springs.mind, value: expanded)
    }

    @ViewBuilder private func menu(_ n: MindNode) -> some View {
        Button { discuss = n } label: { Label("Mit Jimmy besprechen", systemImage: "bubble.left.and.text.bubble.right") }
        if notePath != nil {
            Button { input = n.text; renameNode = n } label: { Label("Umbenennen", systemImage: "pencil") }
            Button { input = ""; addNode = n } label: { Label("Unterast hinzufügen", systemImage: "plus") }
            if n.id != "root" {
                Button(role: .destructive) { deleteNode = n } label: { Label("Löschen", systemImage: "trash") }
            }
        }
        if let p = n.path {
            Button { open(.note(p, n.text)) } label: { Label("Notiz als Mindmap öffnen", systemImage: "arrow.up.forward") }
        }
    }

    private func tap(_ n: MindNode) {
        tick += 1
        if !n.kids.isEmpty {
            withAnimation(Springs.mind) {
                if expanded.contains(n.id) && n.id != "root" {
                    // zuklappen inkl. Unterästen
                    func drop(_ x: MindNode) { expanded.remove(x.id); x.kids.forEach(drop) }
                    drop(n)
                } else {
                    expanded.insert(n.id)
                }
                relayout()
            }
        } else if let p = n.path {
            open(.note(p, n.text))
        } else {
            discuss = n
        }
    }

    private func relayout() {
        if let root { layout = RadialLayout(root: root, expanded: expanded) }
    }

    private func open(_ s: MapSource) {
        stack.append(s)
        Task { await load() }
    }

    /// Farbe des Hauptastes (Gruppe) oder Palette.
    private func color(_ id: String, root: MindNode) -> Color {
        guard id != "root", let path = root.path(to: id), path.count > 1 else { return .ice }
        let branch = path[1]
        if let c = path.reversed().compactMap({ Color(hexString: $0.color) }).first { return c }
        let palette: [Color] = [Cat.schule.color, Cat.projekte.color, Cat.sport.color, Cat.essen.color, Cat.freizeit.color, Cat.privat.color, .ice, Cat.schlafen.color]
        let i = root.kids.firstIndex { $0.id == branch.id } ?? 0
        return palette[i % palette.count]
    }

    private func trail(_ n: MindNode) -> String {
        (root?.path(to: n.id) ?? [n]).map(\.text).joined(separator: " › ")
    }

    private func fit(_ l: RadialLayout, _ size: CGSize, animated: Bool = true) {
        let w = max(1, l.bounds.maxX - l.bounds.minX + 60), h = max(1, l.bounds.maxY - l.bounds.minY + 160)
        let s = max(0.3, min(1.2, min(size.width / w, size.height / h)))
        let cx = (l.bounds.maxX + l.bounds.minX) / 2, cy = (l.bounds.maxY + l.bounds.minY) / 2
        let apply = {
            scale = s; baseScale = s
            offset = CGSize(width: -cx * s, height: -cy * s + 20); baseOffset = offset
        }
        if animated { withAnimation(Springs.soft, apply) } else { apply() }
    }

    // MARK: Laden / Bearbeiten

    private func load() async {
        loading = true; error = nil
        defer { loading = false }
        switch current {
        case .aboutMe:
            if app.mind.aboutMe == nil { await app.mind.load() }
            if let r = app.mind.aboutMe { setRoot(r) } else { error = app.mind.state.error ?? "Keine Daten." }
        case .note(let p, _):
            do { setRoot(try await app.mind.note(p).tree) }
            catch { self.error = APIError.friendly(error) }
        }
    }

    private func setRoot(_ r: MindNode) {
        if root?.id != r.id || root?.text != r.text { expanded = ["root", r.id] }
        // Notizen: zwei Ebenen offen, wenn es klein ist
        if case .note = current, r.count < 40 { r.kids.forEach { expanded.insert($0.id) } }
        root = r
        relayout()
    }

    private func edit(_ op: (String) async throws -> NoteMap) async {
        guard let p = notePath else { return }
        do {
            let n = try await op(p)
            withAnimation(Springs.mind) { root = n.tree; relayout() }
            tick += 1
        } catch let APIError.http(code, _) where code == 409 {
            app.showToast("Notiz wurde geändert, neu geladen")
            await load()
        } catch {
            app.showToast(APIError.friendly(error))
        }
    }
}

/// Perlen fließen aus dem Elternknoten.
struct FlowOut: ViewModifier {
    var dx: Double
    var dy: Double
    var s: Double
    func body(content: Content) -> some View {
        content.scaleEffect(s).offset(x: dx, y: dy).opacity(s < 0.5 ? 0 : 1)
    }
}

/// Leuchtender Faden (leicht gebogen), animierbar.
struct LightThread: Shape {
    var from: CGPoint
    var to: CGPoint

    var animatableData: AnimatablePair<AnimatablePair<CGFloat, CGFloat>, AnimatablePair<CGFloat, CGFloat>> {
        get { .init(.init(from.x, from.y), .init(to.x, to.y)) }
        set { from = CGPoint(x: newValue.first.first, y: newValue.first.second); to = CGPoint(x: newValue.second.first, y: newValue.second.second) }
    }

    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: from)
        let mid = CGPoint(x: (from.x + to.x) / 2, y: (from.y + to.y) / 2)
        let dx = to.x - from.x, dy = to.y - from.y
        let ctrl = CGPoint(x: mid.x - dy * 0.12, y: mid.y + dx * 0.12)
        p.addQuadCurve(to: to, control: ctrl)
        return p
    }
}

struct NodeBead: View {
    let node: MindNode
    let item: RadialLayout.Item
    let color: Color

    var body: some View {
        VStack(spacing: 4) {
            ZStack {
                Bead(color: color, size: item.radius * 2)
                if item.depth == 0 {
                    Text(node.text).font(.system(size: 13, weight: .bold)).foregroundStyle(.white)
                        .multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.6)
                        .frame(width: item.radius * 1.6)
                        .textShadow()
                }
                if item.hasKids && !item.expanded && item.depth > 0 {
                    Text("+\(node.kids.count)").font(.system(size: item.depth == 1 ? 10 : 8, weight: .bold)).foregroundStyle(.white.opacity(0.9))
                }
            }
            if item.depth > 0 {
                Text(node.text)
                    .font(.system(size: item.depth == 1 ? 14 : 12, weight: item.depth == 1 ? .semibold : .regular))
                    .foregroundStyle(Color.fg)
                    .multilineTextAlignment(.center)
                    .lineLimit(3)
                    .frame(width: item.labelWidth)
                    .fixedSize(horizontal: false, vertical: true)
                    .textShadow()
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(node.text + (item.hasKids ? (item.expanded ? ", offen" : ", \(node.kids.count) Unteräste") : ""))
        .accessibilityAddTraits(.isButton)
    }
}

/// Knoten mit Jimmy besprechen (ändert ggf. die Mindmap, Jimmy merkt es sich).
struct DiscussSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let node: MindNode
    let mapTitle: String
    let path: String?
    let trail: String
    var onDone: () -> Void

    @State private var text = ""
    @State private var answer = ""
    @State private var sending = false
    @FocusState private var focus: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                Snail(pixel: 2)
                Text("Mit Jimmy besprechen").font(.jHead).foregroundStyle(Color.fg)
                Spacer()
            }
            Text(trail).font(.jSmall).foregroundStyle(Color.ice).lineLimit(2)
            ScrollView {
                Text(answer.isEmpty ? (sending ? "Jimmy denkt nach …" : "Was willst du dazu wissen oder ändern?") : answer)
                    .font(.jBody).foregroundStyle(answer.isEmpty ? Color.fg3 : Color.fg)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
            }
            HStack(spacing: 8) {
                TextField("Mit Jimmy besprechen …", text: $text, axis: .vertical)
                    .focused($focus)
                    .lineLimit(1...4)
                    .textFieldStyle(.plain)
                    .padding(.horizontal, 14).padding(.vertical, 11)
                    .innerGlass(radius: 22)
                Button { Task { await send() } } label: { Image(systemName: "arrow.up").font(.system(size: 17, weight: .bold)) }
                    .buttonStyle(.ice)
                    .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty || sending)
                    .accessibilityLabel("Senden")
            }
        }
        .padding(18)
        .onAppear { focus = true }
    }

    private func send() async {
        let msg = "Mindmap „\(mapTitle)“\(path.map { " (Notiz \($0))" } ?? ""), Knoten „\(node.text)“ (\(trail)): \(text)"
        text = ""
        sending = true
        answer = ""
        await app.chat.send(msg, callbacks: .init(delta: { d in answer += d }))
        sending = false
        onDone()
    }
}

import Foundation

/// Echte radiale Mindmap: Mitte, Äste rundherum. Platziert die sichtbaren Knoten so,
/// dass sich Perle + Beschriftung nicht überschneiden (wird geprüft und nachgeschoben).
struct RadialLayout: Sendable {
    struct Item: Hashable, Sendable {
        var id: String
        var parent: String?
        var depth: Int
        var x: Double
        var y: Double
        var angle: Double
        var radius: Double     // Perlenradius
        var labelWidth: Double
        var labelHeight: Double
        var hasKids: Bool
        var expanded: Bool

        /// Rahmen aus Perle + Beschriftung darunter.
        var box: (minX: Double, minY: Double, maxX: Double, maxY: Double) {
            let w = max(radius * 2, labelWidth)
            return (x - w / 2, y - radius, x + w / 2, y + radius + 4 + labelHeight)
        }
    }

    var items: [Item] = []
    var bounds: (minX: Double, minY: Double, maxX: Double, maxY: Double) = (0, 0, 0, 0)

    static func beadRadius(depth: Int) -> Double { depth == 0 ? 34 : depth == 1 ? 19 : 12 }

    static func labelSize(_ text: String, depth: Int) -> (Double, Double) {
        if depth == 0 { return (0, 0) }   // Mitte: Text steht in der Perle
        let per = depth == 1 ? 7.6 : 6.8
        let maxW = depth == 1 ? 140.0 : 124.0
        let raw = Double(text.count) * per + 10
        let lines = min(3.0, max(1, ceil(raw / maxW)))
        return (min(maxW, raw), lines * (depth == 1 ? 17 : 15))
    }

    init() {}

    init(root: MindNode, expanded: Set<String>, ring: Double = 150, gap: Double = 120) {
        // sichtbare Blätter zählen
        func leaves(_ n: MindNode) -> Double {
            guard expanded.contains(n.id), !n.kids.isEmpty else { return 1 }
            return n.kids.reduce(0) { $0 + leaves($1) }
        }
        var maxDepth = 0
        var minWidth: [Int: Double] = [:]     // kleinster Winkelbereich pro Tiefe
        var raw: [(node: MindNode, parent: String?, depth: Int, angle: Double)] = []

        func place(_ n: MindNode, parent: String?, depth: Int, from: Double, to: Double) {
            let mid = (from + to) / 2
            raw.append((n, parent, depth, mid))
            maxDepth = max(maxDepth, depth)
            if depth > 0 { minWidth[depth] = min(minWidth[depth] ?? .infinity, to - from) }
            guard expanded.contains(n.id) || depth == 0, !n.kids.isEmpty else { return }
            let total = n.kids.reduce(0) { $0 + leaves($1) }
            var a = from
            for k in n.kids {
                let w = (to - from) * leaves(k) / max(1, total)
                place(k, parent: n.id, depth: depth + 1, from: a, to: a + w)
                a += w
            }
        }
        // Start oben links, damit der erste Ast nicht genau rechts klebt
        place(root, parent: nil, depth: 0, from: -Double.pi / 2 - 0.35, to: 1.5 * Double.pi - 0.35)

        // Radien pro Tiefe: Mindestabstand zwischen Nachbarn auf dem Ring
        var radii: [Double] = [0]
        if maxDepth >= 1 {
            for d in 1...maxDepth {
                let prev = radii[d - 1]
                let minSep = d == 1 ? 96.0 : 78.0
                let need = minSep / max(0.02, minWidth[d] ?? 1)
                radii.append(max(d == 1 ? ring : prev + gap, need))
            }
        }

        func build() -> [Item] {
            raw.map { r in
                let rad = radii[min(r.depth, radii.count - 1)]
                let (lw, lh) = RadialLayout.labelSize(r.node.text, depth: r.depth)
                return Item(id: r.node.id, parent: r.parent, depth: r.depth,
                            x: r.depth == 0 ? 0 : cos(r.angle) * rad,
                            y: r.depth == 0 ? 0 : sin(r.angle) * rad,
                            angle: r.angle, radius: RadialLayout.beadRadius(depth: r.depth),
                            labelWidth: lw, labelHeight: lh,
                            hasKids: !r.node.kids.isEmpty, expanded: expanded.contains(r.node.id) || r.depth == 0)
            }
        }

        var list = build()
        // Überschneidungen beseitigen: betroffene Tiefe (und alle äußeren) weiter nach außen schieben
        for _ in 0..<40 {
            guard let d = RadialLayout.firstOverlapDepth(list) else { break }
            let grow = max(18.0, radii[d] * 0.08)
            for i in d..<radii.count { radii[i] += grow }
            list = build()
        }
        items = list
        bounds = list.reduce((0.0, 0.0, 0.0, 0.0)) { acc, it in
            let b = it.box
            return (min(acc.0, b.minX), min(acc.1, b.minY), max(acc.2, b.maxX), max(acc.3, b.maxY))
        }
    }

    static func overlaps(_ a: Item, _ b: Item, pad: Double = 4) -> Bool {
        let p = a.box, q = b.box
        return p.minX < q.maxX + pad && q.minX < p.maxX + pad && p.minY < q.maxY + pad && q.minY < p.maxY + pad
    }

    /// Tiefe des ersten überlappenden Paars (die äußere der beiden), sonst nil.
    static func firstOverlapDepth(_ list: [Item]) -> Int? {
        for i in 0..<list.count {
            for j in (i + 1)..<list.count where overlaps(list[i], list[j]) {
                return max(1, max(list[i].depth, list[j].depth))
            }
        }
        return nil
    }

    func item(_ id: String) -> Item? { items.first { $0.id == id } }
}

extension MindNode {
    func find(_ id: String) -> MindNode? {
        if self.id == id { return self }
        for k in kids { if let f = k.find(id) { return f } }
        return nil
    }

    func path(to id: String) -> [MindNode]? {
        if self.id == id { return [self] }
        for k in kids { if let p = k.path(to: id) { return [self] + p } }
        return nil
    }

    var count: Int { 1 + kids.reduce(0) { $0 + $1.count } }
}

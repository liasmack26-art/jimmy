import Foundation

/// Bildet Minuten (0–1440) auf y-Positionen der Zeitachse ab.
/// Zugeklappte Bereiche (Nacht) werden auf einen schmalen Streifen gestaucht.
struct TimeMap: Equatable, Sendable {
    struct Fold: Equatable, Sendable {
        var from: Int
        var to: Int
        /// 0 = zu (Streifen), 1 = offen (linear)
        var open: Double
    }

    var perMinute: Double = 1.1
    var strip: Double = 34
    var folds: [Fold] = []

    private func height(of f: Fold) -> Double {
        let full = Double(f.to - f.from) * perMinute
        return strip + (full - strip) * max(0, min(1, f.open))
    }

    func y(_ minute: Double) -> Double {
        var y = 0.0
        var cursor = 0.0
        for f in folds.sorted(by: { $0.from < $1.from }) {
            let a = Double(f.from), b = Double(f.to)
            if minute <= a { return y + (minute - cursor) * perMinute }
            y += (a - cursor) * perMinute
            if minute < b {
                let frac = (minute - a) / max(1, b - a)
                return y + frac * height(of: f)
            }
            y += height(of: f)
            cursor = b
        }
        return y + (minute - cursor) * perMinute
    }

    func y(_ minute: Int) -> Double { y(Double(minute)) }

    var total: Double { y(1440.0) }

    /// Liegt die Minute in einem zugeklappten Bereich?
    func isFolded(_ minute: Int) -> Bool {
        folds.contains { $0.open < 0.5 && minute > $0.from && minute < $0.to }
    }

    /// Nachtbereiche aus den Blöcken: Schlafen ab 0:00 bzw. bis 24:00.
    static func nightFolds(_ blocks: [Block], morningOpen: Bool, eveningOpen: Bool) -> [Fold] {
        var r: [Fold] = []
        let sleep = blocks.filter { $0.category == "schlafen" }
        if let m = sleep.filter({ $0.startMin == 0 }).max(by: { $0.endMin < $1.endMin }), m.endMin > 60 {
            r.append(Fold(from: 0, to: m.endMin, open: morningOpen ? 1 : 0))
        }
        if let e = sleep.filter({ $0.endMin >= 1440 }).min(by: { $0.startMin < $1.startMin }), (e.startMin < 1380), (e.startMin > (r.first?.to ?? 0)) {
            r.append(Fold(from: e.startMin, to: 1440, open: eveningOpen ? 1 : 0))
        }
        return r
    }
}

import Foundation

/// Kleine Tag-Logik, die App und Widget teilen.
enum DayLogic {
    /// Laufender Block zu `minute` (ohne Schlafen, wenn es Alternativen gibt).
    static func current(_ blocks: [Block], minute: Int) -> Block? {
        let hits = blocks.filter { $0.startMin <= minute && minute < $0.endMin }
        return hits.last(where: { $0.category != "schlafen" }) ?? hits.last
    }

    static func next(_ blocks: [Block], minute: Int) -> Block? {
        blocks.filter { $0.startMin > minute }.min(by: { $0.startMin < $1.startMin })
    }

    static func progress(_ b: Block, second: Double) -> Double {
        let s = Double(b.startMin) * 60, e = Double(b.endMin) * 60
        guard e > s else { return 0 }
        return max(0, min(1, (second - s) / (e - s)))
    }

    /// Wichtigste offene Todos: Priorität, dann Fälligkeit.
    static func topTodos(_ todos: [Todo], limit: Int = 3) -> [Todo] {
        todos.filter { !$0.isDone && ($0.status ?? "aktiv") == "aktiv" }
            .sorted { a, b in
                if a.prio != b.prio { return a.prio < b.prio }
                return (a.due ?? "9999") < (b.due ?? "9999")
            }
            .prefix(limit).map { $0 }
    }

    /// Absolute Zeit eines Blockrands (für Countdown im Widget).
    static func dateOf(day: String, minute: Int) -> Date {
        let base = TimeUtil.date(day) ?? Date()
        return base.addingTimeInterval(TimeInterval(minute * 60))
    }
}

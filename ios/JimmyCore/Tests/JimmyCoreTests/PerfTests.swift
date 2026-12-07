import XCTest
@testable import JimmyCore

/// Messung für Version 1.0.7: was eine Todo-Liste mit 75 Zeilen pro Neuzeichnen an Datums-Arbeit kostet.
/// Alt: pro Aufruf neuer Calendar/DateFormatter/ISO8601DateFormatter (so war es bis 1.0.6).
/// Neu: einmal angelegt und zwischengespeichert. Ergebnis steht im CI-Log ("PERF").
final class PerfTests: XCTestCase {
    private func oldStyleRow(created: String, due: String) -> Int {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeUtil.tz
        cal.locale = Locale(identifier: "de_DE")
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime]
        _ = iso.date(from: created)
        let f = DateFormatter()
        f.locale = Locale(identifier: "de_DE")
        f.timeZone = TimeUtil.tz
        f.dateFormat = "d.M."
        let d = TimeUtil.dayFormatter.date(from: due) ?? Date()
        _ = f.string(from: d)
        var cal2 = Calendar(identifier: .gregorian)
        cal2.timeZone = TimeUtil.tz
        return cal2.component(.weekday, from: d) + cal.component(.day, from: d)
    }

    private func newStyleRow(created: String, due: String) -> Int {
        _ = TimeUtil.parseISO(created)
        _ = TimeUtil.dueLabel(due)
        return TimeUtil.weekdayIndex(due)
    }

    func testRowCost() {
        let rows = (0..<75).map { i in ("2026-11-\(String(format: "%02d", 1 + i % 28))T17:00:00+01:00", "2026-12-\(String(format: "%02d", 1 + i % 28))") }
        func time(_ f: () -> Void) -> Double {
            let t0 = Date()
            for _ in 0..<20 { f() }
            return Date().timeIntervalSince(t0) / 20 * 1000
        }
        var sink = 0
        let old = time { for r in rows { sink &+= oldStyleRow(created: r.0, due: r.1) } }
        let new = time { for r in rows { sink &+= newStyleRow(created: r.0, due: r.1) } }
        print(String(format: "PERF Todo-Liste 75 Zeilen, Datums-Arbeit pro Neuzeichnen: alt %.2f ms, neu %.3f ms (Faktor %.0f)", old, new, old / max(new, 0.0001)))
        XCTAssertLessThan(new, old)
        XCTAssertNotEqual(sink, -1)
    }

    func testMinuteOfDayCheap() {
        let t0 = Date()
        var s = 0
        for _ in 0..<10_000 { s &+= TimeUtil.minuteOfDay() }
        let ms = Date().timeIntervalSince(t0) * 1000
        print(String(format: "PERF 10000× minuteOfDay: %.1f ms", ms))
        XCTAssertGreaterThan(s, -1)
    }
}

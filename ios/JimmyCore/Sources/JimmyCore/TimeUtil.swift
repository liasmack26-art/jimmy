import Foundation

/// Datum/Uhrzeit wie im API-Vertrag (Europe/Berlin, `JJJJ-MM-TT`, `HH:MM`).
enum TimeUtil {
    static let tz = TimeZone(identifier: "Europe/Berlin") ?? .current

    static var cal: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = tz
        c.locale = Locale(identifier: "de_DE")
        c.firstWeekday = 2
        return c
    }

    private static func fmt(_ f: String) -> DateFormatter {
        let d = DateFormatter()
        d.locale = Locale(identifier: "de_DE")
        d.timeZone = tz
        d.dateFormat = f
        return d
    }

    static let dayFormatter = fmt("yyyy-MM-dd")

    /// "07:45" -> 465, "24:00" -> 1440
    static func minutes(_ hhmm: String) -> Int {
        let p = hhmm.split(separator: ":")
        guard p.count >= 2, let h = Int(p[0]), let m = Int(p[1]) else { return 0 }
        return max(0, min(1440, h * 60 + m))
    }

    /// 465 -> "7:45" (kurz) oder "07:45"
    static func hhmm(_ m: Int, pad: Bool = true) -> String {
        let mm = max(0, min(1440, m))
        let h = mm / 60, r = mm % 60
        return pad ? String(format: "%02d:%02d", h, r) : String(format: "%d:%02d", h, r)
    }

    static func dayString(_ d: Date) -> String { dayFormatter.string(from: d) }

    static func date(_ s: String) -> Date? { dayFormatter.date(from: String(s.prefix(10))) }

    static func iso(_ d: Date) -> String {
        let f = ISO8601DateFormatter()
        f.timeZone = tz
        f.formatOptions = [.withInternetDateTime]
        return f.string(from: d)
    }

    static func parseISO(_ s: String?) -> Date? {
        guard let s else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s)
    }

    /// Minuten seit Mitternacht (Berlin) für `now`.
    static func minuteOfDay(_ now: Date = Date()) -> Int {
        let c = cal.dateComponents([.hour, .minute], from: now)
        let h: Int = c.hour ?? 0
        let m: Int = c.minute ?? 0
        return h * 60 + m
    }

    static func secondOfDay(_ now: Date = Date()) -> Double {
        let c = cal.dateComponents([.hour, .minute, .second], from: now)
        let h: Int = c.hour ?? 0
        let m: Int = c.minute ?? 0
        let sec: Int = c.second ?? 0
        let total: Int = h * 3600 + m * 60 + sec
        return Double(total)
    }

    static func addDays(_ s: String, _ n: Int) -> String {
        guard let d = date(s), let r = cal.date(byAdding: .day, value: n, to: d) else { return s }
        return dayString(r)
    }

    static func today() -> String { dayString(Date()) }

    /// Montag der Woche von `s`.
    static func monday(of s: String) -> String {
        guard let d = date(s) else { return s }
        let wd = cal.component(.weekday, from: d) // 1 = So
        let back = (wd + 5) % 7
        return addDays(s, -back)
    }

    static func daysBetween(_ a: String, _ b: String) -> Int {
        guard let da = date(a), let db = date(b) else { return 0 }
        return cal.dateComponents([.day], from: cal.startOfDay(for: da), to: cal.startOfDay(for: db)).day ?? 0
    }

    static let weekdayKeys = ["mo", "di", "mi", "do", "fr", "sa", "so"]
    static let weekdayShort = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]
    static let monthNames = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"]

    /// 0 = Montag
    static func weekdayIndex(_ s: String) -> Int {
        guard let d = date(s) else { return 0 }
        return (cal.component(.weekday, from: d) + 5) % 7
    }

    static func dayNumber(_ s: String) -> Int {
        guard let d = date(s) else { return 0 }
        return cal.component(.day, from: d)
    }

    /// "Donnerstag, 3. Dezember"
    static func longDay(_ s: String) -> String {
        guard let d = date(s) else { return s }
        return fmt("EEEE, d. MMMM").string(from: d)
    }

    /// Fälligkeit kurz: "heute", "morgen", "Mo", "12.1."
    static func dueLabel(_ due: String?, today t: String = today()) -> String? {
        guard let due else { return nil }
        let n = daysBetween(t, due)
        switch n {
        case ..<(-1): return "seit \(-n) T."
        case -1: return "gestern"
        case 0: return "heute"
        case 1: return "morgen"
        case 2...6: return weekdayShort[weekdayIndex(due)]
        default:
            guard let d = date(due) else { return due }
            return fmt("d.M.").string(from: d)
        }
    }

    static func relative(_ iso: String?, now: Date = Date()) -> String {
        guard let d = parseISO(iso) else { return "" }
        let s = Int(now.timeIntervalSince(d))
        if s < 60 { return "gerade" }
        if s < 3600 { return "vor \(s / 60) Min." }
        if s < 86400 { return "vor \(s / 3600) Std." }
        return "vor \(s / 86400) T."
    }
}

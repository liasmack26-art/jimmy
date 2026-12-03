import Foundation

struct SSEEvent: Equatable, Sendable {
    var name: String
    var data: String
}

/// Zeilenweiser SSE-Parser. `URLSession.bytes.lines` verschluckt leere Zeilen,
/// darum wird jedes Ereignis bei seiner `data:`-Zeile ausgegeben (der Server schickt JSON in einer Zeile).
struct SSEParser {
    private var name = "message"

    mutating func feed(_ raw: String) -> SSEEvent? {
        let line = raw.hasSuffix("\r") ? String(raw.dropLast()) : raw
        if line.isEmpty { name = "message"; return nil }
        if line.hasPrefix(":") { return nil }
        if line.hasPrefix("event:") {
            name = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
            return nil
        }
        if line.hasPrefix("data:") {
            var d = String(line.dropFirst(5))
            if d.hasPrefix(" ") { d.removeFirst() }
            let ev = SSEEvent(name: name, data: d)
            name = "message"
            return ev
        }
        return nil
    }

    /// Ganzen Text parsen (für Tests).
    static func parseAll(_ text: String) -> [SSEEvent] {
        var p = SSEParser()
        return text.components(separatedBy: "\n").compactMap { p.feed($0) }
    }
}

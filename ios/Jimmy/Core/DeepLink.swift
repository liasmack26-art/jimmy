import Foundation

/// `jimmy://tag/{date}`, `jimmy://proposal/{id}`, `jimmy://todo/{id}`, `jimmy://schule/{date}/{period}`,
/// `jimmy://claude/{session_id}`, `jimmy://chat`
enum DeepLink: Equatable {
    case tag(String?)
    case proposal(Int)
    case todo(Int?)
    case schule(String?, Int?)
    case claude(String?)
    case mindmaps(String?)
    case chat
    case voice

    init?(url: URL) {
        guard url.scheme?.lowercased() == "jimmy" else { return nil }
        let host = (url.host ?? "").lowercased()
        let parts = url.pathComponents.filter { $0 != "/" }
        switch host {
        case "tag", "day": self = .tag(parts.first)
        case "proposal": guard let id = parts.first.flatMap(Int.init) else { return nil }; self = .proposal(id)
        case "todo": self = .todo(parts.first.flatMap(Int.init))
        case "schule", "school": self = .schule(parts.first, parts.count > 1 ? Int(parts[1]) : nil)
        case "claude": self = .claude(parts.first)
        case "mindmaps", "mindmap": self = .mindmaps(parts.isEmpty ? nil : parts.joined(separator: "/"))
        case "chat": self = .chat
        case "sprache", "voice": self = .voice
        default: return nil
        }
    }
}

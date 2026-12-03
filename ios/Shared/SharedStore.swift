import Foundation

/// App Group zwischen App und Widget. SideStore hängt beim Signieren die Team-ID an
/// Bundle-ID und App-Group-Namen an, darum werden mehrere Kandidaten probiert.
enum AppGroup {
    static let base = "group.de.lias.jimmy"

    static let id: String? = {
        var cands: [String] = []
        if let alt = Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String] { cands += alt }
        if let bid = Bundle.main.bundleIdentifier {
            var b = bid
            if b.hasSuffix(".widget") { b = String(b.dropLast(".widget".count)) }
            cands.append("group." + b)
            if let r = b.range(of: "de.lias.jimmy") {
                let suffix = String(b[r.upperBound...])
                if !suffix.isEmpty { cands.append(base + suffix) }
            }
        }
        cands.append(base)
        for c in cands where FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: c) != nil {
            return c
        }
        return nil
    }()

    static var container: URL? {
        guard let id else { return nil }
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id)
    }
}

enum SharedStore {
    private static var snapshotURL: URL? { AppGroup.container?.appendingPathComponent("widget.json") }

    static func save(_ s: WidgetSnapshot) {
        guard let url = snapshotURL else { return }
        let e = JSONEncoder()
        e.dateEncodingStrategy = .iso8601
        if let d = try? e.encode(s) { try? d.write(to: url, options: .atomic) }
    }

    static func load() -> WidgetSnapshot? {
        guard let url = snapshotURL, let d = try? Data(contentsOf: url) else { return nil }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        return try? dec.decode(WidgetSnapshot.self, from: d)
    }

    static var available: Bool { AppGroup.container != nil }
}

import SwiftUI
import UIKit

// MARK: - Farben (DESIGN.md v5)

extension Color {
    init(hex: UInt32, alpha: Double = 1) {
        self.init(.sRGB,
                  red: Double((hex >> 16) & 0xff) / 255,
                  green: Double((hex >> 8) & 0xff) / 255,
                  blue: Double(hex & 0xff) / 255,
                  opacity: alpha)
    }

    init?(hexString: String?) {
        guard var s = hexString?.trimmingCharacters(in: .whitespaces) else { return nil }
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
        self.init(hex: v)
    }

    static let bg = Color(hex: 0x060708)
    static let fg = Color(hex: 0xf3f6f9)
    static let fg2 = Color(red: 233 / 255, green: 241 / 255, blue: 248 / 255, opacity: 0.70)
    static let fg3 = Color(red: 233 / 255, green: 241 / 255, blue: 248 / 255, opacity: 0.44)
    static let hair = Color.white.opacity(0.09)
    static let ice = Color(hex: 0x9cdcff)
    static let iceHi = Color(hex: 0xdcf3ff)
    static let iceD = Color(hex: 0x46b2f2)
    static let amber = Color(hex: 0xffbf5e)
    static let warn = Color(hex: 0xff7a6b)
    static let iceInk = Color(hex: 0x061823)
}

/// Kategorien für Blöcke und Todos.
enum Cat: String, CaseIterable, Identifiable {
    case schule, schlafen, projekte, sport, essen, freizeit, privat, sonstiges

    var id: String { rawValue }

    init(_ s: String?) {
        switch (s ?? "").lowercased() {
        case "schule", "lernen": self = .schule
        case "schlafen", "schlaf": self = .schlafen
        case "projekte", "projekt": self = .projekte
        case "sport", "gym": self = .sport
        case "essen": self = .essen
        case "freizeit": self = .freizeit
        case "privat": self = .privat
        default: self = .sonstiges
        }
    }

    var color: Color {
        switch self {
        case .schule: Color(red: 128 / 255, green: 142 / 255, blue: 1)
        case .schlafen: Color(red: 104 / 255, green: 118 / 255, blue: 168 / 255)
        case .projekte: Color(red: 196 / 255, green: 156 / 255, blue: 1)
        case .sport: Color(red: 126 / 255, green: 214 / 255, blue: 170 / 255)
        case .essen: Color(red: 236 / 255, green: 178 / 255, blue: 112 / 255)
        case .freizeit: Color(red: 255 / 255, green: 152 / 255, blue: 170 / 255)
        case .privat: Color(red: 255 / 255, green: 172 / 255, blue: 140 / 255)
        case .sonstiges: Color(red: 178 / 255, green: 172 / 255, blue: 162 / 255)
        }
    }

    var name: String {
        switch self {
        case .schule: "Schule"
        case .schlafen: "Schlafen"
        case .projekte: "Projekte"
        case .sport: "Sport"
        case .essen: "Essen"
        case .freizeit: "Freizeit"
        case .privat: "Privat"
        case .sonstiges: "Sonstiges"
        }
    }

    var symbol: String {
        switch self {
        case .schule: "book"
        case .schlafen: "moon"
        case .projekte: "hammer"
        case .sport: "figure.run"
        case .essen: "fork.knife"
        case .freizeit: "gamecontroller"
        case .privat: "heart"
        case .sonstiges: "circle.grid.2x2"
        }
    }

    static let blockCats: [Cat] = [.schule, .schlafen, .projekte, .sport, .essen, .freizeit, .sonstiges]
    static let todoCats: [Cat] = [.schule, .projekte, .privat, .sonstiges]
}

// MARK: - Schrift

extension Font {
    static let jLargeTitle = Font.system(size: 34, weight: .bold)
    static let jSection = Font.system(size: 20, weight: .bold)
    static let jHead = Font.system(size: 16, weight: .semibold)
    static let jBody = Font.system(size: 16)
    static let jSmall = Font.system(size: 13)
    static let jMini = Font.system(size: 11, weight: .medium)
}

extension View {
    /// Textschatten wie im Prototyp (--ts).
    func textShadow() -> some View {
        // nur ein kleiner Schatten: die zweite, weiche Schattenebene (Radius 7) war auf vielen
        // Containern teuer (Offscreen-Rendering pro Frame)
        self.shadow(color: .black.opacity(0.5), radius: 1, x: 0, y: 1)
    }
}

// MARK: - Federn

enum Springs {
    static var reduce: Bool { UIAccessibility.isReduceMotionEnabled }
    private static func s(_ k: Double, _ d: Double) -> Animation {
        reduce ? .linear(duration: 0.01) : .interpolatingSpring(mass: 1, stiffness: k, damping: d)
    }
    static var press: Animation { s(600, 42) }
    static var release: Animation { s(330, 12) }
    static var lens: Animation { s(210, 19) }
    static var page: Animation { s(230, 27) }
    static var soft: Animation { s(200, 22) }
    static var fly: Animation { s(120, 14) }
    static var collapse: Animation { s(300, 15) }
    static var mind: Animation { s(200, 21) }
    static var orb: Animation { s(200, 17) }
    static var night: Animation { s(210, 17) }
}

// MARK: - Haptik

enum Haptic {
    static var on: Bool { UserDefaults.standard.object(forKey: "haptics") as? Bool ?? true }
}

extension View {
    /// sensoryFeedback, aber nur wenn Vibration in den Einstellungen an ist.
    func haptic<T: Equatable>(_ feedback: SensoryFeedback, trigger: T) -> some View {
        sensoryFeedback(trigger: trigger) { _, _ in Haptic.on ? feedback : nil }
    }
}

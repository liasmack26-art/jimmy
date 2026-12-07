import SwiftUI

/// Pixel-Art aus Zeilen (".": leer), scharfe Kanten.
struct PixelSprite: View {
    var rows: [String]
    var palette: [Character: Color]
    var pixelW: CGFloat
    var pixelH: CGFloat

    var body: some View {
        let w = rows.first?.count ?? 0
        Canvas(opaque: false, rendersAsynchronously: false) { ctx, _ in
            for (y, row) in rows.enumerated() {
                for (x, ch) in row.enumerated() {
                    guard ch != ".", let c = palette[ch] else { continue }
                    ctx.fill(Path(CGRect(x: CGFloat(x) * pixelW, y: CGFloat(y) * pixelH, width: pixelW + 0.01, height: pixelH + 0.01)), with: .color(c))
                }
            }
        }
        .frame(width: CGFloat(w) * pixelW, height: CGFloat(rows.count) * pixelH)
        .accessibilityHidden(true)
    }
}

enum Sprites {
    static let snailPalette: [Character: Color] = [
        "s": Color(hex: 0xf5b942), "S": Color(hex: 0xb86e1f), "b": Color(hex: 0xc9e7c0), "w": .white,
    ]
    static let snailA = ["........w.w.", "........b.b.", "..ssss..bbb.", ".sSSSSs.bbb.", "sSsssSSsbbb.", "sSsSSsSsbbb.", "sSssSSsbbbb.", ".sSSSsbbbbbb", "bbbbbbbbbbbb"]
    static let snailB = [".........w.w", "........b.b.", "..ssss..bbb.", ".sSSSSs.bbb.", "sSsssSSsbbb.", "sSsSSsSsbbb.", "sSssSSsbbbb.", ".sSSSsbbbbbb", ".bbbbbbbbbb."]

    static let clawdPalette: [Character: Color] = ["o": Color(hex: 0xd97757), "k": Color(hex: 0x111111)]
    static let clawdA = ["...oooooooooooo...", "...ookoooooookoo...", ".oooooooooooooooo.", "...oooooooooooo...", "....o.o....o.o...."]
    static let clawdB = ["...oooooooooooo...", "...oooooooooooo...", ".oooooooooooooooo.", "...oooooooooooo...", "....o.o....o.o...."]
}

/// Die Pixel-Schnecke. `crawling` wechselt die zwei Bilder (kriechen).
struct Snail: View {
    var pixel: CGFloat = 2
    var crawling = false

    var body: some View {
        // Nur beim Kriechen läuft ein Timer; sonst ein statisches Bild (vorher lief jede Schnecke dauernd mit 8 fps).
        Group {
            if crawling {
                TimelineView(.periodic(from: .now, by: 0.13)) { ctx in
                    let frame = Int(ctx.date.timeIntervalSinceReferenceDate / 0.13) % 2
                    PixelSprite(rows: frame == 0 ? Sprites.snailA : Sprites.snailB, palette: Sprites.snailPalette, pixelW: pixel, pixelH: pixel)
                }
            } else {
                PixelSprite(rows: Sprites.snailA, palette: Sprites.snailPalette, pixelW: pixel, pixelH: pixel)
            }
        }
    }
}

/// Clawd (Claude-Code-Maskottchen), Pixel 3 × 6 wie eine Terminalzelle, blinzelt.
struct Clawd: View {
    @State private var blink = false
    var body: some View {
        PixelSprite(rows: blink ? Sprites.clawdB : Sprites.clawdA, palette: Sprites.clawdPalette, pixelW: 3, pixelH: 6)
            .accessibilityLabel("Claude")
            .task {
                // blinzelt alle ~4 s (statt 7 Neuzeichnungen pro Sekunde)
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(4))
                    blink = true
                    try? await Task.sleep(for: .milliseconds(160))
                    blink = false
                }
            }
    }
}

// MARK: - Icons

/// Claude-Funkeln als Linien-Icon (aktiv dicker + Kern).
struct ClaudeSpark: Shape {
    var active = false
    func path(in rect: CGRect) -> Path {
        let s = rect.width / 24
        let lines: [(CGFloat, CGFloat, CGFloat, CGFloat)] = active ? [
            (13.19, 12.17, 21.9, 13.39), (12.95, 12.74, 17.91, 16.62), (12.45, 13.11, 15.41, 20.44), (11.83, 13.19, 11.03, 18.93),
            (11.26, 12.95, 5.66, 20.12), (10.89, 12.45, 4.77, 14.92), (10.81, 11.83, 3.38, 10.79), (11.05, 11.26, 6.25, 7.51),
            (11.55, 10.89, 8.37, 3.01), (12.17, 10.81, 12.99, 4.97), (12.74, 11.05, 17.73, 4.67), (13.11, 11.55, 19.42, 9),
        ] : [
            (14.57, 12.36, 21.51, 13.34), (14.05, 13.6, 17.59, 16.37), (12.97, 14.41, 15.26, 20.07), (11.64, 14.57, 11.08, 18.54),
            (10.4, 14.05, 5.9, 19.8), (9.59, 12.97, 5.14, 14.77), (9.43, 11.64, 3.78, 10.84), (9.95, 10.4, 6.56, 7.75),
            (11.03, 9.59, 8.52, 3.38), (12.36, 9.43, 12.93, 5.37), (13.6, 9.95, 17.48, 4.99), (14.41, 11.03, 19.05, 9.15),
        ]
        var p = Path()
        for l in lines {
            p.move(to: CGPoint(x: rect.minX + l.0 * s, y: rect.minY + l.1 * s))
            p.addLine(to: CGPoint(x: rect.minX + l.2 * s, y: rect.minY + l.3 * s))
        }
        return p
    }
}

struct ClaudeIcon: View {
    var active: Bool
    var body: some View {
        ZStack {
            ClaudeSpark(active: active)
                .stroke(style: StrokeStyle(lineWidth: active ? 2.5 : 1.5, lineCap: .round))
            if active { Circle().frame(width: 4.8, height: 4.8) }
        }
        .frame(width: 24, height: 24)
    }
}

/// Mindmap-Icon (Mitte + 4 Perlen).
struct MindIcon: View {
    var active: Bool
    var body: some View {
        Canvas { ctx, size in
            let s = size.width / 24
            func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x * s, y: y * s) }
            var lines = Path()
            for (a, b) in [((6.0, 7.0), (9.5, 10.0)), ((18.0, 7.0), (14.5, 10.0)), ((6.0, 17.0), (9.5, 14.0)), ((18.0, 17.0), (14.5, 14.0))] {
                lines.move(to: pt(a.0, a.1)); lines.addLine(to: pt(b.0, b.1))
            }
            ctx.stroke(lines, with: .foreground, style: StrokeStyle(lineWidth: (active ? 1.8 : 1.5) * s, lineCap: .round))
            let circles: [(CGFloat, CGFloat, CGFloat)] = [(12, 12, active ? 3.8 : 3.2), (4.5, 5.5, active ? 2.5 : 2), (19.5, 5.5, active ? 2.5 : 2), (4.5, 18.5, active ? 2.5 : 2), (19.5, 18.5, active ? 2.5 : 2)]
            for c in circles {
                let r = CGRect(x: (c.0 - c.2) * s, y: (c.1 - c.2) * s, width: c.2 * 2 * s, height: c.2 * 2 * s)
                if active { ctx.fill(Path(ellipseIn: r), with: .foreground) }
                else { ctx.stroke(Path(ellipseIn: r), with: .foreground, lineWidth: 1.5 * s) }
            }
        }
        .frame(width: 24, height: 24)
    }
}

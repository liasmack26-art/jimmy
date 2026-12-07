import SwiftUI
import CoreMotion
import UIKit

// MARK: - Licht (Neigen = Licht wandert)

/// Neigen verschiebt nur einen weichen Lichtfleck im Hintergrund.
/// Gedrosselt: höchstens 12 Updates/s und nur bei spürbarer Änderung (Leistung, Stand 1.0.7).
@Observable
final class LightModel {
    /// Lichtrichtung (-1…1), Standard von links oben.
    var x: Double = -0.35
    var y: Double = -0.9
    @ObservationIgnored private let motion = CMMotionManager()
    @ObservationIgnored private var running = false
    @ObservationIgnored private var sx: Double = -0.35
    @ObservationIgnored private var sy: Double = -0.9

    var enabled: Bool {
        get { UserDefaults.standard.object(forKey: "tilt") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "tilt"); newValue ? start() : stop() }
    }

    func start() {
        guard enabled, !running, motion.isDeviceMotionAvailable else { return }
        running = true
        motion.deviceMotionUpdateInterval = 1.0 / 12.0
        motion.startDeviceMotionUpdates(to: .main) { [weak self] m, _ in
            guard let self, let g = m?.gravity else { return }
            let tx = max(-1, min(1, -0.35 + g.x * 0.9))
            let ty = max(-1, min(1, -0.9 - (g.y + 0.6) * 0.7))
            self.sx += (tx - self.sx) * 0.35
            self.sy += (ty - self.sy) * 0.35
            // nur veröffentlichen, wenn es sichtbar etwas ändert
            if abs(self.sx - self.x) > 0.03 || abs(self.sy - self.y) > 0.03 {
                self.x = (self.sx * 50).rounded() / 50
                self.y = (self.sy * 50).rounded() / 50
            }
        }
    }

    func stop() {
        motion.stopDeviceMotionUpdates()
        running = false
        x = -0.35; y = -0.9; sx = x; sy = y
    }
}

// MARK: - Hintergrund

/// Fels-Textur: einmal im Hintergrund berechnet (statt Shader pro Frame) und zwischengespeichert.
enum RockTexture {
    nonisolated(unsafe) private static var cached: UIImage?
    private static let w = 300, h = 650

    static var image: UIImage? { cached }

    /// Erzeugt die Textur (einmal pro App-Start, danach aus dem Cache-Ordner).
    static func prepare() async {
        if cached != nil { return }
        let url = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("rock-v2.png")
        if let d = try? Data(contentsOf: url), let img = UIImage(data: d) { cached = img; return }
        let img = await Task.detached(priority: .utility) { render() }.value
        cached = img
        if let img, let d = img.pngData() { try? d.write(to: url, options: .atomic) }
    }

    private static func hash(_ x: Int, _ y: Int) -> Double {
        var n = UInt32(truncatingIfNeeded: x &* 374761393 &+ y &* 668265263)
        n = (n ^ (n >> 13)) &* 1274126177
        return Double(n ^ (n >> 16)) / Double(UInt32.max)
    }

    private static func noise(_ x: Double, _ y: Double) -> Double {
        let xi = Int(floor(x)), yi = Int(floor(y))
        var fx = x - floor(x), fy = y - floor(y)
        fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
        let a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1)
        return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy
    }

    private static func fbm(_ x: Double, _ y: Double) -> Double {
        var s = 0.0, amp = 0.5, px = x, py = y
        for _ in 0..<4 { s += amp * noise(px, py); px = px * 1.93 + 3.1; py = py * 1.93 + 1.7; amp *= 0.5 }
        return s
    }

    private static func render() -> UIImage? {
        var height = [Double](repeating: 0, count: w * h)
        for y in 0..<h {
            for x in 0..<w {
                let px = Double(x) / 60, py = Double(y) / 60
                let wx = fbm(px * 0.8 + 7, py * 0.8), wy = fbm(px * 0.8, py * 0.8 + 13)
                let r = 1 - abs(noise(px * 2.3 + 5, py * 2.3) * 2 - 1)
                height[y * w + x] = fbm(px + wx * 1.6, py + wy * 1.6) + 0.18 * r * r
            }
        }
        var px = [UInt8](repeating: 255, count: w * h * 4)
        let L = (-0.35, -0.75, 0.56)
        for y in 0..<h {
            for x in 0..<w {
                let i = y * w + x
                let hx = height[y * w + min(w - 1, x + 1)] - height[i]
                let hy = height[min(h - 1, y + 1) * w + x] - height[i]
                let nx = -hx * 9, ny = -hy * 9, nz = 1.0
                let n = (nx * nx + ny * ny + nz * nz).squareRoot()
                let dif = max(0, (nx * L.0 + ny * L.1 + nz * L.2) / n)
                let alb = 0.010 + 0.016 * noise(Double(x) / 35 + 11, Double(y) / 35)
                let lit = alb * (0.75 + 0.5 * dif)
                let u = Double(x) / Double(w) - 0.5, v = (Double(y) / Double(h) - 0.5) * 0.8
                let vig = 1 - 0.55 * min(1, max(0, ((u * u + v * v).squareRoot() - 0.35) / 0.6))
                let base = 0.012
                px[i * 4] = UInt8(min(255, (lit * 0.95 * vig + base) * 255))
                px[i * 4 + 1] = UInt8(min(255, (lit * 0.99 * vig + base * 1.08) * 255))
                px[i * 4 + 2] = UInt8(min(255, (lit * 1.08 * vig + base * 1.25) * 255))
            }
        }
        guard let provider = CGDataProvider(data: Data(px) as CFData),
              let cg = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
                               space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                               provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent) else { return nil }
        return UIImage(cgImage: cg)
    }
}

/// Fast schwarzer Fels, nur angedeutet. Statisches Bild + weicher Lichtfleck, der dem Neigen folgt.
struct RockBackground: View {
    @State private var image: UIImage? = RockTexture.image

    var body: some View {
        ZStack {
            Color.bg
            if let image {
                Image(uiImage: image).resizable().interpolation(.medium)
                    .transition(.opacity)
            }
            RockLight()
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .task {
            if image == nil {
                await RockTexture.prepare()
                withAnimation(.easeOut(duration: 0.3)) { image = RockTexture.image }
            }
        }
    }
}

/// Nur dieser kleine Teil beobachtet das Licht (eine Gradientenebene).
private struct RockLight: View {
    @Environment(LightModel.self) private var light
    var body: some View {
        RadialGradient(colors: [Color(red: 0.55, green: 0.78, blue: 1).opacity(0.045), .clear],
                       center: UnitPoint(x: 0.5 + light.x * 0.45, y: 0.45 + light.y * 0.35),
                       startRadius: 0, endRadius: 420)
            .animation(.easeOut(duration: 0.25), value: light.x)
    }
}

// MARK: - Glas

enum GlassKit {
    /// Inhaltsglas: leicht in der Kategoriefarbe getönt, ein Hauch milchig (regular).
    static func content(_ tint: Color?, strength: Double = 0.22, interactive: Bool = false) -> Glass {
        var g = Glass.regular
        if let tint { g = g.tint(tint.opacity(strength)) }
        if interactive { g = g.interactive() }
        return g
    }

    /// Leiste: komplett klar.
    static func chrome(_ tint: Color? = nil, interactive: Bool = true) -> Glass {
        var g = Glass.clear
        if let tint { g = g.tint(tint) }
        if interactive { g = g.interactive() }
        return g
    }
}

/// Lichtkante: 1 px auf der Lichtseite (oben links). Statisch: beobachtet das Neigen nicht mehr,
/// sonst wurde jede Karte bei jedem Neige-Update neu gezeichnet.
struct LightEdge<S: InsettableShape>: View {
    var shape: S
    var strength: Double = 1

    var body: some View {
        shape.strokeBorder(
            LinearGradient(stops: [
                .init(color: .white.opacity(0.42 * strength), location: 0),
                .init(color: .white.opacity(0.06 * strength), location: 0.35),
                .init(color: .white.opacity(0.02), location: 0.7),
                .init(color: Color.ice.opacity(0.22 * strength), location: 1),
            ], startPoint: UnitPoint(x: 0.32, y: 0.05), endPoint: UnitPoint(x: 0.68, y: 0.95)),
            lineWidth: 0.8)
        .allowsHitTesting(false)
    }
}

extension View {
    /// Karte/Gruppe/Block aus Inhaltsglas.
    func glassCard(_ tint: Color? = nil, radius: CGFloat = 24, strength: Double = 0.22, interactive: Bool = false) -> some View {
        self
            .overlay(LightEdge(shape: RoundedRectangle(cornerRadius: radius, style: .continuous)))
            .glassEffect(GlassKit.content(tint, strength: strength, interactive: interactive),
                         in: .rect(cornerRadius: radius))
    }

    /// Pille aus Inhaltsglas.
    func glassPill(_ tint: Color? = nil, strength: Double = 0.22, interactive: Bool = false) -> some View {
        self
            .overlay(LightEdge(shape: Capsule(), strength: 0.8))
            .glassEffect(GlassKit.content(tint, strength: strength, interactive: interactive), in: Capsule())
    }

    /// Innenknopf auf Glas (.ig): Hauch Weiß + 1-px-Innenkante, kein eigenes Glas.
    func innerGlass(radius: CGFloat = 14) -> some View {
        self.background(
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .fill(Color.white.opacity(0.07))
                .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .strokeBorder(Color.white.opacity(0.12), lineWidth: 0.7))
        )
    }
}

// MARK: - Knöpfe

/// Hauptaktion: Eisblau gefüllt.
struct IceButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 16, weight: .semibold))
            .foregroundStyle(Color.iceInk)
            .padding(.horizontal, 18).frame(minHeight: 46)
            .background(Capsule().fill(LinearGradient(colors: [.iceHi, .ice], startPoint: .top, endPoint: .bottom)))
            .shadow(color: Color.ice.opacity(0.3), radius: 5)
            .scaleEffect(configuration.isPressed ? 0.95 : 1)
            .animation(configuration.isPressed ? Springs.press : Springs.release, value: configuration.isPressed)
    }
}

/// Zweitaktion: Innenglas.
struct InnerButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 16, weight: .medium))
            .foregroundStyle(Color.fg)
            .padding(.horizontal, 16).frame(minHeight: 46)
            .innerGlass(radius: 23)
            .scaleEffect(configuration.isPressed ? 0.95 : 1)
            .animation(configuration.isPressed ? Springs.press : Springs.release, value: configuration.isPressed)
    }
}

/// Federt beim Drücken (für Zeilen/Karten).
struct PressStyle: ButtonStyle {
    var scale: CGFloat = 0.97
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? scale : 1)
            .animation(configuration.isPressed ? Springs.press : Springs.release, value: configuration.isPressed)
    }
}

extension ButtonStyle where Self == IceButtonStyle { static var ice: IceButtonStyle { .init() } }
extension ButtonStyle where Self == InnerButtonStyle { static var inner: InnerButtonStyle { .init() } }
extension ButtonStyle where Self == PressStyle { static var press: PressStyle { .init() } }

/// Runde Glaskugel-Taste (Zurück, Pfeile, Einstellungen).
struct SphereButton: View {
    var symbol: String
    var size: CGFloat = 44
    var label: String
    var action: () -> Void
    @State private var tick = 0

    var body: some View {
        Button {
            tick += 1
            action()
        } label: {
            Image(systemName: symbol)
                .font(.system(size: size * 0.38, weight: .semibold))
                .foregroundStyle(Color.fg)
                .frame(width: size, height: size)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .glassEffect(GlassKit.chrome(), in: Circle())
        .accessibilityLabel(label)
        .haptic(.selection, trigger: tick)
    }
}

// MARK: - Bausteine

struct SectionHeader: View {
    var title: String
    var detail: String? = nil
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(.jSection).foregroundStyle(Color.fg)
            if let detail { Text(detail).font(.jSmall).foregroundStyle(Color.fg3) }
            Spacer()
        }
        .textShadow()
        .padding(.top, 18).padding(.bottom, 2)
    }
}

struct PageHeader<Trailing: View>: View {
    var title: String
    var sub: String?
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.jLargeTitle).foregroundStyle(Color.fg)
                if let sub { Text(sub).font(.system(size: 15)).foregroundStyle(Color.fg2).contentTransition(.numericText()) }
            }
            Spacer()
            trailing()
        }
        .textShadow()
        .padding(.top, 8)
    }
}

extension PageHeader where Trailing == EmptyView {
    init(title: String, sub: String?) { self.init(title: title, sub: sub, trailing: { EmptyView() }) }
}

/// Fortschrittsbalken in Eisblau.
struct IceProgress: View {
    var value: Double
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.1))
                Capsule().fill(LinearGradient(colors: [.iceD, .ice, .iceHi], startPoint: .leading, endPoint: .trailing))
                    .frame(width: max(6, g.size.width * max(0, min(1, value))))

            }
        }
        .frame(height: 6)
    }
}

/// Punkt in Kategoriefarbe.
struct CatDot: View {
    var color: Color
    var size: CGFloat = 8
    var body: some View {
        Circle().fill(color).frame(width: size, height: size)
    }
}

/// Status-Punkt, der eisblau pulsiert (läuft).
struct PulseDot: View {
    var color: Color = .ice
    var pulsing = true
    @State private var on = false
    var body: some View {
        Circle().fill(color).frame(width: 8, height: 8)
            .opacity(on ? 1 : 0.45)
            .scaleEffect(on ? 1.15 : 0.9)
            .onAppear {
                guard pulsing, !Springs.reduce else { return }
                withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { on = true }
            }
    }
}

/// Freundliche Fehlerzeile (offline usw.).
struct OfflineBanner: View {
    var text: String
    var retry: (() -> Void)?
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "wifi.slash").foregroundStyle(Color.amber)
            Text(text).font(.jSmall).foregroundStyle(Color.fg2).lineLimit(2)
            Spacer(minLength: 0)
            if let retry {
                Button("Nochmal", action: retry).font(.jSmall.weight(.semibold)).foregroundStyle(Color.ice)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .glassCard(.amber, radius: 18, strength: 0.12)
    }
}

struct EmptyHint: View {
    var text: String
    var body: some View {
        Text(text).font(.system(size: 17, weight: .medium)).foregroundStyle(Color.fg3)
            .frame(maxWidth: .infinity).padding(.vertical, 28).textShadow()
    }
}

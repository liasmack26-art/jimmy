import SwiftUI
import CoreMotion

// MARK: - Licht (Neigen = Licht wandert)

@Observable
final class LightModel {
    /// Lichtrichtung (-1…1), Standard von links oben.
    var x: Double = -0.35
    var y: Double = -0.9
    private let motion = CMMotionManager()
    private var running = false

    var enabled: Bool {
        get { UserDefaults.standard.object(forKey: "tilt") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "tilt"); newValue ? start() : stop() }
    }

    func start() {
        guard enabled, !running, motion.isDeviceMotionAvailable else { return }
        running = true
        motion.deviceMotionUpdateInterval = 1.0 / 30.0
        motion.startDeviceMotionUpdates(to: .main) { [weak self] m, _ in
            guard let self, let g = m?.gravity else { return }
            // Neigen nach links/rechts/vorne verschiebt das Licht
            let tx = max(-1, min(1, -0.35 + g.x * 0.9))
            let ty = max(-1, min(1, -0.9 - (g.y + 0.6) * 0.7))
            let nx = self.x + (tx - self.x) * 0.18
            let ny = self.y + (ty - self.y) * 0.18
            if abs(nx - self.x) > 0.004 || abs(ny - self.y) > 0.004 {
                self.x = nx
                self.y = ny
            }
        }
    }

    func stop() {
        motion.stopDeviceMotionUpdates()
        running = false
        withAnimation(Springs.soft) { x = -0.35; y = -0.9 }
    }
}

// MARK: - Hintergrund

/// Fast schwarzer Fels, nur angedeutet. Licht folgt dem Neigen.
struct RockBackground: View {
    @Environment(LightModel.self) private var light

    var body: some View {
        let lx = Float(light.x), ly = Float(light.y)
        Rectangle()
            .fill(Color.bg)
            .visualEffect { content, proxy in
                content.colorEffect(ShaderLibrary.rock(.float2(proxy.size), .float2(lx, ly)))
            }
            .ignoresSafeArea()
            .accessibilityHidden(true)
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

/// Lichtkante: 1 px auf der Lichtseite, wandert mit dem Neigen.
struct LightEdge<S: InsettableShape>: View {
    @Environment(LightModel.self) private var light
    var shape: S
    var strength: Double = 1

    var body: some View {
        let start = UnitPoint(x: 0.5 + light.x * 0.5, y: 0.5 + light.y * 0.5)
        let end = UnitPoint(x: 0.5 - light.x * 0.5, y: 0.5 - light.y * 0.5)
        shape.strokeBorder(
            LinearGradient(stops: [
                .init(color: .white.opacity(0.42 * strength), location: 0),
                .init(color: .white.opacity(0.06 * strength), location: 0.35),
                .init(color: .white.opacity(0.02), location: 0.7),
                .init(color: Color.ice.opacity(0.22 * strength), location: 1),
            ], startPoint: start, endPoint: end),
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
            .shadow(color: Color.ice.opacity(0.35), radius: 10)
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
                    .shadow(color: .ice.opacity(0.5), radius: 6)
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
        Circle().fill(color).frame(width: size, height: size).shadow(color: color.opacity(0.6), radius: 3)
    }
}

/// Status-Punkt, der eisblau pulsiert (läuft).
struct PulseDot: View {
    var color: Color = .ice
    var pulsing = true
    @State private var on = false
    var body: some View {
        Circle().fill(color).frame(width: 8, height: 8)
            .shadow(color: color.opacity(on ? 0.9 : 0.3), radius: on ? 6 : 2)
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

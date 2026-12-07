import SwiftUI

/// Sprach-Ansicht: nur die Jimmy-Kugel (Glas, eisblaues Licht innen), darunter klein der Text.
/// Die Kugel verzieht sich nach 6 Frequenzbändern (Lias und Jimmy) und federt zurück.
/// Zeigt Jimmy etwas, wird sie zur Island-Pille oben mit Sprech-Linien, der Inhalt steht darunter.
struct VoiceView: View {
    @Environment(AppModel.self) private var app
    @State private var island = false
    @State private var showProposal: Proposal?
    @State private var showText: String?
    @State private var answer = ""
    @State private var heard = ""
    @State private var sim = LobeSim()
    @State private var toolsUsed: [String] = []
    @State private var appeared = false
    @State private var tick = 0

    private var voice: VoiceEngine { app.voice }

    var body: some View {
        GeometryReader { g in
            let center = CGPoint(x: g.size.width / 2, y: g.size.height * 0.40)
            let top = CGPoint(x: g.size.width / 2, y: g.safeAreaInsets.top + 22)
            ZStack(alignment: .top) {
                Color.black.opacity(0.55).ignoresSafeArea()
                if island { islandContent(topInset: g.safeAreaInsets.top) }
                orb(center: center, top: top)
                if !island { captionView(width: g.size.width, y: center.y + 210) }
                closeRow
            }
        }
        .background(RockBackground())
        .animation(Springs.orb, value: island)
        .haptic(.impact(weight: .light), trigger: tick)
        .task { await start() }
        .onDisappear { voice.stopAll() }
        .onChange(of: voice.phase) { old, new in
            // Gespräch: nach Jimmys Antwort direkt wieder zuhören
            if old == .speaking && new == .idle && !island { Task { await voice.startListening() } }
        }
    }

    private func islandContent(topInset: CGFloat) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let p = showProposal { ProposalCard(proposal: p, blocks: app.day.blocks) { closeIsland() } }
                if let t = showText {
                    Text(markdown(t)).font(.jBody).foregroundStyle(Color.fg)
                        .padding(16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .glassCard(nil, radius: 24, strength: 0)
                }
                if !toolsUsed.isEmpty {
                    Text(toolsUsed.joined(separator: " · ")).font(.jMini).foregroundStyle(Color.fg3)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, topInset + 60)
            .padding(.bottom, 40)
        }
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }

    private func orbEnergy(_ t: Double) -> Double {
        let base = Double(voice.energy)
        guard voice.phase == .thinking else { return base }
        return base + 0.15 + 0.1 * sin(t * 3)
    }

    private func orb(center: CGPoint, top: CGPoint) -> some View {
        let size: CGSize = island ? CGSize(width: 150, height: 40) : CGSize(width: 270, height: 270)
        let shape: AnyShape = island ? AnyShape(Capsule()) : AnyShape(Circle())
        let pos: CGPoint = island ? top : center
        let speaking: Bool = voice.phase == .speaking || voice.phase == .listening
        let label: String = island ? "Kugel wieder groß machen" : "Jimmy-Kugel, antippen zum Sprechen"
        // höchstens 60 fps (statt 120), läuft nur solange die Sprach-Ansicht offen ist
        return TimelineView(.animation(minimumInterval: 1.0 / 60.0)) { ctx in
            let t: Double = ctx.date.timeIntervalSinceReferenceDate
            let lobes: [Double] = sim.step(target: voice.bands, now: t, idle: voice.phase == .thinking)
            ZStack {
                OrbShape(lobes: lobes, energy: orbEnergy(t), time: t)
                if island { SpeechLines(bands: lobes, active: speaking) }
            }
            .frame(width: size.width, height: size.height)
            .contentShape(shape)
            .position(pos)
            .onTapGesture { orbTapped() }
            .scaleEffect(appeared ? 1 : 0.15, anchor: .bottomTrailing)
        }
        .ignoresSafeArea()
        .accessibilityLabel(label)
        .accessibilityAddTraits(.isButton)
    }

    private func captionView(width: CGFloat, y: CGFloat) -> some View {
        VStack(spacing: 10) {
            Text(statusText).font(.jSmall.weight(.semibold)).foregroundStyle(statusColor)
            Text(caption).font(.system(size: 17)).foregroundStyle(Color.fg)
                .multilineTextAlignment(.center).lineLimit(6)
                .padding(.horizontal, 28)
        }
        .frame(width: width)
        .position(x: width / 2, y: y)
        .textShadow()
        .transition(.opacity)
    }

    private var closeRow: some View {
        HStack {
            Spacer()
            SphereButton(symbol: "xmark", size: 44, label: "Schließen") { close() }
        }
        .padding(.horizontal, 16)
        .padding(.top, island ? 64 : 8)
    }

    private var statusText: String {
        switch voice.phase {
        case .idle: "Tippe die Kugel zum Sprechen"
        case .listening: "Ich höre zu"
        case .thinking: "Jimmy denkt nach"
        case .speaking: "Jimmy"
        case .denied(let s): s
        }
    }

    private var statusColor: Color {
        switch voice.phase {
        case .listening: .ice
        case .denied: .amber
        default: Color.fg2
        }
    }

    private var caption: String {
        switch voice.phase {
        case .listening: voice.transcript.isEmpty ? "…" : voice.transcript
        case .thinking: heard
        default: answer.isEmpty ? heard : answer
        }
    }

    private func start() async {
        withAnimation(Springs.orb) { appeared = true }
        voice.onFinishedListening = { text in Task { await ask(text) } }
        await voice.startListening()
    }

    private func orbTapped() {
        tick += 1
        if island { closeIsland(); return }
        switch voice.phase {
        case .listening: voice.finishListening()
        case .speaking: voice.stopSpeaking()
        case .thinking: break
        default: Task { await voice.startListening() }
        }
    }

    private func closeIsland() {
        withAnimation(Springs.orb) { island = false; showProposal = nil; showText = nil }
    }

    private func close() {
        voice.stopAll()
        withAnimation(Springs.orb) { appeared = false }
        app.showVoice = false
    }

    private func ask(_ text: String) async {
        heard = text
        answer = ""
        toolsUsed = []
        voice.beginAnswer()
        let v = voice
        await app.chat.send(text, mode: "sprache", callbacks: .init(
            delta: { d in
                answer += d
                v.feed(d)
            },
            tool: { t in
                if t.status != "start", let l = t.label, !toolsUsed.contains(l) { toolsUsed.append(l) }
            },
            proposal: { p in
                showProposal = p
                withAnimation(Springs.orb) { island = true }
            },
            done: { full in
                v.endAnswer()
                // Jimmy zeigt etwas: lange Antwort mit Werkzeugen → Inhalt unter der Island
                if showProposal == nil && !toolsUsed.isEmpty && full.count > 180 {
                    showText = full
                    withAnimation(Springs.orb) { island = true }
                }
            }
        ))
        await app.refresh(app.tab)
    }

    private func markdown(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    }
}

/// Federn für die 6 Zugrichtungen (k 280, d 11), feste Unterschritte 1/120 s.
final class LobeSim {
    private var x = [Double](repeating: 0, count: 6)
    private var v = [Double](repeating: 0, count: 6)
    private var last: Double = 0

    func step(target: [Float], now: Double, idle: Bool) -> [Double] {
        if last == 0 { last = now }
        var dt = min(0.1, now - last)
        last = now
        let k = 280.0, d = 11.0
        while dt > 0 {
            let h = min(dt, 1.0 / 120)
            for i in 0..<6 {
                var tg = i < target.count ? Double(target[i]) : 0
                if idle { tg = 0.08 + 0.06 * sin(now * 2.2 + Double(i)) }
                let a = -k * (x[i] - tg) - d * v[i]
                v[i] += a * h
                x[i] += v[i] * h
            }
            dt -= h
        }
        return x
    }
}

/// Die Kugel als Metal-Shader (SwiftUI colorEffect).
struct OrbShape: View {
    var lobes: [Double]
    var energy: Double
    var time: Double

    var body: some View {
        let l = lobes.map { Float(max(-0.3, min(1.4, $0))) }
        let e = Float(max(0, min(1, energy)))
        let t = Float(time.truncatingRemainder(dividingBy: 1000))
        Rectangle()
            .fill(.white)
            .visualEffect { content, proxy in
                content.colorEffect(ShaderLibrary.orb(.float2(proxy.size), .float(t), .floatArray(l), .float(e)))
            }
            .allowsHitTesting(false)
    }
}

/// Eisblaue Sprech-Linien in der Island-Pille.
struct SpeechLines: View {
    var bands: [Double]
    var active: Bool
    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<6, id: \.self) { i in
                Capsule().fill(Color.ice)
                    .frame(width: 3, height: 4 + 18 * CGFloat(active ? max(0, min(1, bands[i])) : 0.05))
                    .shadow(color: .ice, radius: 3)
            }
        }
    }
}

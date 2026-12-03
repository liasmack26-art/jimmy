import SwiftUI
import UIKit

/// Erster Start: Glasbildschirm „Code eingeben“. Code kommt vom Pi (einmalcode.py).
struct PairView: View {
    @Environment(AppModel.self) private var app
    @State private var code = ""
    @State private var busy = false
    @State private var error: String?
    @State private var server = API.shared.baseString
    @State private var showServer = false
    @State private var health: String?
    @State private var tick = 0
    @State private var shake: CGFloat = 0
    @FocusState private var focus: Bool

    var body: some View {
        ScrollView {
            VStack(spacing: 22) {
                Spacer(minLength: 60)
                Snail(pixel: 6, crawling: busy)
                Text("Jimmy").font(.system(size: 40, weight: .bold)).foregroundStyle(Color.fg).textShadow()

                VStack(alignment: .leading, spacing: 14) {
                    Text("Code eingeben").font(.jSection).foregroundStyle(Color.fg)
                    Text("Den Einmal-Code erzeugst du am PC auf dem Pi. Er gilt 15 Minuten.")
                        .font(.jSmall).foregroundStyle(Color.fg2)
                    TextField("XXXX-XXXX-XXXX", text: $code)
                        .focused($focus)
                        .font(.system(size: 26, weight: .semibold, design: .monospaced))
                        .multilineTextAlignment(.center)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .keyboardType(.asciiCapable)
                        .padding(.vertical, 14)
                        .innerGlass(radius: 20)
                        .offset(x: shake)
                        .onChange(of: code) { _, v in
                            let f = format(v)
                            if f != v { code = f }
                        }
                        .submitLabel(.go)
                        .onSubmit { Task { await pair() } }
                    if let error {
                        Text(error).font(.jSmall).foregroundStyle(Color.warn)
                    }
                    Button { Task { await pair() } } label: {
                        HStack {
                            if busy { ProgressView().tint(.iceInk) }
                            Text("Koppeln")
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.ice)
                    .disabled(code.filter({ $0.isLetter || $0.isNumber }).count < 6 || busy)
                }
                .padding(20)
                .glassCard(.ice, radius: 30, strength: 0.08)

                VStack(alignment: .leading, spacing: 8) {
                    Button { withAnimation(Springs.soft) { showServer.toggle() } } label: {
                        HStack {
                            Text("Server").font(.jSmall.weight(.semibold))
                            if let health { Text(health).font(.jMini) }
                            Spacer()
                            Image(systemName: "chevron.down").rotationEffect(.degrees(showServer ? 180 : 0))
                        }
                        .foregroundStyle(Color.fg3)
                    }
                    .buttonStyle(.plain)
                    if showServer {
                        TextField("https://…/jimmy", text: $server)
                            .font(.system(size: 13, design: .monospaced))
                            .autocorrectionDisabled()
                            .textInputAutocapitalization(.never)
                            .keyboardType(.URL)
                            .padding(12)
                            .innerGlass(radius: 14)
                            .onSubmit { API.shared.baseString = server; Task { await check() } }
                    }
                }
                .padding(.horizontal, 6)
            }
            .padding(.horizontal, 22)
        }
        .scrollDismissesKeyboard(.interactively)
        .haptic(.success, trigger: tick)
        .task { await check() }
    }

    /// "3f2a91bc07de" → "3F2A-91BC-07DE"
    private func format(_ v: String) -> String {
        let raw = v.uppercased().filter { $0.isLetter || $0.isNumber }.prefix(12)
        var out = ""
        for (i, c) in raw.enumerated() {
            if i > 0 && i % 4 == 0 { out.append("-") }
            out.append(c)
        }
        return out
    }

    private func check() async {
        if let h: Health = try? await API.shared.get("/api/health", cache: false), h.ok {
            health = "erreichbar"
        } else {
            health = "nicht erreichbar"
        }
    }

    private func pair() async {
        guard !busy else { return }
        busy = true; error = nil
        defer { busy = false }
        API.shared.baseString = server
        do {
            _ = try await API.shared.pair(code: code, deviceName: UIDevice.current.name)
            tick += 1
            focus = false
            app.didPair()
        } catch {
            self.error = APIError.friendly(error)
            withAnimation(.interpolatingSpring(stiffness: 900, damping: 8, initialVelocity: 40)) { shake = 1 }
            try? await Task.sleep(for: .milliseconds(120))
            withAnimation(.interpolatingSpring(stiffness: 600, damping: 10)) { shake = 0 }
        }
    }
}

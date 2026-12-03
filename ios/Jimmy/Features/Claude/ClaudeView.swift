import SwiftUI

/// Kontrollzentrum: „Braucht dich“ mit Antworten, zwei Glasringe, Session-Zeilen.
struct ClaudeView: View {
    @Environment(AppModel.self) private var app
    @State private var detail: ClaudeSession?

    private var store: ClaudeStore { app.claude }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .bottom) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Claude").font(.jLargeTitle).foregroundStyle(Color.fg)
                        Text(melderLine).font(.system(size: 15)).foregroundStyle(Color.fg2)
                    }
                    Spacer()
                    Clawd().padding(.bottom, 6)
                    SphereButton(symbol: "slider.horizontal.3", size: 44, label: "Einstellungen") { app.showSettings = true }
                }
                .textShadow()
                .padding(.top, 8)

                if let b = store.state.banner { OfflineBanner(text: b) { Task { await store.load() } } }

                NeedsYouStack()

                HStack(spacing: 12) {
                    UsageRing(title: "Pro-Usage", value: proValue, display: proValue.map { "\(Int($0 * 100)) %" } ?? "–",
                              timeFraction: proTime, footnote: proFoot)
                    UsageRing(title: "API von \(Int(store.overview?.costs?.budgetUsd ?? 100)) $", value: apiValue,
                              display: String(format: "%.0f $", store.overview?.costs?.monthUsd ?? 0),
                              timeFraction: monthFraction, footnote: String(format: "heute %.2f $", store.overview?.costs?.todayUsd ?? 0))
                }

                SectionHeader(title: "Sessions", detail: "\(store.sessions.count)")
                if store.sessions.isEmpty {
                    EmptyHint(text: store.overview == nil ? "Noch nichts geladen." : "Keine Sessions.")
                } else {
                    VStack(spacing: 0) {
                        ForEach(store.sessions) { s in
                            Button { detail = s } label: { SessionRow(session: s) }.buttonStyle(.plain)
                            if s.id != store.sessions.last?.id { Rectangle().fill(Color.hair).frame(height: 0.5).padding(.leading, 40) }
                        }
                    }
                    .padding(.vertical, 4)
                    .glassCard(nil, radius: 24, strength: 0)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 120)
        }
        .scrollIndicators(.hidden)
        .refreshable { await store.load() }
        .sheet(item: $detail) { s in SessionSheet(session: s).presentationDetents([.medium, .large]) }
        .onChange(of: app.focusSession) { _, s in if let s { detail = s; app.focusSession = nil } }
    }

    private var melderLine: String { "PC und Laptop" }

    private var proValue: Double? {
        guard let u = store.overview?.proUsage else { return nil }
        return (u.weekPct ?? u.fiveHourPct).map { $0 / 100 }
    }

    private var proFoot: String {
        guard let u = store.overview?.proUsage else { return "kein Wert" }
        var parts: [String] = []
        if let f = u.fiveHourPct { parts.append("5 h: \(Int(f)) %") }
        if let r = TimeUtil.parseISO(u.resetsAt) {
            let h = Int(r.timeIntervalSinceNow / 3600)
            parts.append(h >= 24 ? "neu in \(h / 24) T." : "neu in \(max(0, h)) h")
        }
        return parts.isEmpty ? "Woche" : parts.joined(separator: " · ")
    }

    /// Anteil der Woche, der schon vorbei ist (für die weiße Zeitmarke).
    private var proTime: Double? {
        guard let r = TimeUtil.parseISO(store.overview?.proUsage?.resetsAt) else { return nil }
        let left = r.timeIntervalSinceNow
        return max(0, min(1, 1 - left / (7 * 86400)))
    }

    private var apiValue: Double? {
        guard let c = store.overview?.costs, let b = c.budgetUsd, b > 0 else { return nil }
        return (c.monthUsd ?? 0) / b
    }

    private var monthFraction: Double {
        let cal = TimeUtil.cal
        let now = Date()
        let day = Double(cal.component(.day, from: now)) - 1 + Double(TimeUtil.minuteOfDay(now)) / 1440
        let days = Double(cal.range(of: .day, in: .month, for: now)?.count ?? 30)
        return day / days
    }
}

// MARK: - Braucht dich

struct NeedsYouStack: View {
    @Environment(AppModel.self) private var app
    @State private var flying: String?
    @State private var text = ""
    @State private var sending = false
    @State private var tick = 0
    @FocusState private var focus: Bool

    var body: some View {
        let needs = app.claude.needs.filter { $0.reply?.status != "wartet" || $0.id == flying }
        if let s = needs.first {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 8) {
                    Circle().fill(Color.amber).frame(width: 8, height: 8).shadow(color: .amber, radius: 4)
                    Text("Braucht dich").font(.jSmall.weight(.bold)).foregroundStyle(Color.amber)
                    Spacer()
                    if needs.count > 1 { Text("1 von \(needs.count)").font(.jSmall).foregroundStyle(Color.fg3) }
                }
                HStack(spacing: 6) {
                    Image(systemName: s.device == "laptop" ? "laptopcomputer" : "desktopcomputer").font(.system(size: 12))
                    Text(s.name).font(.jSmall.weight(.semibold))
                    Text(TimeUtil.relative(s.updated)).font(.jSmall)
                }
                .foregroundStyle(Color.fg2)
                Text(s.question ?? s.lastMessage ?? "Wartet auf dich.")
                    .font(.system(size: 22, weight: .semibold)).foregroundStyle(Color.fg)
                    .lineLimit(6)
                if let st = s.reply?.status, st == "wartet" || st == "laeuft" {
                    Label(st == "wartet" ? "Antwort wartet auf den Melder" : "Läuft …", systemImage: "hourglass").font(.jSmall).foregroundStyle(Color.ice)
                }
                HStack(spacing: 8) {
                    Button("Ja") { Task { await answer(s, "Ja") } }.buttonStyle(.ice)
                    Button("Nein") { Task { await answer(s, "Nein") } }.buttonStyle(.inner)
                    Spacer()
                    Button { Task { try? await app.claude.dismiss(s) } } label: { Image(systemName: "xmark") }
                        .buttonStyle(.inner).accessibilityLabel("Aus der Liste nehmen")
                }
                .disabled(sending)
                HStack(spacing: 8) {
                    TextField("Antworten …", text: $text, axis: .vertical)
                        .focused($focus)
                        .lineLimit(1...4)
                        .textFieldStyle(.plain)
                        .padding(.horizontal, 14).padding(.vertical, 11)
                        .innerGlass(radius: 22)
                    Button { Task { await answer(s, text) } } label: { Image(systemName: "arrow.up").font(.system(size: 17, weight: .bold)) }
                        .buttonStyle(.ice)
                        .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty || sending)
                        .accessibilityLabel("Senden")
                }
            }
            .padding(18)
            .glassCard(.amber, radius: 30, strength: 0.16)
            .offset(x: flying == s.id ? 520 : 0)
            .rotationEffect(.degrees(flying == s.id ? 8 : 0))
            .id(s.id)
            .transition(.asymmetric(insertion: .scale(scale: 0.9).combined(with: .opacity), removal: .opacity))
            .haptic(.success, trigger: tick)
        } else if app.claude.overview != nil {
            HStack(spacing: 8) {
                PulseDot()
                Text("Alles ruhig").font(.system(size: 15, weight: .medium)).foregroundStyle(Color.fg)
            }
            .padding(.horizontal, 16).frame(height: 40)
            .glassPill(.ice, strength: 0.08)
            .transition(.scale(scale: 0.6, anchor: .leading).combined(with: .opacity))
        }
    }

    private func answer(_ s: ClaudeSession, _ t: String) async {
        let msg = t.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !msg.isEmpty else { return }
        sending = true; defer { sending = false }
        do {
            focus = false
            try await app.claude.reply(s, msg)
            tick += 1
            text = ""
            withAnimation(Springs.fly) { flying = s.id }
            try? await Task.sleep(for: .milliseconds(380))
            withAnimation(Springs.soft) { flying = nil }
            app.showToast("Antwort geschickt")
        } catch {
            app.showToast(APIError.friendly(error))
        }
    }
}

// MARK: - Ringe

struct UsageRing: View {
    var title: String
    var value: Double?
    var display: String
    var timeFraction: Double?
    var footnote: String

    var body: some View {
        let v = max(0, min(1, value ?? 0))
        let fast = timeFraction.map { v > $0 + 0.1 } ?? false
        VStack(spacing: 8) {
            ZStack {
                Circle().stroke(Color.white.opacity(0.08), lineWidth: 9)
                Circle().trim(from: 0, to: max(0.001, v))
                    .stroke(fast ? Color.amber : Color.ice, style: StrokeStyle(lineWidth: 9, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                    .shadow(color: (fast ? Color.amber : Color.ice).opacity(0.6), radius: 6)
                if let t = timeFraction {
                    Circle().fill(.white).frame(width: 6, height: 6)
                        .offset(y: -51)
                        .rotationEffect(.degrees(t * 360))
                        .shadow(color: .white, radius: 3)
                }
                VStack(spacing: 1) {
                    Text(display).font(.system(size: 22, weight: .bold)).monospacedDigit().foregroundStyle(Color.fg)
                    Text(title).font(.system(size: 11, weight: .medium)).foregroundStyle(Color.fg2)
                }
            }
            .frame(width: 102, height: 102)
            .padding(10)
            .glassEffect(GlassKit.content(nil), in: Circle())
            Text(fast ? "zu schnell" : footnote).font(.jMini).foregroundStyle(fast ? Color.amber : Color.fg3).lineLimit(1)
        }
        .frame(maxWidth: .infinity)
        .animation(Springs.soft, value: v)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Sessions

struct SessionRow: View {
    let session: ClaudeSession
    var body: some View {
        HStack(spacing: 12) {
            statusDot.frame(width: 16)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(session.name).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.fg)
                    Image(systemName: session.device == "laptop" ? "laptopcomputer" : "desktopcomputer").font(.system(size: 11)).foregroundStyle(Color.fg3)
                }
                Text(session.question ?? session.lastMessage ?? session.lastPrompt ?? "")
                    .font(.system(size: 13)).foregroundStyle(Color.fg2).lineLimit(1)
            }
            Spacer()
            Text(TimeUtil.relative(session.updated)).font(.jMini).foregroundStyle(Color.fg3)
        }
        .padding(.horizontal, 14).frame(minHeight: 54)
        .contentShape(Rectangle())
    }

    @ViewBuilder private var statusDot: some View {
        switch session.status {
        case "laeuft": PulseDot()
        case "braucht_dich": Circle().fill(Color.amber).frame(width: 8, height: 8).shadow(color: .amber, radius: 3)
        default: Circle().fill(Color.fg3).frame(width: 7, height: 7)
        }
    }
}

struct SessionSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let session: ClaudeSession
    @State private var text = ""
    @State private var busy = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text(session.name).font(.system(size: 26, weight: .bold)).foregroundStyle(Color.fg)
                    Spacer()
                    Text(statusName).font(.jSmall.weight(.semibold)).foregroundStyle(session.status == "braucht_dich" ? Color.amber : Color.ice)
                }
                if let c = session.cwd { Text(c).font(.system(size: 12, design: .monospaced)).foregroundStyle(Color.fg3).lineLimit(1) }
                if let q = session.question { block("Frage", q) }
                if let p = session.lastPrompt { block("Letzter Auftrag", p) }
                if let m = session.lastMessage { block("Letzte Nachricht", m) }
                if let r = session.reply {
                    block("Deine Antwort (\(r.status ?? "?"))", (r.text ?? "") + (r.result.map { "\n\n→ \($0)" } ?? ""))
                }
                HStack(spacing: 8) {
                    TextField("Antwort an Claude …", text: $text, axis: .vertical)
                        .lineLimit(1...5)
                        .textFieldStyle(.plain)
                        .padding(.horizontal, 14).padding(.vertical, 11)
                        .innerGlass(radius: 22)
                    Button {
                        Task {
                            busy = true; defer { busy = false }
                            do { try await app.claude.reply(session, text); app.showToast("Antwort geschickt"); dismiss() }
                            catch { app.showToast(APIError.friendly(error)) }
                        }
                    } label: { Image(systemName: "arrow.up").font(.system(size: 17, weight: .bold)) }
                        .buttonStyle(.ice)
                        .disabled(text.isEmpty || busy)
                        .accessibilityLabel("Senden")
                }
                Button("Aus der Liste nehmen") { Task { try? await app.claude.dismiss(session); dismiss() } }
                    .buttonStyle(.inner)
            }
            .padding(20)
        }
    }

    private var statusName: String {
        switch session.status {
        case "laeuft": "läuft"
        case "braucht_dich": "braucht dich"
        case "fertig": "fertig"
        default: "beendet"
        }
    }

    private func block(_ t: String, _ body: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(t).font(.jMini).foregroundStyle(Color.fg3)
            Text(body).font(.system(size: 15)).foregroundStyle(Color.fg).textSelection(.enabled)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .innerGlass(radius: 16)
    }
}

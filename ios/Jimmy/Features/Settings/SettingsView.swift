import SwiftUI
import UIKit
import CoreLocation

struct SettingsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @AppStorage("haptics") private var haptics = true
    @AppStorage("blockEndNotes") private var blockEndNotes = true

    @State private var tilt = true
    @State private var push: PushInfo?
    @State private var settings: ServerSettings?
    @State private var status: ServerStatus?
    @State private var regions: [SavedRegion] = []
    @State private var locStatus = LocationService.shared.statusText
    @State private var saving: String?
    @State private var briefing = Date()
    @State private var server = API.shared.baseString
    @State private var confirmRotate = false
    @State private var confirmLogout = false
    @State private var message: String?

    private let places: [(String, String, Double)] = [("zuhause", "Zuhause", 100), ("schule", "Schule", 150), ("gym", "Gym", 80)]

    var body: some View {
        NavigationStack {
            Form {
                Section("Darstellung") {
                    Toggle("Licht folgt dem Neigen", isOn: $tilt)
                        .onChange(of: tilt) { _, v in app.light.enabled = v }
                    Toggle("Vibration", isOn: $haptics)
                    Toggle("Erinnerung kurz vor Blockende", isOn: $blockEndNotes)
                }

                Section {
                    if let p = push {
                        LabeledContent("Thema") {
                            Text(p.topic).font(.system(size: 13, design: .monospaced)).lineLimit(1).truncationMode(.middle)
                                .textSelection(.enabled)
                        }
                        Button { subscribe(p) } label: { Label("In ntfy abonnieren", systemImage: "bell.badge") }
                        Button { UIPasteboard.general.string = p.topic; message = "Thema kopiert" } label: { Label("Thema kopieren", systemImage: "doc.on.doc") }
                        Button { Task { await testPush() } } label: { Label("Test-Push schicken", systemImage: "paperplane") }
                        Button(role: .destructive) { confirmRotate = true } label: { Label("Neues geheimes Thema", systemImage: "arrow.triangle.2.circlepath") }
                    } else {
                        Text("Lädt …").foregroundStyle(Color.fg3)
                    }
                    Link(destination: URL(string: "https://apps.apple.com/app/ntfy/id1625396347")!) {
                        Label("ntfy-App im App Store", systemImage: "arrow.down.app")
                    }
                } header: { Text("Push (ntfy)") } footer: {
                    Text("Jimmy schickt Pushes über ntfy. Abonniere das Thema in der ntfy-App, dann kommen sie auch, wenn Jimmy zu ist.")
                }

                if let s = settings {
                    Section("Benachrichtigungen") {
                        ForEach(["briefing": "Morgen-Briefing", "block": "Block-Wechsel", "prep": "Vor der Stunde", "todo": "Todo-Erinnerungen",
                                 "claude": "Claude braucht dich", "proposal": "Umplan-Vorschläge"].sorted { $0.value < $1.value }, id: \.key) { item in
                            Toggle(item.value, isOn: Binding(
                                get: { s.push?[item.key] ?? true },
                                set: { v in Task { await patch(["push": [item.key: v]]) } }))
                        }
                        DatePicker("Morgen-Briefing", selection: $briefing, displayedComponents: .hourAndMinute)
                            .onChange(of: briefing) { _, d in
                                let t = TimeUtil.hhmm(TimeUtil.minuteOfDay(d))
                                if t != s.morningBriefingTime { Task { await patch(["morning_briefing_time": t]) } }
                            }
                        Stepper("Vorbereitung \(s.prepMinutesBefore ?? 10) Min. vorher", value: Binding(
                            get: { s.prepMinutesBefore ?? 10 },
                            set: { v in Task { await patch(["prep_minutes_before": v]) } }), in: 0...60, step: 5)
                    }
                }

                Section {
                    LabeledContent("Standort", value: locStatus)
                    if LocationService.shared.status != .authorizedAlways {
                        Button("Standort „Immer“ erlauben") {
                            UserDefaults.standard.set(true, forKey: "wantsAlways")
                            LocationService.shared.requestAlways()
                        }
                    }
                    ForEach(places, id: \.0) { place in
                        let (key, name, radius) = place
                        let r = regions.first { $0.name == key }
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(name)
                                Text(r.map { String(format: "%.4f, %.4f · %.0f m", $0.lat, $0.lon, $0.radiusM) } ?? "nicht gespeichert")
                                    .font(.jMini).foregroundStyle(Color.fg3)
                            }
                            Spacer()
                            if saving == key { ProgressView() } else {
                                Button("Aktuellen Ort speichern") { Task { await save(key, name, radius) } }
                                    .font(.system(size: 13, weight: .semibold))
                                    .buttonStyle(.borderless)
                            }
                        }
                    }
                } header: { Text("Orte") } footer: {
                    Text("Jimmy merkt, wenn du ankommst oder gehst (z. B. Gym früher verlassen → Vorschlag).")
                }

                Section("Verbindung") {
                    TextField("Server", text: $server)
                        .font(.system(size: 13, design: .monospaced))
                        .autocorrectionDisabled().textInputAutocapitalization(.never).keyboardType(.URL)
                        .onSubmit { API.shared.baseString = server }
                    if let st = status {
                        LabeledContent("API-Key am Pi", value: st.apiKeySet == true ? "ja" : "fehlt")
                        ForEach((st.melderLastSeen ?? [:]).sorted { $0.key < $1.key }, id: \.key) { item in
                            LabeledContent("Melder \(item.key == "pc" ? "PC" : item.key.capitalized)", value: item.value.map { TimeUtil.relative($0) } ?? "nie")
                        }
                    }
                    LabeledContent("Stimme", value: VoiceEngine.voiceName)
                    LabeledContent("Widget-Daten", value: SharedStore.available ? "App Group ok" : "App Group fehlt")
                    Button("Abmelden", role: .destructive) { confirmLogout = true }
                }

                Section {
                    HStack(spacing: 16) {
                        Image("IconPreview").resizable().frame(width: 64, height: 64)
                            .clipShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Jimmy").font(.jHead)
                            Text("Version \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?") (\(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"))")
                                .font(.jSmall).foregroundStyle(Color.fg3)
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(RockBackground())
            .navigationTitle("Einstellungen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } } }
            .overlay(alignment: .bottom) {
                if let m = message {
                    Text(m).font(.jSmall).padding(.horizontal, 14).padding(.vertical, 10).glassPill(nil)
                        .padding(.bottom, 20)
                        .task { try? await Task.sleep(for: .seconds(2.5)); message = nil }
                }
            }
            .confirmationDialog("Neues Thema erzeugen? Das alte geht dann nicht mehr, du musst in ntfy neu abonnieren.", isPresented: $confirmRotate, titleVisibility: .visible) {
                Button("Neues Thema", role: .destructive) { Task { push = try? await API.shared.send("POST", "/api/push/rotate"); app.startNtfy() } }
            }
            .confirmationDialog("Abmelden? Danach brauchst du einen neuen Code.", isPresented: $confirmLogout, titleVisibility: .visible) {
                Button("Abmelden", role: .destructive) {
                    Task {
                        try? await API.shared.fire("POST", "/api/auth/logout")
                        dismiss()
                        app.unpaired()
                    }
                }
            }
        }
        .task { await load() }
        .onAppear {
            tilt = app.light.enabled
            LocationService.shared.onAuthChange = { _ in DispatchQueue.main.async { locStatus = LocationService.shared.statusText } }
        }
    }

    private func load() async {
        async let p: PushInfo? = try? API.shared.get("/api/push")
        async let s: ServerSettings? = try? API.shared.get("/api/settings")
        async let st: ServerStatus? = try? API.shared.get("/api/status", cache: false)
        async let r: [SavedRegion]? = try? API.shared.get("/api/location/regions")
        push = await p
        settings = await s
        status = await st
        regions = await r ?? []
        if let t = settings?.morningBriefingTime { briefing = DayLogic.dateOf(day: TimeUtil.today(), minute: TimeUtil.minutes(t)) }
    }

    private func patch(_ body: [String: Any]) async {
        guard let data = try? JSONSerialization.data(withJSONObject: body),
              let d = try? await API.shared.raw("PATCH", "/api/settings", body: data),
              let s = try? JSON.decoder.decode(ServerSettings.self, from: d) else { message = "Nicht gespeichert"; return }
        settings = s
    }

    /// ntfy-Deep-Link; geht das nicht, Thema kopieren und ntfy öffnen.
    private func subscribe(_ p: PushInfo) {
        let host = URL(string: p.server)?.host ?? "ntfy.sh"
        guard let deep = URL(string: "ntfy://\(host)/\(p.topic)") else { return }
        UIApplication.shared.open(deep) { ok in
            if !ok {
                UIPasteboard.general.string = p.topic
                message = "Thema kopiert. In ntfy: + → einfügen → Abonnieren"
                if let store = URL(string: "https://apps.apple.com/app/ntfy/id1625396347") { openURL(store) }
            }
        }
    }

    private func testPush() async {
        do { try await API.shared.fire("POST", "/api/push/test"); message = "Test-Push geschickt" }
        catch { message = APIError.friendly(error) }
    }

    private func save(_ key: String, _ name: String, _ radius: Double) async {
        saving = key; defer { saving = nil }
        do {
            regions = try await LocationService.shared.saveCurrent(as: key, radius: radius)
            message = "\(name) gespeichert"
        } catch { message = APIError.friendly(error) }
    }
}

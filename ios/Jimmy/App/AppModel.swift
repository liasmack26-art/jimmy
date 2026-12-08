import Foundation
import SwiftUI

enum Tab: Int, CaseIterable, Identifiable {
    case tag, schule, todo, mindmaps, claude
    var id: Int { rawValue }

    var label: String {
        switch self {
        case .tag: "Tag"
        case .schule: "Schule"
        case .todo: "Todo"
        case .mindmaps: "Mindmaps"
        case .claude: "Claude"
        }
    }

    /// Gedrückthalten öffnet das Kategorie-Menü.
    var hasMenu: Bool { self == .todo || self == .mindmaps }
}

struct Banner: Identifiable, Equatable {
    var id = UUID()
    var title: String
    var message: String
    var link: String?
}

@MainActor @Observable
final class AppModel {
    var paired = API.shared.isPaired
    var tab: Tab = .tag
    var previousTab: Tab = .tag
    var showChat = false
    var showVoice = false
    var showSettings = false
    var todoFilter: String?
    var mindFilter: String?
    var toast: String?
    var banner: Banner?
    var booted = false

    // Ziele aus Deep-Links
    var focusProposal: Proposal?
    var focusTodo: Int?
    var focusPeriod: Int?
    var focusSession: ClaudeSession?
    var focusMindmap: String?

    let day = DayStore()
    let todos = TodoStore()
    let school = SchoolStore()
    let mind = MindStore()
    let claude = ClaudeStore()
    let chat = ChatStore()
    let voice = VoiceEngine()
    let light = LightModel()

    @ObservationIgnored private var toastTask: Task<Void, Never>?
    @ObservationIgnored private var bannerTask: Task<Void, Never>?
    @ObservationIgnored private var ntfyTask: Task<Void, Never>?
    @ObservationIgnored private var pollTask: Task<Void, Never>?

    init() {
        NotificationCenter.default.addObserver(forName: API.unauthorizedNote, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.unpaired() }
        }
    }

    @ObservationIgnored private var clearPrevTask: Task<Void, Never>?

    func select(_ t: Tab) {
        guard t != tab else { return }
        previousTab = tab
        withAnimation(Springs.page) { tab = t }
        // nach dem Federn die alte Seite abbauen
        clearPrevTask?.cancel()
        clearPrevTask = Task {
            try? await Task.sleep(for: .milliseconds(650))
            if !Task.isCancelled { previousTab = tab }
        }
    }

    func showToast(_ s: String) {
        toastTask?.cancel()
        withAnimation(Springs.soft) { toast = s }
        toastTask = Task {
            try? await Task.sleep(for: .seconds(2.4))
            if !Task.isCancelled { withAnimation(Springs.soft) { toast = nil } }
        }
    }

    func showBanner(_ b: Banner) {
        bannerTask?.cancel()
        withAnimation(Springs.soft) { banner = b }
        bannerTask = Task {
            try? await Task.sleep(for: .seconds(4.5))
            if !Task.isCancelled { withAnimation(Springs.soft) { banner = nil } }
        }
    }

    // MARK: Start

    func didPair() {
        paired = true
        Task { await refreshAll() }
        LocalNotes.requestPermission()
        startServices()
    }

    func unpaired() {
        API.shared.unpair()
        paired = false
        ntfyTask?.cancel()
    }

    func startServices() {
        guard paired else { return }
        light.start()
        LocationService.shared.start()
        BackgroundRefresh.schedule()
        startNtfy()
    }

    func refreshAll() async {
        guard paired else { return }
        async let a: Void = day.load()
        async let b: Void = todos.load()
        async let c: Void = school.load()
        async let d: Void = mind.load()
        async let e: Void = claude.load()
        _ = await (a, b, c, d, e)
        if let s: ServerSettings = try? await API.shared.get("/api/settings"), let n = s.todoReminderAfterPostpones {
            todos.reminderAfter = n
        }
    }

    func refresh(_ t: Tab) async {
        switch t {
        case .tag: await day.load()
        case .schule: await school.load()
        case .todo: await todos.load()
        case .mindmaps: await mind.load()
        case .claude: await claude.load()
        }
    }

    /// Solange die App offen ist: Claude-Tab regelmäßig neu laden.
    func startPolling() {
        pollTask?.cancel()
        pollTask = Task {
            // Claude-Tab alle 20 s, Tag nur jede Minute (vorher alle 12 s mit 3 Anfragen + Widget-Reload)
            var n = 0
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(20))
                if Task.isCancelled { break }
                n += 1
                if tab == .claude && !showChat && !showVoice { await claude.load() }
                if n % 3 == 0, tab == .tag, day.date == TimeUtil.today(), !showChat, !showVoice { await day.load() }
            }
        }
    }

    func stopPolling() { pollTask?.cancel() }

    // MARK: ntfy (In-App-Benachrichtigungen, solange offen)

    func startNtfy() {
        ntfyTask?.cancel()
        if Mock.isOn { return }   // Demo-/UI-Test-Modus: kein Push-Stream
        ntfyTask = Task {
            var delay = 2.0
            while !Task.isCancelled {
                guard let info: PushInfo = try? await API.shared.get("/api/push") else {
                    try? await Task.sleep(for: .seconds(30)); continue
                }
                do {
                    for try await m in API.shared.ntfyStream(info) {
                        delay = 2
                        handlePush(m)
                    }
                } catch {}
                try? await Task.sleep(for: .seconds(delay))
                delay = min(60, delay * 2)
            }
        }
    }

    func stopNtfy() { ntfyTask?.cancel() }

    private func handlePush(_ m: NtfyMessage) {
        showBanner(Banner(title: m.title ?? "Jimmy", message: m.message ?? "", link: m.click))
        let kind = (m.tags ?? []).dropFirst().first ?? ""
        Task {
            switch kind {
            case "block", "proposal", "briefing": await day.load()
            case "todo": await todos.load()
            case "prep": await school.load()
            case "claude": await claude.load()
            default: break
            }
        }
    }

    // MARK: Deep-Links

    func open(_ url: URL) {
        guard let link = DeepLink(url: url) else { return }
        showChat = false
        showVoice = false
        switch link {
        case .tag(let d):
            select(.tag)
            if let d { Task { await day.select(d) } }
        case .proposal(let id):
            select(.tag)
            Task {
                if let p = await day.proposal(id) { focusProposal = p }
                else { showToast("Vorschlag nicht mehr offen") }
            }
        case .todo(let id):
            select(.todo)
            focusTodo = id
        case .schule(let d, let p):
            select(.schule)
            focusPeriod = p
            if let d, d != school.date { school.date = d; Task { await school.load() } }
        case .claude(let id):
            select(.claude)
            if let id { Task { focusSession = await claude.session(id) } }
        case .mindmaps(let path):
            select(.mindmaps)
            focusMindmap = path
        case .chat:
            showChat = true
        case .voice:
            showVoice = true
        }
    }
}

import Foundation

/// Demo-/Testmodus: Start mit Launch-Argument `-UITestMock`.
/// Die App gilt dann als gekoppelt, es geht nichts ins Netz, und alle API-Aufrufe
/// werden von `MockServer` beantwortet (als echtes JSON, damit die echten Decoder laufen).
enum Mock {
    static let isOn: Bool = ProcessInfo.processInfo.arguments.contains("-UITestMock")
}

/// Fängt im Mock-Modus alle Anfragen der API-Session ab.
final class MockURLProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { Mock.isOn }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let r = MockServer.shared.handle(request)
        let url = request.url ?? URL(string: "https://mock.local")!
        let resp = HTTPURLResponse(url: url, statusCode: r.status, httpVersion: "HTTP/1.1",
                                   headerFields: ["Content-Type": r.type])!
        client?.urlProtocol(self, didReceive: resp, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: r.data)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

/// Realistische Testdaten passend zu JimmyCore/Models.swift. Hält einen kleinen Zustand
/// (Todos, Hausaufgaben), damit Abhaken/Löschen in der UI sichtbar wirkt.
final class MockServer: @unchecked Sendable {
    static let shared = MockServer()

    struct Reply { var status = 200; var data: Data; var type = "application/json" }

    private let lock = NSLock()
    private lazy var todos: [Todo] = makeTodos()
    private lazy var homework: [Homework] = makeHomework()

    // MARK: Routing

    func handle(_ req: URLRequest) -> Reply {
        lock.lock(); defer { lock.unlock() }
        let method = req.httpMethod ?? "GET"
        let comps = req.url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false) }
        var path = comps?.path ?? "/"
        if let r = path.range(of: "/api/") { path = String(path[r.lowerBound...]) }
        var q: [String: String] = [:]
        for i in comps?.queryItems ?? [] { q[i.name] = i.value ?? "" }
        let body = Self.body(of: req)
        let parts = path.split(separator: "/").map(String.init)   // ["api", "todos", "12", "done"]
        let today = TimeUtil.today()

        func num(_ i: Int) -> Int? { parts.count > i ? Int(parts[i]) : nil }

        switch (method, parts.dropFirst().first ?? "") {
        // Tag
        case ("GET", "day"):
            return ok(dayPlan(parts.count > 2 ? parts[2] : today))
        case ("GET", "week"):
            let start = q["start"] ?? TimeUtil.monday(of: today)
            let days = (0..<7).map { i -> WeekDay in
                let d = TimeUtil.addDays(start, i)
                return WeekDay(date: d, weekday: TimeUtil.weekdayKeys[TimeUtil.weekdayIndex(d)], blocks: blocks(d))
            }
            return ok(WeekPlan(start: start, days: days))
        case ("GET", "proposals"):
            return ok([proposal(today)])
        case ("POST", "proposals"):
            if parts.last == "accept" { return ok(AcceptResponse(ok: true, blocks: blocks(today))) }
            return ok(OKResponse(ok: true))
        case (_, "blocks"):
            if parts.last == "finish" { return ok(FinishResponse(block: blocks(today).first, proposal: nil)) }
            if parts.last == "longer" { return ok(ProposalResponse(proposal: proposal(today))) }
            if method == "DELETE" { return ok(OKResponse(ok: true)) }
            let f = (try? JSON.decoder.decode(BlockFields.self, from: body)) ?? BlockFields()
            return ok(Block(id: num(2) ?? 999, date: f.date ?? today, start: f.start ?? "16:00", end: f.end ?? "17:00",
                            title: f.title ?? "Neuer Block", category: f.category ?? "projekte", note: f.note, done: false, source: "app"))

        // Todos
        case ("GET", "todos"):
            if q["status"] == "abgelehnt" { return ok(rejectedTodos()) }
            if q["done"] == "false" { return ok(todos.filter { !$0.isDone }) }
            return ok(todos)
        case ("POST", "todos") where parts.count == 2:
            let n = (try? JSON.decoder.decode(NewTodo.self, from: body))
            let t = Todo(id: (todos.map(\.id).max() ?? 100) + 1, text: n?.text ?? "Neues Todo", category: n?.category ?? "sonstiges",
                         priority: n?.priority ?? 2, due: n?.due, done: false, postponed: 0, source: "app", status: "aktiv",
                         created: TimeUtil.iso(Date()), updated: TimeUtil.iso(Date()))
            todos.append(t)
            return ok(TodoCreateResponse(accepted: true, reason: nil, todo: t))
        case (_, "todos"):
            guard let id = num(2), let i = todos.firstIndex(where: { $0.id == id }) else { return notFound() }
            if method == "DELETE" { todos.remove(at: i); return ok(OKResponse(ok: true)) }
            if parts.last == "done" { todos[i].done = true; todos[i].doneAt = TimeUtil.iso(Date()) }
            if parts.last == "postpone" {
                struct D: Decodable { var due: String? }
                todos[i].due = (try? JSON.decoder.decode(D.self, from: body))?.due ?? TimeUtil.addDays(today, 1)
                todos[i].postponed = (todos[i].postponed ?? 0) + 1
            }
            return ok(todos[i])

        // Schule
        case (_, "school"):
            return school(method, parts, q, body, today)

        // Mindmaps
        case ("GET", "mindmaps") where parts.count == 2:
            return ok(mindmaps())
        case ("GET", "mindmaps") where parts.count > 2 && parts[2] == "about-me":
            return ok(aboutMe())
        case (_, "mindmaps"):
            if parts.count > 2 && parts[2] == "node" {
                struct E: Decodable { var path: String? }
                let p = (try? JSON.decoder.decode(E.self, from: body))?.path ?? "02_Projekte/Jimmy/Jimmy.md"
                return ok(noteMap(p))
            }
            return ok(noteMap(q["path"] ?? "02_Projekte/Jimmy/Jimmy.md"))

        // Claude
        case ("GET", "claude") where parts.count > 2 && parts[2] == "overview":
            return ok(claudeOverview())
        case ("GET", "claude"):
            let id = parts.count > 3 ? parts[3] : ""
            let o = claudeOverview()
            guard let s = (o.needsYou + o.running + o.done).first(where: { $0.id == id }) else { return notFound() }
            return ok(s)
        case ("POST", "claude"):
            if parts.last == "reply" { return ok(ReplyResponse(reply: SessionReply(id: 9, status: "wartet", text: "Ja", result: nil))) }
            return ok(OKResponse(ok: true))

        // Chat
        case ("GET", "chat") where parts.count == 3:
            return ok([Conversation(id: 7, title: "Heute", created: iso(-3 * 3600), updated: iso(-600), messageCount: 10)])
        case ("POST", "chat") where parts.count == 3:
            return ok(Conversation(id: 8, title: "Neues Gespräch", created: iso(0), updated: iso(0), messageCount: 0))
        case ("GET", "chat"):
            return ok(chatMessages())
        case ("POST", "chat"):
            return sse(body)

        // Einstellungen, Push, Status, Standort
        case ("GET", "settings"), ("PATCH", "settings"):
            return ok(ServerSettings(morningBriefingTime: "06:30", quietHours: QuietHours(from: "22:00", to: "06:00"),
                                     push: ["briefing": true, "block": true, "prep": true, "todo": true, "claude": true, "proposal": true],
                                     prepMinutesBefore: 10, periodTimes: periods(), budgetUsd: 100, todoReminderAfterPostpones: 3))
        case (_, "push"):
            if parts.last == "test" { return ok(OKResponse(ok: true)) }
            return ok(PushInfo(server: "https://ntfy.invalid", topic: "jimmy-demo", subscribeUrl: "https://ntfy.invalid/jimmy-demo", wsUrl: nil))
        case ("GET", "status"):
            return ok(ServerStatus(ok: true, now: iso(0), apiKeySet: true, pushTopicSet: true, melderLastSeen: ["pc": iso(-60), "laptop": nil]))
        case ("GET", "health"):
            return Reply(data: Data(#"{"ok":true,"version":"mock"}"#.utf8))
        case ("GET", "location"):
            return ok([SavedRegion(name: "zuhause", lat: 47.61, lon: 7.66, radiusM: 100),
                       SavedRegion(name: "schule", lat: 47.62, lon: 7.67, radiusM: 150),
                       SavedRegion(name: "gym", lat: 47.6, lon: 7.65, radiusM: 80)])
        default:
            return ok(OKResponse(ok: true))
        }
    }

    // MARK: Hilfen

    private func ok<T: Encodable>(_ v: T) -> Reply { Reply(data: (try? JSON.encoder.encode(v)) ?? Data("{}".utf8)) }
    private func notFound() -> Reply { Reply(status: 404, data: Data(#"{"detail":"Nicht gefunden (Mock)"}"#.utf8)) }
    private func iso(_ offset: TimeInterval) -> String { TimeUtil.iso(Date().addingTimeInterval(offset)) }

    private static func body(of r: URLRequest) -> Data {
        if let b = r.httpBody { return b }
        guard let s = r.httpBodyStream else { return Data() }
        s.open(); defer { s.close() }
        var d = Data()
        var buf = [UInt8](repeating: 0, count: 4096)
        while s.hasBytesAvailable {
            let n = s.read(&buf, maxLength: buf.count)
            if n <= 0 { break }
            d.append(buf, count: n)
        }
        return d
    }

    // MARK: Tag

    private func blocks(_ date: String) -> [Block] {
        let dayNo = TimeUtil.daysBetween("2026-01-01", date)
        let weekend = TimeUtil.weekdayIndex(date) >= 5
        let plan: [(String, String, String, String, String?)] = weekend ? [
            ("00:00", "08:30", "Schlafen", "schlafen", nil),
            ("08:45", "09:30", "Frühstück", "essen", nil),
            ("10:00", "13:00", "Paragliding-Theorie", "freizeit", "Kapitel Wetterkunde"),
            ("13:00", "13:45", "Mittagessen", "essen", nil),
            ("14:00", "16:30", "Jimmy-App", "projekte", "UI-Tests, Performance"),
            ("17:00", "18:30", "Gym", "sport", "Push-Tag"),
            ("19:00", "19:45", "Abendessen", "essen", nil),
            ("20:00", "22:00", "Film", "freizeit", nil),
            ("23:00", "24:00", "Schlafen", "schlafen", nil),
        ] : [
            ("00:00", "06:30", "Schlafen", "schlafen", nil),
            ("06:40", "07:15", "Frühstück", "essen", nil),
            ("07:45", "13:05", "Schule", "schule", "Physik-KA in Std. 4"),
            ("13:15", "13:50", "Mittagessen", "essen", nil),
            ("14:00", "15:00", "Hausaufgaben", "schule", "Mathe S. 52, Englisch Vokabeln"),
            ("15:00", "16:30", "Jimmy-App", "projekte", "Simulator-Tests anschauen"),
            ("16:45", "18:15", "Gym", "sport", "Beine + Core"),
            ("18:30", "19:15", "Abendessen", "essen", nil),
            ("19:30", "20:30", "Lernen Physik", "schule", "Wirkungsgrad wiederholen"),
            ("20:30", "21:30", "Freizeit", "freizeit", nil),
            ("21:30", "22:15", "Lesen", "privat", nil),
            ("22:30", "24:00", "Schlafen", "schlafen", nil),
        ]
        let today = TimeUtil.today()
        let now = TimeUtil.minuteOfDay()
        return plan.enumerated().map { i, p in
            let done = date < today || (date == today && TimeUtil.minutes(p.1) <= now)
            return Block(id: 1000 + dayNo * 20 + i, date: date, start: p.0, end: p.1, title: p.2, category: p.3,
                         note: p.4, done: done, source: i == 2 && !weekend ? "stundenplan" : "vorlage")
        }
    }

    private func dayPlan(_ date: String) -> DayPlan {
        let b = blocks(date)
        var current: Block?
        var progress: Double?
        var left: Int?
        if date == TimeUtil.today() {
            let m = TimeUtil.minuteOfDay()
            current = b.first { $0.startMin <= m && m < $0.endMin }
            if let c = current {
                progress = Double(m - c.startMin) / Double(max(1, c.endMin - c.startMin))
                left = c.endMin - m
            }
        }
        return DayPlan(date: date, weekday: TimeUtil.weekdayKeys[TimeUtil.weekdayIndex(date)], blocks: b,
                       currentBlockId: current?.id, currentProgress: progress, minutesLeft: left,
                       proposals: date == TimeUtil.today() ? [proposal(date)] : [])
    }

    private func proposal(_ date: String) -> Proposal {
        let b = blocks(date)
        let proj = b.first { $0.category == "projekte" }
        let free = b.first { $0.category == "freizeit" }
        return Proposal(id: 77, status: "offen", date: date, reason: "Jimmy-App dauert 30 min länger. Freizeit rutscht auf morgen.",
                        changes: [
                            ProposalChange(op: "update", blockId: proj?.id, before: BlockFields(start: proj?.start, end: proj?.end),
                                           after: BlockFields(start: proj?.start, end: "17:00")),
                            ProposalChange(op: "delete", blockId: free?.id, before: BlockFields(start: free?.start, end: free?.end, title: free?.title), after: nil),
                            ProposalChange(op: "create", blockId: nil, before: nil,
                                           after: BlockFields(date: TimeUtil.addDays(date, 1), start: "20:30", end: "21:30", title: "Freizeit", category: "freizeit")),
                        ],
                        created: iso(-1200), source: "jimmy")
    }

    // MARK: Todos

    private func makeTodos() -> [Todo] {
        let t = TimeUtil.today()
        let raw: [(String, String, Int, Int?, Bool, Int, String)] = [
            ("Lebenslauf fürs Praktikum schreiben", "schule", 1, 2, false, 3, "claude"),
            ("Physik: Wirkungsgrad-Aufgaben S. 88", "schule", 1, 1, false, 0, "app"),
            ("Mathe-Hausaufgabe S. 52 Nr. 3–7", "schule", 2, 0, false, 1, "app"),
            ("Englisch Vokabeln Unit 4 lernen", "schule", 2, 3, false, 0, "jimmy"),
            ("Referat Bio: Folien fertig machen", "schule", 1, 6, false, 2, "app"),
            ("Jimmy: Zurück-Button im Chat fixen", "projekte", 1, 0, false, 0, "claude"),
            ("Jimmy: Scroll-Ruckler im Tag-Tab messen", "projekte", 2, 1, false, 0, "claude"),
            ("Messerhalter v3 drucken", "projekte", 3, nil, false, 0, "app"),
            ("Modellrakete: Motorhalterung entwerfen", "projekte", 3, 10, false, 0, "app"),
            ("Paragliding-Kurs anfragen", "privat", 2, 5, false, 1, "app"),
            ("Geschenk für Mama besorgen", "privat", 1, 4, false, 0, "jimmy"),
            ("Fahrrad-Licht reparieren", "privat", 3, nil, false, 0, "app"),
            ("Minecraft-Server Backup prüfen", "sonstiges", 3, 7, false, 0, "claude"),
            ("Zimmer aufräumen", "sonstiges", 2, -1, false, 4, "app"),
            ("Ladekabel für Laptop bestellen", "sonstiges", 2, 2, false, 0, "app"),
            ("Steuer-ID an Praktikumsbetrieb", "schule", 2, -2, true, 0, "app"),
            ("Bambu-Filament nachbestellen", "projekte", 3, -3, true, 0, "app"),
            ("Zahnarzt-Termin ausmachen", "privat", 1, -1, true, 1, "jimmy"),
        ]
        return raw.enumerated().map { i, r in
            Todo(id: 100 + i, text: r.0, category: r.1, priority: r.2, due: r.3.map { TimeUtil.addDays(t, $0) },
                 done: r.4, doneAt: r.4 ? iso(-86_400) : nil, postponed: r.5, source: r.6,
                 sourceDetail: r.6 == "claude" ? "Chat Jimmy-iOS" : nil, status: "aktiv", rejectReason: nil,
                 created: iso(-Double(i + 2) * 86_400), updated: iso(-Double(i) * 3600))
        }
    }

    private func rejectedTodos() -> [Todo] {
        [Todo(id: 90, text: "Server-Logs aufräumen", category: "projekte", priority: 3, due: nil, done: false, postponed: 0,
              source: "claude", status: "abgelehnt", rejectReason: "Erledigt Claude selbst, kein Todo für dich.", created: iso(-86_400)),
         Todo(id: 91, text: "Backup-Skript testen", category: "sonstiges", priority: 2, due: nil, done: false, postponed: 0,
              source: "claude", status: "abgelehnt", rejectReason: "Macht der Nachtarbeiter.", created: iso(-2 * 86_400))]
    }

    // MARK: Schule

    private func periods() -> [Period] {
        [("07:45", "08:30"), ("08:30", "09:15"), ("09:35", "10:20"), ("10:20", "11:05"),
         ("11:25", "12:10"), ("12:10", "12:55"), ("13:45", "14:30"), ("14:30", "15:15")]
            .enumerated().map { Period(n: $0.offset + 1, start: $0.element.0, end: $0.element.1) }
    }

    private func timetable() -> Timetable {
        let plan: [String: [(String, String, String)]] = [
            "mo": [("Mathe", "A2.23", "RTH"), ("Mathe", "A2.23", "RTH"), ("Deutsch", "B1.04", "KLM"), ("Englisch", "B1.04", "FRY"), ("Bio", "A2.03", "SCH"), ("Sport", "Halle", "MUE")],
            "di": [("Physik", "N1.10", "WBS"), ("Physik", "N1.10", "WBS"), ("Geschichte", "B2.01", "HNS"), ("Mathe", "A2.23", "RTH"), ("Religion", "B1.02", "LIN"), ("Kunst", "K0.01", "ROS"), ("Informatik", "N2.05", "BEC"), ("Informatik", "N2.05", "BEC")],
            "mi": [("Englisch", "B1.04", "FRY"), ("Deutsch", "B1.04", "KLM"), ("Chemie", "N1.12", "OTT"), ("Chemie", "N1.12", "OTT"), ("Mathe", "A2.23", "RTH"), ("Französisch", "B2.03", "DUP")],
            "do": [("Bio", "A2.03", "SCH"), ("Mathe", "A2.23", "RTH"), ("Physik", "N1.10", "WBS"), ("Physik", "N1.10", "WBS"), ("Gemeinschaftskunde", "B2.01", "HNS"), ("Englisch", "B1.04", "FRY")],
            "fr": [("Deutsch", "B1.04", "KLM"), ("Deutsch", "B1.04", "KLM"), ("Französisch", "B2.03", "DUP"), ("Geographie", "B2.02", "HNS"), ("Sport", "Halle", "MUE"), ("Sport", "Halle", "MUE")],
        ]
        var days: [String: [TimetableEntry]] = [:]
        for (k, v) in plan {
            days[k] = v.enumerated().map { TimetableEntry(period: $0.offset + 1, subject: $0.element.0, room: $0.element.1, teacher: $0.element.2,
                                                         mark: (k == "mi" && $0.offset == 5) ? "entfällt" : nil) }
        }
        days["sa"] = []; days["so"] = []
        return Timetable(stand: "Woche ab \(TimeUtil.monday(of: TimeUtil.today()))", periods: periods(), days: days)
    }

    private func schoolDay(_ date: String) -> SchoolDay {
        let tt = timetable()
        let key = TimeUtil.weekdayKeys[TimeUtil.weekdayIndex(date) % 5]   // Wochenende: Testdaten vom Werktag
        let p = tt.periods
        let lessons = (tt.days[key] ?? []).map { e -> Lesson in
            let per = p.first { $0.n == e.period }
            let prep: Prep? = e.period <= 3
                ? Prep(text: "Letzte Stunde: \(e.subject == "Physik" ? "Elektrische Leistung P = U · I" : "Kapitel 4 angefangen"). Heute: Übungen, Heft mitbringen.",
                       source: "jimmy", updated: iso(-7200))
                : nil
            return Lesson(period: e.period, start: per?.start, end: per?.end, subject: e.subject, room: e.room, teacher: e.teacher, prep: prep, mark: e.mark)
        }
        let m = TimeUtil.minuteOfDay()
        let cur = p.first { TimeUtil.minutes($0.start) <= m && m < TimeUtil.minutes($0.end) }?.n
        return SchoolDay(date: date, holiday: nil, currentPeriod: cur, lessons: lessons,
                         homeworkDue: homework.filter { $0.due == TimeUtil.addDays(date, 1) }, examsSoon: Array(exams().prefix(2)))
    }

    private func exams() -> [Exam] {
        let t = TimeUtil.today()
        let raw: [(Int, String, [(String, Bool)], Double)] = [
            (3, "Physik", [("Elektrische Leistung", true), ("Wirkungsgrad", false), ("Energieumwandlung", true), ("Diagramme lesen", false)], 50),
            (8, "Mathe", [("Exponentialfunktionen", true), ("Logarithmus", false), ("Wachstumsmodelle", false)], 33),
            (15, "Englisch", [("Unit 4 Vocabulary", false), ("Conditional clauses", true)], 40),
            (24, "Bio", [("Zellatmung", true), ("Fotosynthese", true), ("Enzyme", false)], 70),
            (31, "Geschichte", [("Weimarer Republik", false)], 0),
        ]
        return raw.enumerated().map { i, r in
            Exam(id: 50 + i, date: TimeUtil.addDays(t, r.0), subject: r.1, daysLeft: r.0,
                 topics: r.2.map { ExamTopic(text: $0.0, ready: $0.1) }, readiness: r.3, note: i == 0 ? "Formelblatt erlaubt" : nil)
        }
    }

    private func makeHomework() -> [Homework] {
        let t = TimeUtil.today()
        let raw: [(String, String, Int)] = [
            ("Mathe", "S. 52 Nr. 3–7", 1), ("Englisch", "Vokabeln Unit 4, Text S. 61 lesen", 1),
            ("Physik", "Arbeitsblatt Wirkungsgrad", 2), ("Deutsch", "Erörterung Einleitung schreiben", 3),
            ("Bio", "Referat-Folien schicken", 6), ("Chemie", "Versuchsprotokoll", 4),
        ]
        return raw.enumerated().map { i, r in
            Homework(id: 300 + i, subject: r.0, text: r.1, due: TimeUtil.addDays(t, r.2), done: false, created: iso(-Double(i + 1) * 86_400))
        }
    }

    private func grades() -> Grades {
        let t = TimeUtil.today()
        let g: [(String, Double, String, Int)] = [
            ("Mathe", 2.3, "ka", -20), ("Mathe", 1.7, "test", -45), ("Physik", 2.0, "ka", -30), ("Physik", 1.3, "muendlich", -10),
            ("Englisch", 2.7, "ka", -25), ("Deutsch", 2.0, "ka", -40), ("Bio", 1.7, "referat", -15), ("Chemie", 3.0, "test", -12),
            ("Informatik", 1.0, "projekt", -8),
        ]
        let grades = g.enumerated().map { Grade(id: 400 + $0.offset, subject: $0.element.0, grade: $0.element.1, kind: $0.element.2, date: TimeUtil.addDays(t, $0.element.3), note: nil) }
        var avg: [String: [Double]] = [:]
        for x in grades { avg[x.subject, default: []].append(x.grade) }
        return Grades(grades: grades, averages: avg.mapValues { ($0.reduce(0, +) / Double($0.count) * 10).rounded() / 10 })
    }

    private func school(_ method: String, _ parts: [String], _ q: [String: String], _ body: Data, _ today: String) -> Reply {
        let what = parts.count > 2 ? parts[2] : ""
        switch (method, what) {
        case ("GET", "day"): return ok(schoolDay(q["date"] ?? today))
        case ("GET", "timetable"): return ok(timetable())
        case ("GET", "exams"): return ok(exams())
        case ("PATCH", "exams"):
            let id = parts.count > 3 ? Int(parts[3]) : nil
            var e = exams().first { $0.id == id } ?? exams()[0]
            if let p = try? JSON.decoder.decode(ExamPatch.self, from: body) {
                if let t = p.topics { e.topics = t }
                if let r = p.readiness { e.readiness = r }
                if let n = p.note { e.note = n }
            }
            return ok(e)
        case ("POST", "exams"):
            struct E: Decodable { var date: String; var subject: String }
            let n = try? JSON.decoder.decode(E.self, from: body)
            return ok(Exam(id: 99, date: n?.date ?? TimeUtil.addDays(today, 10), subject: n?.subject ?? "Mathe", daysLeft: 10, topics: [], readiness: 0, note: nil))
        case ("GET", "homework"): return ok(homework.filter { !$0.isDone })
        case ("POST", "homework"):
            struct H: Decodable { var subject: String; var text: String; var due: String? }
            let n = try? JSON.decoder.decode(H.self, from: body)
            let h = Homework(id: (homework.map(\.id).max() ?? 300) + 1, subject: n?.subject ?? "Mathe", text: n?.text ?? "Aufgabe", due: n?.due, done: false, created: iso(0))
            homework.append(h)
            return ok(h)
        case (_, "homework"):
            let id = parts.count > 3 ? Int(parts[3]) : nil
            guard let i = homework.firstIndex(where: { $0.id == id }) else { return notFound() }
            if method == "DELETE" { homework.remove(at: i); return ok(OKResponse(ok: true)) }
            homework[i].done = true
            let h = homework[i]
            homework.remove(at: i)
            return ok(h)
        case ("GET", "grades"):
            // ohne snake_case-Umwandlung, sonst würden die Fächer-Schlüssel klein geschrieben
            return Reply(data: (try? JSONEncoder().encode(grades())) ?? Data("{}".utf8))
        case ("POST", "grades"):
            return ok(Grade(id: 499, subject: "Mathe", grade: 2.0, kind: "test", date: today, note: nil))
        case ("PUT", "prep"):
            struct P: Decodable { var date: String; var period: Int; var subject: String; var text: String }
            let p = try? JSON.decoder.decode(P.self, from: body)
            return ok(PrepEntry(date: p?.date ?? today, period: p?.period ?? 1, subject: p?.subject ?? "Mathe", text: p?.text ?? "", source: "app", updated: iso(0)))
        case ("POST", "quiz"):
            return ok(Quiz(subject: "Physik", questions: [
                QuizQuestion(q: "Was ist die Einheit der Leistung?", choices: ["Joule", "Watt", "Volt", "Ampere"], answer: 1, explain: "P = W / t, also Joule pro Sekunde = Watt."),
                QuizQuestion(q: "Ein Motor nimmt 500 W auf und gibt 400 W ab. Wirkungsgrad?", choices: ["0,8", "1,25", "0,2", "80 W"], answer: 0, explain: "η = Nutzen / Aufwand = 400 / 500."),
                QuizQuestion(q: "Wie hängen P, U und I zusammen?", choices: ["P = U / I", "P = U · I", "P = I / U", "P = U + I"], answer: 1, explain: "Elektrische Leistung P = U · I."),
                QuizQuestion(q: "Erkläre in einem Satz, warum kein Wirkungsgrad 100 % erreicht.", choices: nil, answer: nil, explain: "Immer wird ein Teil als Wärme an die Umgebung abgegeben."),
            ]))
        default: return ok(OKResponse(ok: true))
        }
    }

    // MARK: Mindmaps

    private func mindmaps() -> [MindmapInfo] {
        [MindmapInfo(path: "02_Projekte/Jimmy/Jimmy.md", title: "Jimmy", group: "Projekte", color: "#1c7ed6", desc: "Neuer Assistent + iPhone-App"),
         MindmapInfo(path: "02_Projekte/Jarvis/Jarvis.md", title: "Jarvis", group: "Projekte", color: "#1c7ed6", desc: "Sprachassistent am Pi"),
         MindmapInfo(path: "02_Projekte/PvP-KI/PvP-KI.md", title: "PvP-KI", group: "Projekte", color: "#1c7ed6", desc: "Minecraft-Reflex-KI"),
         MindmapInfo(path: "02_Projekte/3D-Druck/3D-Druck.md", title: "3D-Druck", group: "Projekte", color: "#1c7ed6", desc: "Bambu P2S"),
         MindmapInfo(path: "02_Projekte/Schule/Schule.md", title: "Schule 2026/27", group: "Schule", color: "#2f9e44", desc: "Stundenplan, Klassenarbeiten"),
         MindmapInfo(path: "02_Projekte/Schule/Merkzettel/Physik.md", title: "Merkzettel Physik", group: "Schule", color: "#2f9e44", desc: "Leistung, Wirkungsgrad"),
         MindmapInfo(path: "02_Projekte/Ziele/Ziele.md", title: "Ziele", group: "Ziele", color: "#e8590c", desc: "Raumfahrt, Paragliding, Flugschein"),
         MindmapInfo(path: "01_Ueber-mich/Profil.md", title: "Profil", group: "Über mich", color: "#ae3ec9", desc: "Wer Lias ist")]
    }

    private func node(_ id: String, _ text: String, _ kind: String, level: Int? = nil, color: String? = nil, path: String? = nil, desc: String? = nil, _ kids: [MindNode] = []) -> MindNode {
        MindNode(id: id, text: text, kind: kind, level: level, color: color, path: path, desc: desc, children: kids)
    }

    private func aboutMe() -> MindNode {
        let groups: [(String, String, [(String, String, String)])] = [
            ("Über mich", "#ae3ec9", [("Profil", "01_Ueber-mich/Profil.md", "Wer Lias ist"), ("Arbeitsweise", "01_Ueber-mich/Arbeitsweise.md", "Wie Claude mit Lias arbeitet"), ("Musik", "01_Ueber-mich/Musik.md", "Musikgeschmack")]),
            ("Projekte", "#1c7ed6", [("Jimmy", "02_Projekte/Jimmy/Jimmy.md", "iPhone-App"), ("Jarvis", "02_Projekte/Jarvis/Jarvis.md", "Sprachassistent"), ("PvP-KI", "02_Projekte/PvP-KI/PvP-KI.md", "RL in Minecraft"), ("3D-Druck", "02_Projekte/3D-Druck/3D-Druck.md", "P2S")]),
            ("Schule", "#2f9e44", [("Schule 2026/27", "02_Projekte/Schule/Schule.md", "Klasse 11"), ("Merkzettel Physik", "02_Projekte/Schule/Merkzettel/Physik.md", "Leistung")]),
            ("Ziele", "#e8590c", [("Ziele", "02_Projekte/Ziele/Ziele.md", "Raumfahrt-Studium")]),
        ]
        return node("root", "Lias", "root", groups.enumerated().map { gi, g in
            node("g\(gi)", g.0, "group", color: g.1, g.2.enumerated().map { ni, n in
                node("g\(gi)n\(ni)", n.0, "note", path: n.1, desc: n.2)
            })
        })
    }

    private func noteMap(_ path: String) -> NoteMap {
        let title = mindmaps().first { $0.path == path }?.title ?? (path.split(separator: "/").last.map { String($0.dropLast(3)) } ?? "Notiz")
        let sections: [(String, [(String, [String])])] = [
            ("Was", [("Ziel", ["Alles an einem Ort", "Schnell und offline lesbar"]), ("Für wen", ["Lias", "später Familie"])]),
            ("Stand", [("Fertig", ["Tag-Ansicht", "Todos mit Kategorien", "Schule + Klassenarbeiten"]), ("In Arbeit", ["UI-Tests im Simulator", "Performance-Baseline"])]),
            ("Entscheidungen", [("Technik", ["SwiftUI + Liquid Glass", "XcodeGen", "SideStore"]), ("Server", ["FastAPI am Pi", "SSE für Chat"])]),
            ("Offen", [("Bugs", ["Zurück-Button im Chat", "Scroll-Ruckler"]), ("Ideen", ["Widget mit Fortschritt", "Siri-Kurzbefehle"])]),
        ]
        let tree = node("root", title, "root", sections.enumerated().map { si, s in
            node("L\(si)", s.0, "heading", level: 2, s.1.enumerated().map { ci, c in
                node("L\(si)_\(ci)", c.0, "heading", level: 3, c.1.enumerated().map { li, l in
                    node("L\(si)_\(ci)_\(li)", l, "text")
                })
            })
        })
        return NoteMap(path: path, version: "mock1", tree: tree)
    }

    // MARK: Claude

    private func claudeOverview() -> ClaudeOverview {
        let t = TimeUtil.today()
        return ClaudeOverview(
            needsYou: [ClaudeSession(id: "s-need-1", device: "pc", cwd: "C:\\Users\\lias\\Desktop\\jimmy", project: "jimmy", status: "braucht_dich",
                                     question: "Darf ich den UI-Test-Workflow auf den Branch pushen?", lastPrompt: "Bau den Simulator-Testlauf",
                                     lastMessage: "Build ist grün, Tests laufen.", started: iso(-5400), updated: iso(-300), reply: nil)],
            running: [ClaudeSession(id: "s-run-1", device: "pc", cwd: "C:\\Users\\lias\\Desktop\\pvp-ki", project: "pvp-ki", status: "laeuft",
                                    question: nil, lastPrompt: "Trainiere 2 Mio. Schritte", lastMessage: "Schritt 1,2 Mio., Reward steigt.", started: iso(-7200), updated: iso(-60), reply: nil),
                      ClaudeSession(id: "s-run-2", device: "laptop", cwd: "C:\\Jarvis local", project: "jarvis", status: "laeuft",
                                    question: nil, lastPrompt: "Wake-Word verbessern", lastMessage: "Teste neue Schwelle.", started: iso(-1800), updated: iso(-120), reply: nil)],
            done: [ClaudeSession(id: "s-done-1", device: "pc", cwd: "C:\\Users\\lias\\Desktop\\EyeTracker", project: "eyetracker", status: "fertig",
                                 question: nil, lastPrompt: "Kalibrierung neu", lastMessage: "Fertig, Fehler jetzt 1,8°.", started: iso(-86_400), updated: iso(-80_000), reply: nil),
                   ClaudeSession(id: "s-done-2", device: "pc", cwd: "C:\\Users\\lias\\Desktop\\handschrift-ki", project: "handschrift-ki", status: "fertig",
                                 question: nil, lastPrompt: "Übergänge trainieren", lastMessage: "Modell gespeichert.", started: iso(-172_800), updated: iso(-170_000),
                                 reply: SessionReply(id: 3, status: "erledigt", text: "Ja, mach", result: "ok")),
                   ClaudeSession(id: "s-done-3", device: "pi", cwd: "/home/lias/jimmy", project: "jimmy-server", status: "fertig",
                                 question: nil, lastPrompt: "API für Mindmaps", lastMessage: "Endpunkte + Tests fertig.", started: iso(-250_000), updated: iso(-240_000), reply: nil)],
            costs: Costs(todayUsd: 0.42, monthUsd: 12.8, budgetUsd: 100,
                         days: (0..<14).map { CostDay(date: TimeUtil.addDays(t, -13 + $0), usd: [0.3, 1.2, 0.8, 2.1, 0.4, 0.9, 1.6][$0 % 7]) },
                         byPurpose: ["chat": 8.4, "planung": 2.1, "quiz": 1.3, "todo": 1.0]),
            proUsage: ProUsage(fiveHourPct: 38, weekPct: 61, resetsAt: iso(3 * 3600), updated: iso(-300)))
    }

    // MARK: Chat

    private func chatMessages() -> [ChatMessage] {
        let msgs: [(String, String, [String]?)] = [
            ("user", "Was steht heute an?", nil),
            ("assistant", "Schule bis 13:05, danach Hausaufgaben, um 15 Uhr Jimmy-App und um 16:45 Gym. Die Physik-KA ist in 3 Tagen.", ["tagesplan_lesen", "klassenarbeiten"]),
            ("user", "Kannst du Gym auf 17 Uhr schieben?", nil),
            ("assistant", "Klar, ich habe einen Vorschlag gemacht: Gym 17:00–18:30, Abendessen rutscht auf 18:45.", ["vorschlag_machen"]),
            ("user", "Passt. Was muss ich für Physik noch lernen?", nil),
            ("assistant", "Wirkungsgrad und Diagramme lesen fehlen noch. Elektrische Leistung kannst du schon.", ["klassenarbeiten"]),
            ("user", "Frag mich mal ab", nil),
            ("assistant", "Ein Motor nimmt 500 W auf und gibt 400 W mechanisch ab. Wie groß ist der Wirkungsgrad?", nil),
            ("user", "80 Prozent", nil),
            ("assistant", "Richtig! η = 400 W / 500 W = 0,8. Soll ich dir noch eine schwerere Aufgabe geben?", nil),
        ]
        return msgs.enumerated().map { i, m in
            ChatMessage(id: 500 + i, role: m.0, text: m.1, tools: m.2, created: iso(-Double(msgs.count - i) * 90))
        }
    }

    private func sse(_ body: Data) -> Reply {
        let msg = (try? JSON.decoder.decode(ChatRequest.self, from: body))?.message ?? ""
        let answer = "Demo-Antwort auf „\(msg)“: Im Testmodus antworte ich immer gleich. Dein Tag ist gut geplant."
        func ev(_ name: String, _ obj: [String: Any]) -> String {
            let d = (try? JSONSerialization.data(withJSONObject: obj)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
            return "event: \(name)\ndata: \(d)\n\n"
        }
        var s = ev("start", ["conversation_id": 7, "message_id": 600])
        s += ev("tool", ["name": "tagesplan_lesen", "status": "start", "label": "Schaue in deinen Tagesplan"])
        s += ev("tool", ["name": "tagesplan_lesen", "status": "done", "label": "Schaue in deinen Tagesplan"])
        for w in answer.split(separator: " ", omittingEmptySubsequences: false) { s += ev("delta", ["text": String(w) + " "]) }
        s += ev("done", ["message_id": 601, "cost_usd": 0.0])
        return Reply(data: Data(s.utf8), type: "text/event-stream")
    }
}

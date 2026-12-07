import Foundation
import SwiftUI
import WidgetKit

/// Gemeinsamer Lade-Zustand: letzter Stand + freundlicher Fehler.
struct LoadState {
    var loading = false
    var error: String?
    var staleSince: Date?

    var banner: String? {
        guard let error else { return nil }
        if let s = staleSince {
            let f = DateFormatter(); f.locale = Locale(identifier: "de_DE"); f.dateFormat = "HH:mm"
            return error + " Stand \(f.string(from: s))."
        }
        return error
    }
}

// MARK: - Tag

@MainActor @Observable
final class DayStore {
    var date = TimeUtil.today()
    var plan: DayPlan?
    var week: WeekPlan?
    var state = LoadState()
    var openProposals: [Proposal] = []

    var weekStart: String { TimeUtil.monday(of: date) }
    var blocks: [Block] { (plan?.blocks ?? []).sorted { $0.startMin < $1.startMin } }

    func load() async {
        let path = "/api/day/\(date)"
        if plan?.date != date, let c: (DayPlan, Date) = API.shared.cached(path) { plan = c.0; state.staleSince = c.1 }
        state.loading = true
        defer { state.loading = false }
        do {
            let p: DayPlan = try await API.shared.get(path)
            if plan != p { plan = p }   // nur bei Änderung neu zeichnen
            if state.error != nil || state.staleSince != nil { state.error = nil; state.staleSince = nil }
            if date == TimeUtil.today() { Widgets.update(blocks: p.blocks) }
        } catch {
            state.error = APIError.friendly(error)
            if plan?.date != date { plan = nil }
        }
        await loadWeek()
        await loadProposals()
    }

    func loadWeek() async {
        let q: [String: String?] = ["start": weekStart]
        if week?.start != weekStart, let c: (WeekPlan, Date) = API.shared.cached("/api/week", query: q) { week = c.0 }
        if let w: WeekPlan = try? await API.shared.get("/api/week", query: q), w != week { week = w }
    }

    func loadProposals() async {
        if let p: [Proposal] = try? await API.shared.get("/api/proposals", query: ["status": "offen"]), p != openProposals { openProposals = p }
    }

    func select(_ d: String) async {
        guard d != date else { return }
        date = d
        await load()
    }

    func shiftWeek(_ n: Int) async {
        date = TimeUtil.addDays(date, 7 * n)
        await load()
    }

    func finish(_ b: Block) async throws -> Proposal? {
        let r: FinishResponse = try await API.shared.send("POST", "/api/blocks/\(b.id)/finish")
        await load()
        return r.proposal
    }

    func longer(_ b: Block, minutes: Int) async throws -> Proposal? {
        struct M: Encodable { var minutes: Int }
        let r: ProposalResponse = try await API.shared.send("POST", "/api/blocks/\(b.id)/longer", body: M(minutes: minutes))
        return r.proposal
    }

    func accept(_ p: Proposal) async throws {
        let _: AcceptResponse = try await API.shared.send("POST", "/api/proposals/\(p.id)/accept")
        await load()
    }

    func reject(_ p: Proposal, comment: String?) async throws {
        struct C: Encodable { var comment: String? }
        try await API.shared.fire("POST", "/api/proposals/\(p.id)/reject", body: C(comment: comment))
        await load()
    }

    func create(_ b: NewBlock) async throws {
        let _: Block = try await API.shared.send("POST", "/api/blocks", body: b)
        await load()
    }

    func update(_ id: Int, _ f: BlockFields) async throws {
        let _: Block = try await API.shared.send("PATCH", "/api/blocks/\(id)", body: f)
        await load()
    }

    func delete(_ id: Int) async throws {
        try await API.shared.fire("DELETE", "/api/blocks/\(id)")
        await load()
    }

    func proposal(_ id: Int) async -> Proposal? {
        if let p = (plan?.proposals ?? []).first(where: { $0.id == id }) ?? openProposals.first(where: { $0.id == id }) { return p }
        await loadProposals()
        return openProposals.first { $0.id == id }
    }
}

// MARK: - Todo

@MainActor @Observable
final class TodoStore {
    var todos: [Todo] = []
    var rejected: [Todo] = []
    var state = LoadState()
    var reminderAfter = 3

    var open: [Todo] { todos.filter { !$0.isDone } }

    func load() async {
        if todos.isEmpty, let c: ([Todo], Date) = API.shared.cached("/api/todos", query: ["done": "false"]) { todos = c.0; state.staleSince = c.1 }
        state.loading = true
        defer { state.loading = false }
        do {
            let t: [Todo] = try await API.shared.get("/api/todos", query: ["done": "false"])
            if t != todos { todos = t }
            if state.error != nil || state.staleSince != nil { state.error = nil; state.staleSince = nil }
            Widgets.update(todos: todos)
        } catch {
            state.error = APIError.friendly(error)
        }
        if let r: [Todo] = try? await API.shared.get("/api/todos", query: ["status": "abgelehnt"]), r != rejected { rejected = r }
    }

    func add(_ t: NewTodo) async throws -> TodoCreateResponse {
        let r: TodoCreateResponse = try await API.shared.send("POST", "/api/todos", body: t)
        await load()
        return r
    }

    func done(_ t: Todo) async throws {
        let _: Todo = try await API.shared.send("POST", "/api/todos/\(t.id)/done")
    }

    /// Nach der Abhak-Animation aus der Liste nehmen (Rest rutscht federnd nach).
    func remove(_ id: Int) {
        withAnimation(Springs.collapse) { todos.removeAll { $0.id == id } }
        Widgets.update(todos: todos)
    }

    func postpone(_ t: Todo, to due: String? = nil) async throws {
        struct D: Encodable { var due: String? }
        let n: Todo = try await API.shared.send("POST", "/api/todos/\(t.id)/postpone", body: D(due: due))
        if let i = todos.firstIndex(where: { $0.id == t.id }) { todos[i] = n }
    }

    func update(_ t: Todo, text: String, category: String, priority: Int, due: String?) async throws {
        struct P: Encodable { var text: String; var category: String; var priority: Int; var due: String? }
        let n: Todo = try await API.shared.send("PATCH", "/api/todos/\(t.id)", body: P(text: text, category: category, priority: priority, due: due))
        if let i = todos.firstIndex(where: { $0.id == t.id }) { todos[i] = n }
    }

    func delete(_ t: Todo) async throws {
        try await API.shared.fire("DELETE", "/api/todos/\(t.id)")
        todos.removeAll { $0.id == t.id }
    }
}

// MARK: - Schule

@MainActor @Observable
final class SchoolStore {
    var date = TimeUtil.today()
    var day: SchoolDay?
    var timetable: Timetable?
    var exams: [Exam] = []
    var homework: [Homework] = []
    var grades: Grades?
    var state = LoadState()

    func load() async {
        let dq: [String: String?] = ["date": date]
        if day == nil {
            if let c: (SchoolDay, Date) = API.shared.cached("/api/school/day", query: dq) { day = c.0; state.staleSince = c.1 }
            if let c: (Timetable, Date) = API.shared.cached("/api/school/timetable") { timetable = c.0 }
            if let c: ([Exam], Date) = API.shared.cached("/api/school/exams", query: ["upcoming": "true"]) { exams = c.0 }
            if let c: ([Homework], Date) = API.shared.cached("/api/school/homework", query: ["done": "false"]) { homework = c.0 }
            if let c: (Grades, Date) = API.shared.cached("/api/school/grades") { grades = c.0 }
        }
        state.loading = true
        defer { state.loading = false }
        do {
            let d: SchoolDay = try await API.shared.get("/api/school/day", query: dq)
            if d != day { day = d }
            if state.error != nil || state.staleSince != nil { state.error = nil; state.staleSince = nil }
        } catch {
            state.error = APIError.friendly(error)
        }
        async let tt: Timetable? = try? API.shared.get("/api/school/timetable")
        async let ex: [Exam]? = try? API.shared.get("/api/school/exams", query: ["upcoming": "true"])
        async let hw: [Homework]? = try? API.shared.get("/api/school/homework", query: ["done": "false"])
        async let gr: Grades? = try? API.shared.get("/api/school/grades")
        if let v = await tt, v != timetable { timetable = v }
        if let raw = await ex {
            let v = raw.sorted { $0.date < $1.date }
            if v != exams { exams = v }
        }
        if let v = await hw, v != homework { homework = v }
        if let v = await gr, v != grades { grades = v }
    }

    func homeworkDone(_ h: Homework) async throws {
        struct D: Encodable { var done: Bool }
        let _: Homework = try await API.shared.send("PATCH", "/api/school/homework/\(h.id)", body: D(done: true))
        homework.removeAll { $0.id == h.id }
    }

    func addHomework(subject: String, text: String, due: String?) async throws {
        struct H: Encodable { var subject: String; var text: String; var due: String? }
        let n: Homework = try await API.shared.send("POST", "/api/school/homework", body: H(subject: subject, text: text, due: due))
        homework.append(n)
    }

    func addGrade(subject: String, grade: Double, kind: String, date: String) async throws {
        struct G: Encodable { var subject: String; var grade: Double; var kind: String; var date: String }
        let _: Grade = try await API.shared.send("POST", "/api/school/grades", body: G(subject: subject, grade: grade, kind: kind, date: date))
        grades = try? await API.shared.get("/api/school/grades")
    }

    func deleteGrade(_ g: Grade) async throws {
        try await API.shared.fire("DELETE", "/api/school/grades/\(g.id)")
        grades = try? await API.shared.get("/api/school/grades")
    }

    func patchExam(_ e: Exam, topics: [ExamTopic]? = nil, readiness: Double? = nil, note: String? = nil) async throws -> Exam {
        let n: Exam = try await API.shared.send("PATCH", "/api/school/exams/\(e.id)", body: ExamPatch(topics: topics, readiness: readiness, note: note))
        if let i = exams.firstIndex(where: { $0.id == e.id }) { exams[i] = n }
        return n
    }

    func addExam(date: String, subject: String) async throws {
        struct E: Encodable { var date: String; var subject: String }
        let n: Exam = try await API.shared.send("POST", "/api/school/exams", body: E(date: date, subject: subject))
        exams.append(n)
        exams.sort { $0.date < $1.date }
    }

    func savePrep(_ l: Lesson, text: String) async throws {
        struct P: Encodable { var date: String; var period: Int; var subject: String; var text: String }
        let _: PrepEntry = try await API.shared.send("PUT", "/api/school/prep", body: P(date: date, period: l.period, subject: l.subject, text: text))
        await load()
    }

    func quiz(subject: String, topic: String?, examId: Int?) async throws -> Quiz {
        try await API.shared.send("POST", "/api/school/quiz", body: QuizRequest(subject: subject, topic: topic, examId: examId, count: 5))
    }
}

// MARK: - Mindmaps

@MainActor @Observable
final class MindStore {
    var list: [MindmapInfo] = []
    var aboutMe: MindNode?
    var notes: [String: NoteMap] = [:]
    var state = LoadState()

    var groups: [String] {
        var seen: [String] = []
        for m in list { if let g = m.group, !seen.contains(g) { seen.append(g) } }
        return seen
    }

    func load() async {
        if list.isEmpty, let c: ([MindmapInfo], Date) = API.shared.cached("/api/mindmaps") { list = c.0; state.staleSince = c.1 }
        if aboutMe == nil, let c: (MindNode, Date) = API.shared.cached("/api/mindmaps/about-me") { aboutMe = c.0 }
        state.loading = true
        defer { state.loading = false }
        do {
            let l: [MindmapInfo] = try await API.shared.get("/api/mindmaps")
            if l != list { list = l }
            if state.error != nil || state.staleSince != nil { state.error = nil; state.staleSince = nil }
        } catch {
            state.error = APIError.friendly(error)
        }
        if let a: MindNode = try? await API.shared.get("/api/mindmaps/about-me"), a != aboutMe { aboutMe = a }
    }

    func note(_ path: String) async throws -> NoteMap {
        do {
            let n: NoteMap = try await API.shared.get("/api/mindmaps/note", query: ["path": path])
            notes[path] = n
            return n
        } catch {
            if let c: (NoteMap, Date) = API.shared.cached("/api/mindmaps/note", query: ["path": path]) { notes[path] = c.0; return c.0 }
            throw error
        }
    }

    private struct Edit: Encodable {
        var path: String
        var version: String?
        var id: String?
        var parentId: String?
        var text: String?
    }

    func rename(_ path: String, id: String, text: String) async throws -> NoteMap {
        let n: NoteMap = try await API.shared.send("PATCH", "/api/mindmaps/node", body: Edit(path: path, version: notes[path]?.version, id: id, text: text))
        notes[path] = n
        return n
    }

    func addChild(_ path: String, parent: String, text: String) async throws -> NoteMap {
        let n: NoteMap = try await API.shared.send("POST", "/api/mindmaps/node", body: Edit(path: path, version: notes[path]?.version, parentId: parent, text: text))
        notes[path] = n
        return n
    }

    func remove(_ path: String, id: String) async throws -> NoteMap {
        // DELETE mit Body
        let data = try await API.shared.raw("DELETE", "/api/mindmaps/node", body: try JSON.encoder.encode(Edit(path: path, version: notes[path]?.version, id: id)))
        let n = try JSON.decoder.decode(NoteMap.self, from: data)
        notes[path] = n
        return n
    }
}

// MARK: - Claude

@MainActor @Observable
final class ClaudeStore {
    var overview: ClaudeOverview?
    var state = LoadState()

    var needs: [ClaudeSession] { overview?.needsYou ?? [] }
    var sessions: [ClaudeSession] { (overview?.needsYou ?? []) + (overview?.running ?? []) + (overview?.done ?? []) }

    func load() async {
        if overview == nil, let c: (ClaudeOverview, Date) = API.shared.cached("/api/claude/overview") { overview = c.0; state.staleSince = c.1 }
        state.loading = true
        defer { state.loading = false }
        do {
            let o: ClaudeOverview = try await API.shared.get("/api/claude/overview")
            if o != overview { overview = o }
            if state.error != nil || state.staleSince != nil { state.error = nil; state.staleSince = nil }
        } catch {
            state.error = APIError.friendly(error)
        }
    }

    func reply(_ s: ClaudeSession, _ text: String) async throws {
        struct R: Encodable { var text: String }
        let _: ReplyResponse = try await API.shared.send("POST", "/api/claude/sessions/\(s.id)/reply", body: R(text: text))
        await load()
    }

    func dismiss(_ s: ClaudeSession) async throws {
        try await API.shared.fire("POST", "/api/claude/sessions/\(s.id)/dismiss")
        await load()
    }

    func session(_ id: String) async -> ClaudeSession? {
        if let s = sessions.first(where: { $0.id == id }) { return s }
        return try? await API.shared.get("/api/claude/sessions/\(id)", cache: false)
    }
}

// MARK: - Widget

enum Widgets {
    private static var lastBlocks: [Block]?
    private static var lastTodos: [Todo]?
    private static var lastSaved: WidgetSnapshot?

    /// Schnappschuss für das Widget schreiben (nur mit App Group möglich).
    static func update(blocks: [Block]? = nil, todos: [Todo]? = nil) {
        if let blocks { lastBlocks = blocks }
        if let todos { lastTodos = todos }
        let old = lastSaved ?? SharedStore.load()
        let newBlocks = lastBlocks ?? old?.blocks ?? []
        let newTodos = DayLogic.topTodos(lastTodos ?? old?.todos ?? [], limit: 5)
        // Nur bei echter Änderung schreiben + Widget neu laden (vorher bei jedem Polling alle 12 s)
        guard newBlocks != old?.blocks || newTodos != old?.todos else { return }
        let snap = WidgetSnapshot(saved: Date(), blocks: newBlocks, todos: newTodos)
        lastSaved = snap
        SharedStore.save(snap)
        WidgetCenter.shared.reloadAllTimelines()
        if blocks != nil { LocalNotes.scheduleBlockEnds(newBlocks) }
    }

    /// Im Hintergrund (Standort-Weckruf, BGAppRefresh): frische Daten holen.
    static func refreshInBackground() async {
        guard API.shared.isPaired else { return }
        let today = TimeUtil.today()
        if let p: DayPlan = try? await API.shared.get("/api/day/\(today)") {
            var blocks = p.blocks
            if let t: DayPlan = try? await API.shared.get("/api/day/\(TimeUtil.addDays(today, 1))") { blocks += t.blocks }
            update(blocks: blocks)
        }
        if let t: [Todo] = try? await API.shared.get("/api/todos", query: ["done": "false"]) { update(todos: t) }
    }
}

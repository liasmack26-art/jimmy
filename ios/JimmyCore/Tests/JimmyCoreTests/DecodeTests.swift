import XCTest
@testable import JimmyCore

/// Dekodiert die Beispiele aus API.md (Fixtures) und – falls `JIMMY_LIVE_DIR` gesetzt ist –
/// echte Server-Antworten, die `tools/fetch_live.py` gespeichert hat.
final class DecodeTests: XCTestCase {
    private func data(_ name: String) throws -> Data {
        let url = try XCTUnwrap(Bundle.module.url(forResource: name, withExtension: nil, subdirectory: "Fixtures"))
        return try Data(contentsOf: url)
    }

    private func decode<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
        try JSON.decoder.decode(T.self, from: data(name))
    }

    func testDay() throws {
        let d = try decode(DayPlan.self, "day.json")
        XCTAssertEqual(d.blocks.count, 4)
        XCTAssertEqual(d.currentBlockId, 44)
        XCTAssertEqual(d.blocks.last?.endMin, 1440)
        let p = try XCTUnwrap(d.proposals?.first)
        XCTAssertEqual(p.changes?.count, 3)
        XCTAssertNil(p.changes?[1].after)
        XCTAssertEqual(p.changes?[2].after?.title, "Freizeit")
    }

    func testAll() throws {
        _ = try decode(WeekPlan.self, "week.json")
        let todos = try decode([Todo].self, "todos.json")
        XCTAssertEqual(todos.first?.sourceDetail, "Chat Jimmy-Backend")
        let c = try decode(TodoCreateResponse.self, "todo_create.json")
        XCTAssertEqual(c.accepted, false)
        let tt = try decode(Timetable.self, "timetable.json")
        XCTAssertEqual(tt.days["mo"]?.first?.subject, "Mathe")
        let sd = try decode(SchoolDay.self, "school_day.json")
        XCTAssertEqual(sd.examsSoon?.first?.daysLeft, 4)
        XCTAssertEqual(sd.homeworkDue?.count, 1)
        let g = try decode(Grades.self, "grades.json")
        XCTAssertEqual(g.averages?["Mathe"], 2.3)
        let q = try decode(Quiz.self, "quiz.json")
        XCTAssertNil(q.questions[1].choices)
        _ = try decode([MindmapInfo].self, "mindmaps.json")
        let me = try decode(MindNode.self, "about_me.json")
        XCTAssertEqual(me.find("g0n0")?.path, "01_Ueber-mich/Profil.md")
        let nm = try decode(NoteMap.self, "note_map.json")
        XCTAssertEqual(nm.tree.count, 3)
        let ov = try decode(ClaudeOverview.self, "claude_overview.json")
        XCTAssertEqual(ov.needsYou.first?.reply?.status, "wartet")
        XCTAssertNil(ov.proUsage?.weekPct)
        let co = try decode(Costs.self, "costs.json")
        XCTAssertEqual(co.monthUsd, 12.8)
        _ = try decode([Conversation].self, "conversations.json")
        let m = try decode([ChatMessage].self, "messages.json")
        XCTAssertEqual(m.last?.tools, ["tagesplan_lesen"])
        let pi = try decode(PushInfo.self, "push.json")
        XCTAssertEqual(pi.wsUrl, "wss://ntfy.sh/jimmy-example/ws")
        let s = try decode(ServerSettings.self, "settings.json")
        XCTAssertEqual(s.todoReminderAfterPostpones, 3)
        let r = try decode([SavedRegion].self, "regions.json")
        XCTAssertEqual(r.first?.radiusM, 100)
        let st = try decode(ServerStatus.self, "status.json")
        XCTAssertEqual(st.apiKeySet, true)
    }

    func testEncodeSnakeCase() throws {
        let body = try JSON.encoder.encode(PairRequest(code: "AB", deviceName: "iPhone"))
        let s = String(decoding: body, as: UTF8.self)
        XCTAssertTrue(s.contains("\"device_name\""))
        let q = String(decoding: try JSON.encoder.encode(QuizRequest(subject: "Physik", examId: 5)), as: UTF8.self)
        XCTAssertTrue(q.contains("\"exam_id\""))
        let reg = String(decoding: try JSON.encoder.encode([SavedRegion(name: "gym", lat: 1, lon: 2, radiusM: 80)]), as: UTF8.self)
        XCTAssertTrue(reg.contains("\"radius_m\""))
    }

    func testSSE() throws {
        let text = String(decoding: try data("chat.sse"), as: UTF8.self)
        let ev = SSEParser.parseAll(text)
        XCTAssertEqual(ev.map(\.name), ["start", "delta", "tool", "done"])
        let delta = try JSON.decoder.decode(ChatDelta.self, from: Data(ev[1].data.utf8))
        XCTAssertEqual(delta.text, "Heute hast du ")
        // ohne Leerzeilen (wie URLSession.lines)
        let compact = text.components(separatedBy: "\n").filter { !$0.isEmpty }.joined(separator: "\n")
        XCTAssertEqual(SSEParser.parseAll(compact).map(\.name), ["start", "delta", "tool", "done"])
    }

    func testTimeMap() {
        let d = try! decode(DayPlan.self, "day.json")
        let folds = TimeMap.nightFolds(d.blocks, morningOpen: false, eveningOpen: false)
        XCTAssertEqual(folds.count, 2)
        let m = TimeMap(folds: folds)
        XCTAssertEqual(m.y(390), 34, accuracy: 0.01)
        XCTAssertEqual(m.y(450), 34 + 60 * 1.1, accuracy: 0.01)
        XCTAssertEqual(m.total, 34 + Double(1350 - 390) * 1.1 + 34, accuracy: 0.01)
        let open = TimeMap(folds: TimeMap.nightFolds(d.blocks, morningOpen: true, eveningOpen: true))
        XCTAssertEqual(open.total, 1440 * 1.1, accuracy: 0.01)
        XCTAssertEqual(TimeUtil.minutes("24:00"), 1440)
        XCTAssertEqual(TimeUtil.monday(of: "2026-12-03"), "2026-11-30")
        XCTAssertEqual(TimeUtil.weekdayIndex("2026-12-06"), 6)
    }

    func testRadialNoOverlap() {
        func node(_ id: String, _ n: Int, depth: Int) -> MindNode {
            MindNode(id: id, text: "Knoten \(id) mit etwas Text", kind: "item", level: depth,
                     children: depth >= 3 ? [] : (0..<n).map { node("\(id)-\($0)", n, depth: depth + 1) })
        }
        let root = MindNode(id: "root", text: "Lias", kind: "root",
                            children: (0..<11).map { node("g\($0)", 3, depth: 1) })
        var all = Set<String>(["root"])
        func collect(_ n: MindNode) { all.insert(n.id); n.kids.forEach(collect) }
        collect(root)
        for exp in [Set(["root"]), all] {
            let l = RadialLayout(root: root, expanded: exp)
            XCTAssertNil(RadialLayout.firstOverlapDepth(l.items), "Überschneidung")
            XCTAssertGreaterThan(l.items.count, 1)
        }
    }

    func testDayLogic() throws {
        let d = try decode(DayPlan.self, "day.json")
        XCTAssertEqual(DayLogic.current(d.blocks, minute: 900)?.id, 44)
        XCTAssertEqual(DayLogic.next(d.blocks, minute: 900)?.id, 49)
        let todos = try decode([Todo].self, "todos.json")
        XCTAssertEqual(DayLogic.topTodos(todos).first?.id, 12)
    }

    /// Echte Antworten vom Pi (optional, lokal): JIMMY_LIVE_DIR=… swift test
    func testLiveResponses() throws {
        guard let dir = ProcessInfo.processInfo.environment["JIMMY_LIVE_DIR"] else { throw XCTSkip("keine Live-Daten") }
        let base = URL(fileURLWithPath: dir)
        let map: [(String, (Data) throws -> Void)] = [
            ("day.json", { _ = try JSON.decoder.decode(DayPlan.self, from: $0) }),
            ("week.json", { _ = try JSON.decoder.decode(WeekPlan.self, from: $0) }),
            ("todos.json", { _ = try JSON.decoder.decode([Todo].self, from: $0) }),
            ("timetable.json", { _ = try JSON.decoder.decode(Timetable.self, from: $0) }),
            ("school_day.json", { _ = try JSON.decoder.decode(SchoolDay.self, from: $0) }),
            ("exams.json", { _ = try JSON.decoder.decode([Exam].self, from: $0) }),
            ("homework.json", { _ = try JSON.decoder.decode([Homework].self, from: $0) }),
            ("grades.json", { _ = try JSON.decoder.decode(Grades.self, from: $0) }),
            ("mindmaps.json", { _ = try JSON.decoder.decode([MindmapInfo].self, from: $0) }),
            ("about_me.json", { _ = try JSON.decoder.decode(MindNode.self, from: $0) }),
            ("claude_overview.json", { _ = try JSON.decoder.decode(ClaudeOverview.self, from: $0) }),
            ("conversations.json", { _ = try JSON.decoder.decode([Conversation].self, from: $0) }),
            ("push.json", { _ = try JSON.decoder.decode(PushInfo.self, from: $0) }),
            ("settings.json", { _ = try JSON.decoder.decode(ServerSettings.self, from: $0) }),
            ("regions.json", { _ = try JSON.decoder.decode([SavedRegion].self, from: $0) }),
            ("status.json", { _ = try JSON.decoder.decode(ServerStatus.self, from: $0) }),
            ("notifications.json", { _ = try JSON.decoder.decode([NotificationItem].self, from: $0) }),
            ("proposals.json", { _ = try JSON.decoder.decode([Proposal].self, from: $0) }),
        ]
        for (file, check) in map {
            let url = base.appendingPathComponent(file)
            guard let d = try? Data(contentsOf: url) else { continue }
            XCTAssertNoThrow(try check(d), file)
        }
    }
}

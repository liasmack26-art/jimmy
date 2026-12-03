import Foundation

// MARK: - JSON

/// Decoder/Encoder passend zum Server (snake_case <-> camelCase).
enum JSON {
    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        return d
    }()
    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.keyEncodingStrategy = .convertToSnakeCase
        return e
    }()
}

struct OKResponse: Codable, Hashable, Sendable {
    var ok: Bool?
}

struct ErrorDetail: Codable, Sendable {
    var detail: String?
}

// MARK: - Kopplung / Status

struct Health: Codable, Hashable, Sendable {
    var ok: Bool
    var name: String?
    var version: String?
}

struct PairRequest: Codable, Sendable {
    var code: String
    var deviceName: String
    var platform: String = "ios"
}

struct PairResponse: Codable, Sendable {
    var token: String
    var deviceId: Int?
    var deviceName: String?
}

struct Me: Codable, Hashable, Sendable {
    var deviceId: Int?
    var deviceName: String?
    var kind: String?
    var created: String?
}

struct Device: Codable, Hashable, Identifiable, Sendable {
    var id: Int
    var name: String?
    var platform: String?
    var created: String?
    var lastUsed: String?
}

struct ServerStatus: Codable, Hashable, Sendable {
    var ok: Bool?
    var now: String?
    var apiKeySet: Bool?
    var pushTopicSet: Bool?
    var melderLastSeen: [String: String?]?
}

// MARK: - Tag

struct Block: Codable, Hashable, Identifiable, Sendable {
    var id: Int
    var date: String
    var start: String
    var end: String
    var title: String
    var category: String
    var note: String?
    var done: Bool?
    var source: String?

    var startMin: Int { TimeUtil.minutes(start) }
    var endMin: Int { max(TimeUtil.minutes(end), startMin) }
    var isDone: Bool { done ?? false }
}

struct NewBlock: Codable, Sendable {
    var date: String
    var start: String
    var end: String
    var title: String
    var category: String
    var note: String?
}

struct DayPlan: Codable, Hashable, Sendable {
    var date: String
    var weekday: String?
    var blocks: [Block]
    var currentBlockId: Int?
    var currentProgress: Double?
    var minutesLeft: Int?
    var proposals: [Proposal]?
}

struct WeekDay: Codable, Hashable, Sendable {
    var date: String
    var weekday: String?
    var blocks: [Block]
}

struct WeekPlan: Codable, Hashable, Sendable {
    var start: String
    var days: [WeekDay]
}

/// Felder vor/nach einer Änderung (alle optional, je nach `op`).
struct BlockFields: Codable, Hashable, Sendable {
    var date: String?
    var start: String?
    var end: String?
    var title: String?
    var category: String?
    var note: String?
}

struct ProposalChange: Codable, Hashable, Sendable {
    var op: String
    var blockId: Int?
    var before: BlockFields?
    var after: BlockFields?
}

struct Proposal: Codable, Hashable, Identifiable, Sendable {
    var id: Int
    var status: String?
    var date: String?
    var reason: String?
    var changes: [ProposalChange]?
    var created: String?
    var source: String?
}

struct FinishResponse: Codable, Sendable {
    var block: Block?
    var proposal: Proposal?
}

struct ProposalResponse: Codable, Sendable {
    var proposal: Proposal?
}

struct AcceptResponse: Codable, Sendable {
    var ok: Bool?
    var blocks: [Block]?
}

struct TemplateBlock: Codable, Hashable, Sendable {
    var start: String
    var end: String
    var title: String
    var category: String
}

// MARK: - Todos

struct Todo: Codable, Hashable, Identifiable, Sendable {
    var id: Int
    var text: String
    var category: String?
    var priority: Int?
    var due: String?
    var done: Bool?
    var doneAt: String?
    var postponed: Int?
    var source: String?
    var sourceDetail: String?
    var status: String?
    var rejectReason: String?
    var created: String?
    var updated: String?

    var isDone: Bool { done ?? false }
    var prio: Int { priority ?? 2 }
    var cat: String { category ?? "sonstiges" }
}

struct NewTodo: Codable, Sendable {
    var text: String
    var category: String
    var priority: Int
    var due: String?
    var source: String = "app"
}

struct TodoCreateResponse: Codable, Sendable {
    var accepted: Bool?
    var reason: String?
    var todo: Todo?
}

// MARK: - Schule

struct Period: Codable, Hashable, Sendable {
    var n: Int
    var start: String
    var end: String
}

struct TimetableEntry: Codable, Hashable, Sendable {
    var period: Int
    var subject: String
    var room: String?
    var teacher: String?
    /// optional (siehe API-WUENSCHE.md): "entfall", "vertretung", "ka", "test"
    var mark: String?
}

struct Timetable: Codable, Hashable, Sendable {
    var stand: String?
    var periods: [Period]
    var days: [String: [TimetableEntry]]
}

struct Prep: Codable, Hashable, Sendable {
    var text: String?
    var source: String?
    var updated: String?
}

struct Lesson: Codable, Hashable, Sendable, Identifiable {
    var period: Int
    var start: String?
    var end: String?
    var subject: String
    var room: String?
    var teacher: String?
    var prep: Prep?
    var mark: String?

    var id: Int { period }
}

struct SchoolDay: Codable, Hashable, Sendable {
    var date: String
    var holiday: String?
    var currentPeriod: Int?
    var lessons: [Lesson]
    var homeworkDue: [Homework]?
    var examsSoon: [Exam]?
}

struct PrepEntry: Codable, Hashable, Sendable {
    var date: String
    var period: Int
    var subject: String
    var text: String
    var source: String?
    var updated: String?
}

struct ExamTopic: Codable, Hashable, Sendable {
    var text: String
    var ready: Bool
}

struct Exam: Codable, Hashable, Identifiable, Sendable {
    var id: Int
    var date: String
    var subject: String
    var daysLeft: Int?
    var topics: [ExamTopic]?
    var readiness: Double?
    var note: String?
}

struct ExamPatch: Codable, Sendable {
    var topics: [ExamTopic]?
    var readiness: Double?
    var note: String?
}

struct Homework: Codable, Hashable, Identifiable, Sendable {
    var id: Int
    var subject: String
    var text: String
    var due: String?
    var done: Bool?
    var created: String?
    var isDone: Bool { done ?? false }
}

struct Grade: Codable, Hashable, Identifiable, Sendable {
    var id: Int
    var subject: String
    var grade: Double
    var kind: String?
    var date: String?
    var note: String?
}

struct Grades: Codable, Hashable, Sendable {
    var grades: [Grade]
    var averages: [String: Double]?
}

struct QuizQuestion: Codable, Hashable, Sendable {
    var q: String
    var choices: [String]?
    var answer: Int?
    var explain: String?
}

struct Quiz: Codable, Hashable, Sendable {
    var subject: String?
    var questions: [QuizQuestion]
}

struct QuizRequest: Codable, Sendable {
    var subject: String
    var topic: String?
    var examId: Int?
    var count: Int = 5
}

// MARK: - Mindmaps

struct MindmapInfo: Codable, Hashable, Identifiable, Sendable {
    var path: String
    var title: String
    var group: String?
    var color: String?
    var desc: String?
    var id: String { path }
}

struct MindNode: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var text: String
    var kind: String?
    var level: Int?
    var color: String?
    var path: String?
    var desc: String?
    var children: [MindNode]?

    var kids: [MindNode] { children ?? [] }
}

struct NoteMap: Codable, Hashable, Sendable {
    var path: String
    var version: String?
    var tree: MindNode
}

// MARK: - Claude

struct SessionReply: Codable, Hashable, Sendable {
    var id: Int?
    var status: String?
    var text: String?
    var result: String?
}

struct ClaudeSession: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var device: String?
    var cwd: String?
    var project: String?
    var status: String
    var question: String?
    var lastPrompt: String?
    var lastMessage: String?
    var started: String?
    var updated: String?
    var reply: SessionReply?

    var name: String {
        if let p = project, !p.isEmpty { return p }
        if let c = cwd, let last = c.split(whereSeparator: { $0 == "\\" || $0 == "/" }).last { return String(last) }
        return "Session"
    }
}

struct CostDay: Codable, Hashable, Sendable {
    var date: String
    var usd: Double
}

struct Costs: Codable, Hashable, Sendable {
    var todayUsd: Double?
    var monthUsd: Double?
    var budgetUsd: Double?
    var days: [CostDay]?
    var byPurpose: [String: Double]?
}

struct ProUsage: Codable, Hashable, Sendable {
    var fiveHourPct: Double?
    var weekPct: Double?
    var resetsAt: String?
    var updated: String?
}

struct ClaudeOverview: Codable, Hashable, Sendable {
    var needsYou: [ClaudeSession]
    var running: [ClaudeSession]
    var done: [ClaudeSession]
    var costs: Costs?
    var proUsage: ProUsage?
}

struct ReplyResponse: Codable, Sendable {
    var reply: SessionReply?
}

// MARK: - Chat

struct ChatRequest: Codable, Sendable {
    var message: String
    var conversationId: Int?
    var mode: String
}

struct Conversation: Codable, Hashable, Identifiable, Sendable {
    var id: Int
    var title: String?
    var created: String?
    var updated: String?
    var messageCount: Int?
}

struct ChatMessage: Codable, Hashable, Identifiable, Sendable {
    var id: Int
    var role: String
    var text: String
    var tools: [String]?
    var created: String?
}

struct ChatStart: Codable, Sendable { var conversationId: Int?; var messageId: Int? }
struct ChatDelta: Codable, Sendable { var text: String }
struct ChatTool: Codable, Sendable { var name: String?; var status: String?; var label: String? }
struct ChatDone: Codable, Sendable { var messageId: Int?; var costUsd: Double? }

// MARK: - Standort

struct LocationPoint: Codable, Hashable, Sendable {
    var lat: Double
    var lon: Double
    var accuracy: Double?
    var ts: String
    var speed: Double?
}

struct LocationBatch: Codable, Sendable { var points: [LocationPoint] }

struct RegionEvent: Codable, Sendable {
    var region: String
    var event: String
    var ts: String
}

struct RegionEventResponse: Codable, Sendable {
    var ok: Bool?
    var proposal: Proposal?
}

struct SavedRegion: Codable, Hashable, Identifiable, Sendable {
    var name: String
    var lat: Double
    var lon: Double
    var radiusM: Double
    var id: String { name }
}

struct LatestLocation: Codable, Hashable, Sendable {
    var lat: Double?
    var lon: Double?
    var accuracy: Double?
    var ts: String?
    var region: String?
}

// MARK: - Push / Einstellungen

struct PushInfo: Codable, Hashable, Sendable {
    var server: String
    var topic: String
    var subscribeUrl: String?
    var wsUrl: String?
}

struct NotificationItem: Codable, Hashable, Identifiable, Sendable {
    var id: Int
    var kind: String?
    var title: String?
    var message: String?
    var click: String?
    var created: String?
}

/// Eine ntfy-Nachricht aus dem JSON-Stream.
struct NtfyMessage: Codable, Hashable, Sendable {
    var id: String?
    var event: String?
    var title: String?
    var message: String?
    var tags: [String]?
    var click: String?
}

struct QuietHours: Codable, Hashable, Sendable {
    var from: String?
    var to: String?
}

struct ServerSettings: Codable, Hashable, Sendable {
    var morningBriefingTime: String?
    var quietHours: QuietHours?
    var push: [String: Bool]?
    var prepMinutesBefore: Int?
    var periodTimes: [Period]?
    var budgetUsd: Double?
    var todoReminderAfterPostpones: Int?
}

// MARK: - Widget-Schnappschuss (App -> Widget über App Group)

struct WidgetSnapshot: Codable, Hashable, Sendable {
    var saved: Date
    var blocks: [Block]
    var todos: [Todo]
}

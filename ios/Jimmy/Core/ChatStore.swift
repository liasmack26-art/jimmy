import Foundation
import SwiftUI

struct ChatItem: Identifiable, Equatable {
    var id = UUID()
    var role: String          // "user" | "assistant"
    var text: String
    var tools: [String] = []  // Labels der benutzten Werkzeuge
    var activeTool: String?
    var proposal: Proposal?
    var streaming = false
    var failed = false
    var created: Date = Date()
}

/// Gespräch mit Jimmy (Text-Chat und Sprache teilen sich das Hauptgespräch).
@MainActor @Observable
final class ChatStore {
    var items: [ChatItem] = []
    var conversationId: Int?
    var busy = false
    var loadedHistory = false
    var error: String?

    func loadHistory() async {
        guard !loadedHistory else { return }
        do {
            let convs: [Conversation] = try await API.shared.get("/api/chat/conversations")
            guard let c = convs.max(by: { ($0.updated ?? "") < ($1.updated ?? "") }) else { loadedHistory = true; return }
            conversationId = c.id
            let msgs: [ChatMessage] = try await API.shared.get("/api/chat/conversations/\(c.id)/messages", query: ["limit": "50"])
            let hist = msgs.sorted { $0.id < $1.id }.map {
                ChatItem(role: $0.role == "user" ? "user" : "assistant", text: $0.text, tools: $0.tools ?? [],
                         created: TimeUtil.parseISO($0.created) ?? Date())
            }
            if !busy { items = hist }
            loadedHistory = true
            error = nil
        } catch {
            self.error = APIError.friendly(error)
        }
    }

    func newConversation() async {
        if let c: Conversation = try? await API.shared.send("POST", "/api/chat/conversations") {
            conversationId = c.id
            items = []
        }
    }

    struct Callbacks {
        var delta: (String) -> Void = { _ in }
        var tool: (ChatTool) -> Void = { _ in }
        var proposal: (Proposal) -> Void = { _ in }
        var done: (String) -> Void = { _ in }
    }

    /// Nachricht schicken und Antwort streamen.
    func send(_ text: String, mode: String = "text", callbacks: Callbacks = Callbacks()) async {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !busy else { return }
        busy = true
        error = nil
        withAnimation(Springs.soft) {
            items.append(ChatItem(role: "user", text: t))
            items.append(ChatItem(role: "assistant", text: "", streaming: true))
        }
        let idx = items.count - 1
        var full = ""
        do {
            for try await ev in API.shared.chat(ChatRequest(message: t, conversationId: conversationId, mode: mode)) {
                let data = Data(ev.data.utf8)
                switch ev.name {
                case "start":
                    if let s = try? JSON.decoder.decode(ChatStart.self, from: data), let c = s.conversationId { conversationId = c }
                case "delta":
                    if let d = try? JSON.decoder.decode(ChatDelta.self, from: data) {
                        full += d.text
                        items[idx].text = full
                        items[idx].activeTool = nil
                        callbacks.delta(d.text)
                    }
                case "tool":
                    if let tool = try? JSON.decoder.decode(ChatTool.self, from: data) {
                        let label = tool.label ?? tool.name ?? "Werkzeug"
                        if tool.status == "start" { items[idx].activeTool = label }
                        else {
                            items[idx].activeTool = nil
                            if !items[idx].tools.contains(label) { items[idx].tools.append(label) }
                        }
                        callbacks.tool(tool)
                    }
                case "proposal":
                    if let p = (try? JSON.decoder.decode(Proposal.self, from: data))
                        ?? (try? JSON.decoder.decode(ProposalResponse.self, from: data))?.proposal {
                        items[idx].proposal = p
                        callbacks.proposal(p)
                    }
                case "error":
                    let d = (try? JSON.decoder.decode(ErrorDetail.self, from: data))?.detail ?? "Fehler"
                    items[idx].text = full.isEmpty ? d : full + "\n\n" + d
                    items[idx].failed = true
                default: break
                }
            }
        } catch {
            items[idx].failed = true
            items[idx].text = full.isEmpty ? APIError.friendly(error) : full
        }
        items[idx].streaming = false
        items[idx].activeTool = nil
        busy = false
        callbacks.done(full)
    }
}

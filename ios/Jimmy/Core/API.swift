import Foundation

enum APIError: LocalizedError {
    case unauthorized
    case http(Int, String)
    case rateLimited(Int?)
    case offline(String)
    case decoding(String)

    var errorDescription: String? {
        switch self {
        case .unauthorized: "Kopplung abgelaufen. Bitte neu koppeln."
        case .http(_, let d): d
        case .rateLimited(let s): s.map { "Zu viele Versuche. Bitte \($0) s warten." } ?? "Zu viele Versuche. Kurz warten."
        case .offline(let d): d
        case .decoding(let d): "Antwort nicht lesbar (\(d))."
        }
    }

    static func friendly(_ e: Error) -> String {
        if let a = e as? APIError { return a.errorDescription ?? "Fehler" }
        if let u = e as? URLError {
            switch u.code {
            case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed:
                return "Kein Internet. Du siehst den letzten Stand."
            case .timedOut, .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed, .secureConnectionFailed:
                return "Jimmy ist gerade nicht erreichbar. Du siehst den letzten Stand."
            case .cancelled: return "Abgebrochen."
            default: return "Verbindung fehlgeschlagen (\(u.code.rawValue))."
            }
        }
        if e is DecodingError { return "Antwort vom Server passt nicht zur App." }
        return e.localizedDescription
    }
}

private struct EmptyBody: Encodable {}

/// Client für den Jimmy-Server (API.md). Token aus dem Keychain, Antworten werden zwischengespeichert.
final class API: @unchecked Sendable {
    static let shared = API()
    static let defaultBase = "https://jarvis-pi.tailbbb2af.ts.net/jimmy"
    static let unauthorizedNote = Notification.Name("jimmy.unauthorized")

    private let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 25
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        c.httpAdditionalHeaders = ["User-Agent": "Jimmy-iOS"]
        // Demo-/UI-Test-Modus: alle Anfragen beantwortet MockServer (kein Netz)
        if Mock.isOn { c.protocolClasses = [MockURLProtocol.self] + (c.protocolClasses ?? []) }
        return URLSession(configuration: c)
    }()

    var baseString: String {
        get { UserDefaults.standard.string(forKey: "server") ?? API.defaultBase }
        set {
            let v = newValue.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            UserDefaults.standard.set(v.isEmpty ? nil : v, forKey: "server")
        }
    }

    /// Token einmal aus dem Keychain lesen und im Speicher halten (Keychain-Abfrage pro Anfrage kostet).
    private let tokenLock = NSLock()
    private var tokenCache: String?
    var token: String? {
        if Mock.isOn { return "mock" }
        tokenLock.lock(); defer { tokenLock.unlock() }
        if let t = tokenCache { return t }
        tokenCache = Keychain.get("token")
        return tokenCache
    }
    private func resetToken() { tokenLock.lock(); tokenCache = nil; tokenLock.unlock() }
    var isPaired: Bool { token != nil }

    // MARK: Anfragen

    func url(_ path: String, _ query: [String: String?] = [:]) -> URL {
        var c = URLComponents(string: baseString + path) ?? URLComponents(string: API.defaultBase + path)!
        let items = query.compactMap { k, v in v.map { URLQueryItem(name: k, value: $0) } }.sorted { $0.name < $1.name }
        if !items.isEmpty { c.queryItems = items }
        return c.url!
    }

    private func request(_ method: String, _ path: String, query: [String: String?] = [:], body: Data? = nil) -> URLRequest {
        var r = URLRequest(url: url(path, query))
        r.httpMethod = method
        r.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            r.httpBody = body
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return r
    }

    private func check(_ data: Data, _ resp: URLResponse) throws {
        guard let h = resp as? HTTPURLResponse else { return }
        switch h.statusCode {
        case 200..<300: return
        case 401:
            if token != nil { NotificationCenter.default.post(name: API.unauthorizedNote, object: nil) }
            throw APIError.unauthorized
        case 429:
            throw APIError.rateLimited(Int(h.value(forHTTPHeaderField: "Retry-After") ?? ""))
        default:
            let d = (try? JSON.decoder.decode(ErrorDetail.self, from: data))?.detail
            throw APIError.http(h.statusCode, d ?? "Serverfehler \(h.statusCode)")
        }
    }

    func raw(_ method: String, _ path: String, query: [String: String?] = [:], body: Data? = nil) async throws -> Data {
        let (data, resp) = try await session.data(for: request(method, path, query: query, body: body))
        try check(data, resp)
        return data
    }

    private func decode<T: Decodable>(_ data: Data) throws -> T {
        do { return try JSON.decoder.decode(T.self, from: data) }
        catch { throw APIError.decoding(String(describing: error).prefix(160).description) }
    }

    /// GET mit Zwischenspeicher (für offline).
    func get<T: Decodable>(_ path: String, query: [String: String?] = [:], cache: Bool = true) async throws -> T {
        let data = try await raw("GET", path, query: query)
        let v: T = try decode(data)
        if cache { Cache.write(data, key: cacheKey(path, query)) }
        return v
    }

    func cached<T: Decodable>(_ path: String, query: [String: String?] = [:]) -> (T, Date)? {
        guard let (d, date) = Cache.read(cacheKey(path, query)), let v = try? JSON.decoder.decode(T.self, from: d) else { return nil }
        return (v, date)
    }

    func send<T: Decodable, B: Encodable>(_ method: String, _ path: String, body: B) async throws -> T {
        let data = try await raw(method, path, body: try JSON.encoder.encode(body))
        return try decode(data)
    }

    func send<T: Decodable>(_ method: String, _ path: String) async throws -> T {
        let data = try await raw(method, path, body: method == "GET" || method == "DELETE" ? nil : try JSON.encoder.encode(EmptyBody()))
        return try decode(data)
    }

    /// Antwort egal (nur Erfolg prüfen).
    func fire<B: Encodable>(_ method: String, _ path: String, body: B) async throws {
        _ = try await raw(method, path, body: try JSON.encoder.encode(body))
    }

    func fire(_ method: String, _ path: String) async throws {
        _ = try await raw(method, path, body: method == "DELETE" ? nil : try JSON.encoder.encode(EmptyBody()))
    }

    private func cacheKey(_ path: String, _ q: [String: String?]) -> String {
        path + "?" + q.compactMap { k, v in v.map { "\(k)=\($0)" } }.sorted().joined(separator: "&")
    }

    // MARK: Kopplung

    func pair(code: String, deviceName: String) async throws -> PairResponse {
        var r = request("POST", "/api/pair", body: try JSON.encoder.encode(PairRequest(code: code, deviceName: deviceName)))
        r.setValue(nil, forHTTPHeaderField: "Authorization")
        let (data, resp) = try await session.data(for: r)
        if let h = resp as? HTTPURLResponse, h.statusCode == 403 {
            throw APIError.http(403, (try? JSON.decoder.decode(ErrorDetail.self, from: data))?.detail ?? "Code falsch oder abgelaufen")
        }
        try check(data, resp)
        let p: PairResponse = try decode(data)
        Keychain.set(p.token, for: "token")
        resetToken()
        return p
    }

    func unpair() {
        Keychain.delete("token")
        resetToken()
        Cache.clear()
    }

    // MARK: Chat (SSE)

    func chat(_ req: ChatRequest) -> AsyncThrowingStream<SSEEvent, Error> {
        AsyncThrowingStream { cont in
            let task = Task {
                do {
                    var r = self.request("POST", "/api/chat", body: try JSON.encoder.encode(req))
                    r.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                    r.timeoutInterval = 300
                    let (bytes, resp) = try await self.session.bytes(for: r)
                    if let h = resp as? HTTPURLResponse, !(200..<300).contains(h.statusCode) {
                        var body = Data()
                        for try await b in bytes { body.append(b); if body.count > 8000 { break } }
                        try self.check(body, resp)
                    }
                    var parser = SSEParser()
                    for try await line in bytes.lines {
                        if let ev = parser.feed(line) {
                            cont.yield(ev)
                            if ev.name == "done" || ev.name == "error" { break }
                        }
                    }
                    cont.finish()
                } catch {
                    cont.finish(throwing: error)
                }
            }
            cont.onTermination = { _ in task.cancel() }
        }
    }

    // MARK: ntfy (Push, solange die App offen ist)

    func ntfyStream(_ info: PushInfo) -> AsyncThrowingStream<NtfyMessage, Error> {
        AsyncThrowingStream { cont in
            let task = Task {
                if Mock.isOn { cont.finish(); return }
                do {
                    let s = info.server.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                    guard let u = URL(string: "\(s)/\(info.topic)/json") else { cont.finish(); return }
                    var r = URLRequest(url: u)
                    r.timeoutInterval = 3600
                    let (bytes, _) = try await URLSession.shared.bytes(for: r)
                    for try await line in bytes.lines {
                        if let m = try? JSONDecoder().decode(NtfyMessage.self, from: Data(line.utf8)), m.event == "message" {
                            cont.yield(m)
                        }
                    }
                    cont.finish()
                } catch { cont.finish(throwing: error) }
            }
            cont.onTermination = { _ in task.cancel() }
        }
    }
}

/// Einfacher Datei-Zwischenspeicher für GET-Antworten.
enum Cache {
    private static var dir: URL {
        let d = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("api", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    private static func file(_ key: String) -> URL {
        let safe = Data(key.utf8).base64EncodedString()
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "+", with: "-")
        return dir.appendingPathComponent(String(safe.prefix(200)) + ".json")
    }

    static func write(_ d: Data, key: String) { try? d.write(to: file(key), options: .atomic) }

    static func read(_ key: String) -> (Data, Date)? {
        let f = file(key)
        guard let d = try? Data(contentsOf: f) else { return nil }
        let date = (try? FileManager.default.attributesOfItem(atPath: f.path)[.modificationDate] as? Date) ?? Date()
        return (d, date)
    }

    static func clear() { try? FileManager.default.removeItem(at: dir) }
}

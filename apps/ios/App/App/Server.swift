import Foundation

/// Capacitor Preferences, where the page keeps the session: each key is `CapacitorStorage.<key>` in the app's
/// `UserDefaults`.
enum Prefs {
    static func string(_ key: String) -> String? { UserDefaults.standard.string(forKey: "CapacitorStorage." + key) }
    static func set(_ key: String, _ value: String) { UserDefaults.standard.set(value, forKey: "CapacitorStorage." + key) }
    static func remove(_ key: String) { UserDefaults.standard.removeObject(forKey: "CapacitorStorage." + key) }
}

/// A request the server answered with an error, with its message.
struct HttpError: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}

/// Where the app connects, and the session's token; none when signed out.
struct Session {
    let url: String
    let token: String?
}

/// The server, reached with the address and session token the page keeps in Capacitor Preferences.
enum Server {
    /// The session, in the one entry the page writes whole: never one session's token with another's server
    /// (docs/ios.md#连接服务器).
    static var session: Session? {
        guard let text = Prefs.string("session") else { return nil }
        let one = try! JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any]
        return Session(url: one["server"] as! String, token: one["token"] as? String)
    }

    /// The session's token; nil when signed out.
    static var token: String? { session?.token }

    /// Moves the session from where versions before kept it, an entry each, into its one entry, before anything of
    /// the app reads it: the address and the token, not the computer, which may be the session's before; the page
    /// learns it again. Not over one moved before, should the app have ended before the entries were removed.
    static func migrate() {
        if let url = Prefs.string("server"), Prefs.string("session") == nil { keep(Session(url: url, token: Prefs.string("token"))) }
        for key in ["token", "computer", "server"] { Prefs.remove(key) }
    }

    /// Keeps `session` in place of any before.
    static func keep(_ session: Session?) {
        guard let session else { return Prefs.remove("session") }
        var one: [String: Any] = ["server": session.url]
        one["token"] = session.token
        Prefs.set("session", String(decoding: try! JSONSerialization.data(withJSONObject: one), as: UTF8.self))
    }

    /// Submits the change `id`, made of `ops`, to the server at `url`; one submitted before gives what it
    /// did then. Returns the change's sequence number. Throws `HttpError` when the server turns it down,
    /// `URLError` when it cannot be reached.
    static func mutate(url: String, token: String, id: String, ops: Any) throws -> Int64 {
        var request = URLRequest(url: URL(string: url + "/api/v1/mutations")!, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        // What the server writes for the user, in the app's language should the account follow the system's.
        request.setValue(Language.code, forHTTPHeaderField: "Accept-Language")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["id": id, "ops": ops])
        let (data, response) = try send(request)
        guard (200..<300).contains(response.statusCode) else {
            let message = (try? JSONDecoder().decode(Refusal.self, from: data))?.message
            throw HttpError(status: response.statusCode, message: message ?? tr("server_error", response.statusCode))
        }
        // Not as the server answers, as from a proxy in between: kept, to send again.
        return try JSONDecoder().decode(Applied.self, from: data).seq
    }

    /// What the server answers a change with, as far as it is used.
    private struct Applied: Decodable {
        let seq: Int64
    }

    /// What the server says to turn something down.
    private struct Refusal: Decodable {
        let message: String
    }

    /// The app's own server, on this device, is reached directly: the system's proxy would get the token
    /// (docs/local.md#页面直连). Told by the address, not the mode: a batch of changes keeps the address it
    /// began with.
    private static let direct: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.connectionProxyDictionary = [:]
        return URLSession(configuration: config)
    }()

    /// Sends `request` and waits for the answer: called off the main thread, one thing at a time.
    private static func send(_ request: URLRequest) throws -> (Data, HTTPURLResponse) {
        var result: Result<(Data, HTTPURLResponse), Error>!
        let done = DispatchSemaphore(value: 0)
        (request.url!.host == "127.0.0.1" ? direct : URLSession.shared).dataTask(with: request) { data, response, error in
            result = error.map { .failure($0) } ?? .success((data!, response as! HTTPURLResponse))
            done.signal()
        }.resume()
        done.wait()
        return try result.get()
    }

    /// Ids of changes are UUIDv7: the time in milliseconds, then random bits.
    static func uuid7() -> String {
        var bytes = (0..<16).map { _ in UInt8.random(in: 0...255) }
        let ms = UInt64(Date().timeIntervalSince1970 * 1000)
        for i in 0..<6 { bytes[i] = UInt8(truncatingIfNeeded: ms >> (40 - 8 * UInt64(i))) }
        bytes[6] = bytes[6] & 0x0F | 0x70
        bytes[8] = bytes[8] & 0x3F | 0x80
        return NSUUID(uuidBytes: bytes).uuidString.lowercased()
    }
}

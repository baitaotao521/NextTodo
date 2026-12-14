import Network

/// Finding on the local network the computer this app is paired with, when its address has changed
/// (docs/local/lan.md#地址变了): it announces a service named by its id.
enum Computers {
    /// Looks for `computer` for at most `seconds`, answering `done` once: where it is,
    /// `http://<ip>:<port>`, or nil.
    static func find(_ computer: String, within seconds: Double, done: @escaping (String?) -> Void) {
        // All of it on here, in order.
        let queue = DispatchQueue(label: "cn.juniexd.nexttodo.computers")
        let browser = NWBrowser(for: .bonjour(type: "_nexttodo._tcp", domain: nil), using: .tcp)
        var connection: NWConnection?
        var looking = true
        func end(_ server: String?) {
            guard looking else { return }
            looking = false
            browser.cancel()
            connection?.cancel()
            done(server)
        }
        browser.browseResultsChangedHandler = { results, _ in
            guard connection == nil, let found = results.first(where: {
                if case .service(computer, _, _, _) = $0.endpoint { true } else { false }
            }) else { return }
            // Connecting resolves the name, to its address on a network that reaches it.
            let reach = NWConnection(to: found.endpoint, using: .tcp)
            connection = reach
            reach.stateUpdateHandler = { state in
                guard case .ready = state, case let .hostPort(.ipv4(ip), port) = reach.currentPath?.remoteEndpoint else { return }
                end("http://\(ip.rawValue.map(String.init).joined(separator: ".")):\(port.rawValue)")
            }
            reach.start(queue: queue)
        }
        browser.stateUpdateHandler = { state in
            if case .failed = state { end(nil) }
        }
        browser.start(queue: queue)
        queue.asyncAfter(deadline: .now() + seconds) { end(nil) }
    }
}

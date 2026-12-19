import Capacitor
import UIKit
import WebKit

/// The page, with the app's own plugin.
class MainViewController: CAPBridgeViewController {
    /// The one shown, to load again for local mode's new address. On the main thread.
    static weak var shown: MainViewController?

    override func capacitorDidLoad() {
        Self.shown = self
        bridge?.registerPluginInstance(NextTodoPlugin())
        Opening.loaded()
    }

    /// Capacitor takes the messages to the app from any frame: only the page's own reach it, not a plugin's
    /// (docs/design/plugins/runtime.md).
    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        let webView = super.webView(with: frame, configuration: configuration)
        let messages = configuration.userContentController
        messages.removeScriptMessageHandler(forName: MainFrameOnly.name)
        messages.add(MainFrameOnly(webView), name: MainFrameOnly.name)
        return webView
    }
}

/// Hands Capacitor's handler, the web view's navigation delegate, the messages of the main frame.
private final class MainFrameOnly: NSObject, WKScriptMessageHandler {
    static let name = "bridge"
    private weak var webView: WKWebView?

    init(_ webView: WKWebView) {
        self.webView = webView
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let capacitor = webView?.navigationDelegate as? WKScriptMessageHandler else { return }
        capacitor.userContentController(controller, didReceive: message)
    }
}

/// What a notification opens in the page, `nexttodo://task/<id>`, `nexttodo://home` or a plugin's page, as Capacitor's
/// `appUrlOpen`, which the page listens for; held until the bridge has loaded, should the tap have
/// started the app. On the main thread.
enum Opening {
    private static var loadedYet = false
    private static var pending: URL?

    static func open(_ url: URL) {
        DispatchQueue.main.async {
            if loadedYet { post(url) } else { pending = url }
        }
    }

    static func loaded() {
        loadedYet = true
        if let url = pending { post(url) }
        pending = nil
    }

    /// The App plugin keeps it until the page listens.
    private static func post(_ url: URL) {
        NotificationCenter.default.post(name: .capacitorOpenURL, object: ["url": url, "options": [:]])
    }
}

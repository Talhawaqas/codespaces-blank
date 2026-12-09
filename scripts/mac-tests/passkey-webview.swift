// The Mac desktop apps show the website in Apple's WKWebView (Tauri), signed ad hoc with no Apple entitlements.
// This opens the same page in a plain WKWebView app with the same setup and runs passkey-probe.js in it.
import Cocoa
import WebKit
let probe = try! String(contentsOfFile: "passkey-probe.js")
class D: NSObject, NSApplicationDelegate, WKNavigationDelegate {
  var w: NSWindow!; var v: WKWebView!; var done = false
  func applicationDidFinishLaunching(_ n: Notification) {
    let c = WKWebViewConfiguration(); c.userContentController.addUserScript(WKUserScript(source: probe, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    v = WKWebView(frame: NSRect(x: 0, y: 0, width: 1200, height: 800), configuration: c); v.navigationDelegate = self
    w = NSWindow(contentRect: v.frame, styleMask: [.titled], backing: .buffered, defer: false); w.contentView = v; w.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    v.load(URLRequest(url: URL(string: "https://www.inayanetwork.com/business")!))
    DispatchQueue.main.asyncAfter(deadline: .now() + 90) { print("WEBVIEW RESULT timeout"); exit(2) }
  }
  func webView(_ wv: WKWebView, didFinish nav: WKNavigation!) {
    if done { return }; done = true
    DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
      // evaluateJavaScript runs as a user gesture in WKWebView, like a click.
      wv.callAsyncJavaScript("return await window.__passkeyProbe()", arguments: [:], in: nil, in: .page) { r in
        switch r { case .success(let x): print("WEBVIEW RESULT", x ?? "nil"); case .failure(let e): print("WEBVIEW RESULT js-failure", e) }
        exit(0)
      }
    }
  }
}
let app = NSApplication.shared; let d = D(); app.delegate = d; app.setActivationPolicy(.regular); app.run()

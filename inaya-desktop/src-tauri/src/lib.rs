// Inaya Business OS desktop wrapper.
//
// Deliberately thin: the window just renders the existing web app
// (https://www.inayanetwork.com/business) -- no new features live here,
// only the native-OS integration around it (SOW Section 4): system tray +
// minimize-to-tray, a native application menu, and native notifications
// for pending approvals.

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use keyring::Entry;
use std::process::Child;
use std::sync::{Arc, Mutex as StdMutex};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_updater::UpdaterExt;

mod pos_print;
mod directsync;
use directsync::{DirectSyncCredential, DirectSyncState, FolderConfig, QueueEntry, SyncEngine};
mod cleaner;
use cleaner::{CleanupResult, ScanReport};

const APP_URL: &str = "https://www.inayanetwork.com/business";
const TRUSTED_ORIGIN: &str = "https://www.inayanetwork.com";

// ERP mode's module tiles, for the native Modules menu (ids match
// inaya-network-dapp/src/lib/navigation/erpModules.js). The industry tile is
// left out: its label depends on the company.
const ERP_MENU_MODULES: [(&str, &str); 10] = [
    ("home", "Home"),
    ("sales", "Sales"),
    ("purchasing", "Purchasing"),
    ("inventory", "Inventory"),
    ("accounting", "Accounting"),
    ("people", "People"),
    ("documents", "Documents"),
    ("workplace", "Workplace"),
    ("reports", "Reports"),
    ("admin", "Admin"),
];

// Current page zoom of the main window (View > Zoom in/out/Actual size).
struct ZoomState(StdMutex<f64>);

// SECURITY: defense-in-depth for the commands below that touch the OS keychain or the firewall.
// This window always loads APP_URL and never navigates anywhere else, but Tauri v2's
// capabilities/ACL system is designed primarily around PLUGIN commands -- whether an app-level
// command declared with a bare #[tauri::command] (as these are, not through a local plugin with
// its own permission schema) is actually gated by capabilities/default.json's `remote.urls` is
// genuinely ambiguous without a live runtime test this environment can't perform. Rather than
// depend on that ambiguity, every sensitive command below independently confirms the calling
// window's current URL is really this app's own origin before doing anything -- so even if the
// ACL layer turns out to be wide open for app-level commands, invoking these from any other
// origin (a future XSS payload, a compromised third-party script, anything not this app itself)
// fails closed here regardless.
fn verify_trusted_origin(window: &tauri::WebviewWindow) -> Result<(), String> {
    let url = window.url().map_err(|e| e.to_string())?;
    let origin = format!("{}://{}", url.scheme(), url.host_str().unwrap_or(""));
    if origin != TRUSTED_ORIGIN {
        return Err(format!("Refusing: this command is only callable from {}, not {}.", TRUSTED_ORIGIN, origin));
    }
    Ok(())
}

// User-Controlled Master Node Passkey Backup & Recovery (SOW section 1,
// "Local Secure Storage") -- the actual OS-backed credential store
// (Windows Credential Manager / Linux Secret Service via libsecret), not
// Tauri's own Stronghold vault: Stronghold would need its own separate
// password to manage, which is redundant with the backup password the
// encrypted-export flow (page.js, custody-sdk/src/passkeyBackup.js)
// already asks for. These three commands are the entire native surface
// for this feature -- the encryption/decryption of the *backup file* all
// happens in the webview via passkeyBackup.js; this only stores/retrieves
// the plaintext passkey locally so a user doesn't have to re-type it
// every session. The passkey never leaves this device either way.
const KEYRING_SERVICE: &str = "com.inayanetwork.desktop";
const KEYRING_ACCOUNT: &str = "master-node-passkey";

#[tauri::command]
fn store_passkey_secure(window: tauri::WebviewWindow, passkey: String) -> Result<(), String> {
    verify_trusted_origin(&window)?;
    Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
        .and_then(|e| e.set_password(&passkey))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn retrieve_passkey_secure(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    verify_trusted_origin(&window)?;
    match Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT).and_then(|e| e.get_password()) {
        Ok(passkey) => Ok(Some(passkey)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

// ---- Passkey sign-in through Safari (Mac) ----
// Apple only lets apps signed with an Apple Developer account use passkeys inside their own window, so on the Mac the
// website's "Sign in with a passkey" asks the app to open the sign-in page in the person's browser instead. The page sends
// a one-time code back to a loopback address this app listens on (RFC 8252 section 7.3); the website then redeems it with
// the PKCE verifier it kept, so the code is useless to anything else that sees it.
const BROWSER_SIGNIN_TIMEOUT_SECS: u64 = 300;

/// Pure: the code from a loopback request line like "GET /inaya-desktop-auth?code=abc HTTP/1.1", if it is one.
fn signin_code_from_request_line(line: &str) -> Option<String> {
    let mut parts = line.split_whitespace();
    if parts.next()? != "GET" { return None; }
    let target = parts.next()?;
    let query = target.strip_prefix("/inaya-desktop-auth?")?;
    for pair in query.split('&') {
        if let Some(v) = pair.strip_prefix("code=") {
            if !v.is_empty() && v.len() <= 200 && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                return Some(v.to_string());
            }
        }
    }
    None
}

/// Waits on the listener for the sign-in code, answering each browser request with a short page. Blocking.
fn wait_for_signin_code(listener: std::net::TcpListener, timeout: std::time::Duration) -> Result<String, String> {
    use std::io::{BufRead, BufReader, Write};
    let deadline = std::time::Instant::now() + timeout;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    loop {
        if std::time::Instant::now() > deadline { return Err("Sign-in timed out. Please try again.".into()); }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(5)));
                let mut line = String::new();
                let _ = BufReader::new(&stream).read_line(&mut line);
                let code = signin_code_from_request_line(&line);
                let body = if code.is_some() {
                    "<!doctype html><meta charset=utf-8><title>Inaya</title><body style=\"font-family:-apple-system,sans-serif;text-align:center;padding:60px\"><h2>Signed in</h2><p>You can close this tab and go back to the Inaya app.</p>"
                } else { "Not found" };
                let status = if code.is_some() { "200 OK" } else { "404 Not Found" };
                let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}", body.len());
                if let Some(c) = code { return Ok(c); }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(std::time::Duration::from_millis(150)),
            Err(e) => return Err(e.to_string()),
        }
    }
}

fn open_in_browser(url: &str) -> std::io::Result<()> {
    #[cfg(target_os = "macos")]
    { std::process::Command::new("open").arg(url).spawn().map(|_| ()) }
    #[cfg(target_os = "windows")]
    { std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).spawn().map(|_| ()) }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    { std::process::Command::new("xdg-open").arg(url).spawn().map(|_| ()) }
}

#[tauri::command]
async fn browser_signin(window: tauri::WebviewWindow, challenge: String) -> Result<String, String> {
    verify_trusted_origin(&window)?;
    if challenge.len() != 43 || !challenge.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("The sign-in request was not valid.".into());
    }
    let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let url = format!("{TRUSTED_ORIGIN}/business/app-signin?mode=passkey&challenge={challenge}&redirect=http%3A%2F%2F127.0.0.1%3A{port}%2Finaya-desktop-auth");
    open_in_browser(&url).map_err(|e| format!("Could not open your browser: {e}"))?;
    let code = tauri::async_runtime::spawn_blocking(move || wait_for_signin_code(listener, std::time::Duration::from_secs(BROWSER_SIGNIN_TIMEOUT_SECS)))
        .await.map_err(|e| e.to_string())??;
    let _ = window.unminimize(); let _ = window.show(); let _ = window.set_focus();
    Ok(code)
}

#[cfg(test)]
mod browser_signin_tests {
    use super::*;
    #[test]
    fn reads_only_a_valid_code() {
        assert_eq!(signin_code_from_request_line("GET /inaya-desktop-auth?code=ab12_-Z HTTP/1.1").as_deref(), Some("ab12_-Z"));
        assert_eq!(signin_code_from_request_line("GET /favicon.ico HTTP/1.1"), None);
        assert_eq!(signin_code_from_request_line("POST /inaya-desktop-auth?code=abc HTTP/1.1"), None);
        assert_eq!(signin_code_from_request_line("GET /inaya-desktop-auth?code=a%3Cb HTTP/1.1"), None);
        assert_eq!(signin_code_from_request_line("GET /inaya-desktop-auth?x=1 HTTP/1.1"), None);
    }
    #[test]
    fn loopback_round_trip() {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let t = std::thread::spawn(move || wait_for_signin_code(l, std::time::Duration::from_secs(10)));
        // A stray request first (browsers ask for a favicon), then the real one.
        for path in ["/favicon.ico", "/inaya-desktop-auth?code=deadbeef"] {
            let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(s, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
            let mut out = String::new(); s.read_to_string(&mut out).unwrap();
            assert!(out.starts_with(if path.contains("code") { "HTTP/1.1 200" } else { "HTTP/1.1 404" }));
        }
        assert_eq!(t.join().unwrap().unwrap(), "deadbeef");
    }
}

#[tauri::command]
fn clear_passkey_secure(window: tauri::WebviewWindow) -> Result<(), String> {
    verify_trusted_origin(&window)?;
    match Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT).and_then(|e| e.delete_credential()) {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

// Security Layer client (Security Layer SOW): follows the exact same idiom
// as the pending-approvals poller above rather than adding a native HTTP
// client crate -- the webview already has a same-origin fetch() session,
// so feed sync and threat lookups happen in JS, and the Rust side is only
// invoked for the two genuinely NATIVE actions: a block/warn notification,
// and an actual OS firewall rule. This deliberately keeps the "thin
// wrapper" philosophy at the top of this file intact.
//
// Only navigations initiated by clicking a link *inside the Business
// Workspace* are checked here (chat links, shared documents, etc.) --
// this is the desktop MVP's real, safe enforcement surface, same scope
// decision as the mobile app's in-app-link-check (full OS-wide traffic
// interception is explicitly out of scope for this pass, see the plan's
// "Explicitly deferred" section). A stable per-install device id is
// generated once and cached in localStorage so /api/security/events has
// a consistent identityId across restarts.
const SECURITY_FEED_POLL_SCRIPT: &str = r#"
(function () {
  if (window.__inayaSecurityLayer) return;
  window.__inayaSecurityLayer = true;
  var FEED_POLL_MS = 5 * 60 * 1000;
  var confirmedThreats = new Map(); // indicator (lowercased) -> threat record
  var lastSince = null;

  function deviceId() {
    try {
      var id = localStorage.getItem('inaya_desktop_device_id');
      if (!id) {
        id = 'desktop-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
        localStorage.setItem('inaya_desktop_device_id', id);
      }
      return id;
    } catch (e) {
      return 'desktop-unknown';
    }
  }

  function isIpLiteral(s) {
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(s);
  }

  function syncFeed() {
    var url = '/api/security/feed' + (lastSince ? ('?since=' + encodeURIComponent(lastSince)) : '');
    fetch(url, { credentials: 'same-origin' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data || !Array.isArray(data.items)) return;
        data.items.forEach(function (t) {
          if (t.status === 1 && t.indicator) confirmedThreats.set(String(t.indicator).toLowerCase(), t);
        });
        lastSince = data.generatedAt || lastSince;
      })
      .catch(function () {});
  }

  function logEvent(eventType, destination, decision, reason, threat) {
    fetch('/api/security/events', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identityId: deviceId(),
        surface: 'desktop',
        eventType: eventType,
        destination: destination,
        decision: decision,
        reason: reason,
        confidenceBps: threat ? threat.confidenceBps : null,
        category: threat ? threat.category : null,
      }),
    }).catch(function () {});
  }

  document.addEventListener(
    'click',
    function (event) {
      var link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
      if (!link) return;
      var host;
      try {
        host = new URL(link.href, window.location.href).hostname.toLowerCase();
      } catch (e) {
        return;
      }
      var threat = confirmedThreats.get(host);
      if (!threat) return;

      event.preventDefault();
      event.stopPropagation();
      logEvent('block', host, 'block', 'Confirmed threat via Inaya Security Layer', threat);
      if (window.__TAURI__) {
        window.__TAURI__.core
          .invoke('notify_security_event', {
            title: 'Inaya Security Layer',
            body: 'Blocked a link to "' + host + '" -- reported malicious by ' + (threat.contributingNodes ? threat.contributingNodes.length : 'multiple') + ' independent Inaya nodes.',
          })
          .catch(function () {});
        if (isIpLiteral(host)) {
          window.__TAURI__.core.invoke('block_ip', { ip: host, label: String(threat._id || host).slice(0, 16) }).catch(function () {});
        }
      }
    },
    true
  );

  syncFeed();
  setInterval(syncFeed, FEED_POLL_MS);
})();
"#;

// Injected into the webview before the page loads. Polls the existing
// GET /api/orgs/pending-approvals route (added specifically to support
// this -- see that route's own comment for why it can't reuse
// getAccessibleScope) on the app's own origin, so it rides the same
// session cookie the user is already signed in with; no separate auth
// wiring needed on the Rust side. Only notifies for documents that
// *newly* appear after the first poll, so restarting the app doesn't
// re-notify for everything that's been sitting there for days.
const PENDING_APPROVALS_POLL_SCRIPT: &str = r#"
(function () {
  if (window.__inayaPendingApprovalsPoller) return;
  window.__inayaPendingApprovalsPoller = true;
  var POLL_MS = 60000;
  var seen = new Set();
  var firstPoll = true;
  function poll() {
    fetch('/api/orgs/pending-approvals', { credentials: 'same-origin' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data || !Array.isArray(data.documents)) return;
        var newOnes = data.documents.filter(function (d) { return !seen.has(d.id); });
        data.documents.forEach(function (d) { seen.add(d.id); });
        if (!firstPoll && newOnes.length > 0 && window.__TAURI__) {
          window.__TAURI__.core.invoke('notify_pending_approvals', {
            count: newOnes.length,
            filename: newOnes[0].filename,
            orgName: newOnes[0].orgName,
          }).catch(function () {});
        }
        firstPoll = false;
      })
      .catch(function () {});
  }
  poll();
  setInterval(poll, POLL_MS);
})();
"#;

#[tauri::command]
fn notify_pending_approvals(app: tauri::AppHandle, count: u32, filename: String, org_name: String) -> Result<(), String> {
    let body = if count > 1 {
        format!("{} documents awaiting approval, including \"{}\" in {}", count, filename, org_name)
    } else {
        format!("\"{}\" is awaiting your approval in {}", filename, org_name)
    };
    app.notification()
        .builder()
        .title("Inaya Business OS")
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

// Secure Chat alerts (Competitive Expansion SOW A9). The web app decrypts messages inside this window, so the only thing that ever reaches the
// native side is a number. The alert text is generic on purpose: no sender, no conversation title, no message text -- a notification can be read
// by anyone standing near the screen and is kept by the operating system's notification history.
fn chat_notification_text(count: u32) -> (String, String) {
    let body = match count {
        0 => "You have no unread secure messages.".to_string(),
        1 => "You have 1 unread secure message.".to_string(),
        n => format!("You have {} unread secure messages.", n),
    };
    ("Inaya Secure Chat".to_string(), body)
}

fn chat_tray_tooltip(count: u32) -> String {
    if count == 0 { "Inaya Business OS".to_string() } else { format!("Inaya Business OS ({} unread secure messages)", count) }
}

#[tauri::command]
fn notify_chat_message(app: tauri::AppHandle, window: tauri::WebviewWindow, count: u32) -> Result<(), String> {
    verify_trusted_origin(&window)?;
    if count == 0 {
        return Ok(());
    }
    let (title, body) = chat_notification_text(count);
    app.notification().builder().title(title).body(body).show().map_err(|e| e.to_string())
}

// Keeps the tray icon's tooltip in step with the unread total, so a hidden window still shows that something is waiting.
#[tauri::command]
fn set_chat_unread(app: tauri::AppHandle, window: tauri::WebviewWindow, count: u32) -> Result<(), String> {
    verify_trusted_origin(&window)?;
    if let Some(tray) = app.tray_by_id("main-tray") {
        tray.set_tooltip(Some(chat_tray_tooltip(count))).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn notify_security_event(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification().builder().title(title).body(body).show().map_err(|e| e.to_string())
}

// Real OS-level enforcement for a CONFIRMED malicious IP (Security Layer SOW §11/§24) --
// deliberately IP-only, not domain-based: netsh/iptables block by address, and resolving a
// domain first would need its own DNS logic and could disagree with what a browser actually
// connects to. Rule name embeds the threat id so add/delete stay paired and the rule is
// auditable via `netsh advfirewall firewall show rule name=...` (see the plan's Verification
// section -- this is only ever invoked for the user's own explicit block action or a
// Protect/Strict-mode confirmed threat, never silently).
#[tauri::command]
fn block_ip(window: tauri::WebviewWindow, ip: String, label: String) -> Result<String, String> {
    verify_trusted_origin(&window)?;
    if !ip.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return Err("Refusing to block a non-IPv4-literal value.".into());
    }
    // label comes from the security feed's threat._id (JS slices it to 16 chars before sending,
    // but this is the actual trust boundary, not that slice) -- not exploitable as command
    // injection since Command::args never goes through a shell, but an unvalidated value could
    // still produce a garbled/collided rule name. Same alphanumeric+dash+underscore allowlist
    // unblock_ip below relies on implicitly by needing an exact rule-name match to find what to remove.
    if label.is_empty() || !label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Refusing to block: label must be non-empty alphanumeric/dash/underscore only.".into());
    }
    let rule_name = format!("Inaya-Block-{}", label);

    #[cfg(target_os = "windows")]
    {
        let output = std::process::Command::new("netsh")
            .args(["advfirewall", "firewall", "add", "rule", &format!("name={}", rule_name), "dir=out", "action=block", &format!("remoteip={}", ip)])
            .output()
            .map_err(|e| e.to_string())?;
        return if output.status.success() {
            Ok(format!("Blocked {} via Windows Firewall rule \"{}\".", ip, rule_name))
        } else {
            Err(String::from_utf8_lossy(&output.stderr).to_string())
        };
    }

    #[cfg(target_os = "linux")]
    {
        let output = std::process::Command::new("iptables")
            .args(["-A", "OUTPUT", "-d", &ip, "-j", "DROP"])
            .output()
            .map_err(|e| e.to_string())?;
        return if output.status.success() {
            Ok(format!("Blocked {} via iptables.", ip))
        } else {
            Err("Requires elevated privileges (run as root) to modify iptables rules.".into())
        };
    }

    #[allow(unreachable_code)]
    Err("OS-level blocking isn't supported on this platform in this build.".into())
}

#[tauri::command]
fn unblock_ip(window: tauri::WebviewWindow, ip: String, label: String) -> Result<String, String> {
    verify_trusted_origin(&window)?;
    if label.is_empty() || !label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Refusing to unblock: label must be non-empty alphanumeric/dash/underscore only.".into());
    }
    let rule_name = format!("Inaya-Block-{}", label);

    #[cfg(target_os = "windows")]
    {
        let output = std::process::Command::new("netsh")
            .args(["advfirewall", "firewall", "delete", "rule", &format!("name={}", rule_name)])
            .output()
            .map_err(|e| e.to_string())?;
        return if output.status.success() {
            Ok(format!("Removed the Windows Firewall rule \"{}\".", rule_name))
        } else {
            Err(String::from_utf8_lossy(&output.stderr).to_string())
        };
    }

    #[cfg(target_os = "linux")]
    {
        let output = std::process::Command::new("iptables")
            .args(["-D", "OUTPUT", "-d", &ip, "-j", "DROP"])
            .output()
            .map_err(|e| e.to_string())?;
        return if output.status.success() {
            Ok(format!("Unblocked {} via iptables.", ip))
        } else {
            Err("Requires elevated privileges (run as root) to modify iptables rules.".into())
        };
    }

    #[allow(unreachable_code)]
    Err("OS-level blocking isn't supported on this platform in this build.".into())
}

// Enterprise OS SOW, Phase 9 — multi-window support. Lets a module (e.g.
// Audit Trail, AI Action Requests) "pop out" of the main window into its
// own real native window that runs alongside it, rather than only ever
// switching views inside one window. Uses the exact same
// WebviewWindowBuilder::new(app, label, WebviewUrl::External(...)) call
// the main window is already built with below -- this isn't a new
// window-creation mechanism, just parameterizing the one that already
// exists instead of hardcoding "main"/APP_URL. Reuses the same
// verify_trusted_origin guard every other sensitive command here already
// applies.
#[tauri::command]
async fn open_module_window(app: tauri::AppHandle, window: tauri::WebviewWindow, label: String, path: String) -> Result<(), String> {
    verify_trusted_origin(&window)?;

    // label becomes the actual Tauri window label (and its OS-level window
    // identity) -- same alphanumeric/dash/underscore allowlist block_ip/
    // unblock_ip already use for their own OS-facing identifiers below.
    if label.is_empty() || !label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Refusing: label must be non-empty alphanumeric/dash/underscore only.".into());
    }
    // path is a relative path under this app's own trusted origin, never an
    // arbitrary URL -- the same trust boundary every other command here
    // enforces via verify_trusted_origin, just applied to where the NEW
    // window is allowed to point rather than where the call came from.
    if !path.starts_with('/') {
        return Err("Refusing: path must be a relative path starting with '/'.".into());
    }

    // A second pop-out of the same module re-focuses the existing window
    // instead of erroring (Tauri window labels must be unique) or silently
    // doing nothing.
    if let Some(existing) = app.get_webview_window(&label) {
        existing.show().map_err(|e| e.to_string())?;
        existing.set_focus().map_err(|e| e.to_string())?;
        return Ok(());
    }

    let full_url = format!("{}{}", TRUSTED_ORIGIN, path);
    // Not naming the error type explicitly (e.g. url::ParseError) since
    // the `url` crate is only a transitive dependency here, not a direct
    // one in Cargo.toml -- this relies on the same type inference the
    // existing APP_URL.parse().unwrap() calls elsewhere in this file
    // already lean on (inferred backward from WebviewUrl::External's
    // parameter type), just handled as a real Result instead of unwrap()
    // since this string is runtime-constructed, not a hardcoded constant.
    let parsed_url = match full_url.parse() {
        Ok(u) => u,
        Err(e) => return Err(format!("{:?}", e)),
    };
    WebviewWindowBuilder::new(&app, label, WebviewUrl::External(parsed_url))
        .title("Inaya Business OS")
        .inner_size(1000.0, 700.0)
        .resizable(true)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

// Checked once on startup (not polled -- a business tool people relaunch
// often enough that once-per-launch is sufficient, matching the mobile
// app's OTA approach of checking at app open rather than continuously).
// Prompts before installing rather than installing silently, since
// download_and_install() replaces the running binary and restarts the
// app -- something that shouldn't happen without the user's say-so while
// they might be mid-task.
fn check_for_updates(app: tauri::AppHandle, interactive: bool) {
    tauri::async_runtime::spawn(async move {
        let updater = match app.updater() {
            Ok(u) => u,
            Err(e) => {
                log::error!("updater unavailable: {e}");
                return;
            }
        };
        match updater.check().await {
            Ok(Some(update)) => {
                let version = update.version.clone();
                let app_for_dialog = app.clone();
                let answer = tauri::async_runtime::spawn_blocking(move || {
                    app_for_dialog
                        .dialog()
                        .message(format!(
                            "Inaya Business OS {} is available. Install and restart now?",
                            version
                        ))
                        .title("Update available")
                        .buttons(MessageDialogButtons::YesNo)
                        .blocking_show()
                })
                .await
                .unwrap_or(false);

                if answer {
                    if let Err(e) = update.download_and_install(|_, _| {}, || {}).await {
                        log::error!("update install failed: {e}");
                    } else {
                        app.restart();
                    }
                }
            }
            Ok(None) => {
                if interactive {
                    let version = app.package_info().version.to_string();
                    app.dialog()
                        .message(format!("You have the latest version of Inaya Business OS ({version})."))
                        .title("No updates available")
                        .show(|_| {});
                }
            }
            Err(e) => {
                log::error!("update check failed: {e}");
                if interactive {
                    app.dialog()
                        .message("Couldn't check for updates right now. Check your internet connection and try again.")
                        .title("Update check failed")
                        .show(|_| {});
                }
            }
        }
    });
}

// Inaya Drive (Storj-Inspired Storage Capability Expansion SOW §8) -- a
// real Windows virtual-drive mount backed by this org's/wallet's
// S3-compatible storage. Deliberately spawned as a SEPARATE child process
// (inaya-drive-helper.exe, its own standalone Cargo crate under
// /inaya-drive-helper at the repo root) rather than linked into this
// binary: the Rust WinFSP binding (`winfsp` crate) is GPL-3.0-licensed,
// and keeping it in its own process means inaya-desktop's own source and
// binary stay fully proprietary -- the two communicate only via process
// spawn/kill, never shared memory or a linked library. The child process
// authenticates to Inaya's real /api/s3 endpoint with a normal, already-
// existing S3 credential (issued the same way any AWS CLI/SDK credential
// is, including one scoped via Granular Storage Access Grants) -- Inaya
// Drive gets no special access this credential system doesn't already
// grant to any other S3-compatible client.
struct DriveState(StdMutex<Option<Child>>);

// Resolves the helper binary. In development it sits at a fixed path
// relative to this repo's own layout; a packaged release should instead
// bundle it as a Tauri `externalBin` sidecar (renamed to the
// target-triple-suffixed form Tauri's sidecar convention requires) --
// that packaging step is real follow-up work, disclosed here rather than
// silently assumed done, since this pass verified the mount itself
// end-to-end by running the compiled helper directly, not through a
// packaged Tauri build.
fn resolve_drive_helper_path() -> Result<std::path::PathBuf, String> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let sibling = dir.join("inaya-drive-helper.exe");
            if sibling.exists() {
                return Ok(sibling);
            }
        }
    }
    let dev_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../inaya-drive-helper/target/debug/inaya-drive-helper.exe");
    if dev_path.exists() {
        return Ok(dev_path);
    }
    Err("inaya-drive-helper.exe was not found (checked next to this app, and the dev build path). Build it with `cargo build` in /inaya-drive-helper first.".into())
}

#[tauri::command]
fn mount_inaya_drive(
    window: tauri::WebviewWindow,
    state: State<DriveState>,
    endpoint: String,
    access_key_id: String,
    secret_access_key: String,
    drive: String,
) -> Result<String, String> {
    verify_trusted_origin(&window)?;
    if !drive.chars().next().map(|c| c.is_ascii_alphabetic()).unwrap_or(false) || !drive.ends_with(':') {
        return Err("drive must look like \"I:\".".into());
    }
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if guard.is_some() {
        return Err("Inaya Drive is already mounted. Unmount it first.".into());
    }
    let helper = resolve_drive_helper_path()?;
    let child = std::process::Command::new(helper)
        .args(["--endpoint", &endpoint, "--access-key-id", &access_key_id, "--secret-access-key", &secret_access_key, "--drive", &drive])
        .spawn()
        .map_err(|e| e.to_string())?;
    *guard = Some(child);
    Ok(format!("Inaya Drive mounted at {}", drive))
}

#[tauri::command]
fn unmount_inaya_drive(window: tauri::WebviewWindow, state: State<DriveState>) -> Result<(), String> {
    verify_trusted_origin(&window)?;
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(mut child) = guard.take() {
        // Killing the process is the actual unmount: FileSystemHost's own
        // Drop impl (inaya-drive-helper/src/main.rs) removes the WinFSP
        // mount point as part of process teardown.
        child.kill().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// DirectSync (Modular Enterprise Adoption Features SOW, Feature 1) -- see
// directsync.rs's own module header for the full architecture rationale.
// These commands are thin: all real logic (hashing, dedup, SQLite state,
// the watcher thread, the upload/verify path) lives in directsync.rs; this
// layer only does origin verification, input shaping, and keyring I/O for
// the S3-compat credential DirectSync uploads with.
const DIRECTSYNC_KEYRING_ACCOUNT: &str = "directsync-s3-credential";

fn folder_id_for(local_path: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(local_path.as_bytes());
    hex::encode(hasher.finalize())[..16].to_string()
}

#[tauri::command]
fn directsync_store_credential(
    window: tauri::WebviewWindow,
    state: State<DirectSyncState>,
    endpoint: String,
    access_key_id: String,
    secret_access_key: String,
) -> Result<(), String> {
    verify_trusted_origin(&window)?;
    let cred = DirectSyncCredential { endpoint, access_key_id, secret_access_key };
    let serialized = serde_json::to_string(&cred).map_err(|e| e.to_string())?;
    Entry::new(KEYRING_SERVICE, DIRECTSYNC_KEYRING_ACCOUNT)
        .and_then(|e| e.set_password(&serialized))
        .map_err(|e| e.to_string())?;
    let mut guard = state.credential.lock().map_err(|e| e.to_string())?;
    *guard = Some(cred);
    Ok(())
}

#[tauri::command]
fn directsync_credential_configured(window: tauri::WebviewWindow, state: State<DirectSyncState>) -> Result<bool, String> {
    verify_trusted_origin(&window)?;
    Ok(state.credential.lock().map_err(|e| e.to_string())?.is_some())
}

#[tauri::command]
fn directsync_clear_credential(window: tauri::WebviewWindow, state: State<DirectSyncState>) -> Result<(), String> {
    verify_trusted_origin(&window)?;
    match Entry::new(KEYRING_SERVICE, DIRECTSYNC_KEYRING_ACCOUNT).and_then(|e| e.delete_credential()) {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(e) => return Err(e.to_string()),
    }
    // Stop every running watcher -- an upload thread must never keep using
    // a credential the user just explicitly revoked (SOW §6.10 "explicit
    // logout/revocation behavior").
    let mut watchers = state.watchers.lock().map_err(|e| e.to_string())?;
    for (_, handle) in watchers.drain() {
        directsync::stop_watching_folder(&handle);
    }
    let mut guard = state.credential.lock().map_err(|e| e.to_string())?;
    *guard = None;
    Ok(())
}

#[tauri::command]
fn directsync_pick_folder(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<Option<String>, String> {
    verify_trusted_origin(&window)?;
    Ok(app.dialog().file().blocking_pick_folder().map(|p| p.to_string()))
}

#[tauri::command]
fn directsync_add_folder(
    window: tauri::WebviewWindow,
    state: State<DirectSyncState>,
    local_path: String,
    bucket: String,
    prefix: String,
) -> Result<String, String> {
    verify_trusted_origin(&window)?;
    if !std::path::Path::new(&local_path).is_dir() {
        return Err("That local path does not exist or is not a folder.".into());
    }
    let folder = FolderConfig { id: folder_id_for(&local_path), local_path: local_path.clone(), bucket, prefix, enabled: true };
    state.db.add_folder(&folder)?;

    let client = state.build_client()?;
    let engine = Arc::new(SyncEngine { db: state.db.clone(), client });
    let handle = directsync::start_watching_folder(engine, folder.clone())?;
    state.watchers.lock().map_err(|e| e.to_string())?.insert(folder.id.clone(), handle);
    Ok(folder.id)
}

#[tauri::command]
fn directsync_remove_folder(window: tauri::WebviewWindow, state: State<DirectSyncState>, folder_id: String) -> Result<(), String> {
    verify_trusted_origin(&window)?;
    if let Some(handle) = state.watchers.lock().map_err(|e| e.to_string())?.remove(&folder_id) {
        directsync::stop_watching_folder(&handle);
    }
    state.db.remove_folder(&folder_id)
}

#[tauri::command]
fn directsync_pause_folder(window: tauri::WebviewWindow, state: State<DirectSyncState>, folder_id: String) -> Result<(), String> {
    verify_trusted_origin(&window)?;
    state.db.set_folder_enabled(&folder_id, false)?;
    if let Some(handle) = state.watchers.lock().map_err(|e| e.to_string())?.remove(&folder_id) {
        directsync::stop_watching_folder(&handle);
    }
    Ok(())
}

#[tauri::command]
fn directsync_resume_folder(window: tauri::WebviewWindow, state: State<DirectSyncState>, folder_id: String) -> Result<(), String> {
    verify_trusted_origin(&window)?;
    state.db.set_folder_enabled(&folder_id, true)?;
    let folders = state.db.list_folders()?;
    let folder = folders.into_iter().find(|f| f.id == folder_id).ok_or("Folder not found.")?;
    let client = state.build_client()?;
    let engine = Arc::new(SyncEngine { db: state.db.clone(), client });
    let handle = directsync::start_watching_folder(engine, folder)?;
    state.watchers.lock().map_err(|e| e.to_string())?.insert(folder_id, handle);
    Ok(())
}

#[tauri::command]
fn directsync_list_folders(window: tauri::WebviewWindow, state: State<DirectSyncState>) -> Result<Vec<FolderConfig>, String> {
    verify_trusted_origin(&window)?;
    state.db.list_folders()
}

#[tauri::command]
fn directsync_list_queue(window: tauri::WebviewWindow, state: State<DirectSyncState>, folder_id: Option<String>) -> Result<Vec<QueueEntry>, String> {
    verify_trusted_origin(&window)?;
    state.db.list_queue(folder_id.as_deref())
}

/// "Create Secure Link": a time-limited download link for one synced file (see directsync::SyncEngine::create_secure_link).
#[tauri::command]
fn directsync_create_secure_link(window: tauri::WebviewWindow, state: State<DirectSyncState>, folder_id: String, local_path: String, expires_seconds: u32) -> Result<String, String> {
    verify_trusted_origin(&window)?;
    let folder = state.db.list_folders()?.into_iter().find(|f| f.id == folder_id).ok_or("Folder not found.")?;
    let client = state.build_client()?;
    let engine = SyncEngine { db: state.db.clone(), client };
    engine.create_secure_link(&folder, std::path::Path::new(&local_path), expires_seconds)
}

#[tauri::command]
fn directsync_retry_failed(window: tauri::WebviewWindow, state: State<DirectSyncState>, folder_id: String) -> Result<usize, String> {
    verify_trusted_origin(&window)?;
    let requeued = state.db.requeue_failed(&folder_id)?;
    // Re-kick the watcher's own full scan so the just-requeued rows are
    // actually retried now rather than waiting for the next live event.
    let folders = state.db.list_folders()?;
    if let Some(folder) = folders.into_iter().find(|f| f.id == folder_id) {
        if let Ok(client) = state.build_client() {
            let engine = SyncEngine { db: state.db.clone(), client };
            engine.scan_folder(&folder);
        }
    }
    Ok(requeued)
}

/// Inaya Cleaner (Internxt-inspired SOW, Workstream B): local-first scan for temporary and
/// duplicate files. `extra_roots` (e.g. a user-chosen Downloads folder) is optional -- with none
/// given, only the standard OS temp directories are scanned. The DirectSync SQLite state file and
/// this app's own app-data directory are always protected, on top of cleaner.rs's own OS-level
/// denylist (home root, Windows/Program Files, or /etc /usr /bin /sbin /boot /var/lib on Unix).
#[tauri::command]
fn cleaner_scan(window: tauri::WebviewWindow, app: tauri::AppHandle, extra_roots: Vec<String>) -> Result<ScanReport, String> {
    verify_trusted_origin(&window)?;
    let app_data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let mut extra_protected = vec![app_data_dir.join("directsync.sqlite"), app_data_dir.clone()];
    extra_protected.dedup();
    let protected = cleaner::protected_paths(Some(&app_data_dir), &extra_protected);
    let temp_dirs = cleaner::default_temp_directories(&[]);
    let duplicate_roots: Vec<std::path::PathBuf> = extra_roots.into_iter().map(std::path::PathBuf::from).collect();
    Ok(cleaner::run_scan(&temp_dirs, &duplicate_roots, &protected))
}

/// Moves the user-selected, previously-scanned paths to the OS trash/recycle bin -- never a
/// permanent delete (docs/architecture/cleaner-safety-adr.md §5). The protected-path check runs
/// again here, independent of what the scan or the review UI showed (threat model T4/T5).
#[tauri::command]
fn cleaner_cleanup(window: tauri::WebviewWindow, app: tauri::AppHandle, paths: Vec<String>) -> Result<CleanupResult, String> {
    verify_trusted_origin(&window)?;
    let app_data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let extra_protected = vec![app_data_dir.join("directsync.sqlite"), app_data_dir.clone()];
    let protected = cleaner::protected_paths(Some(&app_data_dir), &extra_protected);
    Ok(cleaner::cleanup_selected(&paths, &protected))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // One copy of the app at a time (owner, 23 Nov 2026): clicking the icon again brings the open window to the front
        // instead of starting a duplicate. Must be the first plugin registered.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            use tauri::Manager;
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                )
                .build(),
        )
        .manage(DriveState(StdMutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            notify_pending_approvals,
            notify_security_event,
            notify_chat_message,
            set_chat_unread,
            block_ip,
            unblock_ip,
            store_passkey_secure,
            browser_signin,
            retrieve_passkey_secure,
            clear_passkey_secure,
            open_module_window,
            mount_inaya_drive,
            unmount_inaya_drive,
            directsync_store_credential,
            directsync_credential_configured,
            directsync_clear_credential,
            directsync_pick_folder,
            directsync_add_folder,
            directsync_remove_folder,
            directsync_pause_folder,
            directsync_resume_folder,
            directsync_list_folders,
            directsync_list_queue,
            directsync_retry_failed,
            directsync_create_secure_link,
            cleaner_scan,
            cleaner_cleanup,
            pos_print::pos_list_printers,
            pos_print::pos_print_raw,
            pos_print::pos_print_network,
            pos_print::pos_list_serial_ports,
            pos_print::pos_serial_write
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // ---- DirectSync ----
            // Restart recovery (SOW §6.6): restore the stored credential
            // and re-start a watcher (which itself does a full folder scan
            // before resuming live events -- see directsync.rs) for every
            // folder that was enabled when the app last closed, so nothing
            // requires the user to manually re-arm sync after a restart.
            let app_data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
            std::fs::create_dir_all(&app_data_dir)?;
            let directsync_state = DirectSyncState::new(app_data_dir.join("directsync.sqlite"))
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;

            if let Ok(Some(serialized)) = Entry::new(KEYRING_SERVICE, DIRECTSYNC_KEYRING_ACCOUNT).and_then(|e| match e.get_password() {
                Ok(p) => Ok(Some(p)),
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(err) => Err(err),
            }) {
                if let Ok(cred) = serde_json::from_str::<DirectSyncCredential>(&serialized) {
                    if let Ok(mut guard) = directsync_state.credential.lock() {
                        *guard = Some(cred);
                    }
                }
            }

            if let Ok(folders) = directsync_state.db.list_folders() {
                if let Ok(client) = directsync_state.build_client() {
                    let mut watchers = directsync_state.watchers.lock().unwrap();
                    for folder in folders.into_iter().filter(|f| f.enabled) {
                        let engine = Arc::new(SyncEngine { db: directsync_state.db.clone(), client: client.clone() });
                        if let Ok(handle) = directsync::start_watching_folder(engine, folder.clone()) {
                            watchers.insert(folder.id.clone(), handle);
                        } else {
                            log::error!("DirectSync: failed to resume watching folder {}", folder.local_path);
                        }
                    }
                }
            }
            app.manage(directsync_state);

            // ---- Main window ----
            // Built here (rather than declared in tauri.conf.json) so the
            // pending-approvals poller can be injected as an
            // initialization_script -- static window config has no
            // equivalent field for that.
            // ERP mode (inaya-network-dapp/docs/erp-mode-plan.md, Batch 6): the window opens on
            // the bundled start screen (dist/index.html) rather than straight on APP_URL. It
            // checks the connection, then replaces itself with APP_URL (so it never stays in
            // Back history), or shows an offline screen that retries on its own -- instead of a
            // blank white window or the webview's built-in error page.
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Inaya Business OS")
                .inner_size(1280.0, 800.0)
                .min_inner_size(1024.0, 640.0)
                .background_color(tauri::window::Color(43, 48, 53, 255))
                .resizable(true)
                .initialization_script(PENDING_APPROVALS_POLL_SCRIPT)
                .initialization_script(SECURITY_FEED_POLL_SCRIPT)
                // Google's Sign-In popup (and any other window.open() call) is
                // refused by default -- WebView2 doesn't create a real popup
                // window unless something handles the request. Allow uses
                // Tauri's own default popup creation, which wires up the
                // opener/postMessage relationship the same way a real browser
                // would, so GSI's existing popup flow works unmodified.
                .on_new_window(|_url, _features| tauri::webview::NewWindowResponse::Allow)
                .build()?;

            check_for_updates(app.handle().clone(), false);

            // ---- System tray ----
            // A business tool people may realistically want running in the
            // background (checking for approvals, etc.) without a taskbar
            // window open at all times -- see SOW Section 4.
            let show_item = MenuItem::with_id(app, "show", "Show Inaya", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            TrayIconBuilder::with_id("main-tray")
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "quit" => {
                        if let Some(state) = app.try_state::<DriveState>() {
                            if let Ok(mut guard) = state.0.lock() {
                                if let Some(mut child) = guard.take() {
                                    let _ = child.kill();
                                }
                            }
                        }
                        if let Some(state) = app.try_state::<DirectSyncState>() {
                            if let Ok(mut watchers) = state.watchers.lock() {
                                for (_, handle) in watchers.drain() {
                                    directsync::stop_watching_folder(&handle);
                                }
                            }
                        }
                        app.exit(0)
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    // Left-click the tray icon itself (not the menu) also shows
                    // the window -- the common "click the tray icon to bring the
                    // app back" convention most tray apps follow.
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                })
                .build(app)?;

            // ---- Native application menu ----
            // Platform-appropriate: a File menu with Quit, an Edit menu with the
            // standard copy/paste/undo set (the web app has real text inputs --
            // document titles, comments, search -- so native Edit shortcuts and
            // right-click behavior should work like any other desktop app), and
            // a View menu with reload/zoom, all via Tauri's PredefinedMenuItem so
            // the actual OS-native behavior is used rather than reimplementing it.
            let file_menu = Submenu::with_items(
                app,
                "File",
                true,
                &[&PredefinedMenuItem::close_window(app, None)?, &PredefinedMenuItem::quit(app, None)?],
            )?;
            let edit_menu = Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?;
            // ERP mode (Batch 6): View, Go, Modules and Help menus. Go/Modules/Help talk to the
            // page through window events the workspace listens for (inaya:erp-open,
            // inaya:erp-shortcuts), so the menus follow the same permissions as the page itself:
            // a module the person cannot see simply doesn't open.
            let reload_item = MenuItem::with_id(app, "reload", "Reload", true, Some("F5"))?;
            let zoom_reset = MenuItem::with_id(app, "zoom_reset", "Actual size", true, Some("CmdOrCtrl+0"))?;
            let zoom_in = MenuItem::with_id(app, "zoom_in", "Zoom in", true, Some("CmdOrCtrl+="))?;
            let zoom_out = MenuItem::with_id(app, "zoom_out", "Zoom out", true, Some("CmdOrCtrl+-"))?;
            let fullscreen = MenuItem::with_id(app, "fullscreen", "Full screen", true, Some("F11"))?;
            let view_menu = Submenu::with_items(
                app,
                "View",
                true,
                &[&reload_item, &PredefinedMenuItem::separator(app)?, &zoom_reset, &zoom_in, &zoom_out, &PredefinedMenuItem::separator(app)?, &fullscreen],
            )?;
            let go_back = MenuItem::with_id(app, "go_back", "Back", true, None::<&str>)?;
            let go_forward = MenuItem::with_id(app, "go_forward", "Forward", true, None::<&str>)?;
            let go_menu = Submenu::with_items(app, "Go", true, &[&go_back, &go_forward])?;
            let module_items: Vec<MenuItem<tauri::Wry>> = ERP_MENU_MODULES
                .iter()
                .map(|(id, label)| MenuItem::with_id(app, format!("module:{id}"), *label, true, None::<&str>))
                .collect::<Result<_, _>>()?;
            let module_refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = module_items.iter().map(|m| m as &dyn tauri::menu::IsMenuItem<tauri::Wry>).collect();
            let modules_menu = Submenu::with_items(app, "Modules", true, &module_refs)?;
            let help_shortcuts = MenuItem::with_id(app, "help_shortcuts", "Keyboard shortcuts", true, Some("F1"))?;
            let help_updates = MenuItem::with_id(app, "help_updates", "Check for updates...", true, None::<&str>)?;
            let help_about = MenuItem::with_id(app, "help_about", "About Inaya Business OS", true, None::<&str>)?;
            let help_menu = Submenu::with_items(app, "Help", true, &[&help_shortcuts, &PredefinedMenuItem::separator(app)?, &help_updates, &help_about])?;
            let app_menu = Menu::with_items(app, &[&file_menu, &edit_menu, &view_menu, &go_menu, &modules_menu, &help_menu])?;
            app.set_menu(app_menu)?;
            app.manage(ZoomState(StdMutex::new(1.0)));
            app.on_menu_event(move |app, event| {
                let id = event.id().as_ref().to_string();
                let Some(window) = app.get_webview_window("main") else { return };
                match id.as_str() {
                    "reload" => { let _ = window.eval("window.location.reload()"); }
                    "zoom_reset" | "zoom_in" | "zoom_out" => {
                        let state = app.state::<ZoomState>();
                        let mut zoom = state.0.lock().unwrap();
                        *zoom = match id.as_str() {
                            "zoom_in" => (*zoom + 0.1).min(2.0),
                            "zoom_out" => (*zoom - 0.1).max(0.5),
                            _ => 1.0,
                        };
                        let _ = window.set_zoom(*zoom);
                    }
                    "fullscreen" => {
                        let on = window.is_fullscreen().unwrap_or(false);
                        let _ = window.set_fullscreen(!on);
                    }
                    "go_back" => { let _ = window.eval("window.history.back()"); }
                    "go_forward" => { let _ = window.eval("window.history.forward()"); }
                    "help_shortcuts" => { let _ = window.eval("window.dispatchEvent(new CustomEvent('inaya:erp-shortcuts'))"); }
                    "help_updates" => check_for_updates(app.clone(), true),
                    "help_about" => {
                        let version = app.package_info().version.to_string();
                        app.dialog()
                            .message(format!("Inaya Business OS\nVersion {version}\n\nBusiness Operations Platform by Inaya Network.\ninayanetwork.com"))
                            .title("About Inaya Business OS")
                            .show(|_| {});
                    }
                    other => {
                        if let Some(module) = other.strip_prefix("module:") {
                            if ERP_MENU_MODULES.iter().any(|(id, _)| *id == module) {
                                let _ = window.show();
                                let _ = window.set_focus();
                                let _ = window.eval(&format!("window.dispatchEvent(new CustomEvent('inaya:erp-open', {{ detail: {{ module: '{module}' }} }}))"));
                            }
                        }
                    }
                }
            });

            Ok(())
        })
        // ---- Minimize-to-tray ----
        // Closing the window (the X button) hides it instead of quitting the
        // process -- the app keeps running in the tray, same as most
        // background-capable desktop tools. Only the tray menu's "Quit" (or
        // Cmd/Ctrl+Q via the native File menu) actually exits.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod chat_alert_tests {
    use super::*;

    #[test]
    fn alert_text_is_generic_and_counts_correctly() {
        assert_eq!(chat_notification_text(1).1, "You have 1 unread secure message.");
        assert_eq!(chat_notification_text(7).1, "You have 7 unread secure messages.");
        assert_eq!(chat_notification_text(0).1, "You have no unread secure messages.");
        // The alert can only ever contain what this function builds from a number.
        let (title, body) = chat_notification_text(3);
        assert_eq!(title, "Inaya Secure Chat");
        assert!(!body.contains('@') && !body.contains(':'));
    }

    #[test]
    fn tray_tooltip_reflects_the_unread_total() {
        assert_eq!(chat_tray_tooltip(0), "Inaya Business OS");
        assert_eq!(chat_tray_tooltip(4), "Inaya Business OS (4 unread secure messages)");
    }
}

#[cfg(test)]
mod passkey_secure_storage_tests {
    use super::*;

    // Real round trip against this machine's actual OS credential store
    // (Windows Credential Manager here) -- not a mock. Uses a distinct
    // test account name so it never collides with a real stored passkey.
    // Run manually with: cargo test passkey_secure_storage_tests -- --ignored --nocapture
    #[test]
    #[ignore]
    fn store_retrieve_clear_round_trip_against_real_os_credential_store() {
        const TEST_ACCOUNT: &str = "master-node-passkey-selftest";
        let entry = Entry::new(KEYRING_SERVICE, TEST_ACCOUNT).unwrap();
        entry.set_password("test-passkey-value-12345").unwrap();
        let retrieved = entry.get_password().unwrap();
        assert_eq!(retrieved, "test-passkey-value-12345");
        entry.delete_credential().unwrap();
        match entry.get_password() {
            Err(keyring::Error::NoEntry) => {}
            other => panic!("expected NoEntry after delete, got {:?}", other),
        }
        println!("Real OS credential store round trip (store -> retrieve -> clear -> confirmed gone): PASSED");
    }
}

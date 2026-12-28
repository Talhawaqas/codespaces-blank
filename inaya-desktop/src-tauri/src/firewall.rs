// Inaya Firewall: OS-level blocking of a CONFIRMED malicious IPv4 address (Security Layer SOW §11/§24).
//
// Fixed and tested on a real Linux machine, 29 Dec 2026. The first version:
//  - ran `iptables` as the signed-in user, which always fails on Linux (it needs root);
//  - added the same rule again on every block (no check first);
//  - gave the Linux rule no name, so our rules could not be found or told apart from the user's own;
//  - accepted values such as "999.1.1.1".
// Now: the address is parsed properly and must be a public one (blocking 127.0.0.1, a home router or a
// LAN address would break the user's own connection); the rule carries the comment "Inaya-Block-<label>";
// a rule that is already there is not added twice; and when the app is not running as root, Linux asks
// for the password through the system's own prompt (pkexec) instead of failing.
//
// This file has no Tauri dependency so it can be tested on its own:
//   rustc --edition 2021 --test src/firewall.rs -o /tmp/fw && /tmp/fw              (rule building)
//   sudo /tmp/fw --ignored                                                           (real iptables)
//   fw.exe --ignored, as Administrator on Windows                                    (real Windows Firewall;
//   run by .github/workflows/test-firewall-windows.yml on GitHub's Windows machine)

use std::net::Ipv4Addr;
use std::process::Command;

pub const RULE_PREFIX: &str = "Inaya-Block-";

/// A public IPv4 address we are willing to block, or why not.
pub fn parse_blockable_ip(ip: &str) -> Result<Ipv4Addr, String> {
    let addr: Ipv4Addr = ip.trim().parse().map_err(|_| "Refusing to block: not a valid IPv4 address.".to_string())?;
    if addr.is_loopback() || addr.is_private() || addr.is_link_local() || addr.is_unspecified()
        || addr.is_broadcast() || addr.is_multicast() || addr.octets()[0] == 0
    {
        return Err("Refusing to block: this is a local or reserved address, and blocking it could break your own connection.".into());
    }
    Ok(addr)
}

pub fn valid_label(label: &str) -> bool {
    !label.is_empty() && label.len() <= 64 && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn rule_name(label: &str) -> String {
    format!("{}{}", RULE_PREFIX, label)
}

/// The iptables rule, without the action flag (-C check, -A add, -D delete go in front).
pub fn linux_rule_spec(ip: Ipv4Addr, label: &str) -> Vec<String> {
    vec![
        "OUTPUT".into(), "-d".into(), ip.to_string(), "-m".into(), "comment".into(),
        "--comment".into(), rule_name(label), "-j".into(), "DROP".into(),
    ]
}

#[cfg(target_os = "linux")]
fn running_as_root() -> bool {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| s.lines().find(|l| l.starts_with("Uid:")).map(|l| l.split_whitespace().nth(2) == Some("0")))
        .unwrap_or(false)
}

/// iptables, through pkexec when the app is not root. pkexec shows the system's own password prompt.
#[cfg(target_os = "linux")]
fn iptables(action: &str, spec: &[String]) -> std::io::Result<std::process::Output> {
    let mut args: Vec<String> = vec![action.into()];
    args.extend_from_slice(spec);
    if running_as_root() {
        Command::new("iptables").args(&args).output()
    } else {
        Command::new("pkexec").arg("iptables").args(&args).output()
    }
}

#[cfg(target_os = "linux")]
fn linux_rule_exists(spec: &[String]) -> bool {
    // A check needs root too; as a normal user it fails and we go on to add (iptables -A is then
    // asked for once through pkexec), which is the safe side.
    running_as_root() && Command::new("iptables").arg("-C").args(spec).output().map(|o| o.status.success()).unwrap_or(false)
}

/// netsh arguments for the block rule. Every part is fixed text or already validated (IPv4 address, label).
pub fn windows_add_args(addr: Ipv4Addr, name: &str) -> Vec<String> {
    vec!["advfirewall".into(), "firewall".into(), "add".into(), "rule".into(), format!("name={}", name),
         "dir=out".into(), "action=block".into(), format!("remoteip={}", addr)]
}

pub fn windows_delete_args(name: &str) -> Vec<String> {
    vec!["advfirewall".into(), "firewall".into(), "delete".into(), "rule".into(), format!("name={}", name)]
}

/// Windows' "the user chose No on the permission prompt" code (ERROR_CANCELLED).
pub const WINDOWS_CANCELLED: i32 = 1223;

/// The PowerShell line that runs netsh with Administrator rights. Windows shows its own permission prompt
/// (User Account Control) unless the user is already allowed; choosing No ends with code 1223.
pub fn windows_elevate_script(args: &[String]) -> String {
    let list = args.iter().map(|a| format!("'{}'", a.replace('\'', "''"))).collect::<Vec<_>>().join(",");
    format!(
        "try {{ $p = Start-Process -FilePath 'netsh.exe' -ArgumentList @({}) -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode }} catch {{ exit {} }}",
        list, WINDOWS_CANCELLED
    )
}

#[cfg(target_os = "windows")]
fn hidden(cmd: &mut Command) -> &mut Command {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000) // CREATE_NO_WINDOW: no black console window flashing up
}

/// True when this app already runs with Administrator rights (`net session` only works for an administrator).
#[cfg(target_os = "windows")]
fn windows_is_admin() -> bool {
    hidden(&mut Command::new("net")).arg("session").output().map(|o| o.status.success()).unwrap_or(false)
}

/// Runs netsh: directly when the app already has Administrator rights, otherwise through Windows' permission
/// prompt. Err(code) is netsh's exit code, or 1223 when the user chose No.
#[cfg(target_os = "windows")]
pub fn windows_netsh(args: &[String], force_prompt: bool) -> Result<(), i32> {
    let output = if !force_prompt && windows_is_admin() {
        hidden(&mut Command::new("netsh")).args(args).output()
    } else {
        hidden(&mut Command::new("powershell.exe"))
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &windows_elevate_script(args)])
            .output()
    };
    match output {
        Ok(o) if o.status.success() => Ok(()),
        Ok(o) => Err(o.status.code().unwrap_or(-1)),
        Err(_) => Err(-1),
    }
}

/// The message shown when Windows did not make the change.
pub fn windows_error(code: i32, what: &str) -> String {
    if code == WINDOWS_CANCELLED {
        format!("Nothing was {}: you chose No when Windows asked for permission.", what)
    } else {
        format!("Windows Firewall did not accept the change (code {}). Nothing was {}.", code, what)
    }
}

/// True when a Windows Firewall rule with this name exists. netsh's exit code does not depend on the Windows language.
#[cfg(target_os = "windows")]
fn windows_rule_exists(name: &str) -> bool {
    hidden(&mut Command::new("netsh"))
        .args(["advfirewall", "firewall", "show", "rule", &format!("name={}", name)])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn pkexec_message(code: Option<i32>, stderr: &[u8]) -> String {
    match code {
        Some(126) => "Blocking was cancelled: the administrator password was not given.".into(),
        Some(127) => "Blocking needs administrator rights, and this computer has no pkexec to ask for them. Run the app as root or install polkit.".into(),
        _ => {
            let e = String::from_utf8_lossy(stderr).trim().to_string();
            if e.is_empty() { "iptables refused the change.".into() } else { e }
        }
    }
}

pub fn block(ip: &str, label: &str) -> Result<String, String> {
    let addr = parse_blockable_ip(ip)?;
    if !valid_label(label) {
        return Err("Refusing to block: label must be 1-64 letters, numbers, dashes or underscores.".into());
    }
    let name = rule_name(label);

    #[cfg(target_os = "windows")]
    {
        // 30 Dec 2026: netsh adds a second rule with the same name if asked twice, so look first (like Linux).
        // Reading rules needs no permission; adding one does, so a normal user sees Windows' own permission prompt.
        if windows_rule_exists(&name) {
            return Ok(format!("{} was already blocked (rule \"{}\").", addr, name));
        }
        let args = windows_add_args(addr, &name);
        return windows_netsh(&args, false)
            .map(|_| format!("Blocked {} with Windows Firewall rule \"{}\".", addr, name))
            .map_err(|e| windows_error(e, "blocked"));
    }

    #[cfg(target_os = "linux")]
    {
        let spec = linux_rule_spec(addr, label);
        if linux_rule_exists(&spec) {
            return Ok(format!("{} was already blocked (rule \"{}\").", addr, name));
        }
        let output = iptables("-A", &spec).map_err(|e| e.to_string())?;
        return if output.status.success() {
            Ok(format!("Blocked {} with iptables rule \"{}\".", addr, name))
        } else {
            Err(pkexec_message(output.status.code(), &output.stderr))
        };
    }

    #[allow(unreachable_code)]
    {
        let _ = (addr, name);
        Err("Blocking at the system level isn't supported on this platform in this build.".into())
    }
}

pub fn unblock(ip: &str, label: &str) -> Result<String, String> {
    if !valid_label(label) {
        return Err("Refusing to unblock: label must be 1-64 letters, numbers, dashes or underscores.".into());
    }
    let name = rule_name(label);

    #[cfg(target_os = "windows")]
    {
        let _ = ip;
        if !windows_rule_exists(&name) {
            return Err(format!("There is no Windows Firewall rule \"{}\" to remove.", name));
        }
        return windows_netsh(&windows_delete_args(&name), false)
            .map(|_| format!("Removed Windows Firewall rule \"{}\".", name))
            .map_err(|e| windows_error(e, "changed"));
    }

    #[cfg(target_os = "linux")]
    {
        let addr: Ipv4Addr = ip.trim().parse().map_err(|_| "Refusing to unblock: not a valid IPv4 address.".to_string())?;
        let spec = linux_rule_spec(addr, label);
        let output = iptables("-D", &spec).map_err(|e| e.to_string())?;
        return if output.status.success() {
            Ok(format!("Unblocked {} (removed rule \"{}\").", addr, name))
        } else {
            Err(pkexec_message(output.status.code(), &output.stderr))
        };
    }

    #[allow(unreachable_code)]
    {
        let _ = (ip, name);
        Err("Blocking at the system level isn't supported on this platform in this build.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_ipv4_addresses_can_be_blocked() {
        assert!(parse_blockable_ip("203.0.113.7").is_ok());
        assert!(parse_blockable_ip(" 8.8.4.4 ").is_ok());
        for bad in ["999.1.1.1", "1..1.1", "1.2.3", "evil.example", "", "127.0.0.1", "10.0.0.1", "192.168.1.1",
                    "172.16.5.5", "169.254.1.1", "0.0.0.0", "255.255.255.255", "224.0.0.1", "1.2.3.4; rm -rf /"] {
            assert!(parse_blockable_ip(bad).is_err(), "{bad} must be refused");
        }
    }

    #[test]
    fn labels_and_rule_names() {
        assert!(valid_label("a1b2-c3_d4"));
        for bad in ["", "a b", "x;y", "-j ACCEPT", &"a".repeat(65)] {
            assert!(!valid_label(bad), "{bad:?} must be refused");
        }
        let spec = linux_rule_spec("203.0.113.7".parse().unwrap(), "abc123");
        assert_eq!(spec.join(" "), "OUTPUT -d 203.0.113.7 -m comment --comment Inaya-Block-abc123 -j DROP");
    }

    #[test]
    fn refusals_change_nothing() {
        assert!(block("127.0.0.1", "x").is_err());
        assert!(block("203.0.113.7", "bad label").is_err());
        assert!(unblock("203.0.113.7", "").is_err());
    }

    #[test]
    fn windows_prompt_script_and_messages() {
        let args = windows_add_args("203.0.113.7".parse().unwrap(), &rule_name("abc"));
        assert_eq!(args.join(" "), "advfirewall firewall add rule name=Inaya-Block-abc dir=out action=block remoteip=203.0.113.7");
        let script = windows_elevate_script(&args);
        assert!(script.contains("-Verb RunAs") && script.contains("'name=Inaya-Block-abc'") && script.contains("exit 1223"));
        assert!(windows_elevate_script(&["a'b".to_string()]).contains("'a''b'"), "quotes are escaped");
        assert_eq!(windows_error(1223, "blocked"), "Nothing was blocked: you chose No when Windows asked for permission.");
        assert_eq!(windows_error(1, "changed"), "Windows Firewall did not accept the change (code 1). Nothing was changed.");
    }

    /// Real iptables, as root: block, block again (no duplicate), traffic is dropped, unblock.
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore]
    fn real_iptables_block_and_unblock() {
        let ip = "203.0.113.77"; // TEST-NET-3: never a real host
        let label = "selftest";
        let count = || {
            let out = Command::new("iptables").args(["-S", "OUTPUT"]).output().unwrap();
            String::from_utf8_lossy(&out.stdout).matches("Inaya-Block-selftest").count()
        };
        let _ = unblock(ip, label);
        assert_eq!(count(), 0);
        println!("{}", block(ip, label).unwrap());
        assert_eq!(count(), 1);
        println!("{}", block(ip, label).unwrap());
        assert_eq!(count(), 1, "a second block must not add a second rule");
        let started = std::time::Instant::now();
        let r = std::net::TcpStream::connect_timeout(&format!("{ip}:443").parse().unwrap(), std::time::Duration::from_secs(3));
        println!("connect while blocked: {:?} after {:?}", r.as_ref().err().map(|e| e.kind()), started.elapsed());
        assert!(r.is_err());
        let rule = Command::new("iptables").args(["-S", "OUTPUT"]).output().unwrap();
        println!("{}", String::from_utf8_lossy(&rule.stdout).lines().filter(|l| l.contains("Inaya")).collect::<Vec<_>>().join("\n"));
        println!("{}", unblock(ip, label).unwrap());
        assert_eq!(count(), 0);
        assert!(unblock(ip, label).is_err(), "removing a rule that is gone reports it");
    }

    /// Real Windows Firewall, as Administrator (GitHub's Windows machine): a real, reachable address is
    /// reachable before, unreachable while blocked, blocking twice makes one rule, and it is reachable again after.
    #[cfg(target_os = "windows")]
    #[test]
    #[ignore]
    fn real_windows_firewall_block_and_unblock() {
        let ip = "1.1.1.1"; // a public address that answers on 443, so "unreachable" really means blocked
        let label = "selftest";
        let name = rule_name(label);
        let count = || {
            let out = Command::new("netsh").args(["advfirewall", "firewall", "show", "rule", &format!("name={}", name)]).output().unwrap();
            if !out.status.success() { return 0; }
            String::from_utf8_lossy(&out.stdout).lines().filter(|l| l.contains(&name)).count()
        };
        let reach = || std::net::TcpStream::connect_timeout(&format!("{ip}:443").parse().unwrap(), std::time::Duration::from_secs(5)).is_ok();
        let _ = unblock(ip, label);
        assert_eq!(count(), 0);
        assert!(reach(), "the address must be reachable before blocking, or this test proves nothing");
        println!("{}", block(ip, label).unwrap());
        assert_eq!(count(), 1);
        println!("{}", block(ip, label).unwrap());
        assert_eq!(count(), 1, "a second block must not add a second rule");
        let started = std::time::Instant::now();
        let blocked = !reach();
        println!("reachable while blocked: {} (after {:?})", !blocked, started.elapsed());
        assert!(blocked, "the address must be unreachable while the rule is in place");
        println!("{}", unblock(ip, label).unwrap());
        assert_eq!(count(), 0);
        assert!(reach(), "the address must be reachable again after unblocking");
        assert!(unblock(ip, label).is_err(), "removing a rule that is gone reports it");

        // The permission-prompt path (what a normal user gets), forced: on GitHub's machine Windows allows it
        // without showing the prompt, so this checks the PowerShell route and its exit codes, not the dialog.
        windows_netsh(&windows_add_args(ip.parse().unwrap(), &name), true).expect("block through the prompt path");
        assert_eq!(count(), 1);
        assert!(!reach(), "blocked through the prompt path");
        windows_netsh(&windows_delete_args(&name), true).expect("unblock through the prompt path");
        assert_eq!(count(), 0);
        assert!(reach(), "reachable again");
        assert_ne!(windows_netsh(&windows_delete_args(&name), true), Ok(()), "a failed netsh reports its code");
    }
}

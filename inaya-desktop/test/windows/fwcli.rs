// Calls the app's own firewall code (src-tauri/src/firewall.rs) from the command line, for the permission-box check.
#[path = "../../src-tauri/src/firewall.rs"]
#[allow(dead_code)]
mod firewall;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let r = if a[1] == "block" { firewall::block(&a[2], &a[3]) } else { firewall::unblock(&a[2], &a[3]) };
    std::fs::write(&a[4], match r { Ok(m) => format!("OK: {m}"), Err(m) => format!("ERROR: {m}") }).unwrap();
}

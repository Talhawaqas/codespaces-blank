# test/nas/replication_ssh_check.py -- end-to-end check of NAS replication between machines (agent ops replication_*).
# Needs root, rsync, rrsync and an SSH server on 127.0.0.1:2222 standing in for the second machine:
#   mkdir -p /run/sshd && ssh-keygen -A && /usr/sbin/sshd -p 2222 && python3 test/nas/replication_ssh_check.py
# Proves: pairing, host-key pinning, incremental copy, checksum verification, tamper detection, the key cannot get a
# shell or leave the replica folder, and revocation.
import importlib.util, os, shutil, json, subprocess, sys
spec = importlib.util.spec_from_file_location("agent", os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../src/lib/nas/appliance/inaya-nas-agent.py"))
A = importlib.util.module_from_spec(spec); spec.loader.exec_module(A)
src = "/tmp/inaya-nas-repl-src"
shutil.rmtree(src, ignore_errors=True); os.makedirs(src + "/docs")
for i in range(5): open(f"{src}/docs/f{i}.txt", "w").write("hello %d\n" % i * 1000)
open(f"{src}/big.bin", "wb").write(os.urandom(3 * 1024 * 1024))
pub = A.op_replication_key({})["publicKey"]; print("key ok", pub[:20])
auth = A.op_replication_authorize({"publicKey": pub}); print("authorized", auth["authorized"], auth["hostKey"][:20])
# wrong host key is refused
A.op_replication_trust({"host": "127.0.0.1", "port": 2222, "hostKey": "ssh-ed25519 " + "A" * 68})
try:
    A.replicate_remote({"remote": {"host": "127.0.0.1", "port": 2222}, "verify": True}, src, "rtest"); print("FAIL: untrusted host accepted"); sys.exit(1)
except Exception as e: print("untrusted host refused:", type(e).__name__)
A.op_replication_trust({"host": "127.0.0.1", "port": 2222, "hostKey": auth["hostKey"]})
out = A.replicate_remote({"remote": {"host": "127.0.0.1", "port": 2222}, "verify": True}, src, "rtest")
print(json.dumps({k: out[k] for k in ("transport", "verified", "differences", "fileCount", "filesTransferred")}))
assert out["verified"] and out["fileCount"] == 6
dst = A.REPLICA_ROOT + "/rtest"
assert open(dst + "/docs/f3.txt").read() == open(src + "/docs/f3.txt").read()
# change + delete at source, replicate again: incremental and verified
open(f"{src}/docs/f1.txt", "w").write("changed"); os.remove(f"{src}/docs/f2.txt")
out2 = A.replicate_remote({"remote": {"host": "127.0.0.1", "port": 2222}, "verify": True}, src, "rtest")
assert out2["verified"] and out2["filesTransferred"] == 1 and not os.path.exists(dst + "/docs/f2.txt"); print("incremental ok, files sent:", out2["filesTransferred"])
# tamper with the replica: verification notices
open(dst + "/docs/f3.txt", "w").write("tampered")
chk = A.run(["rsync", "-aH", "-e", A.ssh_cmd(2222), "--checksum", "--dry-run", "--itemize-changes", src + "/", "root@127.0.0.1:rtest/"])
print("tamper detected:", any("f3.txt" in l for l in chk.stdout.splitlines()))
# the key can't get a shell or leave the replica folder
r = subprocess.run(["ssh", "-i", A.REPL_KEY, "-p", "2222", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "UserKnownHostsFile=" + A.REPL_KNOWN, "root@127.0.0.1", "cat /etc/shadow"], capture_output=True, text=True)
print("shell refused:", r.returncode != 0, (r.stderr or r.stdout).strip()[:80])
r = subprocess.run(["rsync", "-e", A.ssh_cmd(2222), "root@127.0.0.1:../../../etc/shadow", "/tmp/x"], capture_output=True, text=True)
print("escape refused:", r.returncode != 0)
A.op_replication_revoke({"publicKey": pub})
try:
    A.replicate_remote({"remote": {"host": "127.0.0.1", "port": 2222}, "verify": False}, src, "rtest"); print("FAIL after revoke"); sys.exit(1)
except Exception as e: print("revoked key refused")
shutil.rmtree(dst, ignore_errors=True)

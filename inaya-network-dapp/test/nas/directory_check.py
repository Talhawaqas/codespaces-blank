# test/nas/directory_check.py -- end-to-end check of NAS directory sign-in (agent ops directory_*).
# Needs root, samba + winbind (member side) and a test Samba AD DC on 127.0.0.1 (realm INAYATEST.LAN, user alice in group
# finance). Usage: DC_PASS_FILE=<file with the Administrator password> [LDAP_URI=ldap://127.0.0.1:3389] python3 test/nas/directory_check.py
# LDAP part: OpenLDAP with suffix dc=nodomain, bind cn=reader (Reader-test-1), posixAccount bob in posixGroup ops.
# Proves: join, machine trust, a domain user and their groups resolve, DOMAIN\user is accepted as a share principal, leave.
import importlib.util, os, sys, json
spec = importlib.util.spec_from_file_location("agent", os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../src/lib/nas/appliance/inaya-nas-agent.py"))
A = importlib.util.module_from_spec(spec); spec.loader.exec_module(A)
pw = open(os.environ["DC_PASS_FILE"]).read().strip()
# The test DC runs on this same machine and owns /run/samba, so the member's winbind gets its own socket and pid
# folders here (a real NAS never hosts the DC). Only service start/stop is redirected; join, lookups and leave are real.
MEMBER = "/run/samba-member"
os.makedirs(MEMBER + "/winbindd", exist_ok=True)
os.environ["WINBINDD_SOCKET_DIR"] = MEMBER + "/winbindd"
A.ensure_samba_layout()
open(A.SMB_GLOBAL_INCLUDE, "w").write(A.GLOBAL_DEFAULT + "   pid directory = %s\n   winbindd socket directory = %s/winbindd\n" % (MEMBER, MEMBER))
def stop_member():
    try: os.kill(int(open(MEMBER + "/winbindd.pid").read()), 15)
    except Exception: pass
A.start_service = lambda name, argv: (stop_member(), A.run(["/usr/sbin/winbindd", "-D"], check=False), __import__("time").sleep(2))
A.samba_reload = lambda: None  # no member file server runs in this check
real_run = A.run
def run(argv, **kw):
    if argv[:2] == ["pkill", "-x"] and argv[2] == "winbindd" or argv[:3] == ["service", "winbind", "stop"]:
        stop_member(); return real_run(["true"])
    return real_run(argv, **kw)
A.run = run
try:
    A.op_directory_join({"kind": "ad", "realm": "INAYATEST.LAN", "workgroup": "INAYATEST", "dc": "127.0.0.1", "adminUser": "Administrator", "password": "wrong-pass-1", "netbiosName": "INAYANAS"})
    print("FAIL: bad password joined"); sys.exit(1)
except A.AgentError as e: print("bad password refused:", e.code)
j = A.op_directory_join({"kind": "ad", "realm": "INAYATEST.LAN", "workgroup": "INAYATEST", "dc": "127.0.0.1", "adminUser": "Administrator", "password": pw, "netbiosName": "INAYANAS"})
print(json.dumps({k: j.get(k) for k in ("joined", "joinOk", "trustOk")}))
assert j["joined"] and j["joinOk"], j
import time; time.sleep(3)
s = A.op_directory_status({"user": "INAYATEST\\alice"})
print("alice:", s["user"])
assert s["user"]["found"] and any("finance" in g.lower() for g in s["user"]["groups"]), s
assert A.v_principal("INAYATEST\\alice") and A.v_principal("@INAYATEST\\finance")
l = A.op_directory_leave({"adminUser": "Administrator", "password": pw})
print("left:", l); assert l["domainAccountRemoved"]
assert not A.op_directory_status({})["joined"]
open(A.SMB_GLOBAL_INCLUDE, "w").write(A.GLOBAL_DEFAULT)
print("AD OK")

# LDAP (OpenLDAP on 127.0.0.1:3389, suffix dc=nodomain, read-only bind cn=reader, user bob in posix group ops).
if os.environ.get("LDAP_URI"):
    L = {"kind": "ldap", "uri": os.environ["LDAP_URI"], "baseDn": "dc=nodomain", "bindDn": "cn=reader,dc=nodomain"}
    try:
        A.op_directory_join(dict(L, bindPassword="wrong-pass-1")); print("FAIL: bad bind accepted"); sys.exit(1)
    except A.AgentError as e: print("bad bind refused:", e.code)
    j = A.op_directory_join(dict(L, bindPassword="Reader-test-1", testUser="bob"))
    print("ldap join:", j["joined"], j.get("testUser"))
    assert j["testUser"]["found"] and "ops" in j["testUser"]["groups"], j
    assert oct(os.stat(A.SSSD_CONF).st_mode & 0o777) == "0o600"
    assert not os.path.exists(A.STATE_DIR + "/directory/.bind")
    print("status:", A.op_directory_status({"user": "bob"})["user"])
    A.op_directory_leave({}); assert not os.path.exists(A.SSSD_CONF) and not A.op_directory_status({})["joined"]
    print("LDAP OK")

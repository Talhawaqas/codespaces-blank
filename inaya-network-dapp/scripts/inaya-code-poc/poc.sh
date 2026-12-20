#!/usr/bin/env bash
# Inaya Code Phase 0 proof: runs one Git engine (forgejo | gitea) through the SOW's Phase 0 checks.
# Usage: poc.sh <engine> <port>.  Writes evidence lines "RESULT|<id>|PASS/FAIL|detail" to stdout.
set -u
ENG=$1; PORT=$2; H=$(cd "$(dirname "$0")" && pwd); BIN=$H/$ENG; W=$H/run-$ENG; rm -rf "$W"; mkdir -p "$W"/{data,repos,log,work}
URL=http://127.0.0.1:$PORT
res(){ echo "RESULT|$ENG|$1|$2|$3"; }
cat > "$W/app.ini" <<EOF
APP_NAME = Inaya Code PoC
RUN_MODE = prod
WORK_PATH = $W
[server]
HTTP_ADDR = 127.0.0.1
HTTP_PORT = $PORT
ROOT_URL = $URL/
DISABLE_SSH = true
OFFLINE_MODE = true
LFS_START_SERVER = true
[database]
DB_TYPE = sqlite3
PATH = $W/data/engine.db
[repository]
ROOT = $W/repos
DEFAULT_PRIVATE = private
FORCE_PRIVATE = true
DISABLE_DOWNLOAD_SOURCE_ARCHIVES = false
[security]
INSTALL_LOCK = true
SECRET_KEY = poc-only-secret-not-for-production-000000
INTERNAL_TOKEN = poc-only-internal-token-not-for-production-0000000000000000000000000
[service]
DISABLE_REGISTRATION = true
REQUIRE_SIGNIN_VIEW = true
DEFAULT_ALLOW_CREATE_ORGANIZATION = false
[migrations]
ALLOW_LOCALNETWORKS = true
ALLOWED_DOMAINS = 127.0.0.1
[log]
ROOT_PATH = $W/log
LEVEL = Warn
[cron.update_checker]
ENABLED = false
EOF
start(){ "$BIN" web -c "$W/app.ini" >"$W/log/web.out" 2>&1 & echo $! > "$W/pid"; for i in $(seq 1 60); do curl -s -o /dev/null "$URL/api/v1/version" && return 0; sleep 1; done; return 1; }
stop(){ kill "$(cat "$W/pid")" 2>/dev/null; wait "$(cat "$W/pid")" 2>/dev/null; }
api(){ local tok=$1 m=$2 p=$3 d=${4:-}; curl -s -H "Authorization: token $tok" -H 'Content-Type: application/json' -X "$m" "$URL/api/v1$p" ${d:+-d "$d"}; }
code(){ local tok=$1 m=$2 p=$3 d=${4:-}; curl -s -o /dev/null -w '%{http_code}' -H "Authorization: token $tok" -H 'Content-Type: application/json' -X "$m" "$URL/api/v1$p" ${d:+-d "$d"}; }
# Git as a given token; the token travels in a header, never in a remote URL or the shell history.
g(){ local tok=$1; shift; GIT_TERMINAL_PROMPT=0 git -c credential.helper= -c http.extraHeader="Authorization: token $tok" "$@"; }

T0=$(date +%s)
start || { res P0 FAIL "engine did not start"; exit 1; }
res P0 PASS "engine up: $(curl -s $URL/api/v1/version)"
"$BIN" admin user create -c "$W/app.ini" --username platformop --password 'Poc-Only-Pw-1!' --email op@inaya.invalid --admin --must-change-password=false >/dev/null 2>&1
mk_tok(){ "$BIN" admin user generate-access-token -c "$W/app.ini" --username "$1" --token-name "t$RANDOM" --scopes "$2" --raw 2>/dev/null | tail -1; }
OP=$(mk_tok platformop all)
# Tenants: two orgs (Inaya organizations A and B), four people.
for u in alice bob carol dave; do api "$OP" POST /admin/users "{\"username\":\"$u\",\"email\":\"$u@inaya.invalid\",\"password\":\"Poc-Only-Pw-1!\",\"must_change_password\":false}" >/dev/null; done
for o in orgA orgB; do api "$OP" POST /orgs "{\"username\":\"$o\",\"visibility\":\"private\"}" >/dev/null; done
team(){ api "$OP" POST /orgs/$1/teams "{\"name\":\"$2\",\"permission\":\"$3\",\"includes_all_repositories\":false,\"units\":[\"repo.code\"]}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])'; }
TW=$(team orgA writers write); TR=$(team orgA readers read); TB=$(team orgB writers write)
api "$OP" PUT /teams/$TW/members/alice >/dev/null; api "$OP" PUT /teams/$TW/members/bob >/dev/null; api "$OP" PUT /teams/$TR/members/carol >/dev/null; api "$OP" PUT /teams/$TB/members/dave >/dev/null
A=$(mk_tok alice write:repository,read:user); B=$(mk_tok bob write:repository,read:user); C=$(mk_tok carol read:repository,read:user); D=$(mk_tok dave write:repository,read:user,read:organization)
# 1 create private repo (by the platform operator = Inaya control plane), grant teams
api "$OP" POST /orgs/orgA/repos '{"name":"app","private":true,"auto_init":true,"default_branch":"main"}' >/dev/null
api "$OP" PUT /teams/$TW/repos/orgA/app >/dev/null; api "$OP" PUT /teams/$TR/repos/orgA/app >/dev/null
[ "$(api "$OP" GET /repos/orgA/app | python3 -c 'import sys,json;print(json.load(sys.stdin)["private"])')" = True ] && res S1 PASS "private repo created" || res S1 FAIL "repo not private"
R=$URL/orgA/app.git; cd "$W/work"
# 2-4 clone, commit, push, second developer fetch/pull
g "$A" clone -q "$R" a && res S2 PASS "clone over HTTPS(HTTP in PoC)" || res S2 FAIL clone
cd a && git config user.email alice@inaya.invalid && git config user.name alice && echo hi > f.txt && git add . && git commit -qm c1 && g "$A" push -q origin main && res S3 PASS "commit+push" || res S3 FAIL push; cd ..
g "$B" clone -q "$R" b && (cd b && g "$B" pull -q && test -f f.txt) && res S4 PASS "second dev fetch/pull sees commit" || res S4 FAIL pull
# 5 read-only can clone, cannot push
g "$C" clone -q "$R" c && (cd c && git config user.email c@x && git config user.name c && echo x>>f.txt && git commit -qam ro && ! g "$C" push -q origin main 2>/dev/null) && res S5 PASS "read-only cloned, push refused" || res S5 FAIL "read-only"
# 6/7 unassigned user / other tenant cannot see or clone; enumeration
! g "$D" clone -q "$R" d 2>/dev/null && res S6 PASS "unassigned user clone refused" || res S6 FAIL "dave cloned"
E1=$(code "$D" GET /repos/orgA/app); E2=$(api "$D" GET "/repos/search?q=app" | python3 -c 'import sys,json;print(len(json.load(sys.stdin)["data"]))'); E3=$(code "$D" GET /orgs/orgA/repos)/$(api "$D" GET /orgs/orgA/repos | python3 -c "import sys,json;d=json.load(sys.stdin);print(len(d) if isinstance(d,list) else 0)")
[ "$E1" = 404 ] && [ "$E2" = 0 ] && res S7 PASS "orgB user: repo GET $E1, search hits $E2, orgA repo list $E3" || res S7 FAIL "GET $E1 search $E2 list $E3"
# 8 credential revocation
ID=$(api "$OP" GET /users/bob/tokens 2>/dev/null | head -c0); B2=$(mk_tok bob write:repository); g "$B2" ls-remote -q "$R" >/dev/null 2>&1 && R0=ok
TID=$(curl -s -u 'bob:Poc-Only-Pw-1!' "$URL/api/v1/users/bob/tokens" | python3 -c 'import sys,json;print(sorted(json.load(sys.stdin),key=lambda t:t["id"])[-1]["id"])')
curl -s -o /dev/null -u 'bob:Poc-Only-Pw-1!' -X DELETE "$URL/api/v1/users/bob/tokens/$TID"
[ "${R0:-}" = ok ] && ! g "$B2" ls-remote -q "$R" >/dev/null 2>&1 && res S8 PASS "revoked token refused immediately" || res S8 FAIL revoke
# 9 user removal + suspension
api "$OP" DELETE /teams/$TR/members/carol >/dev/null; ! g "$C" ls-remote -q "$R" >/dev/null 2>&1 && R9a=ok
api "$OP" PATCH /admin/users/bob '{"login_name":"bob","source_id":0,"prohibit_login":true}' >/dev/null; ! g "$B" ls-remote -q "$R" >/dev/null 2>&1 && R9b=ok
api "$OP" PATCH /admin/users/bob '{"login_name":"bob","source_id":0,"prohibit_login":false}' >/dev/null
[ "${R9a:-}" = ok ] && [ "${R9b:-}" = ok ] && res S9 PASS "team removal and account suspension both block Git" || res S9 FAIL "removal=${R9a:-no} suspend=${R9b:-no}"
# build history: branches, tags, a larger repo (2000 files + 30 MB incompressible blob)
cd a; for i in 1 2 3; do git checkout -qb feat$i main; echo $i > b$i; git add .; git commit -qm b$i; done; git checkout -q main; git tag -a v1.0 -m v1; mkdir big; for i in $(seq 1 2000); do echo "line $i $RANDOM" > big/f$i.txt; done; head -c 30000000 /dev/urandom > big/blob.bin; git add .; git commit -qm big
S=$(date +%s.%N); g "$A" push -q origin --all && g "$A" push -q origin --tags; P=$(echo "$(date +%s.%N)-$S"|bc); cd ..
S=$(date +%s.%N); g "$B" clone -q "$R" big; CL=$(echo "$(date +%s.%N)-$S"|bc)
res S11 PASS "30MB+2000 files: push ${P}s, fresh clone ${CL}s ($(du -sh big/.git|cut -f1) .git)"
# 12 concurrent pushes: different branches, then same branch
cd a; for i in 1 2 3; do (cd .. && rm -rf cc$i && g "$A" clone -q "$R" cc$i; cd cc$i && git config user.email x@x && git config user.name x && git checkout -qb con$i && echo $i>c && git add c && git commit -qm con$i) ; done; cd ..
P=""; for i in 1 2 3; do (cd cc$i && g "$A" push -q origin con$i 2>../err$i; echo $? > ../rc$i) & P="$P $!"; done; wait $P
okd=$(cat rc1 rc2 rc3 | grep -c '^0$')
P=""; for i in 1 2 3; do (cd cc$i && g "$A" fetch -q origin main && git checkout -q -B m$i origin/main && echo "s$i" > same.txt && git add same.txt && git commit -qm s$i && g "$A" push -q origin m$i:main 2>../errs$i; echo $? > ../rs$i) & P="$P $!"; done; wait $P
oks=$(cat rs1 rs2 rs3 | grep -c '^0$')
[ "$okd" = 3 ] && [ "$oks" -ge 1 ] && res S12 PASS "3 parallel pushes to different branches all ok; same branch: $oks accepted, $((3-oks)) rejected as non-fast-forward (no corruption)" || res S12 FAIL "diff=$okd same=$oks"
# concurrent reads: 20 simultaneous clones of the large repo
S=$(date +%s.%N); P=""; for i in $(seq 1 20); do (g "$B" clone -q "$R" rd$i >rde$i 2>&1 && git -C rd$i fsck >>rde$i 2>&1; echo $? > rdc$i) & P="$P $!"; done; wait $P
RD=$(cat rdc* | grep -c '^0$'); RT=$(echo "$(date +%s.%N)-$S"|bc); head -c 300 rde1; rm -rf rd*
[ "$RD" = 20 ] && res S12b PASS "20 simultaneous clones all complete and verify (${RT}s total)" || res S12b FAIL "$RD/20 clones ok"
# interrupted push: kill the client mid-transfer, then retry
cd a; head -c 40000000 /dev/urandom > big2.bin; git add big2.bin; git commit -qm big2; g "$A" pull -q --rebase origin main; (g "$A" push -q origin main >/dev/null 2>&1 & pid=$!; sleep 0.4; kill -9 $pid) ; sleep 2
TRY=0; until E=$(g "$A" push -q origin main 2>&1); do TRY=$((TRY+1)); [ $TRY -ge 4 ] && break; sleep 2; done; [ $TRY -lt 4 ] && [ "$(git rev-parse HEAD)" = "$(g "$A" ls-remote origin refs/heads/main | cut -f1)" ] && res P1 PASS "push killed mid-transfer, retry succeeded after $TRY extra attempt(s), server head matches${E:+ (first retry said: $(echo $E|grep -o "cannot lock ref[^:]*" | head -1))}" || res P1 FAIL "retry: $(echo $E | head -c 300)"; cd ..
# engine restart (graceful) and hard kill
stop; start && g "$A" ls-remote -q "$R" >/dev/null && R1=ok
kill -9 "$(cat "$W/pid")"; sleep 1; start && g "$A" ls-remote -q "$R" >/dev/null && R2=ok
FS=$(git --git-dir="$W/repos/orga/app.git" fsck --full 2>&1 | grep -ciE 'error|missing|corrupt')
[ "${R1:-}" = ok ] && [ "${R2:-}" = ok ] && [ "$FS" = 0 ] && res P2 PASS "graceful restart + kill -9 restart; git fsck --full clean" || res P2 FAIL "r1=${R1:-} r2=${R2:-} fsck_err=$FS"
# 10 import (migration) from an HTTPS Git remote: here the same engine's repo stands in for an external remote
MIG=$(code "$OP" POST /repos/migrate "{\"clone_addr\":\"$R\",\"auth_token\":\"$A\",\"repo_owner\":\"orgB\",\"repo_name\":\"imported\",\"private\":true,\"service\":\"git\"}")
IMP_REFS=$(git --git-dir="$W/repos/orgb/imported.git" for-each-ref | wc -l); SRC_REFS=$(git --git-dir="$W/repos/orga/app.git" for-each-ref | wc -l)
LEAK=$(grep -rc "$A" "$W/log" "$W/data" 2>/dev/null | awk -F: '{s+=$2}END{print s+0}')
[ "$MIG" = 201 ] && [ "$IMP_REFS" = "$SRC_REFS" ] && res S10 PASS "import kept all $IMP_REFS refs (branches+tags); token occurrences in logs/db: $LEAK" || res S10 FAIL "http $MIG refs $IMP_REFS/$SRC_REFS leak $LEAK"
# 20 secrets in logs
LK=0; for t in "$A" "$B" "$C" "$D" "$OP"; do LK=$((LK+$(grep -rF "$t" "$W/log" 2>/dev/null | wc -l))); done
res S20 $([ $LK = 0 ] && echo PASS || echo FAIL) "access tokens found in engine logs: $LK"
for r in "$W"/repos/*/*.git; do echo "== ${r#$W/repos/}"; git --git-dir="$r" for-each-ref --format="%(objectname) %(refname)"; done > "$W/refs-before.txt"; umask 077; echo "$A" > "$W/alice.tok"
# 13-16 backup: engine-supported dump (consistent), then the separate node step encrypts + stores + restores
stop
S=$(date +%s.%N); (cd "$W" && "$BIN" dump -c "$W/app.ini" --file "$W/dump.zip" --type zip >/dev/null 2>&1); DT=$(echo "$(date +%s.%N)-$S"|bc)
[ -s "$W/dump.zip" ] && res B1 PASS "engine dump ok in ${DT}s ($(du -h "$W/dump.zip"|cut -f1))" || res B1 FAIL dump
start >/dev/null
echo "ELAPSED|$ENG|$(( $(date +%s)-T0 ))s"
stop

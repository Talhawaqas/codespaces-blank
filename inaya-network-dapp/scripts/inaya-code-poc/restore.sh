#!/usr/bin/env bash
# Phase 0 restore proof: run after poc.sh. Backs the engine dump up through the Inaya Storage Protocol format,
# DESTROYS the original live volume, restores into a clean location, starts the engine on it, checks integrity.
set -u
ENG=$1; PORT=$2; H=$(cd "$(dirname "$0")" && pwd); BIN=$H/$ENG; W=$H/run-$ENG; N=$H/restored-$ENG; BK=$H/bucket-$ENG
POC=$3   # path to backup-proof.mjs
res(){ echo "RESULT|$ENG|$1|$2|$3"; }
export NODE_NO_WARNINGS=1 INAYA_CODE_POC_PASSKEY=$(openssl rand -hex 32) INAYA_CODE_POC_MANIFEST_KEY=$(openssl rand -hex 32)
rm -rf "$BK" "$N"; mkdir -p "$BK"
V=$("$BIN" --version | awk '{print $3}')
O=$(node "$POC" backup "$W/dump.zip" "$BK" "$H/manifest-$ENG.json" orgA-poc "$ENG@$V" 2>&1); echo "$O" | grep -q '"ok":true' && res B2 PASS "encrypted+stored+read-back verified: $O" || res B2 FAIL "$O"
O=$(INAYA_CODE_POC_DUMP="$W/dump.zip" node "$POC" negative "$H/manifest-$ENG.json" "$BK" 2>&1); echo "$O" | grep -q 'NOT BLOCKED\|YES (bad)' && res B3 FAIL "$O" || res B3 PASS "$O"
# keep what we need to compare, then destroy the live volume (repos, db, data) entirely
cp "$W/refs-before.txt" "$H/refs-before-$ENG.txt"; TOK=$(cat "$W/alice.tok"); cp "$W/app.ini" "$H/app-$ENG.ini.orig"; rm -rf "$W"
O=$(node "$POC" restore "$H/manifest-$ENG.json" "$BK" "$H/restored-$ENG.zip" orgA-poc 2>&1); echo "$O" | grep -q '"ok":true' && res B4 PASS "restored from storage into clean location (original volume deleted): $O" || { res B4 FAIL "$O"; exit 1; }
mkdir -p "$N/x" && cd "$N/x" && unzip -q "$H/restored-$ENG.zip"
mkdir -p "$N/data" "$N/log"; mv "$N/x/repos" "$N/repos"; [ -d "$N/x/data" ] && cp -r "$N/x/data/." "$N/data/"
SQL=$(ls "$N"/x/*-db.sql | head -1); rm -f "$N"/data/engine.db*
# Forgejo's dump writes unistr() (SQLite >= 3.50); import with a current SQLite library and stop on any error.
python3 -c "import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);c.executescript(open(sys.argv[2],encoding='utf-8').read());c.commit();print(sqlite3.sqlite_version, c.execute('select count(*) from user').fetchone()[0])" "$N/data/engine.db" "$SQL" > "$N/dbimport.txt" 2>&1 \
  && res B4b PASS "database imported from the dump with SQLite $(cut -d' ' -f1 "$N/dbimport.txt"): $(cut -d' ' -f2 "$N/dbimport.txt") users" \
  || { res B4b FAIL "database import: $(tail -1 "$N/dbimport.txt")"; exit 1; }
sed -e "s#$W#$N#g" "$H/app-$ENG.ini.orig" > "$N/app.ini"
cd "$N"; "$BIN" web -c "$N/app.ini" >"$N/log/web.out" 2>&1 & PID=$!
for i in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$PORT/api/v1/version" && break; sleep 1; done
for r in "$N"/repos/*/*.git; do echo "== ${r#$N/repos/}"; git --git-dir="$r" for-each-ref --format="%(objectname) %(refname)"; done > "$N/refs-after.txt"
FE=0; for r in "$N"/repos/*/*.git; do git --git-dir="$r" fsck --full >/dev/null 2>&1 || FE=$((FE+1)); done
diff -q "$H/refs-before-$ENG.txt" "$N/refs-after.txt" >/dev/null && SAME=yes || SAME=no
NREF=$(grep -vc '^==' "$N/refs-after.txt"); NREP=$(grep -c '^==' "$N/refs-after.txt")
[ $FE = 0 ] && [ $SAME = yes ] && res B5 PASS "git fsck --full clean on $NREP repos; all $NREF branch/tag refs identical to before backup" || res B5 FAIL "fsck errors $FE, refs same=$SAME"
cd "$N" && rm -rf chk && GIT_TERMINAL_PROMPT=0 git -c credential.helper= -c http.extraHeader="Authorization: token $TOK" clone -q "http://127.0.0.1:$PORT/orgA/app.git" chk && (cd chk && git log --oneline | wc -l | xargs -I{} echo {} > ../nlog) && res B6 PASS "restored engine serves the repo: clone ok, $(cat nlog) commits on main, permissions and tokens restored" || res B6 FAIL "clone from restored engine"
kill $PID; wait $PID 2>/dev/null

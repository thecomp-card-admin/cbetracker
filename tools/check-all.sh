#!/usr/bin/env bash
# Every CBE suite, from nothing. Dev only, made-up data only. About 5 minutes.
#   bash tools/check-all.sh [folder for the work and the screenshots, default /tmp/cbe-check]
# Needs: node, git with branch backup/v2.6.0 (or the same on origin), Google Chrome, python3 with playwright, openssl,
# Postgres 16 and root (Postgres runs as user postgres), the public repo guess-the-comp (cloned here, or set KIT).
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd); W=${1:-/tmp/cbe-check}; export CHROME=${CHROME:-/usr/bin/google-chrome}; PG=${PGBIN:-/usr/lib/postgresql/16/bin}
mkdir -p "$W/log" "$W/shots"; chmod 755 "$W"; bad=0
run() { # name, count of passes expected at least, command...
  local n=$1 min=$2; shift 2; "$@" > "$W/log/$n.log" 2>&1; local c=$? p; p=$(grep -cE '^(PASS|✓)' "$W/log/$n.log")
  if [ $c = 0 ] && [ "$p" -ge "$min" ]; then echo "ok    $n ($p checks)"; else echo "FAIL  $n (exit $c, $p passed, $min expected): $W/log/$n.log"; bad=1; fi
}
# the real 2.6.0 code, to compare with
cd "$ROOT" && { git rev-parse -q --verify backup/v2.6.0 > /dev/null || git fetch -q --depth 1 origin backup/v2.6.0:backup/v2.6.0; } && rm -rf "$W/v26" && mkdir "$W/v26" && git archive backup/v2.6.0 | tar -x -C "$W/v26" || { echo 'FAIL  could not get v2.6.0'; exit 1; }
# a copy of this folder, so nothing is written into the repo
rm -rf "$W/app" && mkdir "$W/app" && tar --exclude=.git -cf - . | tar -xf - -C "$W/app" && cmp -s logic.js "$W/app/logic.js" || { echo 'FAIL  could not copy the app'; exit 1; }
if [ -z "${KIT:-}" ]; then KIT=$W/kit; [ -d "$KIT" ] || git clone -q --depth 1 https://github.com/thecomp-card-admin/guess-the-comp "$KIT"; fi; export KIT
[ -d "$KIT/node_modules/playwright" ] || (cd "$KIT" && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --silent) || { echo 'FAIL  npm ci in guess-the-comp'; exit 1; }
if [ ! -S /tmp/.s.PGSQL.54329 ]; then
  [ -d "$W/pg/data" ] || { mkdir -p "$W/pg" && chown postgres "$W/pg" && su postgres -c "$PG/initdb -D $W/pg/data -A trust" > "$W/log/pg.log" 2>&1; }
  su postgres -c "$PG/pg_ctl -D $W/pg/data -o '-p 54329 -k /tmp -c listen_addresses=' -l $W/pg/log -w start" >> "$W/log/pg.log" 2>&1 && trap 'su postgres -c "$PG/pg_ctl -D $W/pg/data -m fast stop" > /dev/null 2>&1' EXIT || { echo "FAIL  Postgres did not start: $W/log/pg.log"; exit 1; }
fi
cd "$W/app"
run rules-and-save 146 npm test
run histories 0 node tools/histories.mjs "$W/v26"
run rules-browser 23 node tools/e2e/rules.cjs "$W/v26" "$W/shots"
run faults 40 node tools/e2e/faults.cjs
run core 10 node tools/e2e/core.cjs "$W/v26"
run cloud 18 node tools/e2e/cloud.cjs
cd tools/e2e; openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 2 -subj /CN=127.0.0.1 -addext subjectAltName=IP:127.0.0.1 > /dev/null 2>&1
run desk-hub 52 python3 e2e.py ../.. ./out
run swipe 11 python3 swipe.py ../..
run look 260 python3 look.py ../..
tail -1 "$W/log/histories.log"
[ $bad = 0 ] && echo 'ALL GREEN' || echo 'NOT GREEN'; exit $bad

#!/usr/bin/env bash
# Applies legacy schema + all migrations to a scratch Postgres and runs RLS tests.
# Runs twice:
#   1) "default grants": like a Supabase project that grants anon/authenticated/
#      service_role on new tables by default (supabase/schema.sql sets this up).
#   2) "strict grants": the same, but with those default privileges removed, so
#      the migrations must grant every privilege they rely on explicitly.
#      This is the case that produced "permission denied for table push_subscriptions".
# Usage: PGHOST=/tmp PGPORT=5544 PGUSER=postgres supabase/tests/run_db_tests.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

run_suite() {
  local mode=$1 test=$2
  local DB="namaz_test_$$_${mode}_$(basename "$test" .sql)"
  psql -v ON_ERROR_STOP=1 -q -c "create database $DB encoding 'UTF8' template template0"
  local P="psql -v ON_ERROR_STOP=1 -q -d $DB"
  $P -f supabase/tests/supabase_stub.sql
  $P -f supabase/schema.sql >/dev/null 2>&1
  if [ "$mode" = strict ]; then
    $P -c "alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
           alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
           alter default privileges in schema public revoke all on routines from anon, authenticated, service_role;"
  fi
  for f in supabase/migrations/*.sql; do $P -f "$f" >/dev/null 2>&1 || { echo "[$mode] migration failed: $f"; $P -f "$f"; psql -q -c "drop database if exists $DB"; exit 1; }; done
  for f in supabase/migrations/*.sql; do $P -f "$f" >/dev/null 2>&1 || { echo "[$mode] re-run failed: $f"; psql -q -c "drop database if exists $DB"; exit 1; }; done
  local out status=0
  out=$($P -f "$test" 2>&1) || status=$?
  echo "$out" | grep -E "PASS|FAIL|ERROR|PASSED" | sed "s/^/[$mode] /"
  psql -q -c "drop database if exists $DB" >/dev/null
  return $status
}

for mode in default strict; do
  echo "== $mode grants: migrations applied and re-run for idempotency"
  run_suite "$mode" supabase/tests/rls_test.sql
  run_suite "$mode" supabase/tests/hw_engine_test.sql
  run_suite "$mode" supabase/tests/chat_test.sql
  run_suite "$mode" supabase/tests/messenger_test.sql
  run_suite "$mode" supabase/tests/notification_center_test.sql
  run_suite "$mode" supabase/tests/official_delivery_test.sql
  run_suite "$mode" supabase/tests/voice_call_test.sql
  run_suite "$mode" supabase/tests/prayer_call_test.sql
  run_suite "$mode" supabase/tests/assistant_test.sql
  run_suite "$mode" supabase/tests/task_call_catchup_test.sql
  run_suite "$mode" supabase/tests/ops_monitoring_test.sql
  run_suite "$mode" supabase/tests/central_engine_test.sql
  run_suite "$mode" supabase/tests/telegram_test.sql
done

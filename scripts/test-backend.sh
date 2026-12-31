#!/usr/bin/env bash
# Compiles once, then runs unit tests and integration tests side by side. Extra args go to the IT run,
# e.g. scripts/test-backend.sh -Dit.test=RaceIT
set -uo pipefail
cd "$(dirname "$0")/../backend"
log=$(mktemp -d)
# Keep the test containers between runs, and keep build output out of synced folders on Windows.
export TESTCONTAINERS_REUSE_ENABLE=true
opts=()
[ -n "${LOCALAPPDATA:-}" ] && opts+=("-Dbuild.dir=$(cygpath -m "$LOCALAPPDATA")/contextfence-build")
./mvnw -q "${opts[@]}" test-compile || exit 1
./mvnw "${opts[@]}" surefire:test >"$log/unit" 2>&1 & unit=$!
./mvnw "${opts[@]}" failsafe:integration-test failsafe:verify "$@" >"$log/it" 2>&1 & it=$!
status=0
wait $unit || { status=1; echo "UNIT TESTS FAILED"; }
wait $it || { status=1; echo "INTEGRATION TESTS FAILED"; }
for f in unit it; do
  echo "== $f"
  if [ $status -eq 0 ]; then grep -E 'Tests run:|Total time' "$log/$f"; else grep -E 'Tests run:|ERROR|FAIL|Caused by|Total time' "$log/$f" | cut -c1-${WIDTH:-260} | grep -vE 'UnsatisfiedDep|Help 1|re-run|Re-run|For more|full stack|dump' | head -${LINES_MAX:-40}; fi
done
echo "full logs: $log"
exit $status

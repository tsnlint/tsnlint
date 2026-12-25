# gentle: sourced at the start of a heavy script, `. scripts/gentle.sh && <the script>`: the script
# waits until GENTLE_MEMORY megabytes are available (1024 unset), then runs at the lowest CPU
# priority (nice 19) with Vitest's workers capped (VITEST_MAX_WORKERS, 2 unset), and nothing else
# (user, 2026-12-25: wordsearch-csp's "keep gentle to the absolute minimum", with 1 GB free before
# starting, in every dev container; the cap kept, as react-runtime-core's suite timed out without
# it while the dev containers' shared memory was short, and passed with it). The memory is the
# Docker VM's, which every dev container on the machine shares: a container's /proc/meminfo is the
# VM's. Not available within 15 minutes, the script does not start: its `&&` stops there. A nested
# script (each task Turborepo runs) waits too; turbo.json passes both variables through to it. In CI
# it does nothing; without /proc (macOS) it waits for nothing. POSIX sh, as npm and pnpm run
# scripts with it; sourced, not run, so the priority holds for every command of the script after it.
gentle_ok=1
if [ -z "${CI:-}" ]; then
  gentle_waited=0
  while :; do
    gentle_free=$(awk '/^MemAvailable:/ { print int($2 / 1024) }' /proc/meminfo 2>/dev/null)
    [ "${gentle_free:-${GENTLE_MEMORY:-1024}}" -ge "${GENTLE_MEMORY:-1024}" ] && break
    if [ "$gentle_waited" -ge 900 ]; then
      echo "gentle: only $gentle_free MB of memory available after ${gentle_waited}s, under ${GENTLE_MEMORY:-1024} MB: not starting (free some memory, or set GENTLE_MEMORY)" >&2
      gentle_ok=0
      break
    fi
    [ "$gentle_waited" = 0 ] &&
      echo "gentle: $gentle_free MB of memory available, under ${GENTLE_MEMORY:-1024} MB: waiting for memory to free up" >&2
    sleep 10
    gentle_waited=$((gentle_waited + 10))
  done
  if [ "$gentle_ok" = 1 ]; then
    renice -n 19 -p $$ >/dev/null 2>&1 || true
    VITEST_MAX_WORKERS=${VITEST_MAX_WORKERS:-2}
    export VITEST_MAX_WORKERS
  fi
  unset gentle_waited gentle_free
fi
[ "$gentle_ok" = 1 ] && unset gentle_ok

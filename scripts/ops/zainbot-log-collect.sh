#!/usr/bin/env bash
# Keep a bounded copy of the ZainBot container's runtime log on the host.
#
# Docker's json-file log dies with the container, and the container is replaced
# on every deploy, so the evidence disappears several times a day. This copies
# only our container's output into a rotating, hard-capped directory. It changes
# no Docker setting and reads no other team's container.
#
# Budget: at most ZB_CAP_BYTES (default 200 MB) in total, today's file included.
# When the cap is reached the oldest file is deleted; if that is not enough the
# run appends one marker line and writes nothing. Losing old logs is the intended
# failure - filling the disk is not.
set -u

LOG_DIR="${ZB_LOG_DIR:-/var/log/zainbot}"
PREFIX="${ZB_PREFIX:-v7tircck7sjqfdpia0wrb7fw-}"
CAP_BYTES="${ZB_CAP_BYTES:-209715200}"     # 200 MB
MAX_FILE_BYTES="${ZB_MAX_FILE_BYTES:-26214400}"  # 25 MB per file before rotating
MARKER="$LOG_DIR/collector.log"

mkdir -p "$LOG_DIR" 2>/dev/null || exit 0
TODAY="$LOG_DIR/app-$(date -u +%F).log"

now() { date -u +%FT%TZ; }
mark() { echo "$(now) $*" >> "$MARKER" 2>/dev/null; }

# 1. Resolve the container. docker ps lists running containers only, so a stopped
#    leftover with the same prefix can never match. Zero matches is the deploy
#    window: skip quietly and change nothing. More than one is ambiguous: skip
#    and say so rather than guessing.
mapfile -t CANDIDATES < <(docker ps --format '{{.Names}}' 2>/dev/null | grep -E "^${PREFIX}" || true)
if [ "${#CANDIDATES[@]}" -eq 0 ]; then
  exit 0
fi
if [ "${#CANDIDATES[@]}" -gt 1 ]; then
  mark "log_collector_ambiguous_containers count=${#CANDIDATES[@]}"
  exit 0
fi
CONTAINER="${CANDIDATES[0]}"

# 2. The newest log file is the state. Deriving the boundary from the file itself
#    means a run that appends and then dies cannot double-write next time: the
#    boundary is whatever the file's last line says, and --since is inclusive.
NEWEST=$(ls -1tr "$LOG_DIR"/app-*.log 2>/dev/null | tail -1)
LAST_TS=""
if [ -n "${NEWEST:-}" ]; then
  LAST_TS=$(tail -1 "$NEWEST" 2>/dev/null | awk '{print $1}')
fi

# 3. Enforce the cap on every run, before reading anything: the budget matters
#    even when there is no new output. Counts every file including today's.
dir_bytes() { du -sb "$LOG_DIR" 2>/dev/null | awk '{print $1}'; }
TOTAL=$(dir_bytes); TOTAL=${TOTAL:-0}
while [ "$TOTAL" -ge "$CAP_BYTES" ]; do
  OLDEST=$(ls -1tr "$LOG_DIR"/app-*.log 2>/dev/null | head -1)
  if [ -z "${OLDEST:-}" ] || [ "$OLDEST" = "$TODAY" ]; then
    mark "log_retention_cap_hit total=$TOTAL cap=$CAP_BYTES"
    exit 0
  fi
  rm -f "$OLDEST"
  TOTAL=$(dir_bytes); TOTAL=${TOTAL:-0}
done

TMP=$(mktemp) || exit 0
trap 'rm -f "$TMP"' EXIT

if [ -n "$LAST_TS" ]; then
  docker logs --since "$LAST_TS" --timestamps "$CONTAINER" > "$TMP" 2>/dev/null || true
else
  docker logs --tail 200000 --timestamps "$CONTAINER" > "$TMP" 2>/dev/null || true
fi

# Drop the boundary line itself (and anything older), which --since includes.
if [ -n "$LAST_TS" ]; then
  awk -v last="$LAST_TS" '$1 > last' "$TMP" > "$TMP.new" && mv "$TMP.new" "$TMP"
fi

if [ ! -s "$TMP" ]; then
  exit 0
fi

# 4. Rotate by size so one file never grows past the per-file budget.
if [ -f "$TODAY" ]; then
  SIZE=$(stat -c %s "$TODAY" 2>/dev/null || echo 0)
  if [ "${SIZE:-0}" -ge "$MAX_FILE_BYTES" ]; then
    mv "$TODAY" "$LOG_DIR/app-$(date -u +%F-%H%M%S).log"
  fi
fi

cat "$TMP" >> "$TODAY"

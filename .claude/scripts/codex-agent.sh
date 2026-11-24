#!/usr/bin/env bash
# Run Codex CLI sessions as background subagents. One directory per run under work/codex/<name>/.
# Usage: see `codex-agent.sh help` or AGENTS.md "Codex agents".
# Runs on Linux, macOS and Windows (Git Bash): no GNU-only stat/date flags; setsid only when present.
set -euo pipefail

SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
RUNS="$ROOT/work/codex"
# Codex always runs with --yolo (owner rule): no approvals and no sandbox, so MCP tools such as rea work.
YOLO=--dangerously-bypass-approvals-and-sandbox
# The repository's own Codex hooks (.codex/hooks.json: the rtk rewrite) run without the one-time trust prompt of the
# interactive TUI; they are repository files, trusted as much as the code these runs already execute.
HOOK_TRUST=--dangerously-bypass-hook-trust
# Codex binary; CODEX_AGENT_BIN overrides it (used to test the script with a fake codex).
CODEX="${CODEX_AGENT_BIN:-codex}"
# Default cap of automatic continuation turns after a turn ends with "SCOPE: PARTIAL" (-r overrides; 0 = off).
DEFAULT_ROUNDS=3

# Appended to every brief and message. `codex exec` runs exactly one turn and ends it whenever the model sends a
# final message; these models tend to end with a progress report once the scope looks large (see
# work/codex/INVESTIGATION.md). The trailer asks for a machine-readable scope status so the launcher can resume.
FOOTER='

---
Launcher rules (codex-agent.sh):
- Work until the whole scope above is done. An unfinished scope is not a stopping point: do not end your turn to
  report progress, a plan, a partial result or "remaining work" while in-scope work is still possible.
- A measured FAIL is a result only after the in-scope work to fix it has been done; it is not a reason to stop early.
- Stop before the scope is done only when blocked: you need a decision, a permission, a file outside your write
  scope, or an external state change; or the brief tells you to stop at a checkpoint and you reached it.
- End your final message with exactly one status line, in addition to any line limit:
  `SCOPE: DONE` (scope finished, or the brief'"'"'s checkpoint reached),
  `SCOPE: PARTIAL - <what remains>` (in-scope work is left that you could still do; the launcher resumes you), or
  `SCOPE: BLOCKED - <what you need>`.'

die() { echo "codex-agent: $*" >&2; exit 1; }
dir_of() { [[ "$1" =~ ^[a-z0-9][a-z0-9-]*$ ]] || die "name must be kebab-case: $1"; echo "$RUNS/$1"; }
alive() { [[ -f "$1/pid" ]] && kill -0 "$(cat "$1/pid")" 2>/dev/null; }
# mtime <file>: modification time in epoch seconds (GNU stat, then BSD/macOS stat).
mtime() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null; }
thread_of() { grep -m1 -o '"thread_id":"[^"]*"' "$1/events.jsonl" 2>/dev/null | cut -d'"' -f4; }
# scope_of <file>: DONE, PARTIAL, BLOCKED or "?" from the last "SCOPE:" line of a final message.
scope_of() {
  local s
  s=$(grep -o 'SCOPE:[[:space:]`*]*[A-Za-z]*' "$1" 2>/dev/null | tail -n 1 | sed 's/^SCOPE:[^A-Za-z]*//' |
    tr '[:lower:]' '[:upper:]') || true
  case "$s" in DONE | PARTIAL | BLOCKED) echo "$s" ;; *) echo "?" ;; esac
}
check_rounds() { [[ "$1" =~ ^[0-9]+$ ]] || die "-r takes a whole number of rounds: $1"; }

# write_prompt <dir> <text...|->: the brief or message, plus the launcher footer, into <dir>/prompt.txt.
write_prompt() {
  local d="$1"; shift
  if [[ "$1" == "-" ]]; then cat >"$d/prompt.txt"; else printf '%s\n' "$*" >"$d/prompt.txt"; fi
  printf '%s\n' "$FOOTER" >>"$d/prompt.txt"
}

# launch <dir> <start|resume> <rounds>: runs the turn (and any auto-continue turns) in the background.
launch() {
  local d="$1"
  alive "$d" && die "$(basename "$d") is still running; wait or cancel first"
  rm -f "$d/last.txt" "$d"/last.[0-9]*.txt "$d/continue.txt" "$d/exit" "$d/round"
  date -u +%FT%TZ >"$d/started"
  # Own process group, so the run survives the calling shell and cancel can signal the whole group:
  # setsid where it exists (Linux, some Git Bash builds), job control (set -m) elsewhere (macOS, Git Bash).
  if command -v setsid >/dev/null 2>&1; then
    setsid bash "$SELF" _run "$@" </dev/null >/dev/null 2>&1 &
  else
    set -m; bash "$SELF" _run "$@" </dev/null >/dev/null 2>&1 & set +m
  fi
  echo $! >"$d/pid"
}

# _run <dir> <start|resume> <rounds>: internal; the background loop. Runs one Codex turn, then resumes the same
# thread while the final message reports SCOPE: PARTIAL, up to <rounds> extra turns.
cmd__run() {
  local d="$1" mode="$2" rounds="$3" round=0 rc=0 prompt scope thread remain
  cd "$ROOT"
  prompt="$d/prompt.txt"
  while :; do
    local args=("$CODEX" exec)
    [[ "$mode" == resume ]] && args+=(resume)
    args+=("$YOLO" "$HOOK_TRUST")
    [[ -f "$d/model" ]] && args+=(-m "$(cat "$d/model")")
    [[ -f "$d/effort" ]] && args+=(-c "model_reasoning_effort=\"$(cat "$d/effort")\"")
    if [[ "$mode" == resume ]]; then
      thread=$(thread_of "$d"); [[ -n "$thread" ]] || { rc=97; echo "codex-agent: no thread id" >>"$d/stderr.log"; break; }
      args+=("$thread")
    fi
    rc=0
    "${args[@]}" --json -o "$d/last.txt" - <"$prompt" >>"$d/events.jsonl" 2>>"$d/stderr.log" || rc=$?
    echo "$round" >"$d/round"
    [[ $rc -eq 0 && -s "$d/last.txt" ]] || break
    cp "$d/last.txt" "$d/last.$round.txt"
    scope=$(scope_of "$d/last.txt")
    [[ "$scope" == PARTIAL && $round -lt $rounds ]] || break
    round=$((round + 1)); mode=resume
    remain=$(grep 'SCOPE:' "$d/last.txt" | tail -n 1)
    printf '%s\n' "Auto-continue $round/$rounds (codex-agent.sh). Your last reply ended with: $remain
Continue the same task on this thread until the whole scope of the original brief is done. Do not restate the
plan or the status; do the remaining in-scope work now. This is the same attempt as the previous turn: update its
Attempt log entry instead of adding one, and do not bump Attempts again. Re-run the checks the brief requires
before you finish, and reply in the format the brief asked for.$FOOTER" >"$d/continue.txt"
    prompt="$d/continue.txt"
  done
  echo "$rc" >"$d/exit"
}

cmd_start() {
  local name="" model="" effort="" rounds=$DEFAULT_ROUNDS OPTIND opt
  while getopts "n:m:e:r:" opt; do
    case $opt in
      n) name=$OPTARG ;; m) model=$OPTARG ;; e) effort=$OPTARG ;; r) rounds=$OPTARG ;; *) die "bad option" ;;
    esac
  done
  shift $((OPTIND - 1))
  [[ -n "$name" && $# -gt 0 ]] || die "start -n <name> [-m model] [-e effort] [-r rounds] <prompt|->"
  check_rounds "$rounds"
  local d; d=$(dir_of "$name")
  [[ -e "$d" ]] && die "$name exists; use send, or pick another name"
  mkdir -p "$d"
  write_prompt "$d" "$@"
  [[ -n "$model" ]] && echo "$model" >"$d/model"
  [[ -n "$effort" ]] && echo "$effort" >"$d/effort"
  launch "$d" start "$rounds"
  echo "started $name (pid $(cat "$d/pid"), auto-continue up to $rounds); dir $d"
}

cmd_send() {
  local rounds=$DEFAULT_ROUNDS OPTIND opt
  while getopts "r:" opt; do case $opt in r) rounds=$OPTARG ;; *) die "bad option" ;; esac; done
  shift $((OPTIND - 1))
  local name="${1:-}"; shift || true
  [[ -n "$name" && $# -gt 0 ]] || die "send [-r rounds] <name> <message|->"
  check_rounds "$rounds"
  local d; d=$(dir_of "$name"); [[ -d "$d" ]] || die "no run named $name"
  local thread; thread=$(thread_of "$d"); [[ -n "$thread" ]] || die "$name has no thread id yet"
  alive "$d" && die "$name is still running; wait or cancel first"
  write_prompt "$d" "$@"
  launch "$d" resume "$rounds"
  echo "sent to $name (thread $thread, pid $(cat "$d/pid"), auto-continue up to $rounds)"
}

status_line() {
  local d="$1" state last age now scope="-" round
  now=$(date +%s)
  if alive "$d"; then state=running
  elif [[ -f "$d/exit" && "$(cat "$d/exit")" == 0 ]]; then state=done
  else state="failed(exit $(cat "$d/exit" 2>/dev/null || echo '?'))"
  fi
  [[ -s "$d/last.txt" ]] && scope=$(scope_of "$d/last.txt")
  round=$(cat "$d/round" 2>/dev/null || echo 0)
  age=$(( now - $(mtime "$d/events.jsonl" || mtime "$d/started") ))
  last=$(tail -n 1 "$d/events.jsonl" 2>/dev/null | python3 -I -c '
import json, sys
try: e = json.loads(sys.stdin.read())
except Exception: print("-"); sys.exit()
it = e.get("item") or {}
detail = it.get("command") or it.get("text") or (e.get("error") or {}).get("message") or ""
print((e["type"] + " " + it.get("type", "") + " " + " ".join(str(detail).split()))[:110])' 2>/dev/null || echo "-")
  printf '%-24s %-14s scope %-7s round %s  heartbeat %4ss ago  thread %-36s  %s\n' "$(basename "$d")" "$state" \
    "$scope" "$round" "$age" "$(thread_of "$d")" "$last"
}

cmd_status() {
  if [[ $# -gt 0 ]]; then status_line "$(dir_of "$1")"; return; fi
  [[ -d "$RUNS" ]] || { echo "no runs"; return; }
  for d in "$RUNS"/*/; do [[ -f "${d}started" ]] && status_line "${d%/}"; done
}

cmd_wait() {
  local d; d=$(dir_of "${1:?wait <name> [timeout-seconds]}")
  local limit="${2:-3600}" t=0
  while alive "$d"; do sleep 5; t=$((t + 5)); ((t < limit)) || { status_line "$d"; die "timeout"; }; done
  status_line "$d"
}

cmd_result() {
  local d; d=$(dir_of "${1:?result <name>}")
  alive "$d" && die "$1 is still running"
  [[ -s "$d/last.txt" ]] && cat "$d/last.txt" || { tail -n 20 "$d/stderr.log"; die "no final message"; }
}

cmd_log() { tail -n "${2:-20}" "$(dir_of "${1:?log <name> [lines]}")/events.jsonl"; }

cmd_cancel() {
  local d; d=$(dir_of "${1:?cancel <name>}")
  alive "$d" || die "$1 is not running"
  kill -TERM -- "-$(cat "$d/pid")" 2>/dev/null || kill -TERM "$(cat "$d/pid")" 2>/dev/null || true
  echo 143 >"$d/exit"
  echo "cancelled $1"
}

# The caller supplies provider families eligible in the current T3 Code environment.
cmd_pick() {
  local provider
  local -a eligible=()
  for provider in "$@"; do
    case "$provider" in
      codex | antigravity | claude) ;;
      *) die "unknown T3 Code provider: $provider" ;;
    esac
    case " ${eligible[*]} " in
      *" $provider "*) ;;
      *) eligible+=("$provider") ;;
    esac
  done
  (( ${#eligible[@]} > 0 )) || die "pick needs eligible providers from orchestrator_capabilities"

  # A sample range divisible by the candidate count gives each provider equal odds.
  local count=${#eligible[@]} draw
  local limit=$((32768 - 32768 % count))
  draw=$RANDOM
  while (( draw >= limit )); do draw=$RANDOM; done
  printf '%s\n' "${eligible[draw % count]}"
  printf '%s\n' "After classification, assess the actual task: prefer low/medium effort; high or higher requires highly complex work and a reason in the brief." >&2
}

case "${1:-help}" in
  start | send | status | wait | result | log | cancel | pick | _run) c=$1; shift; "cmd_$c" "$@" ;;
  *)
    cat <<'EOF'
codex-agent.sh start -n <name> [-m model] [-e effort] [-r rounds] <prompt|->   new thread, runs in background
codex-agent.sh send [-r rounds] <name> <message|->                             next turn on the same thread
codex-agent.sh status [name]                     state, scope (DONE|PARTIAL|BLOCKED|?), round, heartbeat, last event
codex-agent.sh wait <name> [timeout-s]                                         block until the run ends
codex-agent.sh result <name>                                                   final message of the last turn
codex-agent.sh log <name> [lines]                                              raw JSONL events
codex-agent.sh cancel <name>                                                   stop a running turn
codex-agent.sh pick <eligible-provider>...                     randomly print codex, antigravity or claude from the supplied list

Codex always runs with --dangerously-bypass-approvals-and-sandbox (--yolo).
Every brief and message gets a footer asking Codex to keep working until the scope is done and to end with
`SCOPE: DONE`, `SCOPE: PARTIAL - <what remains>` or `SCOPE: BLOCKED - <what it needs>`.
Auto-continue: while a turn ends with SCOPE: PARTIAL, the run resumes the same thread with a "continue until the
scope is done" message, up to -r rounds (default 3; -r 0 turns it off). BLOCKED, DONE or no status line ends the
run. Each round's final message is kept as last.<round>.txt; `result` shows the last one.
CODEX_AGENT_BIN=<path> replaces the codex binary (for testing the script).
EOF
    ;;
esac

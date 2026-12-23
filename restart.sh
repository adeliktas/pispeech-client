#!/usr/bin/env bash
# Restart the voice client from inside it. The agent asks for this: the changes it just made
# only apply to a session that starts after them, and the only thing in the way is the session
# it is running in.
#
#   ./restart.sh              hand the restart to a waiter, then stop this pi
#   ./restart.sh --dry-run    show what would happen, touch nothing
#   ./restart.sh --now        update in place - only right when nothing owns the session
#
# Doing it in place would be the obvious approach and is wrong: this shell is a child of pi, so
# killing pi kills the script, and the pane's command ends with it. The work therefore happens
# in restart-waiter.sh, started as a separate tmux session - the tmux server outlives any single
# session, so the waiter survives what it is waiting for.
#
set -uo pipefail
D=$(cd "$(dirname "$0")" && pwd)
CONFIG_DIR=${XDG_CONFIG_HOME:-$HOME/.config}/voice
ENV_FILE="$CONFIG_DIR/client.env"
[[ -r $ENV_FILE ]] && . "$ENV_FILE"   # before the defaults below: the file is the config
SESSION=${VOICE_SESSION:-voice}
# The waiter must NOT be named "$SESSION-restart": tmux matches session names by prefix, so while
# the waiter is alive -t "$SESSION" finds it, and tmux.sh then reports "already running" for a
# session it did not start (this lost the voice session on 2026-12-06). "restart-$SESSION" is not
# a prefix match for $SESSION, so the two names can never be confused.
WAITER_SESSION="restart-$SESSION"

# The pi of the first pane: tmux.sh runs it as the pane's command, so pi is the one child of
# the shell tmux started for that pane.
pane_pi_pid() {
    local target=${1:-$SESSION:0.0} shell child
    shell=$(tmux display-message -p -t "$target" '#{pane_pid}' 2>/dev/null) || return 1
    [[ -n $shell ]] || return 1
    child=$(awk '{print $1; exit}' "/proc/$shell/task/$shell/children" 2>/dev/null) || return 1
    [[ -n ${child:-} ]] || return 1
    printf '%s' "$child"
}

case "${1:-}" in
    --now)
        # No session to restart: update.sh stops and starts the panes by hand. Only correct
        # when nothing else is waiting on this session.
        exec bash "$D/update.sh" ;;
    --dry-run)
        pid=$(pane_pi_pid) || { echo "no pi running in $SESSION:0.0 - nothing to restart"; exit 1; }
        echo "would watch pi $pid ($(tr '\0' ' ' <"/proc/$pid/cmdline" | cut -c1-46))"
        echo "then: stop it, clear session $SESSION, run tmux.sh start, log to $D/restart.log"
        exit 0 ;;
esac

if ! command -v tmux >/dev/null 2>&1; then
    echo "no tmux: run ./update.sh from somewhere that is not this session"
    exit 1
fi

PIPID=$(pane_pi_pid) || {
    # Not living inside the session (a plain shell, another machine): nothing of ours has to
    # survive the update, so the direct route is the right one.
    echo "not running inside the $SESSION session - updating in place"
    exec bash "$D/update.sh"
}

tmux kill-session -t "$WAITER_SESSION" 2>/dev/null
if ! tmux new-session -d -s "$WAITER_SESSION" -c "$D" "bash '$D/restart-waiter.sh' '$PIPID'"; then
    echo "could not start the waiter in its own session - nothing was restarted"
    exit 1
fi

# Tell the owner before it is gone, OUTSIDE this pi's turn: the agent's own announcement is the
# last thing this pi writes and the kill cuts that run, so the page never heard it - the owner
# reported hearing nothing before a restart. The line goes straight to the window that speaks.
# The kill must never depend on it: a restart that happens is worth more than the notice, so a
# failed hand-over only leaves a line in the log.
"$D/bin/textospeech" "Ich starte jetzt neu, gleich bin ich wieder da." >>"$D/restart.log" 2>&1
rc=$?
if [[ $rc == 0 ]]; then
    sleep 8   # the page plays through the window this kill takes down - let it finish first
else
    echo "$(date '+%H:%M:%S') notice not handed over (rc=$rc) - restarting anyway" >>"$D/restart.log"
fi
echo "restarting $SESSION: pi ($PIPID) stops now, a fresh session comes up in a few seconds"
sleep 0.3
kill -TERM "$PIPID" 2>/dev/null

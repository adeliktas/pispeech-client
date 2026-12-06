#!/usr/bin/env bash
# The second half of a self-restart: wait for pi to die, then start the client again.
#
# restart.sh cannot do this itself. It runs inside pi, and when pi dies the tmux pane that
# hosted it loses its command; a script that keeps running there dies too, and a command handed
# to that pane has no shell left to run in. So restart.sh starts this as its own tmux session,
# which the tmux server keeps alive independently of the one being restarted, and hands it the
# pid to watch. It prints to the log, because by the time anything interesting happens the
# pane it would print to is gone.
#
#   restart-waiter.sh <pid of the pi to wait for>
#
set -uo pipefail
D=$(cd "$(dirname "$0")" && pwd)
CONFIG_DIR=${XDG_CONFIG_HOME:-$HOME/.config}/voice
[[ -r $CONFIG_DIR/client.env ]] && . "$CONFIG_DIR/client.env"   # the file is the config
SESSION=${VOICE_SESSION:-voice}
LOG="$D/restart.log"
PIPID=${1:?usage: restart-waiter.sh <pid of pi to wait for>}

say() { printf '%s %s\n' "$(date '+%H:%M:%S')" "$1" >>"$LOG"; }

say "waiting for pi ($PIPID) to exit"
while kill -0 "$PIPID" 2>/dev/null; do sleep 0.5; done

# The old session's panes are kept on screen by remain-on-exit, so the name is still taken and
# a fresh start would refuse it.
say "pi gone; clearing $SESSION and starting fresh"
tmux kill-session -t "$SESSION" 2>/dev/null
sleep 1
bash "$D/tmux.sh" start >>"$LOG" 2>&1
say "tmux.sh start returned $? - voice should be back"
sleep 5   # stay up long enough that this session's own log is the last word, not a torn line

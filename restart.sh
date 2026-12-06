#!/usr/bin/env bash
# Bring this voice session up again from the inside: stop, reinstall, start, check.
#
#   ./restart.sh              the agent asks for it: it survives its own restart
#   ./restart.sh --now        same thing from the keyboard, ends this conversation mid-sentence
#
# A restart ends the session, and the agent running in it is the session. So the work cannot
# be done by the agent itself, it has to be done by something that outlives it. This uses tmux
# for that: the restart is queued as a command in a pane of the session, the agent exits, and
# tmux runs the update in the pane it was left in. Nothing else has to stay alive.
#
# The new session is started from this checkout, so a restart also picks up whatever changed
# since it last started: install.sh is idempotent and copies the extension over again.
set -uo pipefail
D=$(cd "$(dirname "$0")" && pwd)
CONFIG=${XDG_CONFIG_HOME:-$HOME/.config}/voice
AUTH_FILE="$CONFIG/api-auth"
SESSION=${VOICE_SESSION:-voice}
NOW=0
[[ ${1:-} == --now ]] && NOW=1

die() { printf 'restart failed: %s\n' "$*" >&2; exit 1; }
[[ -x ./install.sh ]] || die "install.sh missing next to restart.sh"
[[ -r $AUTH_FILE ]] || die "no $AUTH_FILE, this client was never installed"
[[ -r $CONFIG/client.env ]] || die "no $CONFIG/client.env"

if (( NOW )); then
    # at the keyboard: no reason to hand it over, just do it and lose the conversation
    exec "$D/update.sh"
fi

tmux has-session -t "$SESSION" 2>/dev/null || die "the $SESSION session is not running"
# A restart that cannot be watched is a restart you do not notice failing: the update writes
# its log next to the session it replaces, so "tmux attach" shows what went wrong.
tmux send-keys -t "$SESSION:0.0" "cd '$D' && ./update.sh > '$D/restart.log' 2>&1" C-m
exit 0
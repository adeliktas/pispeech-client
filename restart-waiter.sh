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
rc=$?

# Ask tmux, not the script. The exit code of tmux.sh is 0 both when it starts something and when
# it decides the session already exists, and that is exactly how a restart went silently missing:
# the name check matched the waiter session, nothing started, and the log still read "should be
# back". display-message on pane 0.0 gives one value and catches remain-on-exit keeping a session
# whose pi is gone (list-panes would return every pane of the window, not just pane 0).
dead=$(tmux display-message -p -t "$SESSION:0.0" '#{pane_dead}' 2>/dev/null)
case $dead in
    0) say "tmux.sh start returned $rc - $SESSION is back" ;;
    1) say "FAILED: session $SESSION is up but its pane is dead - look: tmux attach -t $SESSION" ;;
    *) say "FAILED: no session $SESSION (tmux.sh returned $rc) - start it by hand: $D/tmux.sh" ;;
esac

# Arrival trigger. The landing line lives in the FIRST answer (SKILL.md), but after a clean
# restart no first answer exists until someone talks to the session - the owner heard nothing
# arrive. So exactly one line goes into the bridge's IN log: drain() forwards {"text"} to
# pi.sendUserMessage (voice-bridge.ts), the same path the owner's speech takes, so this line
# really starts a turn. Marked [system] so the transcript never keeps it as an owner command.
STATE_DIR=${XDG_STATE_HOME:-$HOME/.local/state}/voice
IN_LOG="$STATE_DIR/agent-in.log"
ALIVE="$STATE_DIR/bridge.alive"
if [[ $dead == 0 ]]; then
    # The bridge touches bridge.alive (Date.now ms) every second once its session runs. The old
    # bridge's file stays on disk, so only a timestamp NEWER than this one means the fresh pi is
    # up and ready for input. One attempt, at most 90 s, then it stays quiet - no retry spam.
    was=$(tr -dc 0-9 <"$ALIVE" 2>/dev/null)
    deadline=$(( $(date +%s) + 90 ))
    ready=0
    while [[ $(date +%s) -lt $deadline ]]; do
        now_ms=$(tr -dc 0-9 <"$ALIVE" 2>/dev/null)
        [[ -n $now_ms && $now_ms -gt ${was:-0} ]] && { ready=1; break; }
        sleep 0.5
    done
    if [[ $ready == 1 ]]; then
        printf '%s\n' '{"text":"[system] Neustart durchgeführt — Begrüßung mit Landungszeile sprechen, z.B. \"Ich bin wieder da.\""}' >>"$IN_LOG"
        say "landing trigger injected into $IN_LOG"
    else
        # The injection failed, so the line is said the direct way instead. Two notices cannot
        # compete: a session whose bridge never came up within 90 s will not answer by itself.
        say "no landing trigger: bridge not alive within 90s - saying the line by hand"
        "$D/bin/textospeech" "Ich bin wieder da." >>"$LOG" 2>&1
        frc=$?
        [[ $frc == 0 ]] || say "textospeech fallback not heard either (rc=$frc)"
    fi
fi
sleep 5   # stay up long enough that this session's own log is the last word, not a torn line

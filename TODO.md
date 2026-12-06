# TODO

Prioritized work list for the voice client. `docs/GOALS.md` is why, `docs/ARCHITECTURE.md` is
how, [COORDINATOR.md](COORDINATOR.md) and [FUTURE.md](FUTURE.md) are the designs that are not
built yet. This file is only what is left to do, in the order that pays.

## 0. Now — why the last hours felt slow

Long tool runs blocked the one agent that also answers you, so every message you spoke piled
up in the steering queue and nothing answered. **Fix: build phase 1 of COORDINATOR.md before
anything else**, and keep every command short and targeted (no repo-wide scans, no
`pgrep`/`ps` walks) while that is not done.

- [ ] **Confirmed-speech barge-in.** `stop` aborts the run; a spoken stop must also stop the
      voice. Abort must mean "I heard you and I am done", not "I flinched": noise, a cough and
      the machine's own voice must not cut it off. The two are one mechanism with one threshold.
- [ ] **Interim voice while working.** The bridge already receives `activity` (working /
      thinking / running tool) from every child. Speak short status through the server's
      speak/listen path while a child is busy, so there is never dead air.
- [ ] **Clarify before acting**, especially names, numbers, targets, anything leaving the
      machine. Already written into `skills/voice-understanding/SKILL.md`; needs testing by use.

## 1. Ship what is already written

Uncommitted and unpushed work sits in both repos. The remote is the source of truth, so
finishing here unblocks everything else.

- [ ] Commit `restart.sh`, `docs/COORDINATOR.md`, `docs/FUTURE.md`, this file.
- [ ] **Decide the history problem before any public push.** The old session transcripts
      (`sessions/*.jsonl`, your own spoken words) are in the first commits of
      `2026-11-17T23-21-58-029Z_voice.jsonl`. Deleting them now does not remove them from
      history. Agreed approach: build a **fresh repo with one clean initial commit**, keep the
      old one private. Needs your go-ahead.
- [ ] The server repo has no remote at all: five commits exist only on this machine. Create
      `pispeech-server` on GitHub and push, or say where it should live.

## 2. Security, before more exposure

The API answers on the public internet (401 without Basic auth, but reachable) and behind it
runs an agent with a free shell on this machine. Ranked by value:

1. [ ] Take the voice API off the public interface, or confirm the router rules do that.
2. [ ] Run the voice agent on a machine without your keys, so a taken-over agent is not your
       whole account.
3. [ ] Rate limiting and fail2ban on the endpoint, and a credential per device instead of one
       shared secret.
4. [ ] A second factor for control actions (send, restart, switch model).
5. [ ] Client trusts a self-signed certificate with TLS verification disabled.
6. [ ] No size limit on uploaded audio: fillable disk, no per-device quota.
7. [ ] Plain transcripts in logs on both sides, plus voice samples when that option is on.
8. [ ] The page builds option lists from server strings that may contain HTML.

Also still owed: the second-opinion security pass with a second model, which was never run.

## 3. Coordinator, phases 2 and 4

See [COORDINATOR.md](COORDINATOR.md) §7.

- [ ] Register the `subagentura:subagent` tool in the voice session and prove a background
      child survives a voice restart, then reattaches and reports through the same pipeline.
- [ ] Two open decisions, still yours:
      are workers generalists or split into read-only explorer / editor / build+test, and
      how much of the machine's own voice counts as echo before barge-in may fire.
- [ ] `restart.sh` is written but untested: it types a command into the pane it is running in,
      so pi and the bridge die while `update.sh` pulls and restarts. Verify it once by hand
      before trusting it.

## 4. Known rough edges

- [ ] `tmux.sh` starts pi with `--no-extensions`, and the bridge is added with `-e`, so the
      user's settings and installed extensions never load in the voice session. That is why
      `pi-subagents` is invisible there today. It is also why only the voice prompt and the
      bridge apply. Intended, but it means anything installed must be added explicitly.
- [ ] Two checkouts exist: `ai/stt/pispeech-client` (this repo, what I edit) and
      `ai/stt/voice` (what the live tmux session actually runs). They are not in sync. Either
      merge them or let the live one be this repo.
- [ ] Outbound mail is broken: ssmtp authenticates but rejects the From address (`550`). Fix is
      one line in `/etc/ssmtp/revaliases` and needs root:
      `adeliktas:git.ahmet@deliktas.de:web.de`. Until then, reminders and alerts go by
      Telegram, which works.

## 5. Later

[FUTURE.md](FUTURE.md): who spoke (speaker recognition), the name trigger "Pi", and a
transcript per person for a conversation with several people, sent to another ai service.
All three need research before code.

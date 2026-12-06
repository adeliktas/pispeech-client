# TODO

Prioritized work list for the voice client. `docs/GOALS.md` is why, `docs/ARCHITECTURE.md` is
how, [COORDINATOR.md](COORDINATOR.md) and [FUTURE.md](FUTURE.md) are the designs that are not
built yet. This file is only what is left to do, in the order that pays.

## 0. Coordinator

Long tool runs used to block the one agent that also answers you, so every message you spoke
piled up in the steering queue and nothing answered. That is what the coordinator fixes.

**Landed:** the voice session has the `subagent` tool (`pi-extension/coordinator.ts`), and its
rules say anything that is not an immediate answer goes to a child with `async: true`, so
talking never waits for work again. `restart.sh` now restarts the session from inside it, which
had been impossible: the script died with the agent it was restarting.

- [ ] **Confirmed-speech barge-in.** `stop` aborts the run; a spoken stop must also stop the
      voice. Abort must mean "I heard you and I am done", not "I flinched": noise, a cough and
      the machine's own voice must not cut it off. The two are one mechanism with one threshold.
- [ ] **Interim voice while working.** The bridge receives `activity` (working / thinking /
      running tool). Speak a short status while a child is busy, so there is never dead air.
- [ ] **Async results over the voice path.** A finished child lands as an ordinary message
      today; it should arrive as something the coordinator announces by voice.
- [ ] **Prove a background child survives a restart of the voice session**, then reattaches
      and reports through the same pipeline.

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

## 3. Coordinator, what is left of it

See [COORDINATOR.md](COORDINATOR.md). §2 describes the tool that is now live.

- [ ] Two open decisions, still yours: whether workers are split into read-only explorer /
      editor / build+test instead of one general `worker`, and how much of the machine's own
      voice counts as echo before barge-in may fire.
- [ ] `restart.sh` is rewritten around a waiter in its own tmux session and that mechanism is
      tested on a scratch session; the real one has not yet carried a restart of the voice
      session. Watch `restart.log` after the first live use.

## 4. Known rough edges

- [ ] `tmux.sh` starts pi with `--no-extensions`; the bridge and the coordinator are loaded by
      path and nothing else is. That is deliberate - the user's coding setup told the voice
      agent to answer like a terminal - but it means any package the voice agent should have
      must be added to `coordinator.ts` explicitly.
- [ ] Two directories hold this project: `ai/stt/pispeech-client` (the repo, and what the live
      session runs) and the older `ai/stt/voice` it grew out of, which still has its own
      `sessions/`. The old one should go, once nothing points at it.
- [ ] Outbound mail is broken: ssmtp authenticates but rejects the From address (`550`). Fix is
      one line in `/etc/ssmtp/revaliases` and needs root:
      `adeliktas:git.ahmet@deliktas.de:web.de`. Until then, reminders and alerts go by
      Telegram, which works.

## 5. Later

[FUTURE.md](FUTURE.md): who spoke (speaker recognition), the name trigger "Pi", and a
transcript per person for a conversation with several people, sent to another ai service.
All three need research before code.

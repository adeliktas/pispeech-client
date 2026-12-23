# Coordinator: one agent you talk to, subagents that do the work

Status: **partly built.** The coordinator role and the subagent tool are live in the voice
session (`skills/voice-understanding/SKILL.md`, `pi-extension/coordinator.ts`, loaded by
`tmux.sh`). Spoken status and barge-in are still proposals.

## Goal

You keep talking to a single Pi agent — the **coordinator**. It owns the conversation: it
clarifies what you mean, it talks, it keeps the dialogue alive. It does **not** do the heavy
execution itself. Execution is handed off to specialized **subagents** that run in the
background, in parallel. The coordinator stays free to keep talking while they work, and
reports back when they are done.

## Why this shape

- **One voice, one conversation.** You never manage several agents; there is one to talk to.
- **Light coordinator context.** The coordinator does not drown in file contents or build
  logs. The heavy reading and running happen in subagents, each with its own context window.
- **Parallelism.** Several subagents work at once and the coordinator is not blocked.

## Architecture

```
you (voice)
   │
   ▼
pispeech-server      whisper / piper · barge-in · message grouping
   │
   ▼
agent-pull.py
   │
   ▼
COORDINATOR (pi voice session)          ← the agent you talk to
   ├─ clarifies intent  (grilling)
   ├─ narrates status   (spoken)
   └─ subagent(agent, task, async) ─┐  handoff, returns at once
                              ▼
                  background subagents (parallel)
                     ├─ scout       read-only recon
                     ├─ worker      edits / builds
                     └─ reviewer    checks
                              │
                              ▼
                  results return → coordinator speaks them
```

## Components

### 1. Coordinator role — client

The existing voice agent becomes the **one** agent you talk to, and it must stay in the
conversation and stay responsive. Its rules:

- **You come first.** Whatever you ask is answered or set in motion before anything else;
  a running subagent never blocks a new request from you.
- **Answer instantly what it can.** A question it can settle from what it already knows is
  answered right there, no subagent.
- **Anything that needs work becomes a subagent.** Every question or task that cannot be
  answered on the spot gets its own subagent, spawned per task. The subagent produces the
  answer; the coordinator passes it on to you.
- **Clarify first when intent is unclear** (the grilling approach, questions until shared
  understanding).
- **No dead air.** It narrates the standing at each step — what it is working on, what a
  subagent is doing — so there is never a silent stretch where nothing is being handled.

### 2. Orchestration tool — client, loaded by path

Not written here. `pi-subagents` (Nico Bailon, MIT) is installed for pi already and provides
delegation, parallel children, background runs that outlive the session that started them, and
a set of agent definitions (`worker`, `scout`, `researcher`, `reviewer`, `oracle`). Building an
own `delegate()` on top of the bundled example would have reinvented the weaker version of it.

What this repo adds is `pi-extension/coordinator.ts`: the voice session starts with
`--no-extensions`, so nothing installed is discovered there, and the package has to be loaded
by path. It searches the places the installer puts it, loads the first thing that exists, and
prints one line to the pane about what it found. The search and the try/catch exist for one
reason: that package refuses to load when its installed version and the version pi already has
in memory differ, and a voice session that does not start is worse than one without children.

`test_coordinator.mjs` pins that: an explicit pointer wins, a missing package resolves to
nothing and is *reported*, a package that throws on load is reported in one line, and in no
case does the extension throw into pi.

The tool the coordinator then has is `subagent`: `agent`, `task`, `async: true` to run beside
the conversation, `label` to name it out loud, plus an `action` verb for status and waiting.

**Completion notify.** A child reports back into the coordinator's session, which announces the
result without being asked. That message must still respect barge-in — it never talks over you.
Not yet wired to the voice path: an async result currently lands as an ordinary message.

### 3. Subagents — client

A subagent is spawned per task, not pre-assigned. The shipped definitions are the starting set:
`worker` for doing, `scout` for read-only looking, `researcher` for the web, `reviewer` for
checking, `oracle` for the hard question. The coordinator may give a worker a narrow tool set
when a task is clearly read-only or clearly a build; that refinement is still open (Decision 4).

### 4. Voice interaction — server + page + bridge

- **Barge-in — a confirmed stop, not a flinch.** Not every sound cuts the voice. It may
  finish a few words while you begin; it stops the moment it is clear the words are *yours* —
  confirmed speech, not a noise, a cough, or its own echo. Stopping on a blip is as bad as not
  stopping at all, so the trigger waits for real words before it interrupts.
- **Message grouping.** Consecutive short messages are read together. The coordinator decides
  whether a new message *continues* the current section or *opens* a new one — a new logical
  section is a separate task, a continuation is folded into the running one.
- **Spoken interim status.** The bridge's `activity` events (currently shown on the page only)
  become short spoken hints, and the coordinator narrates long steps in its own words.

## What changes where

| area | repo | change |
|---|---|---|
| coordinator role | client | voice skill / system prompt — done |
| orchestration tool | client | `pi-extension/coordinator.ts`, loaded in `tmux.sh` — done |
| subagent definitions | package | shipped `worker`/`scout`/`researcher`/`reviewer` — in use |
| barge-in | server | VAD speech-onset → stop-speech |
| message grouping | server + client skill | continuation vs. new-section logic |
| spoken status | client bridge + server | activity → spoken hint |

## Phasing

1. **Coordinator + background delegation** — done. The voice agent is the coordinator, has the
   `subagent` tool, and its rules say hand off anything that is not an immediate answer.
2. **Voice interaction** — barge-in (a confirmed stop, not a flinch) and spoken status. Not
   built; server work.
3. **Refine grouping** — continuation vs. new-section judgement. Not built.

## Decisions

Settled by the owner:

1. **Completion model.** The coordinator stays in the conversation, reports the standing, and
   passes a subagent's answer on as soon as it lands — proactive, but it still yields to
   barge-in and never talks over you.
2. **Per-task subagents.** A question or task that cannot be answered on the spot gets its own
   subagent; the coordinator answers instantly what it can and hands off the rest.
3. **You come first.** A running subagent never delays a new request.
4. **Barge-in waits for real words.** The voice may overlap you by a few words, then stops once
   it is clear the speech is yours; it does not cut on a single sound or on its own echo.
5. **Qwen4 is the standard for children.** Every subagent runs on `dnsystems-dc/qwen4-35b-a3b`
   at max thinking; the owner tested it and it held up. `dnsystems-dc/qwen3.8-flash-next` at
   max thinking is the fallback for a task that demonstrably fails on Qwen4 (loops, wrong
   results, spent quota). A frontier model (current-generation GPT or Opus) is the last tier
   for very hard tasks, only on the owner's explicit approval - ask, never pick. The child
   model is passed per spawn via the `subagent` `model` parameter; `client.env` and `tmux.sh`
   pin only the voice agent's own model, which stays `dnsystems-dc/qwen3.8-flash-next`.

Still open:

- **Worker specialisation.** Are general workers enough, or should read-only and build tasks
  get different tool sets from the start?

## Risks

- **Detached processes must survive.** A subagent spawned in the background has to outlive the
  coordinator's turn ending. Whether Pi reaps children when a turn settles needs verifying
  before this is built on.
- **Cost.** Parallel subagents multiply token usage; each has its own context.
- **Talking over you.** A proactive completion message must yield to barge-in, or it recreates
  the exact problem this redesign is meant to fix.
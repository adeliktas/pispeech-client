# Coordinator: one agent you talk to, subagents that do the work

Status: **proposal, not built.** Nothing here is implemented yet; this is the plan to
confirm before any code changes.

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
   └─ delegate(agent, task) ──┐  handoff, returns at once
                              ▼
                  background subagents (parallel)
                     ├─ researcher  read-only recon
                     ├─ coder       edits / builds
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

### 2. Orchestration extension — client, new

A Pi extension built on the bundled `subagent` example. It gives the coordinator two tools:

- `delegate(agent, task)` — spawns the subagent as a **detached** process
  (`pi --mode json -p --no-session …`, the same shape the example uses, but `detached: true`
  with stdout/stderr written to a task file). It returns a task id **immediately** and does
  not wait.
- `status()` / `collect(id)` — reads the task files and reports what is running, what is
  finished, and the results.

Parallelism is free: each delegate is its own process, several can run at once.

**Completion notify.** The extension watches the task files. When one finishes it pushes a
short message into the coordinator's session, so the coordinator can announce the result
without being asked. That message must still respect barge-in — it never talks over you.

### 3. Subagents — client

A subagent is spawned per task, not pre-assigned. Most are general workers: they take the
task, do the reading or running, and hand an answer back. The coordinator may give a worker a
narrow tool set when a task is clearly read-only or clearly a build. Definitions stay simple —
name, description, tools, model, system prompt — and live in the agent directory.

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
| coordinator role | client | voice skill / system prompt |
| orchestration tool | client | new pi extension, loaded in `tmux.sh` |
| subagent definitions | client | agent `.md` files |
| barge-in | server | VAD speech-onset → stop-speech |
| message grouping | server + client skill | continuation vs. new-section logic |
| spoken status | client bridge + server | activity → spoken hint |

## Phasing

1. **Voice interaction first** — barge-in, spoken status, clarification. Improves what is
   there now; no orchestration required.
2. **Coordinator + background delegation** — the handoff and the parallel subagents.
3. **Refine grouping** — continuation vs. new-section judgement.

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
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

Nothing is written down here that is still sitting uncommitted: both worktrees are clean, and
`git status -sb` on this repo matches `origin/main`. What is left in this section is the server
repo's missing remote, which is the owner's decision, not a forgotten commit.

- [x] Shipped in `d9ebbbe`: `restart.sh`, `docs/COORDINATOR.md`, `docs/FUTURE.md`, this file -
      all four are on `origin/main`, verified against the remote with `git ls-remote`.
- [x] **History question decided: leave it.** The repo is public and its early commits contain
      two snapshots of an old session transcript (~40 KB of spoken sentences). Checked against
      the voice API password, its user:password pair, the Telegram bot token and the chat id: no
      credential appears in either blob. The owner wants those transcripts readable on GitHub, so
      no history rewrite and no fresh repo. Do not 'fix' this again.
- [ ] The server repo has no remote by the owner's choice: it stays local until the stack runs
      well, then gets published. 68 commits live only on this machine - no backup off-box, which
      is the risk to remember.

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

## 6. Voice quality (the owner's main complaint about the sound itself)

The voice sounds robotic and static. A research pass found two causes that are **not** the model,
plus a hard hardware limit. Both free fixes are **still unbuilt**: two subagent attempts aborted
before producing anything, so treat the wording below as a plan, not as work in progress. The
whole reasoning, the ranked candidate list and what has actually been measured live in
[docs/TTS-IDEAS.md](docs/TTS-IDEAS.md) - read that before touching this, and re-verify anything
dated.

- [ ] **Sentence chunking** splits at `". "` only, so every sentence is synthesized alone and no
      prosody can span a boundary - which is why the voice never changes rhythm the way a person
      does. Fix: German-aware clause rules, and chunks that keep short sentences together.
- [ ] **Playback** is a bare gain node - no normalisation, no EQ, no limiter, nothing to even out
      levels or soften the top end. Fix: a small audio chain on the page.
- [ ] **Hardware wall**: the server's GPU is a GTX 750 Ti, 2 GB, compute capability 5.0 - no
      tensor cores, no usable fp16/bf16. A large modern TTS model is a wall here, not a slowdown,
      and the CPU (no AVX2) cannot carry it either. The "sounds like a cloud voice" tier needs a
      newer card (≥8 GB, ≥ the architecture modern models target) or a small second box running
      only TTS. Owner's decision, not yet made.
- [ ] **Licence check owed**: the installed German voice `de_DE-thorsten-medium` is reported
      non-commercial (MLS German is CC-BY-NC). Before `pispeech-server` goes public, verify each
      model's licence and replace anything non-commercial. This may already be a problem today.

Findings and the unverified candidate list are in [`docs/TTS-IDEAS.md`](docs/TTS-IDEAS.md), with
every unchecked claim tagged - the research subagent had no network to check them.

## 7. Subagents, MCP and extensions (open design decision)

The owner wants subagents to be able to use the machine's whole toolchain - the MCP servers
(camoufox, ghidra, scanflow, gdb, thunderbird) and installed extensions - not just files.

What is actually true right now (verified, not assumed):
- MCP is configured and connects: `pi mcp list` shows camoufox connected with 31 tools, plus
  scanflow, openmcpgdb and thunderbird. The servers are fine.
- Neither the voice agent nor its children currently get those tools. A bare `pi` started with
  `--no-extensions` (how `tmux.sh` launches the voice session) reports no `mcp__*`, `codemode`
  or `tool_search` tools, and a child asked for `mcp:camoufox` fails to resolve it: direct MCP
  tools need the adapter plus a fresh metadata cache.
- The `researcher` role was broken for a different reason and is now fixed: it asked for
  `web_search`/`fetch_content`/`source_check`, which do not exist in this session at all, so it
  died asking for them. `~/.pi/agent/agents/researcher.md` now gives it a shell and teaches it
  to reach the web with `curl` and to mark every unchecked claim. That fix is done and works.
- Widening the other roles was tried and **reverted**: listing `mcp:` entries in an allowlist
  while the servers do not resolve makes the child fail to launch at all, which is worse than
  the child simply not having the tool.

The real question, still the owner's: the parent runs `--no-extensions` on purpose (the user's
coding extensions made the voice agent answer like a terminal and read a footer aloud). Giving
children the full toolchain and keeping the voice agent minimal are in tension. Options, not
yet chosen:
- Load the MCP adapter for the whole session and accept its tool declarations on the voice
  agent too.
- Give MCP only to children via `subagentOnlyExtensions` / a child-only adapter load, so the
  talking agent stays lean - this is the intended pi-subagents mechanism, needs verifying here.
- Keep web out of children entirely and let them reach the net with `curl` (proven to work;
  this is how the TTS verification pass was actually done).

**Answered, and it works.** The blocker was our own start flag: `--no-extensions` also turns off
Pi's *built-in* extensions, and that is where built-in MCP lives - so neither the coordinator nor
its children had any MCP. Exposure settings were not the cause, and the adapter route is not
available here. The working shape is a child-only load of Pi's built-in MCP extension from the
agent definition, which gave a background child all 31 camoufox tools while leaving the voice
agent untouched.

Owner's decision, being built now: **every role gets the full toolchain** - the searching ones,
the building ones, all of them, including the browser and the other configured servers. And the
coordinator hands over as much as it can, so that while the owner is talking it is never busy
with something. **Decided: the coordinator stays absolutely lean and gets nothing.** No MCP, no browser, no heavy
tools. It answers, clarifies, and hands work to roles that do have everything - so the machine's
whole toolchain is reachable, just never from the turn the owner is speaking in.

## 8. Spoken commands need an agreement, not more synonyms (open, owner-led)

The owner's design, recorded here rather than built:

- A command counts when it carries the wake word: **Pi mikro an**, **Pi stimme aus**,
  **Pi Feierabend**. Without the wake word nothing is triggered, so saying to a person in the
  room that someone should be quiet is not a machine command.
- Microphone and loudspeaker get their own distinct words (mikro / stimme or lautsprecher), so
  the two switches cannot be confused.
- **Stopp is decided.** It is the emergency word and needs no wake word: said on its own (not
  inside a sentence), it must stop everything - the answer, the voice, and the running
  background jobs. Their work is **paused, not thrown away**: on the next **Weiter** the
  coordinator resumes them, which is the same thing as sending them a continue. Nothing running
  is deleted by a stop.
- Worth knowing when this is designed: today the sleep command also fires on *bye, ciao, ende,
  tschuss*, and a German "weiter" that arrives as English can plausibly come back as "bye" -
  which would put the machine to sleep, the opposite of what was asked.

Process note the owner insisted on: **discuss the change before writing it.** Two command
synonyms were added and deployed without that conversation; the code is left as is, unloved,
until this design is agreed. Nothing else in the command area is to be touched before then.

## 9. Pick up where the voice was cut off (open, owner-led design)

Barge-in stops the voice, but the answer then just carries on as if nothing happened, so the
owner hears the tail of an answer without ever having heard its middle. What they asked for:

- The **page** knows exactly which sentence of the answer is playing when a stop fires, and can
  report how far the audio actually got.
- The **server** turns that into a cut marker for the agent: what was already spoken, and what
  was never played.
- The **coordinator** receives that marker with the interruption and folds the unsaid part into
  the next answer - without repeating what the owner already heard, and only while it is still
  relevant (their own wording).

**Decided: no mid-sentence resume.** The cut part is picked up in the *next* answer, and only
after a judgement, in the owner's words:

- Answer what they just asked **first**. If their interruption opened a different topic, that
  topic comes first and the old one waits.
- Then judge, from how short and what kind of interruption it was, whether what was left unsaid
  is still relevant. If it isn't - they interrupted rightly, because the rest wasn't wanted -
  **nothing is repeated.**
- Never replay what was already heard; carry only the part that was never spoken.
- When the judgement is not clear, **ask** before picking the old thread back up. Discussion
  beats guessing, here as everywhere else.

So the page only needs sentence position, not word position - the simpler of the two designs.

## 10. Drop recognition junk before it reaches the agent (partly built; the level floor is open)

Once, input that nobody spoke arrived: single characters, and a German sentence the owner never
said, while his microphone was supposedly off - and it became a spoken answer. He closed the
incident, so this is a standing rule rather than an open problem.

- **Before the agent, not after.** Nothing reaches the agent unless it looks like a real
  utterance, so a hallucination cannot even become a spoken reply.
- **What counts as junk**: empty, punctuation-only (a lone `.` or `?`), a single contentless
  token, whisper's known inventions on silence (`Danke`, `Vielen Dank`, `Bye Tom`), and the same
  junk arriving again within a short window - repetition is the tell.
- **One cheap decision per utterance, on the way out, before sending**, and every drop logged, so
  a false drop is visible instead of silent.
- Two candidates if it ever happens again: whisper inventing text over near-silence, and the
  microphone button, which since the fix never greys out and wakes recognition on a tap, so a
  pocket tap can open the microphone.
- **Built (server, 2026-12-07)**, three small things: an absolute level floor in `vad.py` (an
  utterance is dropped when rms < 0,02 — since 2026-12-23 rms alone decides, the old `and peak
  < 0,05` clause was the hole a 33 s hallucination at rms 0,0133 slipped through; measurements in
  the server's `docs/STT-JUNK-MEASUREMENTS.md`), a text filter in `serve.py` (a
  transcription without a letter or a digit never reaches the agent, and the drop is logged), and
  the page's microphone mute now really stops uploads instead of only zeroing the gain.
- **Open, owner's call: the floor is absolute, so quiet-but-real speech is dropped.** Measured on
  the live box, a real sentence at rms 0,007 (very quiet, or far from the microphone) is now thrown
  away, while the quietest near-field speech seen so far sits at rms 0,071 and the junk clips the
  floor is meant for sit at rms 0,0005-0,0024. A relative or adaptive
  floor — the level against what this room and this microphone normally deliver — is the way to
  keep the junk out without losing the soft voice, and it is a decision, not a bug.
  Since the rms-only floor of 2026-12-23 this is sharper: the quietest real clip measured sits at
  rms 0,024, only a fifth above the floor, so any further quiet or far speech under rms 0,02 is
  lost and the floor should go relative/adaptive once enough measurement points exist.

## 11. Zwischenmeldungen, damit lange Phasen nicht still sind (owner-raised, not built)

The owner gives an order, sees the agent working, and then hears nothing for a long time: he
cannot tell whether anything is happening. He wants auditable in-between steps, not chatter.

- [ ] **Why the existing activity signal does not reach him.** The bridge already sends an
      `activity` record for every tool it starts (`pi-extension/voice-bridge.ts` near the
      `event.parentToolCallId` filter, line 265), and the server forwards it as something shown
      and never spoken (`serve.py` around line 975). Establish with evidence whether it reaches
      the page at all, whether the page shows it, and for how long it stays. That is the cheap
      half and it may already be only a display gap.
- [ ] **Speak a start, not a play-by-play.** One short sentence when a job begins, one when it
      returns, and nothing between - the owner's words were "in-between steps", but every tool
      spoken aloud would be worse than silence. Decide the threshold: jobs longer than N seconds
      get a start notice; short ones stay silent.
- [ ] **Long jobs get a heartbeat.** A running job that has not reported in M minutes says so
      itself ("still running, no report yet"), because that is exactly the silence he distrusts.
      One line, not a progress percentage.
- [ ] **Failure is never silent.** An aborted or timed-out job must be reported the moment it is
      known, before the next question, not when the topic comes back up.
- [ ] **Where the notice comes from:** the child reports, not the coordinator guessing. The
      coordinator must stay lean, so the heartbeat belongs in the child's own reporting, and the
      coordinator only relays.

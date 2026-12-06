# Future work — recorded, not started

These are architectural changes with open problems. They are written down here so they are
not lost, and deliberately **not** built: each needs research before it can be scoped, and
none of them belongs in the current coordinator plan.

## 1. Speaker recognition — who is talking

Tell apart the people who speak, from the voice alone, so the system knows whose request it is
hearing and can answer the right person.

- Side: **server** — this lives in the audio/speech layer, next to whisper, not on the client.
- Open problems: voice embedding, enrolment, and what to do when a speaker is unknown.

## 2. Address-by-name trigger — the "Pi" checkbox

A checkbox on the page. While it is on, only requests that begin with the agent's name —
"Pi" — are accepted; ordinary conversation is ignored. A way to address the agent by name and
to keep the ear from acting on things said near it.

- Side: **page + server** — the checkbox and the gate live with the speech intake; the agent
  only sees requests that passed the gate.
- Open problems: the trigger word must survive transcription ("Pi" vs. misheard variants), and
  the checkbox state has to reach the server consistently.

## 3. Multi-person transcription with a chat-like context

Transcribe several people speaking, tell the speakers apart by voice — pitch and similar — and
keep enough context to handle requests like a chat thread, so "Pi, what is the weather in
Paris?" from one person is understood inside that person's thread.

- Side: **server + client** — separating and transcribing speakers is server-side speech work;
  keeping per-person context and answering in a thread is client/agent work.
- Open problems: overlapping speech, speaker diarisation, and how per-person context is kept
  and matched to a named request. This is the hardest of the three and builds on 1 and 2.

---

Ordering if they are ever picked up: speaker recognition (1) first, because the named trigger
(2) and the multi-person thread (3) both depend on knowing who is speaking.
# TTS: what could sound less robotic than Piper, and what this box can actually run

Written by a research subagent that had **no network access** (this session starts with
`--no-extensions`, so no search tool is registered - see `docs/AGENT-BRIDGE.md`). Claims are
tagged: `[VERIFIED LOCAL]` was read off this machine's repos and docs; `[UNV-P]` is parametric
knowledge, **not checked against upstream**. Do not act on an `[UNV-P]` licence, VRAM or
latency number without verifying it - the licence question in particular also applies to the
voice file already installed here.

`../pispeech-server/docs/PLAN.md` §2 already ruled Kokoro, XTTS and Chatterbox out of scope for
reasons of its own; this note does not overturn those decisions, it lists what to measure if the
owner wants to reopen them, and what is free to fix first.

---
# TTS research: beating Piper's German on a GTX 750 Ti, self-hosted only

**Status of this document: a ranked hypothesis list, not a verified brief.**

The research run had **no network access** — the web search/fetch tools were not registered for
this session (voice session, no extensions). Per the supervisor's decision, everything below is
written from the researcher's parametric knowledge. Consequences:

| label | meaning |
|---|---|
| `[VERIFIED LOCAL]` | read directly out of this project's own repos/docs on this machine. Trust it. |
| `[UNV-P]` | **UN**verified **p**arametric knowledge: model versions, licences, VRAM numbers, latency numbers, German-quality reputation. Must be re-checked against the upstream repo/Hugging Face card before anyone acts on it. |
| `[INFERENCE]` | the researcher's reasoning from the two above, not a source statement. |

No web citations are given, because none were read. Do not treat any number here as measured.
Section 8 is the verification checklist a networked pass should run; section 8.1 are the three
facts that decide the whole question.

---

## 1. The baseline, as this project already measured it

These are the only solid facts in this document.

| fact | value | source |
|---|---|---|
| current TTS | Piper, `de_DE-thorsten-medium.onnx`, one synthesis per sentence | `pispeech-server/README.md`, `docs/PLAN.md` §1 `[VERIFIED LOCAL]` |
| TTS runs on **CPU**, 0 VRAM | ~13× realtime, both DE+EN voices resident in RAM | `docs/ARCHITECTURE.md` (Decisions), `docs/GOALS.md` (Hard constraints) `[VERIFIED LOCAL]` |
| Piper synthesis cost measured on this box | 0.7–1.1 s for a 3–5 s sentence; first audio ≈ 220 ms synth + fetch | `docs/PLAN.md` §0, §4 `[VERIFIED LOCAL]` |
| end-to-end today | cut → first spoken sentence 2.6–2.7 s (agent's own first token ≈ 1.1–1.4 s of it) | `docs/GOALS.md` (Goals), `docs/PLAN.md` §0 `[VERIFIED LOCAL]` |
| GPU | GTX 750 Ti, 2048 MiB total, **compute capability 5.0**, CUDA 12.4, AgentDVR holds ~400 MiB, ≈1.5 GB usable | `docs/GOALS.md` (Hard constraints), `docs/PLAN.md` §1 `[VERIFIED LOCAL]` |
| whisper.cpp on that card | must be built `-DCMAKE_CUDA_ARCHITECTURES=50` (or `native`) — i.e. sm_50 **is** still buildable for whisper.cpp/CUDA 12.4 today | `docs/GOALS.md` `[VERIFIED LOCAL]` |
| STT VRAM to share | one multilingual whisper `small` q5_1 ≈ 520 MiB (was 1143 MiB for three servers) | `docs/PLAN.md` §0 phase 4, `README.md` `[VERIFIED LOCAL]` |
| **CPU has AVX but no AVX2**, 4 cores, i5-2500K (Sandy Bridge), AgentDVR eats ~45 % of one core | every published CPU benchmark overstates this machine; project rule D7 = "measure, don't trust" | `docs/PLAN.md` §1, §2 D7 `[VERIFIED LOCAL]` |
| 15 GB RAM total, ~5 GB free right now | operator-supplied constraint | task brief `[VERIFIED LOCAL]` as a constraint |
| already-decided non-goals | Kokoro / XTTS / Chatterbox explicitly excluded *as default TTS*; "cloud anything" is a non-goal | `docs/PLAN.md` §2 (out of scope), `docs/GOALS.md` (Non-goals) `[VERIFIED LOCAL]` |
| project's own recorded reason | "There is no bilingual piper voice, **and Kokoro has no German voice**" | `docs/PLAN.md` §2 D2 `[VERIFIED LOCAL]` (that the note exists is verified; that the Kokoro claim is still true is `[UNV-P]`) |

**Two structural causes of "robotic" that are visible in this codebase, independent of the model** `[VERIFIED LOCAL]`:

1. `docs/PLAN.md` bug **B8**: the client bridge cuts answers into sentences at `". "`. So every
   synthesis is a clause-sequence with no comma-level or clause-level phrasing control, and each
   sentence is synthesized **alone** — no model can build prosody across sentence boundaries
   because it never sees the next sentence. `docs/ARCHITECTURE.md` → *Languages* confirms TTS
   picks a voice *per sentence*.
2. The page plays the returned PCM through a plain `GainNode` only
   (`web/index.html`: `outputVolume()` → `outputGain` → `destination`). There is **no EQ, no
   compression, no normalisation** anywhere in the playback path; `fetchSpeech()` builds the
   buffer at `X-Sample-Rate` (default 22050) inside the full-rate playback `AudioContext`.

---

## 2. The hard constraint: what "compute capability 5.0" actually costs

This is the question the owner asked to be answered without hedging. Everything in this section
is `[UNV-P]` + `[INFERENCE]` and is **verification item #3** (section 8.1).

- **GM107, Maxwell 1st gen, CC 5.0, 2 GB GDDR5, ~60 W.** No tensor cores. No `bf16`
  (`bf16` needs Ampere, CC 8.0+). `[UNV-P]`
- **`fp16` arithmetic is not natively supported on CC 5.0.** Native half-precision arithmetic
  arrived with Pascal (CC 6.x); Maxwell 1.0 can at best store halves and emulate the math. The
  practical symptom in PyTorch is not "slow" but **hard failure**: `matmul1D`/cuBLAS
  `CUBLAS_STATUS_NOT_SUPPORTED`, cuDNN "HALF not supported", or `BFloat16 did not match` the
  moment a model or a pipeline calls `.half()` / `dtype=bfloat16`. `[UNV-P]` → **this kills
  fp16/bf16 as a way to squeeze a big model into 2 GB. It is not a slowdown, it is a wall.**
- **PyTorch prebuilt wheels and sm_50.** `[UNV-P]` Recent CUDA-12.x PyTorch wheels are built for
  a minimum compute capability that has been moving upward (7.0 in some builds is the rumour to
  check); and CUDA 13 is reported to have dropped Maxwell/Pascal/Volta entirely. **Verify with
  one command on adelicious** rather than trusting this line:
  ```sh
  python3 -c "import torch,sys;print(torch.__version__, torch.version.cuda);print(torch.cuda.get_arch_list());print(torch.cuda.get_device_capability())"
  ```
  If `sm_50` is **not** in `get_arch_list()`, every PyTorch-based candidate below runs on the
  CPU by default and, if forced to the GPU, fails with
  `CUDA error: no kernel image is available for execution on the device`. That single string in
  someone's traceback is the fastest way to settle this for each engine.
- **Triton is a second, separate wall.** `[UNV-P]` Triton-based kernels (used by several
  LLM-TTS stacks and by `torch.compile`) require a newer architecture than Maxwell; CC 5.0 is
  reported unsupported. Any engine whose fast path is a Triton kernel has no fast path here at
  all. `[INFERENCE]`
- **ONNX Runtime is the friendly path.** Piper already runs here (CPU) at 13× realtime, and
  whisper.cpp compiles for sm_50 today `[VERIFIED LOCAL]`. `[INFERENCE]` The pattern is:
  *ONNX/C++/GGUF runtimes with an explicit sm_50 build survive; PyTorch + Hugging Face
  "pipeline(...)" stacks mostly do not.* `[UNV-P]` for the general claim, `[VERIFIED LOCAL]`
  for the two instances.
- **CPU-only is not free either:** no AVX2 (Sandy Bridge). ONNX Runtime and Piper cope (that is
  measured). PyTorch CPU wheels and anything JIT-built for `x86-64-v3` can `SIGILL`
  ("Illegal instruction") — the project already anticipated exactly this trap for the STT
  candidates in `docs/PLAN.md` §5 phase 5 ("First check that the sherpa-onnx CPU wheel runs at
  all on a CPU without AVX2. An illegal instruction removes all three CPU candidates").
  `[VERIFIED LOCAL]` for the risk framing, `[UNV-P]` for which TTS wheels trip it.

### Which candidates are realistic on THIS card

| verdict | candidates | why (`[UNV-P]`, `[INFERENCE]`) |
|---|---|---|
| **runs today, no new hardware** | Piper (current), Piper `thorsten-high`, `piper1-gpl` *if* a `de_DE` weight exists, sherpa-onnx VITS/Matcha-class ONNX | same engine class as what already works: ONNX Runtime / VITS, ~50–200 M params, CPU |
| **probably CPU-only here, and only barely** | Kokoro-82M ONNX (if a German voice exists at all), Matcha-TTS ONNX | 82 M–~40 M params is small enough to be plausible on 4 old cores; the blocker is *German voices*, not speed |
| **needs fp16/bf16 or ≥4 GB → not on a 750 Ti, full stop** | XTTS v2, F5-TTS, E2-TTS, Chatterbox, OpenAudio S1-mini / Fish Speech, CosyVoice 2, VibeVoice, VoxCPM, StyleTTS2 on GPU, Orpheus, Zonos, Dia, Parler-TTS | 0.3–7 B params, trained/inferring in fp16/bf16, expect 3–16 GB VRAM; on CC 5.0 they either refuse to load or die on `half()` |
| **dead for German regardless of hardware** | MeloTTS, OpenVoice v2 (no DE target lang), Orpheus, Zonos, Dia, ChatTTS, GPT-SoVITS, IndexTTS, VibeVoice | language list does not include German, or English/Chinese only — verify the list, then delete from consideration |

---

## 3. Ranked shortlist — perceived-quality-per-effort, German first

Ranked for **this machine**, not in the abstract. Every licence/VRAM/latency figure is `[UNV-P]`.

### Rank 1 — Prosody + chunking + output-style, no new model (Piper stays)
- **Licence:** n/a (existing Piper voices; **check the voice licence itself**, see §5).
- **German quality vs Piper:** same voice, but this is where the *perceived* gap actually lives.
  `[INFERENCE]`
- **Fits:** yes — CPU, 0 VRAM, zero new RAM. `[VERIFIED LOCAL]` shape of the pipeline.
- **Latency:** unchanged or better (fewer, longer chunks; prefetch already exists per B5).
- **Install shape:** edits in `pi-extension/voice-bridge.ts` (cut on `,;:—()` and
  subordinate-clause boundaries, not just `". "`), inserted silence between chunks
  (~80–150 ms comma, 250–400 ms sentence), a per-request `length_scale` (~1.05–1.12 → calmer),
  and Piper's `noise_scale_w` raised a little for more intonation variance.
- **Main risk:** chunking too small makes it worse, not better — a 3-word chunk has *no* prosody
  at all. Needs an A/B by ear, on German, with the real agent text. `[INFERENCE]`

### Rank 2 — Piper voice upgrade: `de_DE-thorsten-high` vs `medium`, and the other German voices
- **Licence:** `[UNV-P]` the Thorsten German dataset/voice is reported **CC-BY-NC-SA** and the
  `de_DE-mls-medium` voice derives from the Coqui MLS German corpus (reported **CC-BY-NC**).
  If that holds, "self-hosted, personal, non-commercial" is fine but the voice is **not** a
  clean-licence asset — flag it in `docs` rather than assume CC0. **This is exactly the kind of
  line that gets glossed over; it must be read off the model card.**
- **German quality vs Piper:** same family, so expect *finer* not *different*: clearer
  high-end, slightly better rhythm; it will **not** close the gap to a cloud voice by itself.
  `[INFERENCE]`
- **Fits:** CPU; `high` is a larger VITS — needs a measured RT check on this no-AVX2 CPU. The
  project already set the acceptance rule: switch only if first audio grows by ≤ 150 ms
  (`docs/PLAN.md` §5 phase 8). `[VERIFIED LOCAL]` that the rule exists.
- **Latency:** unknown until measured on this box; phase 8's gate is the right one.
- **Install shape:** already installed by `install.sh`'s voice download step — one voice id in
  config, plus `aria2`/`hf` download of a bigger `.onnx`.
- **Main risk:** it is a Piper VITS. If the complaint is "robotic *model*", this is a 10–20 %
  improvement, and the owner may hear it as nothing. `[INFERENCE]`

### Rank 3 — Kokoro-82M (ONNX) — *only if* a German voice exists, else delete
- **Licence:** `[UNV-P]` code reported **Apache-2.0**; weight licence reported permissive as
  well, but the "MIT weights" claim has been disputed in the past — read the HF repo's licence
  field and any `LICENSE` inside the weights repo.
- **German quality vs Piper:** `[UNV-P]` and `docs/PLAN.md` D2 `[VERIFIED LOCAL]` both say
  **there is no `de` voice**; Kokoro's supported language list is recalled as en (several
  accents), ja, zh, es, fr, it, pt, hi, bn. **If that is still true, Kokoro is out for a German
  assistant** and the whole question is moot. Verify this first, it is one page.
- **Fits:** `[UNV-P]` ~82 M params, ~300–350 MB weights, ONNX export exists → the *only*
  non-VITS-class option plausibly fitting 2 GB or CPU.
- **Latency:** `[UNV-P]` widely reported as very fast (sub-second first audio on CPU/GPU), which
  is why it keeps getting recommended.
- **Install shape:** ONNX Runtime + espeak-ng phonemiser; a python version modern enough
  (`>=3.9`) and `onnxruntime` wheel — fine here.
- **Main risk:** two independent risks — no German voice at all, or a community "German"
  voice that is a cross-lingual hack with a heavy accent. Either one ends the line. `[INFERENCE]`

### Rank 4 — XTTS v2 (Coqui TTS) — the quality class that *would* satisfy the owner, on a new GPU
- **Licence: flag loudly.** `[UNV-P]` `coqui.ai`'s **TTS code** is reported MPL-2.0, but the
  **XTTS v2 weights are Coqui Public Model License (CPML) = non-commercial**. Coqui the company
  shut down (reported early 2025); a maintained community fork of the *code* is reported at
  `idiap/coqui-ai-TTS`. Weights licence unchanged. Personal self-hosting is within CPML; any
  "product" use is not. `[UNV-P]`
- **German quality:** `[UNV-P]` German is one of XTTS v2's 17 supported languages and its German
  zero-shot cloning is generally regarded as clearly more natural than Piper — but it is also
  known for **German prosody drift, swallowed clause endings and instability on long
  sentences**, and it needs a short reference clip whose accent leaks into the output. `[UNV-P]`
- **Fits:** **not on a 750 Ti.** `[UNV-P]` reported ~2–4 GB VRAM for inference, and the
  reference-encoder/speaker-encoder + vocoder stack uses fp16 paths → CC 5.0 wall (§2). On CPU:
  far too slow for conversation on a 4-core Sandy Bridge. `[INFERENCE]` → **needs-new-GPU.**
- **Latency:** `[UNV-P]` ~1–2 s+ first chunk on a modern GPU; not a streaming design by default
  (it emits a whole utterance; sliding-window/`stream` modes exist but add seams). `[UNV-P]`
- **Install shape:** `[UNV-P]` PyTorch + a pinned old `torch`/`numba`/`transformers` combination
  — this is the historically most painful install in this space; plus `TTS` pulls a large
  dependency tree. Model ≈ 1.8–2 GB download; several GB of RAM for the process → the "5 GB
  free RAM alongside whisper.cpp" budget is tight but plausible.
- **Main risk:** licence (non-commercial) + install rot + it will not run on the present card.
  Three reasons it was already excluded in `docs/PLAN.md` §2 `[VERIFIED LOCAL]`.

### Rank 5 — F5-TTS / E2-TTS (flow-matching) — best German ceiling among "current open" models, heaviest risk
- **Licence:** `[UNV-P]` code reported **MIT**, but the released checkpoints were trained on the
  **Emilia / Emilia-Large corpora, reported CC-BY-NC** ⇒ the *weights* are effectively
  research/non-commercial. Read the checkpoint card, not the code licence. The community
  multilingual checkpoint (reported Common Voice based) is the one that would contain German.
- **German quality:** `[UNV-P]` German is in the multilingual set; reported as very natural in
  short sentences with occasional artifacts/mispronunciation and instability — and, like XTTS,
  strongly dependent on the reference clip.
- **Fits:** **needs-new-GPU.** `[UNV-P]` ~1 GB model, fp16 inference, needs ~4–8 GB VRAM; NFE
  32 steps × CFG makes it compute-hungry; some recipes want flash-attention/Triton → CC 5.0 wall
  (§2). `[INFERENCE]`
- **Latency:** `[UNV-P]` not streaming; first audio typically > 1 s even on a good GPU. Bad fit
  for a live conversation loop that already has a 2.6 s budget.
- **Install shape:** PyTorch + `torchaudio`, a Gradio demo app by default → needs a real server
  wrapper to fit `POST /tts`'s raw-PCM contract.
- **Main risk:** licence clarity of the weights + latency + no streaming. High effort.

### Rank 6 — Chatterbox (Resemble AI), multilingual edition
- **Licence:** `[UNV-P]` repo reported **MIT** (weights included) — the most commercially
  permissive of the "big" ones, but verify whether MIT covers the weights and what the training
  data terms are.
- **German quality:** `[UNV-P]` the multilingual release is reported to cover ~23 languages
  including German, with an "exaggeration/stability" control; reputation for expressiveness is
  good, reputation for German *specifically* is thin. Verify against user reports, not the
  README.
- **Fits:** **needs-new-GPU** `[UNV-P]` (~0.5 B params, reported ~2–4 GB VRAM, fp16; CPU/MPS
  paths exist but are slow; Triton/fast kernels assume modern CC).
- **Latency:** `[UNV-P]` roughly real-time-ish on a 4090-class card, not on this card.
- **Install shape:** PyTorch, `chatterbox` package, download of ~1–2 GB weights.
- **Main risk:** the one to re-check first for **newer replacements** — the vendor has moved on
  to a newer Chatterbox line, so "which version supports de and under what licence" is a moving
  target. `[UNV-P]`

### Rank 7 — StyleTTS2 with a German fine-tune (only if a checkpoint actually exists)
- **Licence:** `[UNV-P]` code reported **MIT**; the released English checkpoints/vocoder reported
  MIT as well — the cleanest licence story in the list *if* that holds for the checkpoint
  someone fine-tuned.
- **German quality:** `[UNV-P]` official release is **English only**; German exists only as
  community fine-tunes on German corpora. Quality ranges from "surprisingly good" to "accented
  gibberish"; the dataset licence (many German corpora are NC, e.g. the Thorsten/MLS sets) rides
  along.
- **Fits:** `[UNV-P]` comparatively light for a non-LLM model (plausibly ~2–3 GB fp32 on GPU) —
  the only "big-quality-class" candidate that might *theoretically* be squeezed onto 2 GB in
  fp32, but at CC 5.0 speeds. Treat as needs-new-GPU unless proven otherwise. `[INFERENCE]`
- **Latency:** `[UNV-P]` inference is fast for its class (diffusion steps + ISTIN + HiFi-GAN);
  but it is batch/whole-utterance, not streamed.
- **Install shape:** PyTorch + nltk/espeak based phonemiser + a HiFi-GAN checkpoint; you may have
  to **train** it, which is the real cost.
- **Main risk:** if no maintained German checkpoint exists, this is "train a TTS model yourself"
  — not an option, an adventure.

### Rank 8 — the newer names that look ideal but have a German problem (verify, then likely drop)
All `[UNV-P]`; each needs one line of verification, then it is probably out:

| name | reported shape | the German question to check |
|---|---|---|
| **Fish Speech / OpenAudio S1-mini** | ~0.5 B, streaming-capable, CUDA+Triton | German in the language list? weights licence reported **CC-BY-NC-SA** → non-commercial flag |
| **CosyVoice 2 / CosyVoice-300M** | ~0.5 B, claims ~150 ms first-packet streaming | language list recalled as zh/en/ja/ko/yue — **probably no German** |
| **VibeVoice / VibeVoice-Realtime-0.5B** | MIT-ish, built for streaming TTS at ~300 ms first audio — *exactly* the right shape | recalled as **English + Chinese only**; also needs ≥8 GB for the 1.5 B |
| **VoxCPM** | ~0.5 B, Apache-2.0 reported | is German actually supported or just "multilingual tokenizer"? |
| **Kani TTS** | small, multi-language, claims permissive licence for commercial use | is German really in the 14-language list, and how good? |
| **Parler-TTS Mini (v2)** | ~0.9 B, style-prompted | multilingual claim incl. German? base-model licence chain (it is built on a model reported non-commercial) |
| **Spark-TTS, MegaTTS 3, Higgs Audio v2, Llasa** | 0.5–8 B | zh/en-first; German unlikely; VRAM 8 GB+; Higgs weights reported non-commercial |
| **GPT-SoVITS** | MIT, popular zero-shot | supported set recalled as zh/en/ja/ko/yue — German likely unsupported |
| **MeloTTS** | **MIT code and weights** — cleanest licence here | language list recalled as en/zh/ja/kr/fr/es/ru → **no German**: drop |
| **OpenVoice v2** | reported MIT | target-language list recalled without German; cross-lingual clone of German is unproven |
| **Dia** | English dialogue TTS | no German: drop |
| **Zonos (Zyphra)** | 1.6 B | recalled as en/ja; and the *weights* licence has been conditional/research in Zyphra releases |
| **Orpheus (Canary 1B/3B)** | LLM-TTS, Apache for the Mistral-based one, **Llama community licence** for the 3B | English-first; 3B fp16 ≈ 7 GB VRAM: impossible here |
| **piper1-gpl (OHF-Voice)** | GPL-2.0 re-implementation of Piper, newer training | does a **`de_DE`** model exist, and is it any better than `thorsten-high`? Cheap to check, same runtime → **highest value-per-minute check on this list** |
| **sherpa-onnx (k2-fsa)** | Apache-2.0 ONNX runtime for VITS / Matcha / Kokoro, with streaming API | which **German** models it will actually load; whether its wheels run on a no-AVX2 CPU |

**Dropped on principle, not on evidence:** any hosted API (OpenAI gpt-4o voice, Azure/Google/
ElevenLabs), and anything requiring a licence you cannot read. `[VERIFIED LOCAL]` — "cloud
anything" is a non-goal in `docs/GOALS.md`.

---

## 4. The two non-model levers (honest assessment)

### 4.1 Prosody, pauses, chunking — most of the perceived gap, and the cheapest
`[INFERENCE]` from `[VERIFIED LOCAL]` code state + `[UNV-P]` general practice:

- **The single biggest lever in this codebase is B8**: cutting only at `". "`. German sentences
  are long and verb-final in subordinate clauses; a model that sees
  `"…, weil das Modell auf dem Server läuft."` as one blob, and `"Ich hab's"` + `"geprüft"` as
  two, both sound wrong. Fix: **punctuation-aware chunking** with a minimum chunk size (~40–60
  chars / ≥ 5 words), splitting at `, ; : — (` only when the piece is long enough, and never
  inside a clause.
- **Insert pauses yourself.** Concatenating separately-synthesized sentences loses
  cross-sentence prosody, so buy back the rhythm with explicit silence: ~80–150 ms after a comma,
  ~250–400 ms at a sentence end, ~500 ms at a paragraph. This is what SSML `<break>` does; without
  SSML you do it in the PCM by inserting zero samples in `tts/worker.py` (the API already returns
  raw PCM + `X-Sample-Rate`, so it is one `np.zeros` away). `[INFERENCE]`
- **Rate and variation knobs.** `[UNV-P]` Piper/VITS exposes `length_scale` (speed),
  `noise_scale` and `noise_scale_w` (duration/intonation variance). Slowing to ~1.05–1.1 and
  raising `noise_scale_w` measurably reduces the "machine-gun flat" impression; too far and it
  gets slurred/warbled. There is no SSML in Piper; rate/pause is per-request parameters + your
  own silence, nothing more. `[UNV-P]`/`[INFERENCE]`
- **Make the *text* speakable.** The LLM is part of the prosody chain: short sentences, real
  punctuation, no bullet-list reading, numbers written out for DE (`speakable()` in
  `web/index.html` already strips fences/markdown and cuts machine-footer labels `[VERIFIED LOCAL]`;
  extend the voice prompt so answers are written for the ear). Big perceived gain, zero cost.
- **Whole-answer synthesis vs per-sentence.** `[INFERENCE]` The reason a cloud voice sounds
  "connected" is partly that it gets a whole paragraph and returns a continuous stream. A model
  that takes the whole answer (XTTS/F5/Chatterbox) will always beat a per-sentence VITS on
  rhythm — but that conflicts with the prefetch/stop design in `web/index.html`. Worth naming as
  a real trade-off, not a free win.

### 4.2 Post-processing — real, but smaller than 4.1, and one false lead to kill
- **Kill the echoCancellation theory.** `[VERIFIED LOCAL]` `web/index.html` requests
  `{ echoCancellation: true, noiseSuppression: true, autoGainControl: true }` **on the
  microphone** (`getUserMedia`), i.e. on the *input* path to whisper. Playback is
  `BufferSource → outputGain → destination` with no effects at all. So AEC/NS/AGC cannot be
  making the TTS sound thin — **it is not the cause of the complaint**. It does matter for
  barge-in/echo handling, which is a different problem.
- **Sample rate is handled, and there is one live trap.** `[VERIFIED LOCAL]` Playback builds the
  buffer at the model's native rate (default 22050) inside a **separate full-rate
  `AudioContext`**, and the 16 kHz context is deliberately only for the microphone
  (`openCapture()`), with a comment saying exactly why ("Playback keeps its own full-rate
  context … so the voice is not band-limited"). `[INFERENCE]` The trap: any future change that
  moves playback into the 16 kHz capture context, or synthesises *at* 16 kHz, will make the voice
  audibly telephone-like. If a future model emits 16 kHz (many LLM-TTS do), that alone will be
  heard as "worse than Piper".
- **What actually helps warmth, cheaply:** `[UNV-P]` `[INFERENCE]`
  - resample once, well (soxr/`ffmpeg -resample`-quality, or let the browser do it — it is
    already doing it; don't resample twice);
  - **tone it down, don't brighten it**: the harshness of VITS/vocoder output sits in the top
    octave; a gentle low-pass (~8–10 kHz) plus a **+1…2 dB low-shelf at 150–250 Hz** reads as
    "warmer, less metallic";
  - **normalise level** (~ −16…−14 LUFS, peak ≤ −1 dBFS) so sentences don't jump in loudness, and
    a light compressor to tame plosive peaks;
  - these are 3–5 lines in the page — a `BiquadFilterNode` (lowshelf) + `DynamicsCompressorNode`
    in front of `outputGain`, or server-side `ffmpeg`/`sox` on the PCM. **Do it in one place**
    (server-side is better: it also fixes `tools/talk.py` and `POST /tts` consumers).
- Expected effect `[INFERENCE]`: 10–25 % of the perceived gap, real but not the headline. It is
  worth doing *because it is nearly free*, not because it is the answer.

---

## 5. Licence flags — read this before any install
All `[UNV-P]`; each is a "read the LICENSE / model card and paste the SPDX id into the docs" task.

| asset | reported licence | why it matters |
|---|---|---|
| **XTTS v2 weights** | **Coqui Public Model License — non-commercial** | the model the owner probably wants; not clean for anything beyond personal use; upstream company shut down, so the licence will never be "fixed" |
| **Coqui TTS code** | reported MPL-2.0 (maintained fork `idiap/coqui-ai-TTS`) | code ≠ weights; don't let the repo badge hide the CPML weights |
| **F5-TTS / E2-TTS** | code MIT; **checkpoints trained on Emilia, reported CC-BY-NC** | the MIT badge covers the code only |
| **Fish Speech / OpenAudio, Higgs Audio, Zyphra weights** | reported CC-BY-NC-SA / conditional research licences | same pattern |
| **Orpheus 3B** | reported **Llama 3.2 Community License** (1B Mistral-based reported Apache) | derivative-work and use restrictions ride along |
| **Piper `de_DE` voices** | `thorsten*` reported **CC-BY-NC-SA**; `de_DE-mls-medium` from MLS German, reported CC-BY-NC | **you may already be shipping an NC voice today** — check the `MODEL_CARD` next to the `.onnx` and record it, the same way `docs/PLAN.md` §5 phase 5 already demands "Check each model's licence on its model card" |
| **`en_US-lessac`** | project note: dataset licence "reported restrictive; check the `MODEL_CARD`" | `[VERIFIED LOCAL]` — that flag is already open in `docs/PLAN.md` §5 phase 8 |
| **Kokoro, StyleTTS2, MeloTTS, OpenVoice v2, Chatterbox, sherpa-onnx, `piper1-gpl`** | reported Apache-2.0 / MIT / GPL-2.0 respectively | the genuinely clean corner of the field — which is why `piper1-gpl` + a German model, if it exists, is the highest-value five-minute check |

---

## 6. Hardware reality check `[UNV-P]` (prices are recall, not quotes — check idealo/Ebay/Kleinanzeigen)

- **Minimum "this will actually work comfortably" card:** **≥ 8 GB VRAM and CC ≥ 7.5**, i.e.
  RTX 3060 **12 GB** (used ≈ €180–250, new ≈ €280–330). 12 GB beats 8 GB because XTTS/F5/
  Chatterbox live with fp16 + reference audio + CUDA context, and the whisper model can then move
  to the same card instead of the CPU. `[INFERENCE]`
- **Comfortable:** RTX 4060 Ti **16 GB** (≈ €400–470 new) or used RTX 3090 24 GB (≈ €550–700) —
  the latter is the only used card where "run everything, fp16/bf16, no thought" is true.
- **Cheap-but-trap options to name explicitly:** used **Tesla P40 24 GB** (≈ €120–250): huge
  VRAM, but **Pascal — no `bf16`, and fp16 throughput is crippled** ⇒ you get VRAM without the
  precision that modern TTS needs, plus cooling/power-mod work. Also: **RTX 30/40-series cards
  frequently require UEFI boot**, and this box is a ~2012 i5-2500K platform (BIOS/CSM risk), the
  PSU may lack an 8-pin and the 550 W headroom, and the case may be SFF. **Verify before
  ordering anything.** `[INFERENCE]`
- **Do not buy a "bigger Maxwell/Pascal" card.** The blockers are architecture features
  (`bf16`, tensor cores, supported kernel builds), not only VRAM. `[INFERENCE]`
- **The GPU purchase also solves the sharing problem:** today whisper `small` (≈520 MiB) + a
  ~400 MiB AgentDVR resident hold the card; `docs/GOALS.md` explicitly makes "nothing else may
  compete for the card" a hard constraint `[VERIFIED LOCAL]`. A 12 GB card makes the VRAM question
  disappear entirely and lets `docs/PLAN.md` phase 5's whisper `medium`/`large-v3-turbo` accuracy
  options run too. `[INFERENCE]`
- **Is CPU-only enough to beat Piper noticeably without buying anything?**
  `[INFERENCE]` — **Mostly no, with two exceptions.** CPU-only TTS today means the VITS/Matcha/
  Kokoro weight class, i.e. exactly Piper's own family, on a 4-core no-AVX2 CPU that is already
  carrying AgentDVR (project rule D7 exists because this machine is slower than any published
  benchmark). The honest "free" wins are therefore: (1) section 4.1 prosody/chunking,
  (2) the better Piper German voice you already have a download for, (3) section 4.2 EQ/
  normalisation. A 0.5 B model on CPU will not give conversational first-audio on this box.
- **Third door worth mentioning:** a second, small, *modern* host for TTS only (a used SFF PC or
  a mini-PC with a modern 8-core i5/Ryzen, ≈ €150–300) is likely **cheaper than a GPU swap and
  carries no BIOS/PSM/PSU risk**, and `serve.py`'s `POST /tts` contract is a URL — a second TTS
  host is a one-line change in `tts/`. `[INFERENCE]` Whether CPU-only Kokoro-class on a modern
  CPU beats Piper-on-Sandy-Bridge is exactly the measurement the project's own D7 rule demands.

---

## 7. Recommended path (≤ 3 steps, cheapest first)

1. **Free, one evening: fix the delivery, not the model.** Punctuation-aware chunking with a
   minimum chunk size (kill B8's `". "` only), explicit inter-chunk silence in `tts/worker.py`,
   `length_scale` ≈ 1.05–1.10 + a small `noise_scale_w` raise, server-side loudness normalise +
   mild low-shelf/low-pass, and a voice-prompt rule that answers are written *for the ear*.
   Then re-run `tools/talk.py` + `GET /timings` and listen. **Accept only if it measurably moves
   the owner's impression.**
2. **Free, and only if step 1 is not enough: A/B the German Piper voices** (`thorsten-high` vs
   `medium`, plus whatever other `de_DE` weights exist, plus `piper1-gpl` *if* a German model
   exists) under the project's own existing gate — first audio may grow by ≤ 150 ms
   (`docs/PLAN.md` §5 phase 8). Record the voice licence next to the file while you are there.
3. **Paid, if 1–2 don't clear the bar: buy 12 GB and fp16/bf16, not "more megabytes".** RTX 3060
   12 GB used is the floor; then benchmark **XTTS v2 vs F5-TTS vs Chatterbox** on *German*
   sentences with the real latency contract, in that order of install ease. Move whisper to the
   same card. Do **not** buy anything before step 1 is measured — if the owner's complaint was
   mostly prosody, a €300 card is a very expensive comma.

## What is **not** achievable on a GTX 750 Ti (stated plainly)
- **No** fp16/bf16 model of the XTTS/F5/Chatterbox/CosyVoice/OpenAudio/VibeVoice class will run on
  this card. `[UNV-P]`/`[INFERENCE]` Not "slowly" — the precision is absent (CC 5.0, tensor cores
  and `bf16` are later architectures) and 2 GB is below the model+context size anyway. If sm_50 is
  missing from the installed wheel's arch list, the symptom is
  `no kernel image is available for execution on the device`; if it is present, the `half()` call
  is what fails. Verify which of the two you get (command in §2).
- **No** Triton-kernel fast path on this card (reported modern-CC only) ⇒ engines whose speed
  depends on Triton or `torch.compile` have no speed at all here. `[UNV-P]`
- **No** meaningful CPU fallback for 0.3 B+ models: 4 cores, no AVX2, ~45 % of one core already
  busy. `[VERIFIED LOCAL]` for the CPU facts; `[INFERENCE]` for the verdict.
- **Cannot** free the full 2 GB by moving whisper to CPU and expect a big TTS to fit: whisper on
  CPU was measured as losing badly here (`docs/PLAN.md` §5), and 2 GB still isn't enough for the
  models in question. `[VERIFIED LOCAL]` for the measurement conclusion.
- **Therefore:** the "sounds like gpt-4o voice" tier is **out of reach without new hardware.**
  On this box the achievable answer is step 1+2. `[INFERENCE]`

---

## 8. Verification checklist for the networked pass

### 8.1 The three facts that decide everything
1. **Licence — what is the SPDX licence of the *weights*, for each German-capable candidate?**
   Specifically: XTTS v2 (is it CPML / non-commercial?), F5-TTS community multilingual checkpoint
   (Emilia/Common Voice terms), Kokoro (MIT or not), `piper1-gpl` (GPL-2.0 code, and the licence
   of every `de_DE` weight it ships), and the **already-installed** `de_DE-thorsten-medium.onnx`
   + `de_DE-thorsten-high` model cards. Paste the licence string, not a summary.
2. **Minimum VRAM / precision — what does each engine *actually* need at fp32 vs fp16, and does
   it have a CPU or ONNX path at all?** Per candidate: model download size, resident RAM, peak
   VRAM at fp32, whether `bf16`/`fp16` is required or optional, and the smallest published
   hardware anyone reports it working on.
3. **Compute capability 5.0 / sm_50 — supported or refused, per engine, on today's releases.**
   Run on adelicious:
   ```sh
   python3 -c "import torch;print(torch.__version__, torch.version.cuda);print(torch.cuda.get_arch_list());print(torch.cuda.get_device_capability())"
   nvidia-smi --query-gpu=driver_version,memory.total --format=csv
   ```
   Then per candidate grep upstream issues for `sm_50`, `compute capability 5.0`, `Maxwell`,
   `no kernel image`, `CUBLAS_STATUS_NOT_SUPPORTED`, `HALF not supported`, `BFloat16 did not
   match`, `not implemented for 'Half'`. Record *supported / refused-on-load / runs-but-CPU*.
   Also settle: does CUDA 13 (and the current PyTorch wheel line) still build for sm_50, i.e.
   does the whisper.cpp `-DCMAKE_CUDA_ARCHITECTURES=50` recipe in `docs/GOALS.md` have an expiry
   date? `[VERIFIED LOCAL]` that it works today with CUDA 12.4.

### 8.2 Per-candidate one-liners to verify
| candidate | the exact question |
|---|---|
| **Kokoro-82M** | Does the current release contain **any** `de`/`de-DE` voice (check the voice list, not the README language claim)? Does an ONNX port with German exist, and is the weight licence MIT/Apache? |
| **`piper1-gpl`** | Does a `de_DE` model exist, which one, under what licence, and is it audibly better than `thorsten-high`? (same runtime → drop-in) |
| **Piper "high quality"** | Do any high-quality Piper variants exist for **German**, or are they English-only? |
| **XTTS v2** | Exact CPML clause list; realistic fp32 VRAM; any *streaming* mode with first-audio < 1 s; does the `idiap` fork install on current torch? |
| **F5-TTS / E2-TTS** | Which checkpoint contains German; its licence; measured first-audio on a 12 GB card; is there any official ONNX/Triton-free path? |
| **Chatterbox** | Current version + its licence; is `de` in the supported list; measured RTF and VRAM; does it need Triton? |
| **StyleTTS2** | Does a maintained, licensed **German** checkpoint exist? (if not: drop) |
| **Matcha-TTS / sherpa-onnx** | Does sherpa-onnx ship a **German** Matcha or VITS model that is not just Piper's own? Do its wheels run on a no-AVX2 CPU? |
| **MeloTTS / OpenVoice v2 / Dia / Zonos / Orpheus / CosyVoice 2 / VibeVoice / VoxCPM / GPT-SoVITS / Kani TTS / Parler-TTS** | One line each: is `de` in the supported-language list, yes/no with a link. Expect most to be "no". |
| **Newer than all of the above** | What was released in the last ~6–9 months with (a) German, (b) ≤ 4 GB VRAM or CPU-friendly, (c) permissive weights? Search for "open weight TTS German 2026", "streaming TTS Apache 2.0 German". |

### 8.3 The measurement the project rule (D7) demands before any purchase
`[INFERENCE]` Extend the existing bench shape (`bench/stt_bench.py`, `docs/STT-BENCH.md`,
`tools/talk.py`, `GET /timings`) into a **TTS bench** on adelicious: one German paragraph, one
German question, one 15-word sentence with a subordinate clause; report
`sentence → first audio ms`, `RTF`, RSS, VRAM, plus a blind 3-way listen (current, step-1-tuned,
candidate). Without that, every VRAM/latency number in this document is worthless on this box.

---

## 9. Contradictions and gaps
- **Contradiction inside this project:** `docs/PLAN.md` §2 lists Kokoro/XTTS/Chatterbox as
  *out of scope* while §5 phase 8 keeps "TTS voices" as an open A/B — i.e. "no new engine, but
  maybe a better voice" is the current, deliberate position. This brief does not override it;
  it only re-opens the question because the owner restated the complaint. `[VERIFIED LOCAL]`
- **Contradiction to resolve in the web pass:** Kokoro is repeatedly recommended online as "the
  best small fast open TTS" while this project records that it has **no German voice**. Both can
  be true (great model, wrong language). This is the highest-value single check. `[UNV-P]`
- **Unverified and load-bearing:** every VRAM figure, every latency figure, every licence id,
  every "German quality in practice" claim in §3 and §6, and all prices. Nothing was fetched.
- **Deliberately not covered:** whether `de_DE-thorsten-high` is already downloaded on adelicious
  (check `models/` / `tts/` on the server), and the actual free-RAM headroom of a candidate
  process — both are one-command local checks, not research.

## 10. Sources
**Kept (read in full, on this machine — the only verified evidence in this document):**
- `pispeech-server/docs/GOALS.md` — hard constraints (750 Ti CC 5.0, CUDA 12.4, sm_50 build flag,
  4 cores, piper 0 VRAM / ~13× realtime), measured latency, non-goals.
- `pispeech-server/docs/PLAN.md` — measured status table (CPU = i5-2500K, no AVX2, AgentDVR load),
  decisions D2/D7, bugs B5/B8, phase 5 licence-check rule, phase 8 voice A/B + ≤150 ms gate.
- `pispeech-server/docs/ARCHITECTURE.md` — per-sentence TTS + language router, prefetch, piper-on-CPU
  decision, failure modes.
- `pispeech-server/web/index.html` — playback chain (gain-only, no EQ), `X-Sample-Rate` handling at
  22050, separate 16 kHz mic context, `echoCancellation/noiseSuppression/autoGainControl` on the
  **input** path.
- `pispeech-server/README.md`, `pispeech-client/README.md`, `pispeech-client/TODO.md` — component
  layout, `/tts` contract, voice list.

**Rejected / not used:** no web sources exist for this run. Any external claim in §3–§6 is
explicitly `[UNV-P]` and carries no citation because none was read.

// Voice bridge: lets agent-pull.py talk to this interactive Pi session, in both directions.
//
//   state/agent-in.log   one request per line, each with an "id": {"text"} a sentence, {"abort"}
//                        Ctrl+C, {"model": "provider/id"}, {"thinking": "low"}, and
//                        {"capabilities": true} - "the api forgot your list, send it again"
//   state/agent-out.log  what this session says: {"text"} per finished sentence (spoken),
//                        {"screen"} per fenced code block (shown, never spoken),
//                        {"step"} per between-note (spoken, never answer content),
//                        {"activity"} per tool started, {"ack": id} once a request is in,
//                        {"final": true, ...} per run, {"models": [...]} what it can answer
//                        with and {"state": {...}} what it is running on right now
//   state/bridge.alive   touched every second: agent-pull only takes work while it is fresh
//
// Neither side needs a socket, a server or a second Pi process: append-only files.
// VOICE_PROMPT names the voice instructions; they are read again before every run, so an
// edit applies to the next turn without /reload.
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const STATE = join(process.env.XDG_STATE_HOME || join(process.env.HOME || ".", ".local", "state"), "voice");
const IN = join(STATE, "agent-in.log");
// exported so the coordinator's child-heartbeat appends to exactly this file, one spelling
export const OUT = join(STATE, "agent-out.log");
const ALIVE = join(STATE, "bridge.alive");
const PROMPT = process.env.VOICE_PROMPT || "";
const POLL_MS = 100; // the delay between a request arriving and pi having it
const ALIVE_MS = 1000;
const SEEN_MAX = 1000; // request ids remembered, so a session that runs for weeks stays flat

// Fenced blocks are for the screen. A sentence is never cut inside one, and while a fence is
// still open nothing after its start is cut at all: its "." are not ends of sentences.
const fenced = (text: string) => {
  let masked = "", open = -1;
  const parts = text.split("```");
  parts.forEach((part, i) => {
    const inside = i % 2 === 1;
    if (inside && i === parts.length - 1) open = masked.length; // unclosed: everything after waits
    masked += (i ? "```" : "") + (inside ? "x".repeat(part.length) : part);
  });
  return { masked, limit: open < 0 ? text.length : open };
};

// A line of its own that starts with the step tag is a between-note the model wants heard
// while work runs: it goes out as {"step"}, so the page speaks it like a sentence but the
// answer rules never touch it and it is never counted as answer text. The tag has to sit on
// the same line as its one short sentence - on a line alone it would be prose.
const STEP_TAG = "[voice-zwischenschritt]";

// The quiet half minute after which a working session gets a standing line; exported so the
// coordinator's child-heartbeat and the tests speak on exactly the same deadline.
export const STEP_HEARTBEAT_MS = 30000;

// What the running children are working on, as short speakable phrases by run id. The
// coordinator fills it from the subagent events (it is the one that sees them); the bridge's
// parent-heartbeat reads it to say WHAT is being built while the child-heartbeat says HOW
// MANY. The event bus carries the task text redacted, so these phrases are the launch label
// or the agent name - never an invented summary.
export const childTopics = new Map<string, string>();

// One finished piece of the answer -> spoken prose, shown blocks and step notes, in order.
const pieces = (chunk: string) =>
  chunk.split("```").flatMap((part, i) => {
    if (i % 2 === 1) return part.trim() ? [{ screen: part.replace(/^[\w+-]*\n/, "").trimEnd() }] : [];
    const records: object[] = [];
    let prose: string[] = [];
    const flush = () => {
      const text = prose.join("\n").replace(/\s+/g, " ").trim();
      if (text) records.push({ text });
      prose = [];
    };
    for (const line of part.split("\n")) {
      const said = line.trim();
      if (!said.startsWith(STEP_TAG)) { prose.push(line); continue; }
      flush();
      const note = said.slice(STEP_TAG.length).replace(/\s+/g, " ").trim();
      if (note) records.push({ step: note });
    }
    flush();
    return records;
  });

const textOf = (message: any) =>
  (message?.content || [])
    .filter((block: any) => block.type === "text")
    .map((block: any) => block.text)
    .join("");

export default function (pi: any) {
  let offset = -1; // -1 until session_start, so a restart never replays old lines
  let ctx: any; // abort needs the event context, kept from the last event we saw
  let streamed = ""; // text already sent out sentence by sentence
  let lastStop = ""; // stopReason of the last assistant message: "error" means the run failed
  let timer: any;
  const delivered = new Set<number | string>(); // request ids already handed to pi
  let runStartedAt = 0, runSawStep = false, runLastBeat = 0, runBeatIndex = 0; // the silence-breaker below
  const out = (record: any) => appendFileSync(OUT, JSON.stringify(record) + "\n");

  // pieces of the model's own answer: a step line it streamed itself suppresses the
  // silence-breaker for the rest of the run - the model is already saying how far it is.
  // This is the ONLY place runSawStep is set: the bridge's own beats and the coordinator's
  // child beats go out() directly, so they never suppress the parent beat.
  const say = (chunk: string) => {
    for (const piece of pieces(chunk)) {
      if ((piece as any).step) runSawStep = true;
      out(piece);
    }
  };

  // Insertion order, so dropping from the front forgets the oldest ids first.
  const remember = (id: number | string) => {
    delivered.add(id);
    if (delivered.size <= SEEN_MAX) return;
    for (const oldest of delivered) {
      delivered.delete(oldest);
      if (delivered.size <= SEEN_MAX / 2) break;
    }
  };

  // Ctrl+C for whatever is running. A stop while pi is idle is a no-op, not an error.
  const stop = () => {
    try {
      ctx?.abort?.();
    } catch {
      // nothing to abort
    }
  };

  // What this session can answer with, so the page can fill its two pickers instead of
  // guessing. Sent once at start; the page keeps "as configured" until it arrives.
  const capabilities = () => {
    try {
      const models = ctx?.modelRegistry?.getAvailable?.() || [];
      out({ models: models.map((m: any) => `${m.provider}/${m.id}`) });
    } catch {
      // no registry yet: nothing to send, the page simply offers no choice
    }
  };

  // What it is running right now. The picker on the page only knows what the page last asked
  // for, which is not the same thing after a /model, a Ctrl+P or a switch from this bridge.
  const status = (thinking?: string) => {
    try {
      const model = ctx?.model;
      out({
        state: {
          model: model ? `${model.provider}/${model.id}` : "",
          thinking: String(thinking || pi.getThinkingLevel?.() || ""),
        },
      });
    } catch {
      // nothing readable yet: the page keeps its placeholder
    }
  };

  // "provider/model" -> the model object pi.setModel() wants. Unknown name: say so out loud
  // rather than silently staying on the old model.
  const applyModel = (name: string) => {
    const slash = name.lastIndexOf("/");
    const model = slash > 0 ? ctx?.modelRegistry?.find?.(name.slice(0, slash), name.slice(slash + 1)) : undefined;
    if (!model) {
      out({ text: `I cannot switch to ${name}, that model is not configured here.` });
      return;
    }
    pi.setModel(model);
    out({ text: `Now using ${name}.` });
    status();
  };

  // The silence-breaker: the owner's complaint is the long quiet minute of a running job, so
  // while a run is active and has sent no step line of its own, the bridge adds one standing
  // sentence every STEP_HEARTBEAT_MS and falls silent the moment the run settles. The timer
  // that checks this runs regardless of the model loop, which is the point: a blocked turn
  // still speaks. A background child that outlives the parent's turn is covered by
  // coordinator.ts - its count-beat is independent of this one and never suppresses it.
  // Four texts each so the half-minute rhythm repeats no words within two minutes; while a
  // child works, the beat names its task instead of staying an empty "es läuft noch".
  const STEP_HEARTBEAT_TEXTS = [
    "Es läuft noch, ich melde mich.",
    "Ich bin noch dran.",
    "Noch etwas Geduld, es arbeitet.",
    "Ich bleibe dran, es dauert noch.",
  ];
  const STEP_HEARTBEAT_TASK_TEXTS = [
    (x: string) => `Ich baue weiter an ${x}.`,
    (x: string) => `${x} arbeitet noch.`,
    (x: string) => `Noch etwas Geduld, es geht um ${x}.`,
    (x: string) => `Der Auftrag ${x} läuft weiter.`,
  ];

  let alive = 0;
  const drain = () => {
    if (Date.now() - alive >= ALIVE_MS) {
      try {
        writeFileSync(ALIVE, String(Date.now()));
        alive = Date.now();
      } catch {
        // the state dir vanished: agent-pull sees pi as gone, which is the truth
      }
    }
    if (runStartedAt && !runSawStep && Date.now() - runLastBeat >= STEP_HEARTBEAT_MS) {
      runLastBeat = Date.now();
      const index = runBeatIndex++ % STEP_HEARTBEAT_TEXTS.length;
      const topic = childTopics.values().next().value; // the first child still working names it
      out({ step: topic ? STEP_HEARTBEAT_TASK_TEXTS[index](topic) : STEP_HEARTBEAT_TEXTS[index] });
    }
    if (!existsSync(IN)) return;
    const size = statSync(IN).size;
    if (offset < 0 || offset > size) offset = size; // fresh start: skip what is already there
    if (size <= offset) return;
    const fd = openSync(IN, "r");
    let text = "";
    try {
      const buffer = Buffer.alloc(size - offset);
      readSync(fd, buffer, 0, buffer.length, offset);
      text = buffer.toString("utf8");
    } finally {
      closeSync(fd);
    }
    const complete = text.lastIndexOf("\n") + 1; // a half-written line waits for the next tick
    offset += Buffer.byteLength(text.slice(0, complete));
    for (const line of text.slice(0, complete).split("\n")) {
      if (!line.trim()) continue;
      let request: any;
      try {
        request = JSON.parse(line);
      } catch {
        continue; // not ours
      }
      const { id, text: said, abort, model, thinking, capabilities: again } = request;
      if (id !== undefined) {
        if (delivered.has(id)) continue; // never twice, whatever happens upstream
        remember(id);
      }
      // Every kind of request is confirmed once pi has it. An unacknowledged one stays marked
      // "not confirmed" on the page forever, and a switch that fails must fail out loud: an
      // exception here would take the timer - and with it the bridge - down.
      try {
        if (abort) stop();
        // the api forgets the model list when *it* restarts; pi is still running and would
        // never offer it again, so it is asked for on the next poll
        else if (again) { capabilities(); status(); }
        else if (model) applyModel(String(model));
        else if (thinking) {
          pi.setThinkingLevel(String(thinking)); // clamped to what the model supports
          out({ text: `Thinking set to ${thinking}.` });
          status(String(thinking));
        } else if (said) {
          // the label tells the model this is transcribed speech, not typing
          pi.sendUserMessage(`[voice] ${said}`, { deliverAs: "steer" });
        }
      } catch (error: any) {
        out({ text: `That did not go through: ${error?.message || error}.` });
      }
      if (id !== undefined) out({ ack: id });
    }
  };

  pi.on("session_start", async (_event: any, c: any) => {
    ctx = c;
    offset = existsSync(IN) ? statSync(IN).size : 0;
    clearInterval(timer);
    timer = setInterval(drain, POLL_MS);
    timer.unref?.();
    capabilities();
    status();
  });

  // changed on the machine itself: /model, Ctrl+P, a keybinding - the page has to follow
  pi.on("model_select", async (event: any, c: any) => {
    ctx = c;
    status();
  });

  pi.on("thinking_level_select", async (event: any, c: any) => {
    ctx = c;
    status(event?.level);
  });

  pi.on("session_shutdown", async () => {
    clearInterval(timer); // a reload starts a new instance; the old one must stop reading
  });

  pi.on("before_agent_start", async (event: any) => {
    if (!PROMPT) return;
    let voice: string;
    try {
      voice = readFileSync(PROMPT, "utf8");
    } catch {
      return; // the file is being edited: this run keeps the last version
    }
    const sections = event.systemPromptOptions?.sections;
    if (sections) {
      sections.voice = voice;
      return;
    }
    return { systemPrompt: `${event.systemPrompt}\n\n<voice>\n${voice}\n</voice>` };
  });

  // a run began: the silence-breaker starts fresh, first line after one quiet minute
  pi.on("agent_start", async (_event: any, c: any) => {
    ctx = c;
    runStartedAt = Date.now();
    runLastBeat = runStartedAt;
    runBeatIndex = 0;
    runSawStep = false;
  });

  pi.on("message_start", async (event: any, c: any) => {
    ctx = c;
    if (event.message?.role === "assistant") streamed = "";
  });

  // Emit every finished sentence while the answer is still being written, so the
  // first one is already being spoken when the rest arrives.
  pi.on("message_update", async (event: any, c: any) => {
    ctx = c;
    if (event.message?.role !== "assistant") return;
    const text = textOf(event.message);
    if (!text || text === streamed) return;
    const { masked, limit } = fenced(text);
    const settled = masked.slice(0, limit);
    const fenceEnd = settled.lastIndexOf("```\n"); // a closed block ends a piece too
    const cut = Math.max(settled.lastIndexOf(". "), settled.lastIndexOf("! "), settled.lastIndexOf("? "),
      settled.lastIndexOf(".\n"), fenceEnd < 0 ? -1 : fenceEnd + 2);
    if (cut < streamed.length) return; // no complete sentence yet
    const fresh = text.slice(streamed.length, cut + 1);
    streamed = text.slice(0, cut + 1);
    say(fresh);
  });

  pi.on("message_end", async (event: any, c: any) => {
    ctx = c;
    const message = event.message;
    if (message?.role !== "assistant") return;
    lastStop = message.stopReason || "";
    // joined exactly like the streaming branch above, or the "rest" slice would be
    // computed against a different string and repeat or drop text
    const rest = textOf(message).slice(streamed.length);
    streamed = "";
    say(rest);
  });

  // What it is doing while it says nothing: shown on the page as "working: bash", never spoken.
  pi.on("tool_execution_start", async (event: any, c: any) => {
    ctx = c;
    if (!event.parentToolCallId) out({ activity: event.toolName });
  });

  // The run is over and pi will not continue on its own: the server may hand this machine
  // the next request. Aborted runs end here too (pi skips agent_before_settle for them).
  pi.on("agent_settled", async (event: any, c: any) => {
    ctx = c;
    runStartedAt = 0; // the run is over: a quiet session after it is not a job running
    out({ final: true, aborted: !!event.aborted, error: lastStop === "error" });
    lastStop = "";
  });
}

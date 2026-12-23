#!/usr/bin/env node
// The pi extension, driven by a fake pi: node test_bridge.mjs (node 22.18+ strips the types).
// Pins: requests reach pi once (as steering, labelled), every request kind is acknowledged -
// including one pi cannot carry out, which is answered out loud instead of killing the
// bridge - an abort is Ctrl+C, a half-written line waits, answers stream sentence by
// sentence, every run ends with a "final", and the voice prompt is read again before each run.
// A [voice-zwischenschritt] line streams as its own step record, and a run that says nothing
// for a half minute gets a standing step every half minute after that, in rotating words,
// until it settles - naming the running child's task once the coordinator has announced one.
// Children that outlive the parent's turn get their own standing step from the coordinator's
// watcher, which writes into the same agent-out.log and never blocks the parent's beat.
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "bridge-"));
process.env.XDG_STATE_HOME = home;
process.env.VOICE_PROMPT = join(home, "prompt.md");
writeFileSync(process.env.VOICE_PROMPT, "speak briefly");
const STATE = join(home, "voice");
const { mkdirSync } = await import("node:fs");
mkdirSync(STATE, { recursive: true });
const IN = join(STATE, "agent-in.log");
const OUT = join(STATE, "agent-out.log");
writeFileSync(IN, JSON.stringify({ id: 0, text: "old, before pi started" }) + "\n");

const { default: bridge, childTopics } = await import("./pi-extension/voice-bridge.ts");
const handlers = {}, sent = [], levels = [];
let aborts = 0, thinkingLevel = "off";
const pi = {
  on: (name, fn) => { handlers[name] = fn; },
  sendUserMessage: (text, options) => {
    if (text.includes("explode")) throw new Error("pi said no");   // must not take the bridge down
    sent.push([text, options?.deliverAs]);
  },
  setThinkingLevel: (level) => { thinkingLevel = level; levels.push(level); },
  getThinkingLevel: () => thinkingLevel,
  setModel: (model) => { ctx.model = model; levels.push(`model:${model.id}`); },
};
const ctx = {
  abort: () => { aborts += 1; },
  model: { provider: "acme", id: "big" },      // what the session runs on when pi starts
  // what the page's two pickers are filled from, and what a switch is looked up in
  modelRegistry: {
    getAvailable: () => [{ provider: "acme", id: "fast" }, { provider: "acme", id: "big" }],
    find: (provider, id) => (provider === "acme" && id === "fast" ? { provider, id } : undefined),
  },
};
bridge(pi);
const tick = () => new Promise((r) => setTimeout(r, 400));
const records = () => existsSync(OUT)
  ? readFileSync(OUT, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const check = (ok, what) => { if (!ok) { console.error("FAIL:", what); process.exit(1); } };

await handlers.session_start({}, ctx);
const keepAlive = setInterval(() => {}, 1000);   // the bridge's own timer is unref'd
appendFileSync(IN, [
  JSON.stringify({ id: 1, text: "open the settings" }),
  JSON.stringify({ id: 1, text: "open the settings" }),   // the same request again
  JSON.stringify({ id: 2, abort: true }),
].join("\n") + "\n" + '{"id": 3, "text": "half');           // not finished being written
await tick();
check(existsSync(join(STATE, "bridge.alive")), "no heartbeat");
check(JSON.stringify(sent) === JSON.stringify([["[voice] open the settings", "steer"]]),
  `delivered ${JSON.stringify(sent)}`);
check(aborts === 1, "the abort was not Ctrl+C");
// an abort is a request like any other: it is confirmed, or the page shows the stop as lost
check(JSON.stringify(records()) === JSON.stringify([
  { models: ["acme/fast", "acme/big"] },            // what this session can answer with
  { state: { model: "acme/big", thinking: "off" } }, // and what it is running on right now
  { ack: 1 }, { ack: 2 },
]), `records ${JSON.stringify(records())}`);

appendFileSync(IN, ' written"}\n');
await tick();
check(sent.length === 2 && sent[1][0] === "[voice] half written", "a half-written line was lost");

// the two pickers on the page: a model that is not configured here is refused out loud, a
// thinking level reaches pi, and both requests are still acknowledged. A request pi cannot
// carry out must end as one spoken sentence and an ack - never as an exception in the timer,
// which would take the whole bridge with it.
const pickers = records().length;
appendFileSync(IN, [
  JSON.stringify({ id: 5, model: "acme/fast" }),
  JSON.stringify({ id: 6, thinking: "low" }),
  JSON.stringify({ id: 7, text: "this one makes pi explode" }),
  JSON.stringify({ id: 8, text: "and this one still arrives" }),
  JSON.stringify({ id: 9, model: "nowhere/nope" }),
].join("\n") + "\n");
await tick();
check(JSON.stringify(records().slice(pickers)) === JSON.stringify([
  { text: "Now using acme/fast." }, { state: { model: "acme/fast", thinking: "off" } }, { ack: 5 },
  { text: "Thinking set to low." }, { state: { model: "acme/fast", thinking: "low" } }, { ack: 6 },
  { text: "That did not go through: pi said no." }, { ack: 7 },
  { ack: 8 },
  { text: "I cannot switch to nowhere/nope, that model is not configured here." }, { ack: 9 },
]), `pickers answered ${JSON.stringify(records().slice(pickers))}`);
check(JSON.stringify(levels) === JSON.stringify(["model:fast", "low"]), `what pi was set to ${JSON.stringify(levels)}`);
check(sent[sent.length - 1][0] === "[voice] and this one still arrives",
  "a failing request stopped the bridge");

// the api forgot the list (it restarted, pi did not): one line asks for it again
const lost = records().length;
appendFileSync(IN, JSON.stringify({ capabilities: true }) + "\n");
await tick();
check(JSON.stringify(records().slice(lost)) === JSON.stringify([
  { models: ["acme/fast", "acme/big"] }, { state: { model: "acme/fast", thinking: "low" } },
]), `a lost model list was not repeated: ${JSON.stringify(records().slice(lost))}`);

// changed on the machine itself: /model and a thinking keybinding have to reach the page too
const manual = records().length;
ctx.model = { provider: "acme", id: "big" };
await handlers.model_select({ model: ctx.model }, ctx);
await handlers.thinking_level_select({ level: "high" }, ctx);
check(JSON.stringify(records().slice(manual)) === JSON.stringify([
  { state: { model: "acme/big", thinking: "low" } },
  { state: { model: "acme/big", thinking: "high" } },
]), `a manual change was not reported: ${JSON.stringify(records().slice(manual))}`);

// an answer streams sentence by sentence, the rest comes with message_end
const msg = (text, extra = {}) => ({ message: { role: "assistant", content: [{ type: "text", text }], ...extra } });
const streamed_from = records().length;
await handlers.message_start(msg(""), ctx);
await handlers.message_update(msg("One. Tw"), ctx);
await handlers.message_update(msg("One. Two. Thr"), ctx);
await handlers.message_end(msg("One. Two. Three.", { stopReason: "error" }), ctx);
await handlers.agent_settled({ aborted: false }, ctx);
const spoken = records().slice(streamed_from).filter((r) => r.text).map((r) => r.text);
check(JSON.stringify(spoken) === JSON.stringify(["One.", "Two.", "Three."]), `spoken ${JSON.stringify(spoken)}`);
const finals = records().filter((r) => r.final);
check(finals.length === 1 && finals[0].error === true && finals[0].aborted === false, "no final, or error lost");

await handlers.agent_settled({ aborted: true }, ctx);
check(records().filter((r) => r.final).pop().aborted === true, "an aborted run did not say so");

// fenced blocks are shown, never spoken, and never cut in the middle; an open fence waits
const before = records().length;
await handlers.message_start(msg(""), ctx);
await handlers.message_update(msg("Here is the command. ```bash\ncurl http://x.y/a. b"), ctx);
await handlers.message_end(msg("Here is the command. ```bash\ncurl http://x.y/a. b\n```\nRun it once."), ctx);
const fresh = records().slice(before);
check(JSON.stringify(fresh) === JSON.stringify([
  { text: "Here is the command." }, { screen: "curl http://x.y/a. b" }, { text: "Run it once." }]),
  `fenced answer became ${JSON.stringify(fresh)}`);

// what pi is doing while it is silent: one line per tool started, none for nested calls
const quiet = records().length;
await handlers.tool_execution_start({ toolName: "bash", toolCallId: "1" }, ctx);
await handlers.tool_execution_start({ toolName: "read", toolCallId: "2", parentToolCallId: "1" }, ctx);
check(JSON.stringify(records().slice(quiet)) === JSON.stringify([{ activity: "bash" }]), "activity lines wrong");

// the step tag: a line of its own becomes a step record - heard on the page, never answer
// content - and the prose around it keeps flowing in order
const stepped = records().length;
await handlers.message_start(msg(""), ctx);
await handlers.message_update(msg("Overgeben.\n[voice-zwischenschritt] Es läuft, der Auftrag meldet sich.\nDanach kommt"), ctx);
await handlers.message_end(msg("Overgeben.\n[voice-zwischenschritt] Es läuft, der Auftrag meldet sich.\nDanach kommt seine Antwort."), ctx);
const steppedOut = records().slice(stepped);
check(JSON.stringify(steppedOut) === JSON.stringify([
  { text: "Overgeben." }, { step: "Es läuft, der Auftrag meldet sich." }, { text: "Danach kommt seine Antwort." },
]), `step lines became ${JSON.stringify(steppedOut)}`);

// the silence-breaker: a run that sends no step line gets a standing sentence after a
// half minute and another one a half minute later - never word for word the same - until it
// settles; a step of the model's own suppresses it entirely (only a real model step may).
// The half minutes are simulated, not slept: the clock jumps ahead of the bridge's own reads
// while its 100 ms timer does the sending.
const beat = records().length;
const realNow = Date.now;
let shift = 0;
const jump = async (minutes = 1) => {
  shift += minutes * 61_000;
  Date.now = () => realNow.call(Date) + shift;
  try { await tick(); } finally { Date.now = realNow; }
};
await handlers.agent_start({}, ctx);
await jump();
check(JSON.stringify(records().slice(beat)) === JSON.stringify([{ step: "Es läuft noch, ich melde mich." }]),
  `the silence-breaker misfired: ${JSON.stringify(records().slice(beat))}`);
await jump();
const beats = records().slice(beat).filter((r) => r.step).map((r) => r.step);
check(beats.length === 2 && beats[1] === "Ich bin noch dran.",
  `two quiet minutes did not bring two beats in other words: ${JSON.stringify(beats)}`);
await handlers.agent_settled({ aborted: false }, ctx);
// a fresh run whose own step arrives early: the minute passes, the bridge adds nothing
const suppressed = records().length;
await handlers.agent_start({}, ctx);
await handlers.message_start(msg(""), ctx);
await handlers.message_update(msg("[voice-zwischenschritt] Der Prüfer meldet sich."), ctx);
await handlers.message_end(msg("[voice-zwischenschritt] Der Prüfer meldet sich."), ctx);
check(JSON.stringify(records().slice(suppressed)) === JSON.stringify([{ step: "Der Prüfer meldet sich." }]),
  `an early step did not stream: ${JSON.stringify(records().slice(suppressed))}`);
await jump();
check(records().slice(suppressed).filter((r) => r.step).length === 1,
  "the silence-breaker fired although a step came");
const settled = records().length;
await handlers.agent_settled({ aborted: false }, ctx);
await jump();
await jump();
check(!records().slice(settled).some((r) => r.step), "a settled run was still treated as working");

// the child-heartbeat: the parent's turn has settled but its async children still run -
// the bridge alone cannot see those and stays quiet, so the coordinator's watcher appends
// one standing step per minute about the children, counts them in German words, stops when
// all are done, and stays out of the way while the parent's own turn runs.
const { watchChildren } = await import("./pi-extension/coordinator.ts");
const childHandlers = {}, childEvents = {};
watchChildren({ on: (n, f) => { childHandlers[n] = f; }, events: { on: (n, f) => { childEvents[n] = f; } } });
await childHandlers.session_start({}, ctx);
await childHandlers.agent_start({}, ctx);                       // the turn that spawns them
childEvents["subagent:async-started"]({ id: "a", agent: "worker" });
childEvents["subagent:async-started"]({ id: "b", agent: "scout" });
childEvents["subagent:async-started"]({ id: "wf", mode: "workflow" }); // counted by its leaves, not twice
await childHandlers.agent_settled({ aborted: false }, ctx);     // parent done, children work on
const childBeat = records().length;
await jump();
check(JSON.stringify(records().slice(childBeat)) === JSON.stringify([{ step: "Zwei Aufträge arbeiten noch." }]),
  `two running children were not heard: ${JSON.stringify(records().slice(childBeat))}`);
childEvents["subagent:process-terminal"]({ runId: "b" });
await jump();
check(JSON.stringify(records().slice(childBeat)) === JSON.stringify(
  [{ step: "Zwei Aufträge arbeiten noch." }, { step: "Ein Auftrag arbeitet noch." }]),
  `a finished child was not subtracted: ${JSON.stringify(records().slice(childBeat))}`);
await childHandlers.agent_start({}, ctx);                       // the parent works again: the bridge speaks
childEvents["subagent:async-started"]({ id: "c", agent: "worker" });
await jump();
check(records().slice(childBeat).filter((r) => r.step).length === 2,
  "the child watcher spoke although the parent's own turn ran");
await childHandlers.agent_settled({ aborted: false }, ctx);
childEvents["subagent:async-complete"]({ runId: "a" });
childEvents["subagent:async-complete"]({ runId: "c" });
await jump();
await jump();
check(records().slice(childBeat).filter((r) => r.step).length === 2,
  "children that are all done were still reported as working");
await childHandlers.session_shutdown({}, ctx);

// the beats are independent: a child beat never blocks the parent's next beat, and while the
// parent's own turn runs the parent beat names what the child is building (the launch label
// from the subagent event - the task text itself is redacted on the bus). Here agent_start
// reaches bridge and watcher together, exactly as the real pi event bus delivers it.
const indep = {}, indepEvents = {};
watchChildren({ on: (n, f) => { indep[n] = f; }, events: { on: (n, f) => { indepEvents[n] = f; } } });
await indep.session_start({}, ctx);
indepEvents["subagent:async-started"]({ id: "p", agent: "worker", description: "Bridge Heartbeat" });
await indep.agent_settled({ aborted: false }, ctx);        // the parent is done, the child works on
const pair = records().length;
await jump();
check(JSON.stringify(records().slice(pair)) === JSON.stringify([{ step: "Ein Auftrag arbeitet noch." }]),
  `the lone child stayed quiet: ${JSON.stringify(records().slice(pair))}`);
await handlers.agent_start({}, ctx);                      // a new parent turn, the child still running
await indep.agent_start({}, ctx);
await jump();
check(JSON.stringify(records().slice(pair)) === JSON.stringify([
  { step: "Ein Auftrag arbeitet noch." },                 // the child's count beat came first...
  { step: "Ich baue weiter an Bridge Heartbeat." },       // ...and did not block the parent's
]), `a child beat blocked or changed the parent's beat: ${JSON.stringify(records().slice(pair))}`);
await handlers.agent_settled({ aborted: false }, ctx);
await indep.agent_settled({ aborted: false }, ctx);
indepEvents["subagent:async-complete"]({ runId: "p" });
check(childTopics.size === 0, "the topic of a finished child was not dropped");
await jump();
check(records().slice(pair).filter((r) => r.step).length === 2, "a finished child was still reported as working");
await indep.session_shutdown({}, ctx);

// the voice prompt is a section of the system prompt, read again for every run
const event = { systemPromptOptions: { sections: {} }, systemPrompt: "base" };
await handlers.before_agent_start(event, ctx);
check(event.systemPromptOptions.sections.voice === "speak briefly", "no voice section");
writeFileSync(process.env.VOICE_PROMPT, "speak even more briefly");
await handlers.before_agent_start(event, ctx);
check(event.systemPromptOptions.sections.voice === "speak even more briefly", "the prompt edit did not apply");

await handlers.session_shutdown({}, ctx);
const settledWith = sent.length;
appendFileSync(IN, JSON.stringify({ id: 4, text: "after shutdown" }) + "\n");
await tick();
check(sent.length === settledWith, "a shut-down session kept reading");
check(!sent.some(([t]) => t.includes("old, before")), "a line from before the start was replayed");

clearInterval(keepAlive);
console.log("test_bridge ok");

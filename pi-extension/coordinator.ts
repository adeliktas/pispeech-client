// The coordinator: gives the voice session a subagent tool so it can hand work away instead
// of doing it inline.
//
// That is the whole point of this file. One agent that both talks and works is only ever as
// responsive as its slowest command: while it runs something, every sentence you speak waits
// in the steering queue and nothing answers. A coordinator answers and delegates, so talking
// stays free while the work happens in parallel children.
//
// The tool itself comes from the `pi-subagents` package, which is installed for pi already.
// The voice session runs with --no-extensions - nothing from the user's settings is discovered
// here on purpose, because those settings are for coding and told the voice agent to answer
// like a terminal - so the package has to be loaded explicitly, and explicitly means a path
// that can go wrong. Hence the search and the try/catch: a voice session that does not start
// is far worse than one without subagents, and pi-subagents itself refuses to load when its
// installed version and the version pi already has in memory differ.

import { appendFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { OUT, STEP_HEARTBEAT_MS, childTopics } from "./voice-bridge.ts";

/**
 * Where the subagent extension lives, in the order tried.
 *
 * `PI_SUBAGENTS_EXTENSION` lets a checkout or a test point somewhere else; the rest are the
 * places `pi install npm:pi-subagents` has ever put it. Exported so a test can pin that a
 * missing package is reported instead of throwing.
 */
export function candidatePaths(base = dirname(new URL(import.meta.url).pathname)) {
    const home = process.env.HOME || homedir();
    return [
        process.env.PI_SUBAGENTS_EXTENSION,
        join(home, ".pi/agent/npm/node_modules/pi-subagents/index.js"),
        join(home, ".pi/agent/git/pi-subagents/index.js"),
        // a package installed next to this repo (a checkout of the extension itself)
        resolve(base, "../npm/node_modules/pi-subagents/index.js"),
    ].filter(Boolean);
}

/**
 * The first candidate that exists, or null when none does.
 */
export function resolveSubagentExtension(base?: string) {
    return candidatePaths(base).find((p) => existsSync(p)) ?? null;
}

/**
 * Load the subagent extension and let it register its tools on this pi.
 *
 * Returns a short reason when it did not, which is what gets printed in the pane: silent
 * failure is the one outcome nobody can debug, and a voice agent that quietly lost its
 * subagents answers "I cannot do that" forever.
 */
export async function loadSubagentExtension(pi: any, base?: string) {
    const path = resolveSubagentExtension(base);
    if (!path) return "no subagent package found - voice only";
    try {
        const mod = await import(pathToFileURL(path).href);
        const register = mod.default;
        if (typeof register !== "function") return `no extension in ${path}`;
        await register(pi);
        return `subagents loaded from ${path}`;
    } catch (e: any) {
        // Most likely the version check inside pi-subagents: it wants a pi restart rather
        // than a half-loaded extension. Say so, in the same words it would use.
        return `subagents unavailable: ${String(e?.message ?? e).split("\n")[0]}`;
    }
}

// The child-heartbeat. The owner's other silent minute: the manager's own turn has settled
// but the async children it handed work to are still running, and the bridge - which only
// sees the parent's run - stays quiet. The coordinator is the one that loads pi-subagents, so
// it watches the lifecycle events that package announces on pi's shared event bus (its own
// status views count children from the same events) and appends one standing step per beat
// while children run and no parent turn does.
//
// Writing into the bridge's agent-out.log needs no coordination: the bridge appends every
// record with its own appendFileSync (O_APPEND, one line, closed again - it never holds the
// file open), both extensions run in the same pi process, so writes serialize by themselves.
// shortcut: a child killed before it can announce completion keeps counting as running until
// the session restarts - the same limit pi-subagents' own status views accept.
const CHILD_STARTED = "subagent:async-started";
const CHILD_DONE = "subagent:async-complete";
const CHILD_TERMINAL = "subagent:process-terminal";
const COUNT_WORDS = ["Ein", "Zwei", "Drei", "Vier", "Fünf", "Sechs", "Sieben", "Acht", "Neun", "Zehn"];

const childSentence = (n: number) =>
    n === 1 ? "Ein Auftrag arbeitet noch." : `${COUNT_WORDS[n - 1] ?? "Mehrere"} Aufträge arbeiten noch.`;

// What the parent heartbeat says the child is doing, from the event alone. The task text is
// redacted on the bus, so this is the launch label (description) or the agent name; speech
// cannot say symbols, so only letters, digits and hyphens survive, at most twelve words.
const topicOf = (data: any) => {
    const described = String(data?.description || "");
    const text = described && !described.startsWith("[") ? described : String(data?.agent || "");
    return text.replace(/[^0-9A-Za-zÄÖÜäöüß \-]/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 12).join(" ");
};

/**
 * Track running async children and beat for them. Exported so a test can drive it with a
 * fake pi; every piece of it must survive a session where pi-subagents never loaded (no
 * events then, so the watcher simply never has anything to say). The beat only ever appends
 * to agent-out.log - it never touches the bridge's runSawStep, so a child beat can never
 * block the parent's own silence-breaker.
 */
export function watchChildren(pi: any) {
    const running = new Set<string>();
    let parentRuns = false, lastBeat = Date.now(), timer: any;

    const beat = () => {
        if (parentRuns || !running.size || Date.now() - lastBeat < STEP_HEARTBEAT_MS) return;
        lastBeat = Date.now();
        try {
            appendFileSync(OUT, JSON.stringify({ step: childSentence(running.size) }) + "\n");
        } catch {
            // the state dir vanished: the owner hears nothing, exactly as with a dead bridge
        }
    };

    const finished = (data: any) => {
        const id = typeof data?.runId === "string" ? data.runId : data?.id;
        if (typeof id !== "string") return;
        running.delete(id);
        childTopics.delete(id);
    };

    // optional chaining because a session whose pi api or subagent package is missing must
    // still start; a watcher with nothing to listen to is a watcher that stays quiet
    pi.events?.on?.(CHILD_STARTED, (data: any) => {
        // a workflow counts by its leaves, which announce themselves; the coordinator
        // record would double it (same rule pi-subagents' own views apply)
        if (typeof data?.id !== "string" || data.mode === "workflow") return;
        if (!running.size) lastBeat = Date.now(); // the spawn was just announced: the deadline starts here
        running.add(data.id);
        const topic = topicOf(data);
        if (topic) childTopics.set(data.id, topic); // so the parent's beat can name the job
    });
    pi.events?.on?.(CHILD_DONE, finished);
    pi.events?.on?.(CHILD_TERMINAL, finished);

    pi.on("agent_start", async () => { parentRuns = true; });
    // the turn ended but children may still work: their deadline starts here
    pi.on("agent_settled", async () => { parentRuns = false; lastBeat = Date.now(); });
    pi.on("session_start", async () => {
        running.clear(); // a reload is a fresh world; children from before are not tracked
        childTopics.clear();
        parentRuns = false;
        lastBeat = Date.now();
        clearInterval(timer);
        timer = setInterval(beat, 100); // the same 100 ms pulse the bridge uses; the check is one comparison
        timer.unref?.();
    });
    pi.on("session_shutdown", async () => clearInterval(timer));
}

export default async function registerCoordinator(pi: any) {
    const status = await loadSubagentExtension(pi);
    watchChildren(pi);
    // The pane is the only place this is visible: the voice agent itself does not announce
    // that it lost a tool, and the bridge is not up yet when an extension is registered.
    process.stderr.write(`[coordinator] ${status}\n`);
}

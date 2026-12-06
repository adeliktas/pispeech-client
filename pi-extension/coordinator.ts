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

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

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

export default async function registerCoordinator(pi: any) {
    const status = await loadSubagentExtension(pi);
    // The pane is the only place this is visible: the voice agent itself does not announce
    // that it lost a tool, and the bridge is not up yet when an extension is registered.
    process.stderr.write(`[coordinator] ${status}\n`);
}

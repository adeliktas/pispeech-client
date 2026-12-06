#!/usr/bin/env node
// The coordinator extension, on node 22.18+ which strips the types. Pins the one property that
// matters in production: whatever is wrong with the subagent package, the voice session still
// starts and says why it has no children.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { candidatePaths, resolveSubagentExtension, loadSubagentExtension } = await import(
    "./pi-extension/coordinator.ts"
);

const fails = [];
const check = (name, ok) => {
    if (!ok) fails.push(name);
    console.log(`${ok ? "ok  " : "FAIL"}  ${name}`);
};

const dir = mkdtempSync(join(tmpdir(), "coord-"));
const realHome = process.env.HOME;

// 1. An explicit pointer wins over everything installed.
const fake = join(dir, "fake-subagents.js");
writeFileSync(fake, "export default function fake(pi) { pi.registered.push('subagent'); }\n");
process.env.PI_SUBAGENTS_EXTENSION = fake;
check("explicit path is the first candidate", candidatePaths()[0] === fake);
check("resolves to the explicit path", resolveSubagentExtension() === fake);

// A fake pi: the real one hands the extension an api object; all that matters here is that the
// default export is called with it.
const pi = { registered: [] };
const status = await loadSubagentExtension(pi, dir);
check("registers on the session", pi.registered.includes("subagent"));
check("reports what it loaded", status === `subagents loaded from ${fake}`);

// 2. No package anywhere: a reason, not an exception. A voice session that starts without
//    subagents can still talk; one that does not start cannot.
const empty = join(dir, "home-without-packages");
mkdirSync(empty, { recursive: true });
delete process.env.PI_SUBAGENTS_EXTENSION;
process.env.HOME = empty;
let threw = null;
let resolved = "not called";
try {
    resolved = resolveSubagentExtension(join(dir, "no-package-here"));
} catch (e) {
    threw = e;
}
check("resolving a missing package does not throw", threw === null);
check("a missing package resolves to null", resolved === null);
const missingStatus = await loadSubagentExtension({ registered: [] }, join(dir, "no-package-here"));
check("a missing package is reported in one line", missingStatus === "no subagent package found - voice only");

// 3. A package that throws while loading - what a version mismatch does inside pi-subagents -
//    is reported, not fatal.
process.env.PI_SUBAGENTS_EXTENSION = join(dir, "broken.js");
writeFileSync(
    join(dir, "broken.js"),
    "export default function boom() { throw new Error('version mismatch, restart pi'); }\n"
);
process.env.HOME = realHome;
const brokenStatus = await loadSubagentExtension({ registered: [] }, dir);
check(
    "a throwing package is reported in one line",
    brokenStatus === "subagents unavailable: version mismatch, restart pi"
);

// 4. With nothing pointing elsewhere, the installed package is what gets found.
delete process.env.PI_SUBAGENTS_EXTENSION;
const real = resolveSubagentExtension();
const installed = existsSync(join(realHome, ".pi/agent/npm/node_modules/pi-subagents/index.js"));
check(`the installed package is found (installed: ${installed})`, !!real === installed);

console.log(`\n${fails.length ? `${fails.length} failed` : "all passed"}  (coordinator)`);
process.exit(fails.length ? 1 : 0);

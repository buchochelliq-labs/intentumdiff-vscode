import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import * as vm from "node:vm";
import { engineFailureHint } from "../src/engineFailure";

// The real ServerSessionManager with a fake process transport the test drives.
function load(name: string, overrides: Record<string, unknown> = {}): any {
  const source = readFileSync(path.join(__dirname, "../src", `${name}.js`), "utf8");
  const exports = {};
  vm.runInNewContext(source, { exports, require: (id: string) => overrides[id] ?? {}, setTimeout, clearTimeout, console });
  return exports;
}

function harness() {
  const transports: any[] = [];
  class Transport {
    callbacks: any;
    constructor(...args: any[]) { transports.push(this); this.callbacks = args[3]; }
    writeLine() {}
    dispose() {}
  }
  const { ServerSessionManager, MAX_FAILED_STARTS } = load("serverSessionManager", {
    "./processTransport": { ProcessLineTransport: Transport },
    "./protocol": load("protocol"),
    "./extensionSettings": {
      settingsForFolder: () => ({ executable: "intentumdiff" }),
      readLiveServerRawExecutable: () => "intentumdiff",
      readLiveServerEngine: () => "auto",
      resolveExecutableForFolder: (executable: string) => executable,
      workspaceVenvIntentumDiffCandidates: () => ["/workspace/.venv/bin/intentumdiff"],
    },
    "./config": {
      enoentFailureDetails: (executable: string) => ({ message: `IntentumDiff was not found: ${executable}`, toast: "not found" }),
      bundledLiveServerPath: () => undefined,
      chooseLiveServerLaunch: () => ({ kind: "python" }),
      buildLiveServerArgs: () => [], buildLiveServerEnv: () => ({}),
    },
  });
  const output: string[] = [];
  const failures: string[] = [];
  const statuses: Array<[string, string | undefined]> = [];
  const manager = new ServerSessionManager({
    extensionPath: "/extension", trace() {},
    setStatusText: (text: string, severity?: string) => statuses.push([text, severity]),
    output: { appendLine: (line: string) => output.push(line) },
    onFailure: async (_folder: unknown, details: { message: string }) => { failures.push(details.message); },
    onDiff() {}, onReviewResult() {}, onReviewFile() {}, onAssetDiff() {},
    onReviewError: () => false, onIncrementalReviewError: () => false, onAssetDiffError: () => false, onProtocolError() {},
  });
  const folder = { uri: { toString: () => "folder", fsPath: "/workspace" } };
  return { manager, folder, transports, output, failures, statuses, MAX_FAILED_STARTS: MAX_FAILED_STARTS as number };
}

const readyLine = JSON.stringify({ op: "ready", ok: true, protocol_version: 2, repo_path: "/r", ref: "HEAD", transport: "stdio" });
const oldEngineStderr = [
  "usage: intentumdiff [-h] [--version] {diff,review} ...",
  "intentumdiff: error: argument command: invalid choice: 'live-server' (choose from 'diff', 'review')",
];

test("the engine's stderr reaches the output log and the failure hint when it exits (#engine-failure)", () => {
  const h = harness();
  h.manager.ensure(h.folder);
  const callbacks = h.transports[0].callbacks;
  for (const line of oldEngineStderr) callbacks.onStderr(line);
  callbacks.onExit(2, null);
  assert.ok(h.output.includes("Engine stderr (last 2 lines):"));
  assert.ok(h.output.some((line) => line.includes("invalid choice: 'live-server'")));
  assert.match(h.failures[0], /code=2[\s\S]*invalid choice: 'live-server'/u);
  assert.equal(engineFailureHint(h.failures[0]).cause, "The IntentumDiff engine is too old for this extension");
  assert.deepEqual(h.statuses.at(-1), ["IntentumDiff: stopped", "error"], "the status item shows an error, not a neutral state");
});

test("after repeated failed starts the engine is not respawned on every edit until a restart", () => {
  const h = harness();
  for (let attempt = 0; attempt < h.MAX_FAILED_STARTS; attempt += 1) {
    h.manager.ensure(h.folder);
    h.transports.at(-1).callbacks.onError(Object.assign(new Error("spawn intentumdiff ENOENT"), { code: "ENOENT" }));
  }
  const spawned = h.transports.length;
  assert.throws(() => h.manager.ensure(h.folder), (error: Error) => {
    assert.match(error.message, /stopped restarting the engine after 3 failed starts/u);
    assert.equal(engineFailureHint(error.message).cause, "The IntentumDiff engine wasn't found", "the cause still leads");
    assert.match(error.message, /IntentumDiff: Restart LiveServer/u);
    return true;
  });
  assert.equal(h.transports.length, spawned, "no new process was started");

  h.manager.disposeAll(); // "IntentumDiff: Restart LiveServer"
  h.manager.ensure(h.folder);
  assert.equal(h.transports.length, spawned + 1, "a restart tries again");
});

test("an engine that became ready and later stopped is not counted as a failed start", () => {
  const h = harness();
  for (let attempt = 0; attempt < h.MAX_FAILED_STARTS + 2; attempt += 1) {
    h.manager.ensure(h.folder);
    const callbacks = h.transports.at(-1).callbacks;
    callbacks.onLine(readyLine);
    callbacks.onExit(1, null);
  }
  assert.doesNotThrow(() => h.manager.ensure(h.folder));
});

test("a broken install is named as such", () => {
  assert.equal(engineFailureHint("LiveServer exited unexpectedly: code=1\nModuleNotFoundError: No module named 'intentumdiff_core'").cause,
    "The IntentumDiff engine is installed incorrectly");
});

test("an engine failure is not hidden behind the file's last live result (#engine-failure)", async () => {
  const { statusForOwner } = await import("../src/statusOwnership");
  const clean = { files: [], changes: [], change_groups: [] } as never;
  const failed = "IntentumDiff: review 1 error";
  // The stale result, if kept, outranks the workspace error: that was the bug.
  const stale = statusForOwner(failed, undefined, { relativePath: "a.py", baseline: "live file", diff: clean }, "engine died", "error");
  assert.notEqual(stale.severity, "error");
  // With it dropped, the error shows.
  const shown = statusForOwner(failed, undefined, undefined, "engine died", "error");
  assert.equal(shown.text, failed);
  assert.equal(shown.severity, "error");
  // And the failure handler does drop the result of every file whose edit went unanswered.
  const source = readFileSync(path.join(__dirname, "../../src/extension.ts"), "utf8");
  const handler = source.slice(source.indexOf("private async notifyLiveServerFailure"));
  assert.match(handler.slice(0, handler.indexOf("this.refreshComparisonStatus()")),
    /this\.pendingLiveStatus\.delete\(uri\);\s*this\.liveIntentContexts\.delete\(uri\);/u);
});

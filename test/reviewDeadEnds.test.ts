import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import * as vm from "node:vm";
import * as reviewModel from "../src/reviewModel";
import { JSDOM } from "jsdom";
import type { ReviewFile } from "../src/reviewModel";
import { buildReviewPanelModel, renderPanelHtml } from "../src/reviewWebviewModel";
import { l10nModule } from "./l10nStub";

const file = (status: "error" | "skipped", extra: Partial<ReviewFile>): ReviewFile =>
  ({ folderName: "repo", folderUri: "file:///repo", relativePath: "src/broken.ts", status, ...extra } as ReviewFile);
const actions = (reviewFile: ReviewFile) => {
  const document = new JSDOM(renderPanelHtml(buildReviewPanelModel(reviewFile, "", "", "HEAD"), { nonce: "n", cspSource: "c" })).window.document;
  return [...document.querySelectorAll(".review-state [data-command]")].map((button) => ({
    command: button.getAttribute("data-command"),
    payload: JSON.parse(button.getAttribute("data-payload") ?? "null"),
  }));
};

test("a file the engine failed on offers its native diff as well as Retry (#dead-ends)", () => {
  assert.deepEqual(actions(file("error", { error: "Parse error at line 3" })), [
    { command: "openNativeDiff", payload: { folderUri: "file:///repo", relativePath: "src/broken.ts" } },
    { command: "refresh", payload: null },
  ]);
});

test("a skipped file offers its native diff and no Retry, which could never succeed", () => {
  assert.deepEqual(actions(file("skipped", { skippedReason: "Binary file" })).map((action) => action.command), ["openNativeDiff"]);
});


function load(name: string, overrides: Record<string, unknown>): any {
  const source = readFileSync(path.join(__dirname, "../src", `${name}.js`), "utf8");
  const exports = {};
  vm.runInNewContext(source, { exports, require: (id: string) => overrides[id] ?? (id === "./l10n" ? l10nModule : {}), setTimeout, clearTimeout, console });
  return exports;
}

function controllerFor(reviewFile: Record<string, unknown>) {
  const opened: any[] = [];
  const messages: string[] = [];
  const uriOf = (value: string) => ({ value, fsPath: value.replace(/^file:\/\//u, ""), toString: () => value });
  const vscode = {
    Uri: { parse: uriOf, file: (p: string) => uriOf(`file://${p}`) },
    commands: { executeCommand: async (...args: any[]) => { opened.push(args); } },
    window: { showInformationMessage: (message: string) => { messages.push(message); }, showWarningMessage() {}, setStatusBarMessage() {} },
  };
  const { DiffSurfaceController } = load("diffSurfaceController", {
    path, vscode,
    "./baseUri": load("baseUri", {}),
    "./engineFailure": load("engineFailure", {}),
    "./extensionEditorUtils": {
      normalizeOpenReviewPayload: (value: unknown) => value,
      existingOrEmptyModifiedUri: async (uri: unknown) => uri,
      findVisibleTextEditor: async () => undefined, shouldRevealBaseSide: () => false, delay: async () => undefined,
    },
    // Semantic-only is the user's mode here: an unreviewed file must still open the full diff.
    "./extensionSettings": { readLiveServerSettings: () => ({ ref: "HEAD" }), readDiffMode: () => "semanticOnly", readSemanticOnlyOptions: () => ({}) },
    "./reviewAssetDiffs": { isImageLikePath: () => false },
    "./mapper": { summarizeDiff: () => ({}) },
    "./reviewModel": reviewModel,
  });
  const controller = new DiffSurfaceController({
    output: { appendLine() {} },
    baseContentProvider: { createUri: (identity: any) => uriOf(`intentumdiff-base:${identity.relativePath}`) },
    reviewFileFor: () => reviewFile,
    resolvedCommitFor: () => undefined,
    applyDiffVisuals() {}, applyBaseDiffVisuals() {}, onContextsChanged() {}, hideComments: () => false,
  });
  return { controller, opened, messages };
}

test("opening a file the engine failed on shows its plain native diff and says why", async () => {
  const h = controllerFor({ status: "error", relativePath: "src/broken.ts", error: "Parse error at line 3" });
  await h.controller.open({ folderUri: "file:///ws", relativePath: "src/broken.ts" });
  assert.equal(h.opened[0]?.[0], "vscode.diff", "the native diff opens");
  assert.equal(h.opened[0][1].toString(), "intentumdiff-base:src/broken.ts");
  assert.equal(h.opened[0][2].toString(), "file:///ws/src/broken.ts");
  assert.match(h.messages[0], /couldn't review src\/broken\.ts \(Parse error at line 3\)\. Showing the plain diff\./u);
});

test("a renamed file the engine could not read opens beside its old version", async () => {
  const at = { folderName: "ws", folderUri: "file:///ws", relativePath: "src/new.yaml" };
  const h = controllerFor({ ...reviewModel.servedReviewFile(at, {
    old_filename: "src/old.yaml", new_filename: "src/new.yaml", changes: [], change_groups: [], parse_errors: ["Unclosed list"],
    metadata: { review_status: "not_reviewed", plugin_error: "Unclosed list" },
  } as any) });
  await h.controller.open({ folderUri: "file:///ws", relativePath: "src/new.yaml" });
  assert.equal(h.opened[0][1].toString(), "intentumdiff-base:src/old.yaml");
  assert.equal(h.opened[0][2].toString(), "file:///ws/src/new.yaml");
});

test("the engine status row still explains itself and opens no diff", async () => {
  const h = controllerFor({ status: "error", relativePath: ".intentumdiff-liveserver", error: "not found" });
  await h.controller.open({ folderUri: "file:///ws", relativePath: ".intentumdiff-liveserver" });
  assert.deepEqual(h.opened, []);
  assert.deepEqual(h.messages, ["IntentumDiff: not found"]);
});

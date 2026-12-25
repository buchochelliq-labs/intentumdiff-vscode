import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { IMAGE_DIFF_REOPEN_DEFAULT, renderImageDiffEmptyHtml } from "../src/imageDiffEditorHtml";

const root = path.join(__dirname, "..", "..");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
  activationEvents: string[];
  contributes: { customEditors?: Array<{ viewType: string; priority?: string; selector: Array<{ filenamePattern: string }> }> };
};

test("the image diff editor is offered under Open With for the image types the engine compares", () => {
  const editor = pkg.contributes.customEditors?.find((entry) => entry.viewType === "intentumdiff.imageDiff");
  assert.ok(editor);
  // "option" keeps VS Code's own image preview as the default.
  assert.equal(editor.priority, "option");
  assert.deepEqual(editor.selector.map((s) => s.filenamePattern).sort(), ["*.jpeg", "*.jpg", "*.png", "*.webp"]);
  // Contributing the custom editor is enough: VS Code activates the extension for it (1.74+).
});

test("the empty state is plain, escaped, theme-native and offers the default viewer", () => {
  const html = renderImageDiffEmptyHtml({ fileName: "<logo>.png", ref: "main", nonce: "n0", cspSource: "vscode-resource:" });
  assert.match(html, /No changes to compare/u);
  assert.match(html, /&lt;logo&gt;\.png/u);
  assert.doesNotMatch(html, /<logo>/u);
  assert.match(html, /<code>main<\/code>/u);
  assert.match(html, new RegExp(`command: "${IMAGE_DIFF_REOPEN_DEFAULT}"`, "u"));
  assert.match(html, /default-src 'none'/u);
  assert.doesNotMatch(html, /#[0-9a-fA-F]{3,8}\b|\brgba?\(/u);
  assert.doesNotMatch(html, /<img\b|<canvas\b/u);
});

test("changed images open in the image diff editor; deleted ones fall back to the panel", () => {
  const extension = readFileSync(path.join(root, "src", "extension.ts"), "utf8");
  const surfaces = readFileSync(path.join(root, "src", "diffSurfaceController.ts"), "utf8");
  assert.match(surfaces, /isImageLikePath\(filePayload\.relativePath\)\) \{\s*await this\.host\.openImageDiff\(filePayload\);/u);
  assert.match(extension, /executeCommand\("vscode\.openWith", uri, IMAGE_DIFF_VIEW_TYPE\)/u);
  assert.match(extension, /fs\.stat\(uri\);\s*\} catch \{\s*await this\.openReviewPanel\(payload\);/u);
});

test("a failed image comparison renders its error, not the unchanged-image empty state (#177 review)", () => {
  const extension = readFileSync(path.join(root, "src", "extension.ts"), "utf8");
  const body = /private async imageDiffModelForUri[\s\S]*?\n  \}\n/u.exec(extension)?.[0] ?? "";
  assert.match(body, /if \(!file \|\| file\.status === "skipped"\) \{/u);
  assert.doesNotMatch(body, /status !== "ready"/u);
});

test("a visible image diff editor keeps the review refreshing, and opening one starts it (#178 review)", () => {
  const extension = readFileSync(path.join(root, "src", "extension.ts"), "utf8");
  const editor = readFileSync(path.join(root, "src", "imageDiffEditor.ts"), "utf8");
  const sync = /private syncReviewViewVisibility[\s\S]*?\n  \}\n/u.exec(extension)?.[0] ?? "";
  assert.match(sync, /this\.imageDiffEditors\?\.visible === true/u);
  assert.match(extension, /onVisibilityChanged: \(\) => this\.syncReviewViewVisibility\("image editor visibility"\)/u);
  const resolve = /async resolveCustomEditor[\s\S]*?\n  \}\n/u.exec(editor)?.[0] ?? "";
  assert.match(resolve, /panel\.onDidChangeViewState\(\(\) => this\.host\.onVisibilityChanged\(\)\)/u);
  assert.match(resolve, /this\.editors\.delete\(editor\);\s*this\.host\.onVisibilityChanged\(\);/u);
  assert.match(resolve, /this\.host\.onVisibilityChanged\(\);\s*await this\.render\(editor\);/u);
});

test("Alt+] / Alt+[ step through an image's changed regions in the image editor", async () => {
  const Module = require("node:module") as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
  const originalLoad = Module._load;
  Module._load = (request, parent, isMain) => request === "vscode"
    ? { window: { registerCustomEditorProvider: () => ({ dispose() {} }) }, commands: { executeCommand: async () => undefined }, Uri: { joinPath: () => ({}) } }
    : originalLoad(request, parent, isMain);
  try {
    const { ImageDiffEditorProvider } = require("../src/imageDiffEditor") as typeof import("../src/imageDiffEditor");
    const host = { modelForUri: async () => undefined, handleMessage() {}, compareRef: () => "HEAD", onVisibilityChanged() {} };
    const provider = new ImageDiffEditorProvider({} as never, host);
    const panel = (active: boolean) => {
      const posted: unknown[] = [];
      return {
        posted, active, visible: true,
        webview: { options: {}, html: "", cspSource: "c", postMessage: async (message: unknown) => { posted.push(message); return true; }, onDidReceiveMessage: () => ({ dispose() {} }) },
        onDidDispose: () => ({ dispose() {} }), onDidChangeViewState: () => ({ dispose() {} }),
      };
    };
    const background = panel(false);
    const focused = panel(true);
    await provider.resolveCustomEditor({ uri: { fsPath: "/a.png" } } as never, background as never);
    assert.equal(provider.postToActive("nextChange"), false, "no image editor has focus: the review panel gets it");
    await provider.resolveCustomEditor({ uri: { fsPath: "/b.png" } } as never, focused as never);
    assert.equal(provider.postToActive("previousChange"), true);
    assert.deepEqual(focused.posted, [{ command: "previousChange" }]);
    assert.deepEqual(background.posted, []);
  } finally {
    Module._load = originalLoad;
  }
  const keys = (pkg as unknown as { contributes: { keybindings: Array<{ command: string; key: string; when: string }> } }).contributes.keybindings
    .filter((binding) => binding.when === "activeCustomEditorId == 'intentumdiff.imageDiff'");
  assert.deepEqual(keys.map((binding) => [binding.key, binding.command]).sort(), [
    ["alt+[", "intentumdiff.reviewPanel.previousChange"],
    ["alt+]", "intentumdiff.reviewPanel.nextChange"],
  ]);
  const extension = readFileSync(path.join(root, "src", "extension.ts"), "utf8");
  assert.match(extension, /if \(!this\.imageDiffEditors\?\.postToActive\("nextChange"\)\) \{\s*this\.reviewPanelController\?\.postPanelCommand\("nextChange"\);/u);
});

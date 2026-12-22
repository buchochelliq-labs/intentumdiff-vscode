import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import test from "node:test";

type MenuRow = { command: string; when?: string; group?: string };
const pkg = JSON.parse(readFileSync(path.join(__dirname, "../../package.json"), "utf8")) as {
  contributes: { menus: Record<string, MenuRow[]> };
};
const rows = pkg.contributes.menus["editor/title"];
const icons = rows.filter((row) => (row.group ?? "").startsWith("navigation"));

// Contexts that mean "you are in an IntentumDiff surface".
const OWN_SURFACE = /intentumdiff\.inSemanticDiff|intentumdiff\.semanticOnlyDiffVisible|activeWebviewPanelId == intentumdiff\.reviewPanel/u;

test("no IntentumDiff icon in a plain file editor or in Git's own diffs", () => {
  for (const row of icons) {
    assert.match(row.when ?? "", OWN_SURFACE, `${row.command} would show an icon outside IntentumDiff (${row.when})`);
  }
});

test("an IntentumDiff diff keeps only navigation in the title bar", () => {
  const semantic = icons.filter((row) => /intentumdiff\.(inSemanticDiff|semanticOnlyDiffVisible)/u.test(row.when ?? ""));
  assert.deepEqual([...new Set(semantic.map((row) => row.command))].sort(), [
    "intentumdiff.collapseSemanticDiffContext",
    "intentumdiff.expandSemanticDiffContext",
    "intentumdiff.nextSemanticChange",
    "intentumdiff.openFullDiff",
    "intentumdiff.openSemanticOnlyDiff",
    "intentumdiff.previousSemanticChange",
  ]);
});

test("everything that left the bar is still in the … menu, under the same conditions", () => {
  for (const command of [
    "intentumdiff.openReviewPanel",
    "intentumdiff.showEditorDiff",
    "intentumdiff.hideEditorDiff",
    "intentumdiff.showCommentChanges",
    "intentumdiff.hideCommentChanges",
    "intentumdiff.toggleLineHighlight",
    "intentumdiff.configureVisibleChangeTypes",
  ]) {
    const entries = rows.filter((row) => row.command === command);
    assert.ok(entries.length > 0, command);
    assert.ok(entries.every((row) => row.group?.startsWith("1_intentumdiff@")), `${command} is in the … menu`);
  }
  // Comment changes stay reachable from every file editor (the 0.0.6 promise).
  assert.ok(rows.some((row) => row.command === "intentumdiff.hideCommentChanges" && (row.when ?? "").startsWith("resourceScheme == file")));
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import test from "node:test";

const pkg = JSON.parse(readFileSync(path.join(__dirname, "../../package.json"), "utf8")) as {
  engines: { vscode: string };
  activationEvents: string[];
  contributes: { commands: Array<{ command: string }>; views: Record<string, Array<{ id: string }>>; customEditors: Array<{ viewType: string }> };
};

test("activation events list only what VS Code can't derive from the contributions", () => {
  // Since VS Code 1.74 a contributed command, view or custom editor activates its extension;
  // engines.vscode requires 1.90, so listing them again only adds noise to keep in sync.
  assert.match(pkg.engines.vscode, /^\^1\.(9\d|\d{3})\./u);
  assert.deepEqual(pkg.activationEvents, ["onStartupFinished"]);
});

test("everything that used to be listed is still contributed, so it still activates the extension", () => {
  const commands = new Set(pkg.contributes.commands.map((c) => c.command));
  for (const id of ["intentumdiff.refreshReview", "intentumdiff.pickBaseRef", "intentumdiff.openReviewDashboard", "intentumdiff.reportIncompleteReview"]) {
    assert.ok(commands.has(id), id);
  }
  const views = new Set(Object.values(pkg.contributes.views).flat().map((v) => v.id));
  assert.ok(views.has("intentumdiff.review") && views.has("intentumdiff.semanticChanges"));
  assert.ok(pkg.contributes.customEditors.some((e) => e.viewType === "intentumdiff.imageDiff"));
});

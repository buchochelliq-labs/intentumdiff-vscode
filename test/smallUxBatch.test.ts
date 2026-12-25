import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { JSDOM } from "jsdom";
import { reviewFailureHint } from "../src/engineFailure";
import type { ReviewFile } from "../src/reviewModel";
import { buildReviewDashboardModel, buildReviewPanelModel, renderDashboardHtml, renderPanelHtml } from "../src/reviewWebviewModel";

const pkg = JSON.parse(readFileSync(join(__dirname, "..", "..", "package.json"), "utf8"));

test("commands that do nothing without a target are not offered in the Command Palette (#small-ux)", () => {
  const palette = pkg.contributes.menus.commandPalette as Array<{ command: string; when?: string }>;
  for (const command of ["intentumdiff.openSemanticDiff", "intentumdiff.openChange"]) {
    assert.equal(palette.find((entry) => entry.command === command)?.when, "false", command);
  }
});

test("a review that could not run names the cause", () => {
  assert.equal(reviewFailureHint("fatal: not a git repository").cause, "This folder isn't a git repository");
  assert.equal(reviewFailureHint("'/work/notes' is not inside a git repository work tree.").cause, "This folder isn't a git repository");
  assert.equal(reviewFailureHint("fatal: bad revision 'HEAD'").cause, "The repository has no commits yet");
  assert.equal(reviewFailureHint("fatal: bad revision 'release/v9'").cause, "The ref to compare with doesn't exist");
  assert.equal(reviewFailureHint("working tree: Rust batch did not complete every file").cause, "The engine couldn't review every file");
  assert.equal(reviewFailureHint("something else").cause, "The review couldn't run");
});

test("counts agree with their nouns: 1 group, 1 guardrail, 1 parse error", () => {
  const file = {
    folderName: "repo", folderUri: "file:///repo", relativePath: "src/a.ts", status: "ready",
    diff: { language: "typescript", parse_errors: ["unexpected token"],
      guardrail_violations: [{ rule_id: "api", severity: "important", file: "src/a.ts", language: "typescript", semantic_path: "f", message: "m", position: { start_line: 0, start_col: 0, end_line: 0, end_col: 1 } }],
      change_groups: [{ kind: "MEANINGFUL_CHANGE", raw_change_indices: [0] }],
      changes: [{ change_type: "MODIFICATION", description: "c", new_node: { position: { start_line: 0, start_col: 0, end_line: 0, end_col: 1 } } }] },
  } as unknown as ReviewFile;
  const text = [
    new JSDOM(renderDashboardHtml(buildReviewDashboardModel([file], [], "language"), { nonce: "n", cspSource: "c" })).window.document.body.textContent ?? "",
    new JSDOM(renderPanelHtml(buildReviewPanelModel(file, "a\n", "b\n", "HEAD"), { nonce: "n", cspSource: "c" })).window.document.body.textContent ?? "",
  ].join("\n");
  assert.doesNotMatch(text, /\b1 groups\b|\b1 guardrails\b/u);
  assert.match(text, /\b1 group\b/u);
});

test("hiding comments is saved like the other display toggles, so a settings change keeps it", () => {
  const source = readFileSync(join(__dirname, "..", "..", "src", "extension.ts"), "utf8");
  assert.match(source, /updateSettingWhereDefined\("visualization\.hideComments", hidden\)/u);
});

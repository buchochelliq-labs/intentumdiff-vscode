import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import type { ReviewFile } from "../src/reviewModel";
import { buildReviewPanelModel, decorationCountsForDiff, renderPanelHtml } from "../src/reviewWebviewModel";
import { semanticLineSet } from "../src/reviewDiffRows";

const options = { nonce: "n", cspSource: "c" };
const position = (line: number) => ({ start_line: line, start_col: 0, end_line: line, end_col: 8 });
const file = (diff: unknown): ReviewFile => ({ folderName: "repo", folderUri: "file:///repo", relativePath: "src/a.ts", status: "ready", diff } as ReviewFile);
const render = (diff: unknown, before: string, after: string) => {
  const html = renderPanelHtml(buildReviewPanelModel(file(diff), before, after, "HEAD"), options);
  return { html, document: new JSDOM(html).window.document };
};

test("the review panel shows no score or confidence the engine did not provide (#panel-numbers)", () => {
  const { html, document } = render({
    language: "typescript",
    change_groups: [{ kind: "MEANINGFUL_CHANGE", raw_change_indices: [0] }],
    changes: [{ change_type: "MODIFICATION", description: "Guard null input", new_node: { position: position(1) }, old_node: { position: position(1) } }],
  }, "a\nb\n", "a\nc\n");
  assert.doesNotMatch(html, /Overall confidence|confidence-ring/u);
  const tiles = [...document.querySelectorAll(".metric-tile span")].map((label) => label.textContent);
  assert.ok(tiles.includes("Intents") && !tiles.includes("Score"), tiles.join(", "));
});

test("a reformatted line is neither counted nor marked as a semantic change", () => {
  const diff = {
    language: "typescript",
    change_groups: [{ kind: "IGNORED_STYLE", raw_change_indices: [0] }],
    changes: [{ change_type: "MODIFICATION", description: "Reformat", new_node: { position: position(0) }, old_node: { position: position(0) } }],
  };
  assert.deepEqual(decorationCountsForDiff(diff as never), { added: 0, removed: 0, changed: 0, refactored: 0, moved: 0 });
  assert.equal(semanticLineSet(diff as never, "new").size, 0);
  const { document } = render(diff, "const y=1;\n", "const y = 1;\n");
  assert.equal(document.querySelector(".diff-toolbar-tag")?.textContent?.trim(), "0 semantic changes");
  assert.equal(document.querySelector(".hunk-title strong")?.textContent, "Text change", "a reformat is not a semantic hunk");
  assert.equal(document.querySelector(".hunk-glyph")?.textContent, "text");
  // A change the engine also put in a real group still counts.
  const shared = { ...diff, change_groups: [...diff.change_groups, { kind: "MEANINGFUL_CHANGE", raw_change_indices: [0] }] };
  assert.equal(decorationCountsForDiff(shared as never).changed, 1);
});

test("an incomplete review is labelled as such, not '0 semantic changes'", () => {
  const { document } = render({
    language: "typescript", completeness: "incomplete", incomplete: { message: "The engine could not explain this change." },
    change_groups: [], changes: [],
  }, "a\n", "b\n");
  assert.equal(document.querySelector(".diff-toolbar-tag")?.textContent?.trim(), "Incomplete review");
  assert.equal(document.querySelector('[data-review-page="release-notes"] h2')?.textContent?.trim(), "Incomplete review");
});

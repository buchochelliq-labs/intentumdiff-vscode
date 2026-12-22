import assert from "node:assert/strict";
import test from "node:test";
import { styles } from "../src/reviewWebviewStyles";

const css = styles();
const narrow = css.slice(css.indexOf("@media (max-width: 560px)"));
const narrowBlock = narrow.slice(0, narrow.indexOf("\n    }\n") + 6);

test("the diff keeps no side gutter for the intent rail it no longer renders", () => {
  assert.match(css, /\.diff-workbench \{[^}]*padding:10px 12px; \}/u);
  assert.doesNotMatch(css, /padding:10px 12px 10px 50px|padding:8px 8px 8px 42px/u);
});

test("in a narrow editor the diff is one code column: old line, then new line", () => {
  assert.ok(narrowBlock.length > 100, "a 560px layout exists");
  assert.match(narrowBlock, /\.diff-surface \{ --diff-grid:20px 34px minmax\(0,1fr\); \}/u);
  assert.match(narrowBlock, /\.diff-row > \.line-no \{ grid-column:2; \}/u);
  assert.match(narrowBlock, /\.diff-row > code \{ grid-column:3; \}/u);
  // Placeholders and duplicate context lines go; the expand toggle stays.
  assert.match(narrowBlock, /\.diff-row > code\.empty-code/u);
  assert.match(narrowBlock, /\.diff-equal > code ~ code/u);
  assert.match(narrowBlock, /\.diff-collapsed > \.diff-link-gutter \{ display:flex; grid-column:2; \}/u);
  // Hunk headers use only the three columns that exist.
  assert.match(narrowBlock, /\.hunk-count, \.hunk-actions \{ grid-column:1 \/ -1; \}/u);
});

test("in a narrow editor Intent Review's Filters and Selection sit above the board", () => {
  assert.match(narrowBlock, /\.dashboard-workspace \{ padding-top:40px; \}/u);
  assert.match(narrowBlock, /\.dashboard-dock-tab \{[^}]*writing-mode:horizontal-tb; \}/u);
  assert.match(narrowBlock, /\.dashboard-board, [^{]*\{ padding:0; \}/u);
});

test("in a narrow editor a pinned dock leaves the other dock's tab clickable (#196 review)", () => {
  assert.match(narrowBlock, /\.dashboard-app\[data-right-pinned="true"\] \.dashboard-dock-right \{ pointer-events:none; \}/u);
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test from "node:test";
import {
  belongsToOtherSymbol,
  declarationNamePosition,
  gitGrepArgs,
  occurrencesInText,
  onlyImportsName,
  parseGitGrep,
  renamedSymbolFor,
  wholeWordColumns,
} from "../src/renameCheck";
import type { SemanticDiff } from "../src/types";

const at = (line: number) => ({ start_line: line, start_col: 0, end_line: line + 2, end_col: 0 });

// The shape the engine emits for a renamed Python function and its call site.
const diff = {
  changes: [
    { change_type: "REFACTORING", refactoring_kind: "RENAME_SYMBOL",
      old_node: { label: "total", position: at(0) }, new_node: { label: "subtotal", position: at(0) } },
    { change_type: "MODIFICATION", old_node: { label: "total", position: at(5) }, new_node: { label: "subtotal", position: at(5) } },
    { change_type: "REFACTORING", refactoring_kind: "RENAME_VARIABLE",
      old_node: { label: "q", position: at(7) }, new_node: { label: "r", position: at(7) } },
  ],
  change_groups: [
    { kind: "NOISE_SUPPRESSED", raw_change_indices: [] },
    { kind: "REFACTORING", refactoring_kind: "RENAME_SYMBOL", raw_change_indices: [0] },
    { kind: "MEANINGFUL_CHANGE", raw_change_indices: [0, 1] },
    { kind: "REFACTORING", refactoring_kind: "RENAME_VARIABLE", raw_change_indices: [2] },
  ],
} as unknown as SemanticDiff;

test("only a renamed declaration offers the check", () => {
  assert.deepEqual(renamedSymbolFor(diff, 1), { oldName: "total", newName: "subtotal", startLine: 0, endLine: 2 });
  assert.equal(renamedSymbolFor(diff, 0), undefined);
  assert.equal(renamedSymbolFor(diff, 2), undefined, "a behavior group is not a rename");
  assert.equal(renamedSymbolFor(diff, 3), undefined, "a local variable is already shown in full");
  assert.equal(renamedSymbolFor(diff, 9), undefined);
  assert.equal(renamedSymbolFor(diff, -1)?.oldName, "total", "ungrouped changes work too");
  assert.equal(renamedSymbolFor(diff, -2), undefined);
});

test("a label that is not a plain name is never searched for", () => {
  const odd = { changes: [{ change_type: "REFACTORING", refactoring_kind: "RENAME_SYMBOL",
    old_node: { label: "a b" }, new_node: { label: "c", position: at(0) } }] } as unknown as SemanticDiff;
  assert.equal(renamedSymbolFor(odd, -1), undefined);
});

test("only whole words count", () => {
  assert.deepEqual(wholeWordColumns("total subtotal total_x $total xs.total(total)", "total"), [0, 33, 39]);
});

test("git grep finds tracked and new files, skips ignored ones, and copes with odd paths", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "rename-check-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: folder });
    writeFileSync(path.join(folder, ".gitignore"), "built.js\n");
    writeFileSync(path.join(folder, "a:1 b.py"), "x = 1\ny = total(total)\nsubtotal\n");
    writeFileSync(path.join(folder, "built.js"), "total\n");
    const output = execFileSync("git", gitGrepArgs("total"), { cwd: folder, encoding: "utf8" });
    assert.deepEqual(parseGitGrep(output, "total").map((item) => [item.path, item.line, item.column]),
      [["a:1 b.py", 1, 4], ["a:1 b.py", 1, 10]]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a definition elsewhere clears a place; an import of the old name does not", () => {
  const name = "total";
  const places = [
    ...occurrencesInText("/other.ts", "export function total() {}\ntotal();", name),
    ...occurrencesInText("/stale.ts", "import {\n  total,\n} from './m';\ntotal();", name),
  ];
  assert.equal(belongsToOtherSymbol([], places, name), false, "no answer never clears");
  assert.equal(belongsToOtherSymbol([{ path: "/other.ts", line: 0 }], places, name), true);
  assert.equal(belongsToOtherSymbol([{ path: "/stale.ts", line: 1 }], places, name), false);
  assert.equal(belongsToOtherSymbol([{ path: "/lib.d.ts", line: 40 }], places, name), true);
});

test("import lines are recognised across languages", () => {
  for (const line of ["from m import total", "import { total as t } from './m'", "use crate::m::total;", "const { total } = require('./m')", "  total,", "  total as sum,", "export { total }",
    "  total, // legacy name", "  total, /* old */", "  total,  # legacy", "  type total,", "  total, other,", "  other, total as sum", "  total: sum,", "  total)", "  total, \\"]) {
    assert.equal(onlyImportsName(line, "total"), true, line);
  }
  for (const line of ["def total(x):", "export function total() {", "const total = 3;", "return total(x)", "int total(int x) {", "func total() {", "total = 3", "class total:"]) {
    assert.equal(onlyImportsName(line, "total"), false, line);
  }
});

test("the server is asked at the declaration's name, past decorators", () => {
  const symbol = { oldName: "total", newName: "subtotal", startLine: 1, endLine: 3 };
  assert.deepEqual(declarationNamePosition(["subtotal", "@cached", "def subtotal(x):", "  pass"], symbol), { line: 2, column: 4 });
  assert.equal(declarationNamePosition(["a", "b"], symbol), undefined);
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test from "node:test";
import {
  declarationNamePosition,
  gitGrepArgs,
  parseGitGrep,
  parseVerdict,
  renamedSymbolFor,
  wholeWordColumns,
} from "../src/renameCheck";
import { LiveServerClient, type ClientEvent } from "../src/protocol";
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

test("an engine answer that does not match the question is refused", () => {
  const good = { confirmed_uses: null, places: ["unconfirmed", "other_symbol"], other_symbols: 1 };
  assert.deepEqual(parseVerdict(good, 2), good);
  assert.equal(parseVerdict(good, 3), undefined, "one verdict per place, or none can be trusted");
  assert.equal(parseVerdict({ ...good, confirmed_uses: "2" }, 2), undefined);
  assert.equal(parseVerdict({}, 0), undefined);
});

function clientWith(operations?: string[]) {
  const sent: Array<Record<string, unknown>> = [];
  const events: ClientEvent[] = [];
  const client = new LiveServerClient({ writeLine: (line) => sent.push(JSON.parse(line)) });
  client.onEvent((event) => events.push(event));
  client.handleLine(JSON.stringify({ op: "ready", ok: true, protocol_version: 2, capabilities: { operations } }));
  events.length = 0;
  return { client, sent, events };
}

test("the check is offered only when the engine says it serves it", () => {
  assert.equal(clientWith(["diff", "rename_check"]).client.supports("rename_check"), true);
  assert.equal(clientWith(["diff"]).client.supports("rename_check"), false);
  assert.equal(clientWith().client.supports("rename_check"), false);
});

test("the engine's answer reaches the caller that asked, and nothing else", async () => {
  const { client, sent, events } = clientWith(["rename_check"]);
  const [first, second] = [client.renameCheck({ old_name: "a" }), client.renameCheck({ old_name: "b" })];
  assert.deepEqual(sent.map((item) => [item.op, item.old_name]), [["rename_check", "a"], ["rename_check", "b"]]);
  client.handleLine(JSON.stringify({ op: "rename_check", seq: sent[1].seq, ok: true, result: { from: "second" } }));
  client.handleLine(JSON.stringify({ op: "rename_check", seq: sent[0].seq, ok: false, error: { code: "invalid_request", message: "no names" } }));
  assert.deepEqual(await second, { from: "second" });
  await assert.rejects(first, /no names/u);
  assert.deepEqual(events, [], "a failed check must not show up as a review error");
  assert.equal(client.pendingCount, 0);
});

test("a silent engine ends the check", async () => {
  const { client } = clientWith(["rename_check"]);
  await assert.rejects(client.renameCheck({}, 5), /did not answer/u);
  assert.equal(client.pendingCount, 0);
});

test("the server is asked at the declaration's name, past decorators", () => {
  const symbol = { oldName: "total", newName: "subtotal", startLine: 1, endLine: 3 };
  assert.deepEqual(declarationNamePosition(["subtotal", "@cached", "def subtotal(x):", "  pass"], symbol), { line: 2, column: 4 });
  assert.equal(declarationNamePosition(["a", "b"], symbol), undefined);
});

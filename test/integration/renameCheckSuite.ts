/**
 * Runs in a real VS Code with its built-in TypeScript server and checks what the extension
 * gathers from it. What those facts mean is the engine's decision, tested in intentumdiff-core;
 * set INTENTUMDIFF_TEST_RENAME_ENGINE to an engine that serves `rename_check` to use it here,
 * otherwise a canned answer stands in for it.
 */
import * as assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import type { RenameCheckFacts } from "../../src/renameCheck";
import { checkRename, renameCheckMessage } from "../../src/renameCheckCommand";

const ENGINE = process.env.INTENTUMDIFF_TEST_RENAME_ENGINE;
let sent: RenameCheckFacts | undefined;

async function engine(facts: RenameCheckFacts): Promise<Record<string, unknown>> {
  sent = facts;
  if (ENGINE) {
    const run = spawnSync(ENGINE, ["live-server", process.env.INTENTUMDIFF_VSCODE_FIXTURE as string, "--stdio"], {
      input: `${JSON.stringify({ op: "rename_check", seq: 1, ...facts })}\n`, encoding: "utf8",
    });
    const answer = run.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line)).find((item) => item.seq === 1);
    assert.ok(answer?.ok, `${JSON.stringify(answer)}\n${run.stderr}`);
    return answer.result;
  }
  const places = facts.places.map((place) => place.definitions.includes("function total() {") ? "other_symbol" : "unconfirmed");
  return {
    confirmed_uses: facts.references && facts.references.found - 1,
    places,
    other_symbols: places.filter((item) => item === "other_symbol").length,
  };
}

const FILES: Record<string, string> = {
  "tsconfig.json": "{\"compilerOptions\":{\"strict\":true,\"module\":\"commonjs\"}}\n",
  // `total` was renamed to `subtotal` here.
  "price.ts": "export function subtotal(items: number[]): number {\n  return items.length;\n}\n",
  "updated.ts": "import { subtotal } from \"./price\";\nexport const a = subtotal([1]);\n",
  "stale.ts": "import { total } from \"./price\";\nexport const b = total([1]);\n",
  // The server resolves both of these to the broken import, whose line is not obviously one.
  "multiline.ts": "import {\n  total, // legacy name\n} from \"./price\";\nexport const d = total([1]);\n",
  "untyped.ts": "export function run(price: any) {\n  return price.total([1]);\n}\nexport const label = \"total\";\n",
  "unrelated.ts": "function total() {\n  return 1;\n}\nexport const c = total();\n",
};

export async function run(): Promise<void> {
  const folder = process.env.INTENTUMDIFF_VSCODE_FIXTURE as string;
  for (const [name, text] of Object.entries(FILES)) {
    fs.writeFileSync(path.join(folder, name), text);
  }
  execFileSync("git", ["init", "-q"], { cwd: folder });
  const uri = vscode.Uri.file(path.join(folder, "price.ts"));
  const symbol = { oldName: "total", newName: "subtotal", startLine: 0, endLine: 2 };

  await vscode.window.showTextDocument(uri);
  const result = await checkRename(folder, uri, symbol, engine);
  const places = result.unconfirmed.map((item) => `${path.basename(item.path)}:${item.line + 1}`).sort();
  console.log(`[rename] ${JSON.stringify({ ...result, unconfirmed: places })}`);
  console.log(`[rename] ${renameCheckMessage(symbol, result)}`);

  // The facts: every reference with the declaration among them, and where each old name leads.
  assert.deepEqual(sent?.references, { found: 3, includes_declaration: true });
  const definitions = new Set(sent?.places.flatMap((place) => place.definitions));
  for (const line of ["function total() {", "  total, // legacy name", "import { total } from \"./price\";"]) {
    assert.ok(definitions.has(line), `${line} missing from ${JSON.stringify([...definitions])}`);
  }

  // The broken import and its use, the untyped call and the string all still need a look.
  assert.deepEqual(places, ["multiline.ts:2", "multiline.ts:4", "stale.ts:1", "stale.ts:2", "untyped.ts:2", "untyped.ts:4"]);
  // The unrelated function of the same name, and its use, do not.
  assert.equal(result.otherSymbols, 2);
  // The import and the call in updated.ts.
  assert.equal(result.confirmedUses, 2);

  // A file type with no language support: everything found by text, and nothing cleared.
  const notes = path.join(folder, "notes.txt");
  fs.writeFileSync(notes, "subtotal\n");
  const textOnly = await checkRename(folder, vscode.Uri.file(notes), { ...symbol, endLine: 0 }, engine);
  assert.equal(sent?.references, null);
  assert.equal(textOnly.confirmedUses, undefined);
  assert.equal(textOnly.otherSymbols, 0);
  assert.equal(textOnly.unconfirmed.length, 8);
}

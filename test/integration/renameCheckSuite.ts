/** Runs in a real VS Code with its built-in TypeScript server: no engine, no fakes. */
import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { checkRename, renameCheckMessage } from "../../src/renameCheckCommand";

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
  const result = await checkRename(folder, uri, symbol);
  const places = result.unconfirmed.map((item) => `${path.basename(item.path)}:${item.line + 1}`).sort();
  console.log(`[rename] ${JSON.stringify({ ...result, unconfirmed: places })}`);
  console.log(`[rename] ${renameCheckMessage(symbol, result)}`);

  // The broken import and its use, the untyped call and the string all still need a look.
  assert.deepEqual(places, ["multiline.ts:2", "multiline.ts:4", "stale.ts:1", "stale.ts:2", "untyped.ts:2", "untyped.ts:4"]);
  // The unrelated function of the same name, and its use, do not.
  assert.equal(result.otherSymbols, 2);
  // The import and the call in updated.ts.
  assert.equal(result.confirmedUses, 2);

  // A file type with no language support: everything found by text, and nothing cleared.
  const notes = path.join(folder, "notes.txt");
  fs.writeFileSync(notes, "subtotal\n");
  const textOnly = await checkRename(folder, vscode.Uri.file(notes), { ...symbol, endLine: 0 });
  assert.equal(textOnly.confirmedUses, undefined);
  assert.equal(textOnly.otherSymbols, 0);
  assert.equal(textOnly.unconfirmed.length, 8);
}

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import test from "node:test";

const pkg = JSON.parse(readFileSync(path.join(__dirname, "../../package.json"), "utf8")) as {
  capabilities: { virtualWorkspaces?: { supported: boolean | "limited"; description?: string } };
};

test("VS Code is told the extension can't run in a virtual workspace, and why", () => {
  // vscode.dev, GitHub Repositories and similar have no folder on disk and no git binary, so
  // the engine can't run there; undeclared, the extension started and failed with an error.
  const virtual = pkg.capabilities.virtualWorkspaces;
  assert.equal(virtual?.supported, false);
  assert.match(virtual?.description ?? "", /folder on disk/u);
});

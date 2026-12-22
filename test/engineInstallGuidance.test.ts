import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { enoentFailureDetails, PYTHON_INSTALL_COMMAND } from "../src/config";

const root = join(__dirname, "..", "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const copyCommand = "command:intentumdiff.copyEngineInstallCommand";

test("the walkthrough starts by installing the engine (#install-guidance)", () => {
  const [first] = pkg.contributes.walkthroughs[0].steps as Array<{ id: string; description: string; media: { markdown: string } }>;
  assert.equal(first.id, "intentumdiff.gettingStarted.installEngine");
  assert.ok(first.description.includes(PYTHON_INSTALL_COMMAND));
  assert.ok(first.description.includes(copyCommand));
  assert.ok(first.description.includes("command:intentumdiff.restartServer"), "and a way to check it");
  assert.ok(existsSync(join(root, first.media.markdown)), "its page ships");
  assert.ok(readFileSync(join(root, first.media.markdown), "utf8").includes(PYTHON_INSTALL_COMMAND));
});

test("the empty Changes view names the engine prerequisite", () => {
  // The not-a-repository welcome has its own message (gitWorkTree.test.ts).
  for (const view of (pkg.contributes.viewsWelcome as Array<{ view: string; contents: string; when?: string }>)
    .filter((entry) => entry.when !== "intentumdiff.noGitRepository")) {
    assert.ok(view.contents.includes(PYTHON_INSTALL_COMMAND), view.view);
    assert.ok(view.contents.includes(copyCommand), view.view);
  }
});

test("only the Python not-found failure offers to copy the install command", () => {
  const python = { kind: "python" as const, userOverride: false, bundledPath: undefined };
  assert.equal(enoentFailureDetails("intentumdiff", python, undefined).installCommand, PYTHON_INSTALL_COMMAND);
  assert.equal(enoentFailureDetails("/opt/x/intentumdiff", { ...python, userOverride: true }, undefined).installCommand, undefined,
    "a wrong intentumdiff.executable path is fixed in the setting, not by installing");
  assert.equal(enoentFailureDetails("intentumdiff-live-server", { ...python, kind: "native" }, undefined).installCommand, undefined);
  assert.match(enoentFailureDetails("intentumdiff", python, undefined).message, /restart VS Code so it sees the new PATH/u);
  assert.ok((pkg.contributes.commands as Array<{ command: string }>).some((c) => c.command === "intentumdiff.copyEngineInstallCommand"));
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";

async function main(): Promise<void> {
  const fixture = mkdtempSync(path.join(tmpdir(), "intentumdiff-rename-"));
  try {
    await runTests({
      extensionDevelopmentPath: path.resolve(__dirname, "../../.."),
      extensionTestsPath: path.resolve(__dirname, "renameCheckSuite.js"),
      launchArgs: [fixture, "--disable-workspace-trust", "--disable-extensions", ...(process.getuid?.() === 0 ? ["--no-sandbox"] : [])],
      extensionTestsEnv: { ELECTRON_RUN_AS_NODE: undefined, INTENTUMDIFF_VSCODE_FIXTURE: fixture },
    });
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

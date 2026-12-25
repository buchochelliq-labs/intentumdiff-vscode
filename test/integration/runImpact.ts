import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } from "@vscode/test-electron";

/** A PATH that finds git and nothing else: no Python and no separately installed engine. */
function gitOnlyPath(temp: string): string {
  const find = (tool: string): string =>
    execFileSync(process.platform === "win32" ? "where" : "which", [tool], { encoding: "utf8" }).split(/\r?\n/u)[0];
  if (process.platform === "win32") {
    return [path.dirname(find("git")), path.join(process.env.SystemRoot ?? "C:\\Windows", "System32")].join(path.delimiter);
  }
  const bin = path.join(temp, "bin");
  mkdirSync(bin);
  for (const tool of process.env.INTENTUMDIFF_TEST_SCREENSHOT ? ["git", "import"] : ["git"]) {
    symlinkSync(find(tool), path.join(bin, tool));
  }
  return bin;
}

/**
 * Two ways to run it: INTENTUMDIFF_TEST_IMPACT_ENGINE names an engine that serves `impact`, or
 * INTENTUMDIFF_TEST_VSIX names a self-contained VSIX. The second installs that file into a new
 * profile with every setting at its default and only git on the PATH.
 */
async function main(): Promise<void> {
  const engine = process.env.INTENTUMDIFF_TEST_IMPACT_ENGINE;
  const vsix = process.env.INTENTUMDIFF_TEST_VSIX;
  if (Boolean(engine) === Boolean(vsix) || !path.isAbsolute(engine || vsix || "")) {
    throw new Error("Set INTENTUMDIFF_TEST_IMPACT_ENGINE or INTENTUMDIFF_TEST_VSIX to an absolute path");
  }
  const temp = mkdtempSync(path.join(tmpdir(), "intentumdiff-impact-"));
  const [workspace, profile] = [path.join(temp, "shop"), path.join(temp, "profile")];
  try {
    mkdirSync(workspace);
    mkdirSync(path.join(profile, "User"), { recursive: true });
    writeFileSync(path.join(profile, "User", "settings.json"), JSON.stringify({
      ...(engine ? { "intentumdiff.executable": engine, "intentumdiff.liveServer.engine": "python" } : {}),
      "intentumdiff.schemas.fetchMode": "off",
      "workbench.startupEditor": "none",
      "workbench.secondarySideBar.defaultVisibility": "hidden",
      "editor.minimap.enabled": false,
      "git.openRepositoryInParentFolders": "never",
    }));
    const git = (...args: string[]): void => {
      execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: workspace });
    };
    const write = (name: string, text: string): void => writeFileSync(path.join(workspace, name), text);
    write("price.py", "def total(items):\n    return sum(items)\n\n\ndef discount(value, percent):\n    return value * (100 - percent) / 100\n");
    write("invoice.py", "from price import discount, total\n\n\ndef build_invoice(items):\n    return discount(total(items), 10)\n");
    write("report.py", "from invoice import build_invoice\n\n\ndef monthly_report(orders):\n    return [build_invoice(order) for order in orders]\n");
    write("basket.py", "import price\n\n\nclass Basket:\n    def __init__(self, items):\n        self.items = items\n\n    def summary(self):\n        return price.total(self.items)\n");
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "Shop");
    // `total` is renamed and `discount` takes a new parameter; nothing else is updated.
    write("price.py", "def order_total(items):\n    return sum(items)\n\n\ndef discount(value, percent, limit):\n    return max(value * (100 - percent) / 100, limit)\n");
    let extensionDevelopmentPath = path.resolve(__dirname, "../../..");
    let extensionTestsPath = path.resolve(__dirname, "impactSuite.js");
    const vscodeExecutablePath = await downloadAndUnzipVSCode();
    if (vsix) {
      const extensions = path.join(temp, "extensions");
      const [command, ...args] = resolveCliArgsFromVSCodeExecutablePath(vscodeExecutablePath);
      execFileSync(command, [...args, "--user-data-dir", profile, "--extensions-dir", extensions,
        "--install-extension", vsix, "--force", ...(process.getuid?.() === 0 ? ["--no-sandbox"] : [])],
      { timeout: 120_000, shell: process.platform === "win32" });
      const installed = readdirSync(extensions).find((name) => name.startsWith("buchochelliq-labs.intentumdiff-"));
      if (!installed) {
        throw new Error("Installing the VSIX did not add the extension");
      }
      extensionDevelopmentPath = path.join(extensions, installed);
      // VS Code gives each extension its own API object, chosen by the file that asks for it.
      // The suite watches the extension's views, so it has to run from inside the extension.
      const suite = path.join(extensionDevelopmentPath, "out", "test", "integration", "impactSuite.js");
      cpSync(extensionTestsPath, suite);
      extensionTestsPath = suite;
    }
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: [workspace, "--user-data-dir", profile, "--disable-workspace-trust", "--disable-extensions",
        ...(process.env.INTENTUMDIFF_TEST_SCREENSHOT ? ["--force-device-scale-factor=2"] : []),
        ...(process.getuid?.() === 0 ? ["--no-sandbox"] : [])],
      extensionTestsEnv: { ELECTRON_RUN_AS_NODE: undefined, INTENTUMDIFF_VSCODE_FIXTURE: workspace,
        ...(vsix ? { PATH: gitOnlyPath(temp) } : {}) },
    });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

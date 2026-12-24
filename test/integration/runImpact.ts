import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";

/** Needs an engine that serves `impact`: set INTENTUMDIFF_TEST_IMPACT_ENGINE to its path. */
async function main(): Promise<void> {
  const engine = process.env.INTENTUMDIFF_TEST_IMPACT_ENGINE;
  if (!engine || !path.isAbsolute(engine)) {
    throw new Error("Set INTENTUMDIFF_TEST_IMPACT_ENGINE to the absolute path of an intentumdiff that serves `impact`");
  }
  const temp = mkdtempSync(path.join(tmpdir(), "intentumdiff-impact-"));
  const [workspace, profile] = [path.join(temp, "shop"), path.join(temp, "profile")];
  try {
    mkdirSync(workspace);
    mkdirSync(path.join(profile, "User"), { recursive: true });
    writeFileSync(path.join(profile, "User", "settings.json"), JSON.stringify({
      "intentumdiff.executable": engine,
      "intentumdiff.liveServer.engine": "python",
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
    await runTests({
      extensionDevelopmentPath: path.resolve(__dirname, "../../.."),
      extensionTestsPath: path.resolve(__dirname, "impactSuite.js"),
      launchArgs: [workspace, "--user-data-dir", profile, "--disable-workspace-trust", "--disable-extensions",
        ...(process.env.INTENTUMDIFF_TEST_SCREENSHOT ? ["--force-device-scale-factor=2"] : []),
        ...(process.getuid?.() === 0 ? ["--no-sandbox"] : [])],
      extensionTestsEnv: { ELECTRON_RUN_AS_NODE: undefined, INTENTUMDIFF_VSCODE_FIXTURE: workspace },
    });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

/**
 * Regenerates the README and documentation pictures from a real VS Code and a real engine.
 *
 *   INTENTUMDIFF_DOCS_ENGINE=/abs/intentumdiff INTENTUMDIFF_DOCS_OUT=/abs/dir \
 *   INTENTUMDIFF_DOCS_IMAGES=/abs/before.png:/abs/after.png \
 *   xvfb-run -a -s "-screen 0 2560x1600x24" npm run docs:media
 *
 * Linux only: needs ImageMagick's `import` and FFmpeg. Look at every picture before committing it.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { downloadAndUnzipVSCode, runTests } from "@vscode/test-electron";

function required(name: string): string {
  const value = process.env[name];
  if (!value || !path.isAbsolute(value)) {
    throw new Error(`Set ${name} to an absolute path`);
  }
  return value;
}

async function main(): Promise<void> {
  const engine = required("INTENTUMDIFF_DOCS_ENGINE");
  const out = required("INTENTUMDIFF_DOCS_OUT");
  const images = required("INTENTUMDIFF_DOCS_IMAGES").split(":");
  const root = path.resolve(__dirname, "../../..");
  const temp = mkdtempSync(path.join(tmpdir(), "intentumdiff-docs-"));
  const [workspace, profile] = [path.join(temp, "shop"), path.join(temp, "profile")];
  try {
    mkdirSync(out, { recursive: true });
    execFileSync("python3", [path.join(root, "scripts", "make_demo_shop.py"), workspace, ...images]);
    mkdirSync(path.join(profile, "User"), { recursive: true });
    writeFileSync(path.join(profile, "User", "settings.json"), JSON.stringify({
      "intentumdiff.executable": engine,
      "intentumdiff.liveServer.engine": "python",
      "intentumdiff.schemas.fetchMode": "off",
      "workbench.colorTheme": "Default Dark Modern",
      "workbench.startupEditor": "none",
      "workbench.secondarySideBar.defaultVisibility": "hidden",
      "workbench.layoutControl.enabled": false,
      "workbench.tips.enabled": false,
      "chat.disableAIFeatures": true,
      "window.title": "${activeEditorShort}${separator}shop",
      "window.commandCenter": false,
      "window.menuBarVisibility": "compact",
      "editor.minimap.enabled": false,
      "editor.fontSize": 13,
      "git.openRepositoryInParentFolders": "never",
      "git.autofetch": false,
    }));
    await runTests({
      vscodeExecutablePath: await downloadAndUnzipVSCode(),
      extensionDevelopmentPath: root,
      extensionTestsPath: path.resolve(__dirname, "docsMediaSuite.js"),
      launchArgs: [workspace, "--user-data-dir", profile, "--disable-workspace-trust", "--disable-extensions",
        "--force-device-scale-factor=2", "--remote-debugging-port=0", "--skip-welcome",
        ...(process.getuid?.() === 0 ? ["--no-sandbox"] : [])],
      extensionTestsEnv: { ELECTRON_RUN_AS_NODE: undefined, INTENTUMDIFF_REAL_PROFILE: profile,
        INTENTUMDIFF_DOCS_WORKSPACE: workspace, INTENTUMDIFF_DOCS_OUT: out },
    });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

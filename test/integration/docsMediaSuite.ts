/** Walks a real review of the demo shop and pictures each screen; see runDocsMedia.ts. */
import * as assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { waitForVisible } from "./desktopEvidence";

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const command = vscode.commands.executeCommand;

interface ReviewState { files: { relativePath: string; status: string; assetDiff?: { status: string } }[] }

async function until(what: string, done: () => Promise<boolean> | boolean): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (!(await done())) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await wait(250);
  }
}

async function reviewView(view: string): Promise<void> {
  const page = `.diff-app[data-review-view="${view}"] [data-review-page="${view}"]`;
  await waitForVisible(`.product-tab[data-review-view="${view}"]`, true, false, undefined, page);
  await waitForVisible(page);
}

export async function run(): Promise<void> {
  const root = process.env.INTENTUMDIFF_DOCS_WORKSPACE as string;
  const out = process.env.INTENTUMDIFF_DOCS_OUT as string;
  const uri = (name: string): vscode.Uri => vscode.Uri.file(path.join(root, name));
  const file = (name: string): object => ({ folderUri: vscode.Uri.file(root).toString(), relativePath: name });
  const shot = async (name: string, settle = 1_500): Promise<void> => {
    await command("notifications.clearAll");
    await wait(settle);
    // Leave out the window's title bar: it names the test host, not anything a user sees.
    execFileSync("import", ["-window", "root", "-crop", "2560x1536+0+60", "+repage", path.join(out, `${name}.png`)]);
  };
  const extension = vscode.extensions.getExtension("buchochelliq-labs.intentumdiff");
  assert.ok(extension);
  await extension.activate();
  await command("notifications.toggleDoNotDisturbMode");
  await command("workbench.view.extension.intentumdiffActivity");
  await command("intentumdiff.refreshReview");
  await until("the review", async () => {
    const files = (await command<ReviewState>("intentumdiff.test.getReviewState"))?.files ?? [];
    return files.length === 4 && files.every((item) => item.status !== "pending")
      && files.some((item) => item.assetDiff?.status === "compared");
  });
  await command("intentumdiff.impact.focus");
  await command("intentumdiff.review.focus");

  // Start on a finished screen, without VS Code's own start-up notices.
  await command("intentumdiff.openSemanticDiff", file("shop/pricing.py"));
  await wait(3_000);
  await command("notifications.clearAll");

  // The film: each scene's start time is kept so its caption can be added afterwards.
  const camera = spawn("ffmpeg", ["-v", "error", "-y", "-f", "x11grab", "-draw_mouse", "0", "-video_size", "2560x1600",
    "-framerate", "12", "-i", process.env.DISPLAY as string, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "16",
    "-pix_fmt", "yuv420p", path.join(out, "tour.raw.mp4")], { stdio: ["pipe", "ignore", "inherit"] });
  const stopped = new Promise<void>((resolve) => camera.on("exit", () => resolve()));
  await wait(1_000);
  const started = Date.now();
  const scenes: { at: number; caption: string }[] = [];
  const scene = (caption: string): void => { scenes.push({ at: (Date.now() - started) / 1000, caption }); };

  scene("Every change, grouped by what it does");
  await shot("review", 3_000);
  await wait(1_500);

  scene("Protected settings come first");
  await command("intentumdiff.openSemanticDiff", file("deploy.yaml"));
  await shot("guardrail", 2_500);
  await wait(1_500);

  scene("Impact: what your change broke elsewhere");
  await waitForVisible('.pane-header[aria-label^="Semantic Changes"]', true);
  await command("intentumdiff.impact.focus");
  await vscode.window.showTextDocument(uri("shop/invoice.py"), { preview: false, preserveFocus: true });
  await shot("impact", 2_500);
  await wait(1_500);

  scene("The reason sits above the code");
  await command("intentumdiff.review.focus");
  const source = await vscode.window.showTextDocument(uri("shop/pricing.py"), { preview: false });
  source.revealRange(new vscode.Range(0, 0, 0, 0));
  await until("the CodeLens", async () => {
    const lenses = await command<vscode.CodeLens[]>("vscode.executeCodeLensProvider", source.document.uri);
    return lenses.some((lens) => lens.command?.command.startsWith("intentumdiff."));
  });
  await shot("codelens", 2_500);
  await wait(1_500);

  scene("The whole review on one page");
  await command("workbench.action.closeAllEditors");
  await command("intentumdiff.openReviewDashboard");
  await waitForVisible(".dashboard-pills", false, true);
  await shot("intent-review", 2_500);
  await wait(1_500);

  scene("Release notes, written from the change");
  await command("intentumdiff.openReviewPanel", file("shop/pricing.py"));
  await reviewView("release-notes");
  await shot("release-notes", 2_500);
  await wait(1_500);

  scene("Images are compared as pictures");
  await command("intentumdiff.openReviewPanel", file("assets/banner.png"));
  await reviewView("semantic");
  await shot("image-review", 3_000);
  await wait(1_500);
  const length = (Date.now() - started) / 1000;
  camera.stdin.write("q");
  await stopped;
  fs.writeFileSync(path.join(out, "tour.json"), JSON.stringify({ length, scenes }, null, 2));

  await command("intentumdiff.openReviewPanel", file("shop/pricing.py"));
  await reviewView("semantic");
  await shot("review-panel");
  await reviewView("intent");
  await shot("intent");
  await reviewView("evidence");
  await shot("evidence");
  await command("workbench.action.closeAllEditors");
  await command("intentumdiff.openImpactGraph");
  await waitForVisible(".box", false);
  await waitForVisible('.box[data-id$="build_invoice"] .more', true);
  await shot("impact-graph");
  await command("workbench.action.closeAllEditors");
  await vscode.workspace.getConfiguration("workbench").update("colorTheme", "Default Light Modern", vscode.ConfigurationTarget.Global);
  await command("intentumdiff.openSemanticDiff", file("shop/pricing.py"));
  await shot("light-theme", 3_000);
}

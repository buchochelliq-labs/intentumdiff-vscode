/** Runs in a real VS Code against a real engine: open the Impact view, follow a place, then fix a caller. */
import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import type { ImpactTreeProvider } from "../../src/impactTree";

function outline(provider: ImpactTreeProvider): string[] {
  const rows: string[] = [];
  const visit = (parent: Parameters<ImpactTreeProvider["getTreeItem"]>[0] | undefined, indent: string): void => {
    for (const child of provider.getChildren(parent)) {
      const item = provider.getTreeItem(child);
      rows.push(`${indent}${String(item.label)} | ${String(item.description)}`);
      visit(child, `${indent}  `);
    }
  };
  visit(undefined, "");
  return rows;
}

async function until(what: string, done: () => boolean): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (!done()) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

export async function run(): Promise<void> {
  const folder = process.env.INTENTUMDIFF_VSCODE_FIXTURE as string;
  // The provider the extension registers, caught as it is created.
  let provider: ImpactTreeProvider | undefined;
  const create = vscode.window.createTreeView;
  (vscode.window as { createTreeView: unknown }).createTreeView = (id: string, options: { treeDataProvider: unknown }) => {
    if (id === "intentumdiff.impact") {
      provider = options.treeDataProvider as ImpactTreeProvider;
    }
    return (create as (id: string, options: unknown) => unknown)(id, options);
  };
  const extension = vscode.extensions.getExtension("buchochelliq-labs.intentumdiff");
  assert.ok(extension);
  await extension.activate();
  await vscode.commands.executeCommand("intentumdiff.refreshReview");
  await vscode.commands.executeCommand("workbench.view.extension.intentumdiffActivity");
  const shown = (): string[] => (provider ? outline(provider) : []);
  // The view is offered once the engine has said it serves the graph.
  await until("the impact of the change", () => {
    void vscode.commands.executeCommand("intentumdiff.impact.focus").then(undefined, () => undefined);
    return shown().length > 0;
  });
  console.log(`[impact]\n${shown().join("\n")}`);
  const beforeFix = [
    "discount | parameters changed · 1 place",
    "  build_invoice | invoice.py:5",
    "    monthly_report | report.py:5",
    "total | renamed to order_total · 3 places",
    "  invoice.py | import will fail · invoice.py:1",
    "  Basket.summary | basket.py:9",
    "  build_invoice | invoice.py:5",
    "    monthly_report | report.py:5",
  ];
  assert.deepEqual(shown(), beforeFix);

  const screenshot = process.env.INTENTUMDIFF_TEST_SCREENSHOT;
  if (screenshot) {
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(folder, "price.py")), { preserveFocus: true });
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    execFileSync("import", ["-window", "root", screenshot]);
  }

  // Clicking a place opens it at its line.
  assert.ok(provider);
  const total = provider.getChildren()[1];
  const { command } = provider.getTreeItem(provider.getChildren(total)[1]);
  assert.ok(command);
  await vscode.commands.executeCommand(command.command, ...(command.arguments ?? []));
  const editor = vscode.window.activeTextEditor;
  assert.equal(path.basename(editor?.document.uri.fsPath ?? ""), "basket.py");
  assert.equal(editor?.selection.active.line, 8);

  // Updating a caller takes it off the list without asking for anything, also when the Impact
  // view is the only one of ours on screen.
  await vscode.commands.executeCommand("intentumdiff.review.toggleVisibility");
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const basket = path.join(folder, "basket.py");
  fs.writeFileSync(basket, fs.readFileSync(basket, "utf8").replace("price.total", "price.order_total"));
  await until("the fixed caller to leave the list", () => shown().length > 0 && !shown().some((row) => row.includes("basket.py")));
  assert.deepEqual(shown(), beforeFix
    .filter((row) => !row.includes("basket.py"))
    .map((row) => row.replace("3 places", "2 places")));
}

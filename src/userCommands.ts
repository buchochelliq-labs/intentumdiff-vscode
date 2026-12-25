// Command flows that need little from the controller: pick the base ref, pick the visible
// change types, copy the engine install command. Extracted from extension.ts; the controller
// passes in the one or two hooks each needs.
import * as vscode from "vscode";
import { l10n } from "./l10n";
import { PYTHON_INSTALL_COMMAND } from "./config";
import { readLiveServerSettings } from "./extensionSettings";
import { listGitRefs, refForSetting, resolveGitRef } from "./scm";
import { readRenamedSetting } from "./settingsMigration";
import { updateSettingWhereDefined } from "./startupSettings";
import { VISIBLE_CHANGE_TYPES, visibleChangeTypeWrites } from "./visibleChangeTypes";

/** Compare With Branch, Tag or Commit…: sets intentumdiff.ref for the workspace. */
export async function pickBaseRef(flash: (text: string) => void): Promise<void> {
  const folder = vscode.window.activeTextEditor
    ? vscode.workspace.getWorkspaceFolder(vscode.window.activeTextEditor.document.uri)
    : vscode.workspace.workspaceFolders?.[0];
  const current = readLiveServerSettings().ref;
  type RefItem = vscode.QuickPickItem & { ref?: string; custom?: boolean };
  const refs = folder ? await listGitRefs(folder) : [];
  const kindLabel = { branch: "branch", remote: "remote branch", tag: "tag" } as const;
  const items: RefItem[] = [
    { label: "HEAD", description: "uncommitted changes (default)", ref: "HEAD" },
    { label: "HEAD~1", description: "also the last commit", ref: "HEAD~1" },
    { label: "@{u}", description: "unpushed commits", ref: "@{u}" },
    ...(refs.length > 0 ? [{ label: "Branches and tags", kind: vscode.QuickPickItemKind.Separator } as RefItem] : []),
    ...refs.map((ref): RefItem => ({ label: ref.name, description: kindLabel[ref.kind], ref: refForSetting(ref, refs) })),
    { label: "Other ref or commit…", description: "type a branch, tag or SHA", custom: true },
  ].map((item) => item.ref === current ? { ...item, description: `${item.description} · current` } : item);
  const picked = await vscode.window.showQuickPick(items, {
    title: l10n.t("IntentumDiff: compare the working tree with…"),
    placeHolder: l10n.t("Current base: {0}", current),
    matchOnDescription: true,
  });
  if (!picked) {
    return;
  }
  const ref = picked.custom
    ? (await vscode.window.showInputBox({ title: l10n.t("Base ref"), prompt: l10n.t("A branch, tag, commit SHA or rev expression"), value: current }))?.trim()
    : picked.ref;
  if (!ref || ref === current) {
    return;
  }
  if (folder && !(await resolveGitRef(folder, ref))) {
    void vscode.window.showWarningMessage(l10n.t("IntentumDiff: \"{0}\" is not a commit in {1}.", ref, folder.name));
    return;
  }
  // A ref change restarts the engine and re-runs the review (see the configuration listener).
  await vscode.workspace.getConfiguration("intentumdiff").update("ref", ref, vscode.ConfigurationTarget.Workspace);
  flash(l10n.t("IntentumDiff: comparing with {0}", ref));
}

/** Configure Visible Change Types. Returns true when the user accepted the picker. */
export async function pickVisibleChangeTypes(): Promise<boolean> {
  const config = vscode.workspace.getConfiguration("intentumdiff");
  const shownNow = new Map(VISIBLE_CHANGE_TYPES.map((type) => [
    type.setting,
    type.inverted ? !readRenamedSetting(config, type.setting, false) : config.get(type.setting, true),
  ]));
  const picked = await vscode.window.showQuickPick(
    VISIBLE_CHANGE_TYPES.map((type) => ({ ...type, picked: shownNow.get(type.setting) })),
    {
      canPickMany: true,
      title: l10n.t("IntentumDiff visible change types"),
    },
  );
  if (!picked) {
    return false;
  }
  // Only what changed, at the scope that defines it (user settings when nothing does), so
  // accepting unchanged writes nothing and the picker also works with no folder open.
  for (const write of visibleChangeTypeWrites(shownNow, new Set(picked.map((item) => item.setting)))) {
    await updateSettingWhereDefined(write.setting, write.value);
  }
  return true;
}

/** Copy Engine Install Command, then offer a terminal or an engine restart. */
export async function copyEngineInstallCommand(restartEngine: () => void): Promise<void> {
  await vscode.env.clipboard.writeText(PYTHON_INSTALL_COMMAND);
  const next = await vscode.window.showInformationMessage(
    l10n.t("Copied \"{0}\". Run it in a terminal, then restart the engine.", PYTHON_INSTALL_COMMAND),
    "Open Terminal",
    "Restart LiveServer",
  );
  if (next === "Open Terminal") {
    await vscode.commands.executeCommand("workbench.action.terminal.new");
  } else if (next === "Restart LiveServer") {
    restartEngine();
  }
}

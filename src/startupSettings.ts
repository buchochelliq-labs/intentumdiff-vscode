// Settings and installation housekeeping that runs outside the controller: writing a setting
// where it takes effect, moving renamed user settings, and warning about the retired
// pre-rebrand extension. Extracted from extension.ts.
import * as vscode from "vscode";
import { l10n } from "./l10n";
import { settingWriteScope } from "./config";
import { planGlobalMigration, renamedSettingScopes } from "./settingsMigration";

/** The pre-rebrand extension id. Kept as a literal: it is history, not configuration. */
const RETIRED_EXTENSION_ID = "buchochelliq-labs.intentdiff";

/** Update an `intentumdiff.*` setting at the scope that currently defines it (see
 *  settingWriteScope), so a toggle is never masked by a workspace value. */
export async function updateSettingWhereDefined(key: string, value: unknown): Promise<void> {
  const config = vscode.workspace.getConfiguration("intentumdiff");
  const target = {
    workspaceFolder: vscode.ConfigurationTarget.WorkspaceFolder,
    workspace: vscode.ConfigurationTarget.Workspace,
    global: vscode.ConfigurationTarget.Global,
  }[settingWriteScope(renamedSettingScopes(config, key))];
  await config.update(key, value, target);
}

/**
 * Warn when the pre-rebrand extension is still installed alongside this one.
 *
 * VS Code treats a renamed id as a DIFFERENT extension, so installing this version does not
 * replace `intentdiff` — both stay enabled, both register the same commands, providers and
 * status-bar items, and whichever activates first wins. The symptom is not "two extensions
 * installed"; it is commands that do nothing, or results from a version the user thought they
 * had replaced. That is unattributable from the outside, so say it plainly.
 *
 * The changelog documents this, but a changelog only reaches people who read one.
 */
export function warnAboutRetiredExtension(): void {
  if (!vscode.extensions.getExtension(RETIRED_EXTENSION_ID)) {
    return;
  }
  const uninstall = "Show me how";
  void vscode.window
    .showWarningMessage(
      l10n.t("The older 'IntentDiff' extension is still installed. It registers the same commands as IntentumDiff, so results may come from whichever loads first. Uninstall it to avoid confusing behaviour."),
      uninstall,
    )
    .then((choice) => {
      if (choice !== uninstall) {
        return;
      }
      void vscode.commands.executeCommand(
        "workbench.extensions.search",
        `@installed ${RETIRED_EXTENSION_ID}`,
      );
    });
}

/**
 * Move renamed settings in the user's own settings to their new keys. Workspace and folder
 * values are left alone (they live in the user's repository) and keep working through
 * readRenamedSetting; see settingsMigration.ts.
 */
export async function migrateRenamedUserSettings(): Promise<void> {
  const config = vscode.workspace.getConfiguration("intentumdiff");
  for (const step of planGlobalMigration(config)) {
    try {
      await config.update(step.to, step.value, vscode.ConfigurationTarget.Global);
      await config.update(step.from, undefined, vscode.ConfigurationTarget.Global);
    } catch {
      // Unwritable user settings: the old key still works through readRenamedSetting.
    }
  }
}

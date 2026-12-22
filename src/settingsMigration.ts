// Renamed setting keys, and how old values keep working.
//
// Pure and vscode-free so it is unit-testable; extension.ts passes in the configuration.
//
// Two rules:
// - Reading: a value set under the new key wins at any scope; otherwise a value under the
//   old key is used. So nobody's settings stop working, whatever scope they are at.
// - Migrating: only the user's own settings (Global) are moved to the new key, once, at
//   activation. Workspace and folder settings live in the user's repository
//   (.vscode/settings.json), so writing them would leave an unexpected diff; those keep
//   working through the read rule, and VS Code marks the old key as deprecated there.

/** Keys relative to the `intentumdiff` section. */
export interface RenamedSetting {
  from: string;
  to: string;
}

export const RENAMED_SETTINGS: readonly RenamedSetting[] = [
  { from: "diff.defaultMode", to: "review.nativeDiffMode" },
  { from: "diff.contextLines", to: "review.nativeDiffContextLines" },
  { from: "diff.hideComments", to: "visualization.hideComments" },
  { from: "diff.fallbackDiff", to: "visualization.fallbackDiff" },
];

/** The parts of `vscode.WorkspaceConfiguration.inspect()` this module reads. */
export interface InspectedSetting<T> {
  globalValue?: T;
  workspaceValue?: T;
  workspaceFolderValue?: T;
}

/** The parts of `vscode.WorkspaceConfiguration` this module reads. */
export interface SettingsReader {
  get<T>(key: string, defaultValue: T): T;
  inspect<T>(key: string): InspectedSetting<T> | undefined;
}

function isSetAnywhere<T>(inspected: InspectedSetting<T> | undefined): boolean {
  return inspected !== undefined && (
    inspected.globalValue !== undefined
    || inspected.workspaceValue !== undefined
    || inspected.workspaceFolderValue !== undefined
  );
}

/** The old key a renamed setting used to have, if any. */
export function previousKey(key: string): string | undefined {
  return RENAMED_SETTINGS.find((rename) => rename.to === key)?.from;
}

/**
 * Read a setting by its current key, falling back to its old key when only the old one is
 * set. Keys not in RENAMED_SETTINGS read as usual.
 */
export function readRenamedSetting<T>(config: SettingsReader, key: string, defaultValue: T): T {
  const old = previousKey(key);
  if (old !== undefined && !isSetAnywhere(config.inspect<T>(key)) && isSetAnywhere(config.inspect<T>(old))) {
    return config.get<T>(old, defaultValue);
  }
  return config.get<T>(key, defaultValue);
}

/** Both keys, for `affectsConfiguration` checks: a change to either changes the value. */
export function keysAffecting(key: string): string[] {
  const old = previousKey(key);
  return old === undefined ? [key] : [key, old];
}

export interface GlobalMigrationStep {
  from: string;
  to: string;
  value: unknown;
}

/**
 * The user-settings moves to make: an old key set in user settings whose new key is not.
 * When both are set, the new key already wins and the old one is left for the user to
 * remove, so no value is ever thrown away.
 */
export function planGlobalMigration(config: Pick<SettingsReader, "inspect">): GlobalMigrationStep[] {
  const steps: GlobalMigrationStep[] = [];
  for (const rename of RENAMED_SETTINGS) {
    const oldValue = config.inspect<unknown>(rename.from)?.globalValue;
    const newValue = config.inspect<unknown>(rename.to)?.globalValue;
    if (oldValue !== undefined && newValue === undefined) {
      steps.push({ from: rename.from, to: rename.to, value: oldValue });
    }
  }
  return steps;
}

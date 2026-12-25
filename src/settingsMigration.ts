// Renamed setting keys, and how old values keep working.
//
// Pure and vscode-free so it is unit-testable; extension.ts passes in the configuration.
//
// Two rules:
// - Reading: VS Code's scope order still decides (folder, then workspace, then user). At
//   each scope the new key wins over the old one, and either key counts as set. So a
//   workspace value under the old key still overrides a user value under the new key, and
//   nobody's settings stop working or change meaning, whatever scope they are at.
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

/** The old key a renamed setting used to have, if any. */
export function previousKey(key: string): string | undefined {
  return RENAMED_SETTINGS.find((rename) => rename.to === key)?.from;
}

const SCOPES_MOST_SPECIFIC_FIRST = ["workspaceFolderValue", "workspaceValue", "globalValue"] as const;

/**
 * Read a setting by its current key, honouring a value still under its old key. The most
 * specific scope that sets either key decides; within a scope the new key wins. Keys not in
 * RENAMED_SETTINGS read as usual.
 */
export function readRenamedSetting<T>(config: SettingsReader, key: string, defaultValue: T): T {
  const old = previousKey(key);
  if (old === undefined) {
    return config.get<T>(key, defaultValue);
  }
  const current = config.inspect<T>(key);
  const previous = config.inspect<T>(old);
  for (const scope of SCOPES_MOST_SPECIFIC_FIRST) {
    const value = current?.[scope] ?? previous?.[scope];
    if (value !== undefined) {
      return value;
    }
  }
  return defaultValue;
}

/**
 * Where each scope sets a renamed setting under either key, for choosing where a write
 * must go. A workspace that still sets only the old key must get the new key written there
 * too: written to user settings instead, `readRenamedSetting` would keep returning the
 * workspace's old value and the change would undo itself.
 */
export function renamedSettingScopes<T>(
  config: SettingsReader,
  key: string,
): { workspaceFolderValue?: T; workspaceValue?: T; globalValue?: T } | undefined {
  const current = config.inspect<T>(key);
  const old = previousKey(key);
  if (old === undefined) {
    return current;
  }
  const previous = config.inspect<T>(old);
  return {
    workspaceFolderValue: current?.workspaceFolderValue ?? previous?.workspaceFolderValue,
    workspaceValue: current?.workspaceValue ?? previous?.workspaceValue,
    globalValue: current?.globalValue ?? previous?.globalValue,
  };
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

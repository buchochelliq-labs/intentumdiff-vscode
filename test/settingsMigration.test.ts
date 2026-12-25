import assert from "node:assert/strict";
import test from "node:test";
import { loadManifest } from "./manifest";
import {
  RENAMED_SETTINGS,
  keysAffecting,
  planGlobalMigration,
  readRenamedSetting,
  renamedSettingScopes,
  type InspectedSetting,
  type SettingsReader,
} from "../src/settingsMigration";

const pkg = loadManifest() as {
  contributes: { configuration: Array<{ properties: Record<string, Record<string, unknown>> }> };
};
const properties = Object.assign({}, ...pkg.contributes.configuration.map((section) => section.properties)) as
  Record<string, Record<string, unknown>>;

/** A fake configuration: values by key and scope; the effective value is folder > workspace > global. */
function reader(values: Record<string, InspectedSetting<unknown>>): SettingsReader {
  return {
    get<T>(key: string, defaultValue: T): T {
      const v = values[key];
      return (v?.workspaceFolderValue ?? v?.workspaceValue ?? v?.globalValue ?? defaultValue) as T;
    },
    inspect<T>(key: string): InspectedSetting<T> | undefined {
      return values[key] as InspectedSetting<T> | undefined;
    },
  };
}

test("an old key still works when the new one isn't set, at any scope", () => {
  const config = reader({ "diff.hideComments": { workspaceValue: true } });
  assert.equal(readRenamedSetting(config, "visualization.hideComments", false), true);
  const global = reader({ "diff.contextLines": { globalValue: 7 } });
  assert.equal(readRenamedSetting(global, "review.nativeDiffContextLines", 3), 7);
});

test("scope order still decides across the two keys; within a scope the new key wins", () => {
  // A workspace value under the old key still overrides a user value under the new key.
  const workspaceOld = reader({
    "diff.defaultMode": { workspaceValue: "full" },
    "review.nativeDiffMode": { globalValue: "semanticOnly" },
  });
  assert.equal(readRenamedSetting(workspaceOld, "review.nativeDiffMode", "semanticOnly"), "full");
  const sameScope = reader({
    "diff.defaultMode": { workspaceValue: "full" },
    "review.nativeDiffMode": { workspaceValue: "semanticOnly" },
  });
  assert.equal(readRenamedSetting(sameScope, "review.nativeDiffMode", "full"), "semanticOnly");
});

test("migrating user settings never changes the effective value (#176 review)", () => {
  const before = { "diff.hideComments": { globalValue: true, workspaceValue: false } };
  const config = reader(before);
  const effectiveBefore = readRenamedSetting(config, "visualization.hideComments", false);
  const [step] = planGlobalMigration(config);
  assert.ok(step);
  const after = reader({
    "diff.hideComments": { workspaceValue: false },
    "visualization.hideComments": { globalValue: step.value },
  });
  assert.equal(readRenamedSetting(after, "visualization.hideComments", false), effectiveBefore);
  assert.equal(effectiveBefore, false);
});

test("unset keys read their default, and other keys read as usual", () => {
  assert.equal(readRenamedSetting(reader({}), "visualization.fallbackDiff", true), true);
  assert.equal(readRenamedSetting(reader({ ref: { globalValue: "main" } }), "ref", "HEAD"), "main");
});

test("a change to either key counts as a change to the setting", () => {
  assert.deepEqual(keysAffecting("visualization.hideComments"), ["visualization.hideComments", "diff.hideComments"]);
  assert.deepEqual(keysAffecting("ref"), ["ref"]);
});

test("only user settings are migrated, and a set new key is never overwritten", () => {
  const config = reader({
    "diff.hideComments": { globalValue: true, workspaceValue: false },
    "diff.contextLines": { globalValue: 5 },
    "review.nativeDiffContextLines": { globalValue: 2 },
    "diff.fallbackDiff": { workspaceValue: false },
  });
  assert.deepEqual(planGlobalMigration(config), [
    { from: "diff.hideComments", to: "visualization.hideComments", value: true },
  ]);
});

test("every renamed key is contributed, with the old one deprecated and pointing at the new one", () => {
  for (const { from, to } of RENAMED_SETTINGS) {
    const next = properties[`intentumdiff.${to}`];
    const old = properties[`intentumdiff.${from}`];
    assert.ok(next, `missing intentumdiff.${to}`);
    assert.equal(next.markdownDeprecationMessage, undefined);
    assert.match(String(old?.markdownDeprecationMessage), new RegExp(`intentumdiff\\.${to.replace(".", "\\.")}`, "u"));
    assert.deepEqual(next.default, old?.default);
    assert.deepEqual(next.enum, old?.enum);
  }
});

test("a write lands where the old key is set, so the toggle doesn't undo itself", async () => {
  const { settingWriteScope } = await import("../src/config");
  // The workspace still sets only the deprecated key.
  const values: Record<string, InspectedSetting<unknown>> = { "diff.hideComments": { workspaceValue: true } };
  const config = reader(values);
  assert.equal(settingWriteScope(config.inspect("visualization.hideComments")), "global", "the bug: new key alone says user settings");
  const scope = settingWriteScope(renamedSettingScopes(config, "visualization.hideComments"));
  assert.equal(scope, "workspace");
  // Writing there takes effect: the new key wins within a scope.
  values["visualization.hideComments"] = { workspaceValue: false };
  assert.equal(readRenamedSetting(config, "visualization.hideComments", false), false);
  // Written to user settings instead, the workspace's old value would still win.
  values["visualization.hideComments"] = { globalValue: false };
  assert.equal(readRenamedSetting(config, "visualization.hideComments", false), true);
});

test("a setting that was never renamed keeps its own scopes", () => {
  const config = reader({ "review.groupBy": { workspaceFolderValue: "file" } });
  assert.deepEqual(renamedSettingScopes(config, "review.groupBy"), { workspaceFolderValue: "file" });
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { VISIBLE_CHANGE_TYPES, visibleChangeTypeWrites } from "../src/visibleChangeTypes";

const pkg = JSON.parse(readFileSync(join(__dirname, "..", "..", "package.json"), "utf8")) as {
  contributes: { configuration: { properties: Record<string, { type: string; default: unknown }> }[] };
};
const contributed = Object.assign({}, ...pkg.contributes.configuration.map((section) => section.properties)) as Record<string, { type: string; default: unknown }>;

test("every setting the visible-change-types picker writes is registered (VS Code refuses the rest)", () => {
  for (const type of VISIBLE_CHANGE_TYPES) {
    const setting = contributed[`intentumdiff.${type.setting}`];
    assert.ok(setting, `intentumdiff.${type.setting} must be contributed`);
    assert.equal(setting.type, "boolean");
    assert.equal(setting.default, type.inverted ? false : true, `${type.setting}: everything is shown by default`);
  }
});

const allShown = new Map(VISIBLE_CHANGE_TYPES.map((type) => [type.setting, true]));
const allSettings = new Set(VISIBLE_CHANGE_TYPES.map((type) => type.setting));

test("accepting the picker unchanged writes nothing", () => {
  assert.deepEqual(visibleChangeTypeWrites(allShown, allSettings), []);
});

test("only the changed types are written, comments as 'hidden'", () => {
  const picked = new Set([...allSettings].filter((setting) => setting !== "visualization.movedCode" && setting !== "visualization.hideComments"));
  assert.deepEqual(visibleChangeTypeWrites(allShown, picked), [
    { setting: "visualization.movedCode", value: false },
    { setting: "visualization.hideComments", value: true },
  ]);
  const hidden = new Map(allShown);
  hidden.set("visualization.hideComments", false);
  assert.deepEqual(visibleChangeTypeWrites(hidden, allSettings), [{ setting: "visualization.hideComments", value: false }]);
});

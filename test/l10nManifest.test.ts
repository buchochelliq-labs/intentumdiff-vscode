import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import test from "node:test";
import { englishStrings } from "./manifest";

const raw = readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf8");
const pkg = JSON.parse(raw);
const strings = englishStrings();

test("every %key% in package.json has English text, and package.nls.json has no unused keys", () => {
  const used = new Set([...raw.matchAll(/"%([^%"]+)%"/gu)].map((match) => match[1]));
  assert.ok(used.size > 100);
  for (const key of used) {
    assert.ok(typeof strings[key] === "string" && strings[key].length > 0, `missing English text for ${key}`);
  }
  assert.deepEqual(Object.keys(strings).filter((key) => !used.has(key)), [], "unused keys in package.nls.json");
});

test("user-facing manifest text is translatable, not inline English", () => {
  const placeholder = /^%[^%]+%$/u;
  const offenders: string[] = [];
  const check = (where: string, value: unknown) => {
    if (typeof value === "string" && !placeholder.test(value)) offenders.push(`${where}: ${value.slice(0, 40)}`);
  };
  check("displayName", pkg.displayName);
  check("description", pkg.description);
  for (const command of pkg.contributes.commands) check(command.command, command.title);
  for (const section of pkg.contributes.configuration) {
    check("config section", section.title);
    for (const [key, prop] of Object.entries(section.properties) as Array<[string, Record<string, unknown>]>) {
      check(key, prop.markdownDescription ?? prop.description);
    }
  }
  for (const views of Object.values(pkg.contributes.views) as Array<Array<{ id: string; name: string }>>) {
    for (const view of views) check(view.id, view.name);
  }
  for (const welcome of pkg.contributes.viewsWelcome) check(`welcome ${welcome.view}`, welcome.contents);
  for (const walkthrough of pkg.contributes.walkthroughs) {
    for (const step of walkthrough.steps) {
      check(step.id, step.title);
      check(step.id, step.description);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the placeholders resolve to the text users saw before", () => {
  assert.equal(strings["extension.displayName"], "IntentumDiff");
  assert.equal(strings["command.intentumdiff.pickBaseRef.title"], "IntentumDiff: Compare With Branch, Tag or Commit…");
  assert.match(strings["viewsWelcome.intentumdiff.review.noGitRepository"], /\(command:git\.init\)/u);
});

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import test from "node:test";
import { l10nStub } from "./l10nStub";

const root = path.join(__dirname, "..", "..");
const bundle = JSON.parse(readFileSync(path.join(root, "l10n", "bundle.l10n.json"), "utf8")) as Record<string, string>;
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { l10n?: string };

function sourceMessages(): Set<string> {
  const messages = new Set<string>();
  for (const file of readdirSync(path.join(root, "src")).filter((name) => name.endsWith(".ts"))) {
    const source = readFileSync(path.join(root, "src", file), "utf8");
    for (const match of source.matchAll(/\bl10n\.t\(\s*"((?:[^"\\]|\\.)*)"/gu)) {
      messages.add(JSON.parse(`"${match[1]}"`) as string);
    }
  }
  return messages;
}

test("VS Code is pointed at the runtime bundle", () => {
  assert.equal(pkg.l10n, "./l10n");
});

test("l10n/bundle.l10n.json is up to date with every l10n.t() message (run npm run l10n:export)", () => {
  const messages = sourceMessages();
  assert.ok(messages.size > 60, `found ${messages.size}`);
  assert.deepEqual([...messages].filter((message) => !(message in bundle)), [], "missing from the bundle");
  assert.deepEqual(Object.keys(bundle).filter((message) => !messages.has(message)), [], "stale bundle entries");
});

test("notifications, status bar text and quick-pick titles go through l10n.t", () => {
  const offenders: string[] = [];
  for (const file of ["extension.ts", "diffSurfaceController.ts", "intentLlmExplainer.ts", "reviewTelemetryService.ts", "startupSettings.ts", "userCommands.ts"]) {
    const source = readFileSync(path.join(root, "src", file), "utf8");
    for (const match of source.matchAll(/(?:show(?:Information|Warning|Error)Message|this\.showStatus|this\.setWorkspaceStatus|this\.flashStatus)\(\s*["`]([^"`]{0,50})/gu)) {
      // Pure data ("${label} (${line})") has no words to translate.
      if (/[A-Za-z]{2}/u.test(match[1].replace(/\$\{[^}]*\}/gu, ""))) offenders.push(`${file}: ${match[1]}`);
    }
  }
  assert.deepEqual(offenders, [], "literal message text that is not translatable");
});

test("placeholders fill the same way they did before (English)", () => {
  assert.equal(l10nStub.t('IntentumDiff: "{0}" is not a commit in {1}.', "main~9", "repo"), 'IntentumDiff: "main~9" is not a commit in repo.');
  assert.ok('IntentumDiff: "{0}" is not a commit in {1}.' in bundle);
});

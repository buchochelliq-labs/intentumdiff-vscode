import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";

// A small vscode stand-in: settings, visible editors that record setDecorations, quick picks.
const settings = new Map<string, unknown>();
const setDecorationCalls: Array<{ uri: string; type: number; count: number }> = [];
let quickPickAnswer: unknown;
let typeCounter = 0;
const editor = (uri: string) => ({
  document: { uri: { toString: () => uri }, lineAt: () => ({ text: "x", range: { start: 0, end: 1 } }), lineCount: 10 },
  setDecorations: (type: { id: number }, options: unknown[]) => setDecorationCalls.push({ uri, type: type.id, count: options.length }),
});
const visible = [editor("file:///a.py"), editor("file:///b.py")];
const vscodeMock = {
  window: {
    createTextEditorDecorationType: () => ({ id: typeCounter += 1, dispose() {} }),
    get visibleTextEditors() { return visible; },
    showQuickPick: async () => quickPickAnswer,
  },
  workspace: {
    getConfiguration: () => ({
      get: <T>(key: string, fallback: T): T => (settings.has(key) ? settings.get(key) : fallback) as T,
      inspect: (key: string) => (settings.has(key) ? { globalValue: settings.get(key) } : {}),
      update: async (key: string, value: unknown) => { settings.set(key, value); },
    }),
  },
  commands: { executeCommand: async () => undefined },
  ThemeColor: class { constructor(readonly id: string) {} },
  OverviewRulerLane: { Right: 4, Full: 7 },
  ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
  Range: class { constructor(readonly a: number, readonly b: number, readonly c: number, readonly d: number) {} },
  Position: class { constructor(readonly line: number, readonly character: number) {} },
};
const loader = Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
const originalLoad = loader._load;
loader._load = (request, parent, isMain) => request === "vscode" ? vscodeMock : originalLoad(request, parent, isMain);
const { EditorDecorations, normalizeLineHighlight } = require("../src/editorDecorations") as typeof import("../src/editorDecorations");
const { pickVisibleChangeTypes } = require("../src/userCommands") as typeof import("../src/userCommands");

const deco = (kind: string, isComment = false) => ({ kind, isComment, range: { start_line: 0, start_col: 0, end_line: 0, end_col: 1 } }) as never;

test("the overlay filter honours the overlay switch, comments and each visible change type", () => {
  settings.clear();
  const d = new EditorDecorations();
  const all = [deco("addition"), deco("deletion"), deco("modification"), deco("move"), deco("inlineDeletionGap"), deco("addition", true)];
  assert.equal(d.filter(all).length, 6);
  d.hideComments = true;
  assert.equal(d.filter(all).length, 5, "comment changes hidden");
  settings.set("visualization.movedCode", false);
  settings.set("visualization.inlineDeletionMarkers", false);
  assert.deepEqual(d.filter(all).map((x: { kind: string }) => x.kind), ["addition", "deletion", "modification"]);
  d.overlaysVisible = false;
  assert.deepEqual(d.filter(all), [], "overlay hidden: nothing painted");
});

test("painting goes only to the file's editors, and clearing one file leaves the others", () => {
  settings.clear();
  setDecorationCalls.length = 0;
  const d = new EditorDecorations();
  d.setForUri({ toString: () => "file:///a.py" } as never, [deco("addition")]);
  assert.ok(setDecorationCalls.every((call) => call.uri === "file:///a.py"));
  assert.ok(setDecorationCalls.some((call) => call.count === 1), "the addition was painted");
  setDecorationCalls.length = 0;
  d.clearUri({ toString: () => "file:///a.py" } as never);
  assert.ok(setDecorationCalls.length > 0 && setDecorationCalls.every((call) => call.uri === "file:///a.py" && call.count === 0));
  setDecorationCalls.length = 0;
  d.clearAll();
  assert.deepEqual([...new Set(setDecorationCalls.map((call) => call.uri))].sort(), ["file:///a.py", "file:///b.py"]);
});

test("whole-line highlights move ranges to the strip types", () => {
  settings.clear();
  setDecorationCalls.length = 0;
  const d = new EditorDecorations();
  d.lineHighlight = "line";
  d.setForUri({ toString: () => "file:///b.py" } as never, [deco("addition")]);
  const painted = setDecorationCalls.filter((call) => call.count === 1);
  assert.equal(painted.length, 1, "painted once, on the strip type rather than the range type");
  assert.equal(normalizeLineHighlight("line"), "line");
  assert.equal(normalizeLineHighlight("anything else"), "range");
});

test("the visible-change-types picker writes nothing when cancelled or unchanged", async () => {
  settings.clear();
  quickPickAnswer = undefined;
  assert.equal(await pickVisibleChangeTypes(), false);
  assert.equal(settings.size, 0);
});

test("extension.ts delegates to the extracted modules", () => {
  const { readFileSync } = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");
  const source = readFileSync(path.join(__dirname, "..", "..", "src", "extension.ts"), "utf8");
  assert.match(source, /private readonly decorations = new EditorDecorations\(\);/u);
  assert.doesNotMatch(source, /createTextEditorDecorationType/u, "decoration types live in editorDecorations.ts");
  assert.match(source, /await pickBaseRef\(\(text\) => this\.flashStatus\(text\)\);/u);
  assert.match(source, /from "\.\/startupSettings"/u);
});

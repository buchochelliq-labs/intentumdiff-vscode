import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import { BOX, layOut, MAX_BOXES } from "../src/impactDiagram";
import { parseImpactGraph, type ImpactGraph } from "../src/impactGraph";
import type { GraphMessage } from "../src/impactGraphPanel";
import { l10nStub } from "./l10nStub";

type Opened = [string, { fsPath: string }, { selection: { line: number }; viewColumn: number }];
const opened: Opened[] = [];
let page: FakePage;
class FakePage {
  html = "";
  cspSource = "https://csp";
  visible = true;
  posts: string[] = [];
  receive: (message: GraphMessage) => void = () => undefined;
  show: () => void = () => undefined;
  close: () => void = () => undefined;
  onPost: () => void = () => undefined;
  asWebviewUri(uri: { fsPath: string }): { toString(): string } { return { toString: () => `https://csp${uri.fsPath}` }; }
  onDidReceiveMessage(listener: (message: GraphMessage) => void): void { this.receive = listener; }
  async postMessage(message: { body: string }): Promise<void> { this.posts.push(message.body); this.onPost(); }
}
const files: Record<string, string> = {
  "/repo/app.py": "from price import total\n\n\ndef bill():\n    first = total([1])\n    <b>&\n    return total([2])\n",
  "/repo/price.py": "def sum_up(rows):\n    return sum(rows)\n",
};
const file = (fsPath: string): object => ({ fsPath });
const mock = {
  l10n: l10nStub,
  ViewColumn: { Active: -1, Beside: -2 },
  ThemeIcon: class { constructor(readonly id: string) {} },
  ThemeColor: class {},
  TreeItem: class {},
  TreeItemCollapsibleState: {},
  EventEmitter: class { event = (): undefined => undefined; fire(): void {} dispose(): void {} },
  Range: class { constructor(readonly line: number) {} },
  Uri: { file, parse: (value: string) => file(value.replace("file://", "")), joinPath: (base: { fsPath: string }, ...rest: string[]) => file([base.fsPath, ...rest].join("/")) },
  commands: { executeCommand: async (...args: Opened): Promise<void> => { opened.push(args); } },
  workspace: { fs: { readFile: async (uri: { fsPath: string }): Promise<Uint8Array> => {
    if (!(uri.fsPath in files)) throw new Error("no such file");
    return new TextEncoder().encode(files[uri.fsPath]);
  } } },
  window: { createWebviewPanel: (): object => {
    page = new FakePage();
    return { webview: page, get visible() { return page.visible; }, reveal() {}, dispose() { page.close(); },
      onDidChangeViewState: (listener: () => void) => { page.show = listener; }, onDidDispose: (listener: () => void) => { page.close = listener; } };
  } },
};
type Loader = { _load: (request: string, ...rest: unknown[]) => unknown };
const original = (Module as unknown as Loader)._load;
(Module as unknown as Loader)._load = function load(request, ...rest) {
  return request === "vscode" ? mock : original.call(this, request, ...rest);
};
const { ImpactGraphPanel } = require("../src/impactGraphPanel") as typeof import("../src/impactGraphPanel");

/** `a>b` means that b uses a; the first names are the change. */
function graphOf(changed: string[], uses: string[], failing: string[] = []): ImpactGraph {
  const ids = [...new Set([...changed, ...uses.flatMap((use) => use.split(">"))])];
  const node = (id: string): object => {
    const [path, name] = id.split("::");
    return { id, file: path, name: name ?? path, kind: "function", start_line: 0, change: changed.includes(id) ? "signature" : null };
  };
  const graph = parseImpactGraph({ nodes: ids.map(node), edges: uses.map((use) => {
    const [used, affected] = use.split(">");
    return { used, affected, reason: failing.includes(use) ? "import_statement" : "import", lines: [0] };
  }) });
  assert.ok(graph);
  return graph;
}

const names = (graph: ImpactGraph, options = {}): string[] => layOut(graph, options).boxes.map((box) => `${box.node.id}${box.step}`);

test("each place is drawn once, in the column of its shortest way from a change", () => {
  const diagram = layOut(graphOf(["a", "b"], ["a>x", "b>x", "x>y", "y>z", "a>z", "z>x", "a>a"], ["b>x"]));
  assert.deepEqual(diagram.boxes.map((box) => `${box.node.id}${box.step}`), ["a0", "b0", "x1", "z1", "y2"]);
  assert.equal(diagram.boxes[2].x, BOX.width + BOX.columnGap);
  const drawn = diagram.arrows.map(({ from, to, fails }) => `${diagram.boxes[from].node.id}>${diagram.boxes[to].node.id}${fails ? "!" : ""}`);
  assert.deepEqual(drawn.sort(), ["a>x", "a>z", "b>x!", "x>y", "y>z", "z>x"]);
  // Never past a column.
  for (const { from, to } of diagram.arrows) assert.ok(diagram.boxes[to].step <= diagram.boxes[from].step + 1);
});

test("boxes do not overlap, opened ones included", () => {
  const uses = Array.from({ length: 30 }, (_, n) => `c${n % 3}>u${n}`).concat(Array.from({ length: 8 }, (_, n) => `u${n * 2}>v${n % 5}`));
  const { boxes, height, width } = layOut(graphOf(["c0", "c1", "c2"], uses), { extraHeight: (id: string) => (id.endsWith("1") ? 60 : 0) });
  assert.equal(Math.min(...boxes.map((box) => box.y)), 0);
  for (const box of boxes) {
    assert.ok(box.y + box.height <= height && box.x + BOX.width <= width);
    for (const other of boxes) {
      assert.ok(box === other || box.x !== other.x || box.y + box.height <= other.y || other.y + other.height <= box.y, `${box.node.id} ${other.node.id}`);
    }
  }
});

test("folding hides what is reached only through a place", () => {
  const graph = graphOf(["a"], ["a>x", "a>y", "x>only", "x>both", "y>both"]);
  const folded = layOut(graph, { folded: (id: string) => id === "x" });
  assert.deepEqual(folded.boxes.map((box) => box.node.id), ["a", "x", "y", "both"]);
  assert.deepEqual([folded.boxes[1].folded, folded.boxes[1].users], [true, 2]);
  assert.equal(folded.boxes[3].users, 0);
  assert.equal(folded.arrows.length, 3);
});

test("an import that fails is said however else its place is reached", () => {
  const graph = graphOf(["a", "b"], ["a>m", "b>m", "a>x", "x>n", "b>n"], ["b>m", "b>n"]);
  const fails = (options = {}): string[] => layOut(graph, options).boxes.filter((box) => box.fails).map((box) => box.node.id);
  assert.deepEqual(fails(), ["m", "n"]);
  assert.equal(layOut(graph).boxes.find((box) => box.node.id === "m")?.use?.reason, "import_statement");
  assert.deepEqual(fails({ folded: (id: string) => id === "b" }), ["m", "n"], "folding the change does not mend it");
});

test("a large graph opens with its nearest steps and is cut when all of it is asked for", () => {
  const uses = Array.from({ length: 30 }, (_, n) => `a>u${n}`).concat(Array.from({ length: 300 }, (_, n) => `u${n % 30}>v${n}`));
  const graph = graphOf(["a"], uses);
  assert.equal(names(graph).length, 31);
  const all = layOut(graph, { folded: () => false });
  assert.deepEqual([all.boxes.length, all.left], [MAX_BOXES, 331 - MAX_BOXES]);
});

const answer = {
  nodes: [
    { id: "price.py::total", file: "price.py", name: "total", kind: "function", start_line: null, change: "renamed", now: { file: "price.py", name: "sum_up" } },
    { id: "app.py::", file: "app.py", name: "", kind: "module", start_line: 0, change: null },
    { id: "app.py::bill", file: "app.py", name: "bill", kind: "function", start_line: 3, change: null },
    { id: "app.py::send\"<", file: "app.py", name: "send\"<", kind: "function", start_line: 8, change: null },
  ],
  edges: [
    { used: "price.py::total", affected: "app.py::", reason: "import_statement", lines: [0] },
    { used: "price.py::total", affected: "app.py::bill", reason: "import", lines: [4, 5, 6] },
    { used: "app.py::bill", affected: "app.py::send\"<", reason: "same_file", lines: [90] },
  ],
};

/** The panel with its page running in a browser document. */
async function openPage(): Promise<{ window: JSDOM["window"]; settle: () => Promise<void>; press: (selector: string) => Promise<void>; names: () => (string | null)[]; panel: InstanceType<typeof ImpactGraphPanel> }> {
  const graph = parseImpactGraph(answer);
  assert.ok(graph);
  const panel = new ImpactGraphPanel(file("/ext") as never, () => undefined);
  panel.setImpacts([{ folderUri: "file:///repo", folderName: "repo", graph }], "Not followed: x.");
  panel.open();
  const settle = async (): Promise<void> => { for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve)); };
  const { window } = new JSDOM(page.html, { runScripts: "dangerously", beforeParse: (target) => {
    (target as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (message: GraphMessage) => page.receive({ ...message }) });
    page.onPost = () => target.dispatchEvent(new (target as unknown as { MessageEvent: typeof MessageEvent }).MessageEvent("message", { data: { body: page.posts.at(-1) } }));
  } });
  await settle();
  const press = async (selector: string): Promise<void> => {
    const button = window.document.querySelector<HTMLElement>(selector);
    assert.ok(button, selector);
    button.focus();
    button.click();
    await settle();
  };
  return { window, settle, press, panel, names: () => [...window.document.querySelectorAll(".box b")].map((name) => name.textContent) };
}

test("the page draws, folds, shows code and opens places", async () => {
  const { window, press, names: shown, panel, settle } = await openPage();
  const { document } = window;
  assert.deepEqual(shown(), ["total", "app.py", "bill", "send\"<"]);
  assert.equal(document.querySelector(".note")?.textContent, "Not followed: x.");
  assert.equal(document.querySelectorAll("[style]").length > 0 && !/ style="/u.test(page.posts.join("")), true, "positions are set by the script only");
  const bill = '[data-id="app.py::bill"]';
  assert.equal(document.querySelector<HTMLElement>(bill)?.style.left, `${BOX.width + BOX.columnGap}px`);

  await press(`${bill} .fold`);
  assert.deepEqual(shown(), ["total", "app.py", "bill"]);
  assert.equal(document.querySelector(`${bill} .fold`)?.textContent, "+1");
  assert.equal(document.activeElement, document.querySelector(`${bill} .fold`), "the keyboard stays on the button");

  await press(`${bill} .more`);
  assert.deepEqual([...document.querySelectorAll(`${bill} code`)].map((line) => line.textContent), ["first = total([1])", "<b>&", "return total([2])"]);
  await press(`${bill} .code button:last-child`);
  const [command, uri, where] = opened.pop() as Opened;
  assert.deepEqual([command, uri.fsPath, where.selection.line, where.viewColumn], ["vscode.open", "/repo/app.py", 6, -2]);

  // A new review keeps what the reader folded and opened.
  panel.setImpacts([{ folderUri: "file:///repo", folderName: "repo", graph: parseImpactGraph(answer) as ImpactGraph }]);
  await settle();
  assert.deepEqual([shown().length, document.querySelectorAll("code").length], [3, 3]);

  await press('[data-do="foldAll"]');
  assert.deepEqual(shown(), ["total"]);
  await press('[data-do="unfoldAll"]');
  assert.equal(shown().length, 4);
  await press('[data-do="codeAll"]');
  assert.equal(document.querySelectorAll(".code").length, 4);
  assert.ok(document.querySelector('[data-id="price.py::total"] .code')?.textContent?.includes("No longer in price.py"));
  await press('[data-do="codeAll"]');
  assert.equal(document.querySelectorAll(".code").length, 0);

  document.querySelector(bill)?.dispatchEvent(new window.MouseEvent("mouseover", { bubbles: true }));
  assert.deepEqual([...document.querySelectorAll(".box.on b")].map((name) => name.textContent), ["total", "bill", "send\"<"]);
  assert.equal(document.querySelectorAll(".arrow.on").length, 2);
});

test("a page that was hidden is brought up to date, and an answer that is not there yet is said", async () => {
  const { window, settle, panel } = await openPage();
  panel.setImpacts(undefined);
  await settle();
  assert.equal(window.document.querySelector("[role=status]")?.textContent, "Working out what the change affects...");
  const before = page.posts.length;
  page.show();
  await settle();
  assert.equal(page.posts.length, before + 1);
  panel.dispose();
  assert.equal(panel.visible, false);
});

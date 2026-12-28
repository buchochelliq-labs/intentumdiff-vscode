import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";
import { parseImpactGraph } from "../src/impactGraph";
import { LiveServerClient } from "../src/protocol";
import { l10nStub } from "./l10nStub";

class TreeItem {
  description?: string;
  command?: { arguments: [{ fsPath: string }, { selection: { line: number } }] };
  constructor(readonly label: string, readonly collapsibleState = 0) {}
}
const mock = {
  l10n: l10nStub,
  TreeItem,
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  ThemeIcon: class { constructor(readonly id: string) {} },
  ThemeColor: class {},
  Range: class { constructor(readonly line: number) {} },
  EventEmitter: class { event = (): undefined => undefined; fire(): void {} dispose(): void {} },
  Uri: { parse: (value: string) => ({ fsPath: value.replace("file://", "") }), file: (value: string) => ({ fsPath: value }) },
};
type Loader = { _load: (request: string, ...rest: unknown[]) => unknown };
const original = (Module as unknown as Loader)._load;
(Module as unknown as Loader)._load = function load(request, ...rest) {
  return request === "vscode" ? mock : original.call(this, request, ...rest);
};
const { ImpactTreeProvider, impactMessage } = require("../src/impactTree") as typeof import("../src/impactTree");

const node = (id: string, kind: string, extra: object = {}): object => {
  const [file, name] = id.split("::");
  return { id, file, name, kind, start_line: 0, change: null, ...extra };
};
const edge = (used: string, affected: string, lines: number[], step: number, reason = "import"): object =>
  ({ used, affected, reason, step, confidence: "resolved", lines });

// The shape the engine answers with.
const answer = {
  status: "partial",
  nodes: [
    node("price.py::total", "function", { change: "renamed", start_line: null, now: { file: "price.py", name: "sum_up" } }),
    node("price.py::quiet", "function", { change: "signature" }),
    node("app.py::", "module"),
    node("app.py::bill", "function"),
    node("app.py::main", "function"),
  ],
  edges: [
    edge("price.py::total", "app.py::bill", [4, 6], 1),
    edge("price.py::total", "app.py::", [0], 1, "import_statement"),
    edge("app.py::bill", "app.py::main", [9], 2),
    edge("app.py::main", "app.py::bill", [5], 3),
  ],
  not_followed: [
    { file: "cart.py", name: "Cart.__len__", reason: "special_method" },
    { file: "app.py", name: "Bill", reason: "affected_class_or_nested_function" },
  ],
  unread_files: [{ path: "broken.py", code: "syntax_error" }],
  other_languages: ["web.go", "style.css"],
};

function outline(provider: InstanceType<typeof ImpactTreeProvider>): string[] {
  const rows: string[] = [];
  const visit = (parent: Parameters<typeof provider.getTreeItem>[0] | undefined, indent: string): void => {
    for (const child of provider.getChildren(parent)) {
      const item = provider.getTreeItem(child);
      rows.push(`${indent}${String(item.label)} | ${String(item.description ?? "")}`);
      visit(child, `${indent}  `);
    }
  };
  visit(undefined, "");
  return rows;
}

function providerWith(...names: string[]): InstanceType<typeof ImpactTreeProvider> {
  const graph = parseImpactGraph(answer);
  assert.ok(graph);
  const provider = new ImpactTreeProvider();
  provider.setImpacts(names.map((name) => ({ folderUri: `file:///${name}`, folderName: name, graph })));
  return provider;
}

test("a change lists what uses it, failing imports first, and a loop of calls ends", () => {
  assert.deepEqual(outline(providerWith("repo")), [
    "total | renamed to sum_up · 2 places",
    "  app.py | import will fail · app.py:1",
    "  bill | app.py:5, 7",
    "    main | app.py:10",
  ]);
});

test("several folders are kept apart", () => {
  assert.deepEqual(outline(providerWith("one", "two")).filter((row) => !row.startsWith(" ")), ["one | ", "two | "]);
});

test("a place opens at its first line, and a declaration that is gone opens nothing", () => {
  const provider = providerWith("repo");
  const [total] = provider.getChildren();
  assert.equal(provider.getTreeItem(total).command, undefined);
  const bill = provider.getTreeItem(provider.getChildren(total)[1]) as unknown as TreeItem;
  assert.equal(bill.command?.arguments[0].fsPath, "/repo/app.py");
  assert.equal(bill.command?.arguments[1].selection.line, 4);
});

test("what the engine did not follow is said above the tree", () => {
  const graph = parseImpactGraph(answer);
  assert.ok(graph);
  assert.equal(impactMessage([graph]),
    "Not followed: Cart.__len__. Could not be read in full: broken.py. 2 other changed files are in languages that are not followed.");
});

test("interfaces and objects have their own icons", () => {
  const nodes = ["class", "interface", "object"].map((kind) => node(`price.ts::${kind}`, kind, { change: "signature" }));
  const user = node("app.ts::bill", "function");
  const graph = parseImpactGraph({ nodes: [...nodes, user], edges: nodes.map((used) => edge((used as { id: string }).id, "app.ts::bill", [1], 1)),
    not_followed: [], unread_files: [], other_languages: [] });
  assert.ok(graph);
  const provider = new ImpactTreeProvider();
  provider.setImpacts([{ folderUri: "file:///repo", folderName: "repo", graph }]);
  const icons = provider.getChildren().map((child) => (provider.getTreeItem(child).iconPath as unknown as { id: string }).id);
  assert.deepEqual(icons, ["symbol-class", "symbol-interface", "symbol-object"]);
});

test("an empty view says why it is empty", () => {
  const empty = { nodes: [], edges: [], not_followed: [], unread_files: [], other_languages: [] };
  const unused = { ...empty, nodes: [node("price.py::quiet", "function", { change: "signature" })] };
  const message = (raw: Record<string, unknown>): string | undefined => {
    const graph = parseImpactGraph(raw);
    assert.ok(graph);
    return impactMessage([graph]);
  };
  assert.match(message(empty) ?? "", /to no function or class that can be followed/u);
  assert.match(message(unused) ?? "", /No other code was found/u);
});

test("an answer that is not a graph is refused", () => {
  assert.equal(parseImpactGraph({}), undefined);
  assert.equal(parseImpactGraph({ nodes: [], edges: [edge("a::b", "c::d", [], 1)] }), undefined);
});

test("the request names the base and depth, and its failure is not a review error", async () => {
  const sent: Array<Record<string, unknown>> = [];
  const events: unknown[] = [];
  const client = new LiveServerClient({ writeLine: (line) => sent.push(JSON.parse(line) as Record<string, unknown>) });
  client.onEvent((event) => events.push(event));
  const [good, bad] = [client.impact({ oldRef: "main", depth: 20 }), client.impact({ depth: 1 })];
  assert.deepEqual(sent.map(({ seq: _seq, ...rest }) => rest), [{ op: "impact", old_ref: "main", depth: 20 }, { op: "impact", depth: 1 }]);
  client.handleLine(JSON.stringify({ op: "impact", seq: sent[0].seq, ok: true, result: answer }));
  client.handleLine(JSON.stringify({ op: "impact", seq: sent[1].seq, ok: false, error: { code: "x", message: "bad ref" } }));
  assert.deepEqual(await good, answer);
  await assert.rejects(bad, /bad ref/u);
  assert.deepEqual(events, []);
  assert.equal(client.pendingCount, 0);
});

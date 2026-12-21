import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";

// A minimal `vscode` stand-in: one webview panel whose view-state event the test can fire.
interface FakePanel {
  visible: boolean;
  active: boolean;
  webview: { html: string; cspSource: string; onDidReceiveMessage: () => { dispose(): void }; asWebviewUri: (uri: unknown) => unknown };
  fireViewState(): void;
  /** The user closes the tab: VS Code fires onDidDispose. */
  close(): void;
  reveal(): void;
  dispose(): void;
}

let created: FakePanel | undefined;
let htmlWrites = 0;
/** Listener registrations not yet disposed, across every panel the mock created. */
let liveListeners = 0;

function installVscodeMock(): void {
  const loader = Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
  const originalLoad = loader._load;
  const listen = () => {
    liveListeners += 1;
    let disposed = false;
    return { dispose(): void { if (!disposed) { disposed = true; liveListeners -= 1; } } };
  };
  const vscode = {
    ViewColumn: { Active: -1 },
    Uri: { joinPath: (...parts: unknown[]) => parts.join("/") },
    window: {
      createWebviewPanel(): FakePanel {
        let listener: () => void = () => {};
        let onDispose: () => void = () => {};
        let html = "";
        const panel: FakePanel = {
          visible: true,
          active: true,
          webview: {
            get html() { return html; },
            set html(value: string) { html = value; htmlWrites += 1; },
            cspSource: "csp",
            onDidReceiveMessage: () => listen(),
            asWebviewUri: (uri: unknown) => uri,
          },
          fireViewState: () => listener(),
          close: () => onDispose(),
          reveal(): void {},
          dispose(): void {},
        };
        Object.assign(panel, {
          onDidChangeViewState: (callback: () => void) => { listener = callback; return listen(); },
          onDidDispose: (callback: () => void) => { onDispose = callback; return listen(); },
        });
        created = panel;
        return panel;
      },
    },
  };
  loader._load = (request, parent, isMain) => request === "vscode" ? vscode : originalLoad(request, parent, isMain);
}

installVscodeMock();
const { ReviewOverviewPanel } = require("../src/reviewWebview") as typeof import("../src/reviewWebview");
const { buildEmptyReviewDashboardModel } = require("../src/reviewWebviewModel") as typeof import("../src/reviewWebviewModel");

test("regaining focus does not rebuild the Intent Review page (#159 review)", () => {
  const visibility: boolean[] = [];
  const panel = new ReviewOverviewPanel(
    () => buildEmptyReviewDashboardModel(),
    () => undefined,
    (visible) => visibility.push(visible),
  );
  panel.open();
  assert.ok(created);
  assert.equal(htmlWrites, 1, "rendered once on open");
  assert.deepEqual(visibility, [true]);

  // Focus moves to another editor and back while the tab stays visible: nothing re-renders,
  // so scroll position and expanded "Show more" rows survive.
  created.active = false;
  created.fireViewState();
  created.active = true;
  created.fireViewState();
  assert.equal(htmlWrites, 1);
  assert.deepEqual(visibility, [true], "visibility is reported only when it changes");

  // Hidden behind another tab, then shown again: visibility flips, still no rebuild.
  created.visible = false;
  created.fireViewState();
  created.visible = true;
  created.fireViewState();
  assert.equal(htmlWrites, 1);
  assert.deepEqual(visibility, [true, false, true]);

  // New review data still re-renders, visible or not.
  panel.refresh();
  assert.equal(htmlWrites, 2);
});

test("closing the Intent Review tab disposes its listeners, so reopening does not leak (#161 review)", () => {
  const panel = new ReviewOverviewPanel(() => buildEmptyReviewDashboardModel(), () => undefined);
  const before = liveListeners;
  panel.open();
  const perPanel = liveListeners - before;
  assert.ok(perPanel > 0, "open() listens to its panel");
  for (let round = 0; round < 3; round += 1) {
    created?.close();
    assert.equal(liveListeners, before, "closing the tab releases every listener on it");
    panel.open();
  }
  assert.equal(liveListeners - before, perPanel, "one panel's worth of listeners, however often it was reopened");
  panel.dispose();
  assert.equal(liveListeners, before);
});

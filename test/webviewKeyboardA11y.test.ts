import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import type { ReviewFile } from "../src/reviewModel";
import { buildReviewDashboardModel, buildReviewPanelModel, renderDashboardHtml, renderPanelHtml } from "../src/reviewWebviewModel";
import { styles } from "../src/reviewWebviewStyles";

const options = { nonce: "n", cspSource: "c" };
const position = (line: number) => ({ start_line: line, start_col: 0, end_line: line, end_col: 4 });
const files: ReviewFile[] = Array.from({ length: 3 }, (_, index) => ({
  folderName: "repo", folderUri: "file:///repo", relativePath: `src/f${index}.ts`, status: "ready",
  diff: { language: "typescript", change_groups: [{ kind: "MEANINGFUL_CHANGE", raw_change_indices: [0] }],
    changes: [{ change_type: "MODIFICATION", description: `Change ${index}`, new_node: { position: position(1) }, old_node: { position: position(1) } }] },
}) as unknown as ReviewFile);

function load(html: string) {
  const dom = new JSDOM(html, { pretendToBeVisual: true, runScripts: "outside-only" });
  const { window } = dom;
  Object.assign(window, { acquireVsCodeApi: () => ({ postMessage() {}, getState: () => undefined, setState() {} }), scrollTo() {} });
  window.eval(window.document.querySelector("script:not([src])")?.textContent ?? "");
  return window;
}

const key = (window: Window & { KeyboardEvent: typeof KeyboardEvent }, name: string) => {
  const event = new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

test("arrow keys, Home and End scroll the Intent Review page instead of being swallowed (#a11y)", () => {
  const window = load(renderDashboardHtml(buildReviewDashboardModel(files, []), options));
  for (const name of ["ArrowDown", "ArrowUp", "Home", "End"]) {
    assert.equal(key(window as never, name), false, `${name} reaches the browser`);
  }
});

test("in a file review with changes, arrow keys still step through them", () => {
  const window = load(renderPanelHtml(buildReviewPanelModel(files[0], "a\nb\n", "a\nc\n", "HEAD"), options));
  assert.equal(key(window as never, "ArrowDown"), true);
});

test("tabs and toggles expose their state to screen readers", () => {
  const panel = load(renderPanelHtml(buildReviewPanelModel(files[0], "a\nb\n", "a\nc\n", "HEAD"), options)).document;
  assert.equal(panel.querySelector(".product-tabs")?.getAttribute("role"), "tablist");
  const tabs = [...panel.querySelectorAll(".product-tab")];
  assert.ok(tabs.every((tab) => tab.getAttribute("role") === "tab"));
  assert.deepEqual(tabs.map((tab) => tab.getAttribute("aria-selected")), ["true", "false", "false", "false", "false"]);
  (tabs[1] as HTMLElement).click();
  assert.deepEqual(tabs.map((tab) => tab.getAttribute("aria-selected")), ["false", "true", "false", "false", "false"]);

  const dashboard = load(renderDashboardHtml(buildReviewDashboardModel(files, [], "language"), options)).document;
  const groupToggle = dashboard.querySelector("[data-dashboard-toggle-group]") as HTMLElement;
  assert.equal(groupToggle.getAttribute("aria-expanded"), "true");
  groupToggle.click();
  assert.equal(groupToggle.getAttribute("aria-expanded"), "false");
  const dockTab = dashboard.querySelector(".dashboard-dock-tab") as HTMLElement;
  assert.equal(dockTab.getAttribute("aria-expanded"), "false");
  dockTab.click();
  assert.equal(dockTab.getAttribute("aria-expanded"), "true");
  assert.ok([...dashboard.querySelectorAll(".dashboard-dock-panel [data-dashboard-dock]")].some((pin) => pin.getAttribute("aria-pressed") === "true"));
  assert.ok([...dashboard.querySelectorAll("[data-dashboard-filter]")].every((filter) => filter.hasAttribute("aria-pressed")));
});

test("a closed dock panel is hidden from focus and does not widen the page", () => {
  const css = styles();
  assert.match(css, /\.dashboard-dock-panel \{[^}]*visibility:hidden/u, "closed panels are not focusable");
  assert.match(css, /\.dashboard-dock:focus-within \.dashboard-dock-panel/u, "a panel in use stays open");
  assert.match(css, /\.dashboard-app \{[^}]*overflow-x:clip/u);
});

test("a dock tab says it is expanded while focus opens its panel", async () => {
  const window = load(renderDashboardHtml(buildReviewDashboardModel(files, []), options));
  const dockTab = window.document.querySelector(".dashboard-dock-tab") as HTMLElement;
  assert.equal(dockTab.getAttribute("aria-expanded"), "false");
  dockTab.focus();
  await new Promise((resolve) => window.setTimeout(resolve, 5));
  assert.equal(dockTab.getAttribute("aria-expanded"), "true", "focus-within shows the panel");
  dockTab.blur();
  await new Promise((resolve) => window.setTimeout(resolve, 5));
  assert.equal(dockTab.getAttribute("aria-expanded"), "false");
});

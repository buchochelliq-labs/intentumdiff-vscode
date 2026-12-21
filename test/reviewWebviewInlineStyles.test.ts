import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import type { ReviewFile } from "../src/reviewModel";
import { buildReviewDashboardModel, buildReviewPanelModel, renderDashboardHtml, renderPanelHtml } from "../src/reviewWebviewModel";

const options = { nonce: "test-nonce", cspSource: "vscode-resource:" };
const position = (line: number) => ({ start_line: line, start_col: 0, end_line: line, end_col: 4 });

/** Enough behavior and refactor changes that each overview section gets a "Show N more". */
function reviewFiles(count = 9): ReviewFile[] {
  return Array.from({ length: count }, (_, index) => ({
    folderName: "repo",
    folderUri: "file:///repo",
    relativePath: `src/file${index}.ts`,
    status: "ready",
    diff: {
      language: "typescript",
      change_groups: [
        { kind: "MEANINGFUL_CHANGE", raw_change_indices: [0], old_labels: [`old${index}`], new_labels: [`new${index}`] },
        { kind: "REFACTORING", raw_change_indices: [1], refactoring_kind: "RENAME_VARIABLE", old_labels: ["a"], new_labels: ["b"] },
      ],
      changes: [
        { change_type: "MODIFICATION", description: `Change ${index}`, new_node: { position: position(3) } },
        { change_type: "REFACTORING", refactoring_kind: "RENAME_VARIABLE", description: "Rename a to b", new_node: { position: position(9) } },
      ],
    },
  }) as unknown as ReviewFile);
}

interface SavedState { dashboard?: { openOverviewMore?: string[]; scrollY?: number } }

function load(html: string, saved: SavedState = {}) {
  const dom = new JSDOM(html, { pretendToBeVisual: true, runScripts: "outside-only" });
  const { window } = dom;
  let state: SavedState = saved;
  const scrolledTo: number[] = [];
  Object.assign(window, {
    acquireVsCodeApi: () => ({ postMessage: () => undefined, getState: () => state, setState: (next: SavedState) => { state = next; } }),
    scrollTo: (_x: number, y: number) => { scrolledTo.push(y); },
  });
  window.eval(window.document.querySelector("script:not([src])")?.textContent ?? "");
  return { window, scrolledTo, state: () => state };
}

const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 40));

test("webview HTML carries no style attributes, because the nonce'd CSP drops them (#161 review)", () => {
  const files = reviewFiles();
  const pages = [
    renderDashboardHtml(buildReviewDashboardModel(files, []), options),
    renderPanelHtml(buildReviewPanelModel(files[0], "a\nb\n", "a\nc\n", "HEAD"), options),
  ];
  for (const html of pages) {
    // Under CSP3 a nonce in style-src makes the browser ignore 'unsafe-inline', style
    // attributes included, so a style attribute here renders as if it were absent.
    const styled = [...new JSDOM(html).window.document.querySelectorAll("[style]")].map((element) => element.outerHTML.slice(0, 120));
    assert.deepEqual(styled, []);
    const csp = /Content-Security-Policy" content="([^"]*)"/u.exec(html)?.[1] ?? "";
    assert.match(csp, /style-src 'nonce-test-nonce'/u);
    assert.doesNotMatch(csp, /'unsafe-inline'/u, "listing 'unsafe-inline' next to a nonce only misleads");
  }
});

test("the page script applies data-style values through CSSOM, so the overview bar has width", () => {
  const html = renderDashboardHtml(buildReviewDashboardModel(reviewFiles(), []), options);
  assert.match(html, /class="overview-seg intent-behavior" data-style="flex:9"/u, "sized by the script, not a style attribute");
  const { window } = load(html);
  const segments = [...window.document.querySelectorAll<HTMLElement>(".overview-seg")];
  assert.ok(segments.length > 0, "the overview bar has segments");
  for (const segment of segments) {
    assert.equal(segment.getAttribute("data-style"), null, "applied and removed");
    assert.match(segment.style.getPropertyValue("flex"), /^9\b/u, "segment sized by its count");
  }
});

test("Intent Review keeps scroll position and open \"Show N more\" across a page rebuild (#161 review)", async () => {
  const html = renderDashboardHtml(buildReviewDashboardModel(reviewFiles(), []), options);
  const first = load(html);
  const more = first.window.document.querySelector<HTMLDetailsElement>('details[data-overview-more="behavior"]');
  assert.ok(more, "the behavior section has more rows than it shows");
  assert.equal(more.open, false);
  more.open = true;
  more.dispatchEvent(new first.window.Event("toggle"));
  Object.defineProperty(first.window, "scrollY", { value: 420, configurable: true });
  first.window.dispatchEvent(new first.window.Event("scroll"));
  await nextFrame();
  assert.deepEqual([...(first.state().dashboard?.openOverviewMore ?? [])], ["behavior"]);
  assert.equal(first.state().dashboard?.scrollY, 420);

  // The host replaces webview.html on every review update; the webview state survives that.
  const second = load(html, first.state());
  await nextFrame();
  assert.equal(second.window.document.querySelector<HTMLDetailsElement>('details[data-overview-more="behavior"]')?.open, true);
  assert.equal(second.window.document.querySelector<HTMLDetailsElement>('details[data-overview-more="refactor"]')?.open, false);
  assert.deepEqual(second.scrolledTo, [420]);
});

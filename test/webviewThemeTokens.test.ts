import assert from "node:assert/strict";
import test from "node:test";
import {
  fuelSummaryForDiff,
  parserCallsForDiff,
  renderDiagnosticsReportHtml,
} from "../src/diagnosticsReport";
import type { ReviewFile } from "../src/reviewModel";
import {
  buildReviewDashboardModel,
  buildReviewPanelModel,
  renderDashboardHtml,
  renderPanelHtml,
} from "../src/reviewWebviewModel";

// Theme-native invariant (AGENTS.md): webview chrome binds to `--vscode-*` variables and
// contributed color IDs, and uses codicons. themeColors.test.ts checks the contributed IDs;
// this test checks what the webviews actually render.

// The brand logo is branding, not chrome, and is the one SVG allowed to carry literal colors.
const BRAND_SVG = /<svg class="control-icon"[^>]*>(?:(?!<\/svg>)[\s\S])*id-brand(?:(?!<\/svg>)[\s\S])*<\/svg>/gu;
const HEX_COLOR = /#[0-9a-fA-F]{3,8}\b/gu;
const RGB_COLOR = /\brgba?\(/gu;

function renderedSurfaces(): Record<string, string> {
  const file: ReviewFile = {
    folderName: "repo",
    folderUri: "file:///repo",
    relativePath: "a.ts",
    status: "ready",
    diff: {
      language: "typescript",
      changes: [{
        change_type: "MODIFICATION",
        description: "Renamed a to b",
        text_diff: "-const a = 1;\n+const b = 1;",
        old_node: { node_type: "Identifier", label: "a", position: { start_line: 1, end_line: 1 } },
        new_node: { node_type: "Identifier", label: "b", position: { start_line: 1, end_line: 1 } },
      }],
      change_groups: [{ description: "Rename a to b", change_indices: [0] }],
    },
  } as unknown as ReviewFile;
  const options = { nonce: "n", cspSource: "c" };
  const policy = { peakFuelWarning: 100, fuelPerKbWarning: 100, fuelPerLineWarning: 100 };
  const telemetryDiff = { metadata: { engine_telemetry: { calls: [{ fuel_consumed: 5 }] } } };
  const summary = fuelSummaryForDiff(telemetryDiff, policy);
  return {
    panel: renderPanelHtml(buildReviewPanelModel(file, "const a = 1;\n", "const b = 1;\n", "HEAD"), options),
    dashboard: renderDashboardHtml(buildReviewDashboardModel([file], []), options),
    diagnostics: renderDiagnosticsReportHtml({
      generatedAt: "test",
      policy,
      aggregate: summary,
      files: [{
        folderName: "repo",
        folderUri: "repo",
        relativePath: "f.py",
        language: "python",
        summary,
        history: [],
        parserCalls: parserCallsForDiff(telemetryDiff),
      }],
    }, options),
  };
}

test("rendered webviews carry no hardcoded chrome colors", () => {
  for (const [surface, html] of Object.entries(renderedSurfaces())) {
    const chrome = html.replace(BRAND_SVG, "");
    assert.deepEqual(chrome.match(HEX_COLOR) ?? [], [], `${surface}: hex color literal in chrome`);
    assert.deepEqual(chrome.match(RGB_COLOR) ?? [], [], `${surface}: rgb()/rgba() literal in chrome`);
  }
});

test("rendered webviews use codicons, not custom chrome SVG", () => {
  for (const [surface, html] of Object.entries(renderedSurfaces())) {
    const chrome = html.replace(BRAND_SVG, "");
    assert.deepEqual(chrome.match(/<svg\b[^>]*>/gu) ?? [], [], `${surface}: custom <svg> in chrome`);
  }
});

test("image hotspot badges use the theme's badge colour pair, readable in every theme", () => {
  const { styles } = require("../src/reviewWebviewStyles") as typeof import("../src/reviewWebviewStyles");
  const css = styles();
  const badge = /\.asset-hotspot-badge\s*\{[^}]*\}/u.exec(css)?.[0] ?? "";
  assert.match(badge, /background:var\(--vscode-badge-background/u);
  assert.match(badge, /color:var\(--vscode-badge-foreground/u);
});

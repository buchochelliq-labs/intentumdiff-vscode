import assert from "node:assert/strict";
import test from "node:test";
import type { ReviewFile } from "../src/reviewModel";
import { buildReviewOverviewModel, renderReviewOverview } from "../src/reviewOverview";
import { buildReviewDashboardModel, renderDashboardHtml } from "../src/reviewWebviewModel";

const position = (line: number) => ({ start_line: line, start_col: 0, end_line: line, end_col: 4 });
const file = (relativePath: string, extra: Partial<ReviewFile>): ReviewFile => ({
  folderName: "repo",
  folderUri: "file:///repo",
  relativePath,
  status: "ready",
  ...extra,
});

const files: ReviewFile[] = [
  file("src/checkout.ts", {
    diff: {
      language: "typescript",
      guardrail_violations: [{
        rule_id: "api", severity: "important", file: "src/checkout.ts", language: "typescript",
        semantic_path: "calculateTotal", message: "Public signature changed", position: position(37),
      }],
      change_groups: [
        { kind: "MEANINGFUL_CHANGE", raw_change_indices: [0], old_labels: ["total"], new_labels: ["applyDiscount"] },
        { kind: "REFACTORING", raw_change_indices: [1], refactoring_kind: "RENAME_VARIABLE", old_labels: ["a"], new_labels: ["b"] },
        { kind: "IGNORED_STYLE", raw_change_indices: [2] },
      ],
      changes: [
        { change_type: "MODIFICATION", description: "Discount before tax", new_node: { position: position(43) } },
        { change_type: "REFACTORING", refactoring_kind: "RENAME_VARIABLE", description: "Rename a to b", new_node: { position: position(11) } },
        { change_type: "MODIFICATION", description: "Reformat", new_node: { position: position(60) } },
      ],
    },
  } as Partial<ReviewFile>),
  file("docs/guide.md", {
    diff: {
      language: "markdown",
      change_groups: [{ kind: "MEANINGFUL_CHANGE", raw_change_indices: [0] }],
      changes: [{ change_type: "MODIFICATION", description: "Reword intro", new_node: { position: position(3) } }],
    },
  } as Partial<ReviewFile>),
];

test("overview counts the review by intent and says so in one sentence", () => {
  const model = buildReviewOverviewModel(files);
  assert.equal(
    model.sentence,
    "1 guardrail to resolve. 1 behavior change to review first. 1 refactor is classified as restructuring. "
      + "1 content edit. 1 formatting, noise or evidence entry hidden.",
  );
  assert.deepEqual(model.segments.map((segment) => [segment.category, segment.count]), [["behavior", 1], ["refactor", 1], ["content", 1]]);
  assert.equal(model.guardrails.length, 1);
  assert.equal(model.hiddenCount, 1);
});

test("overview rows use the engine's description and open the diff at the change", () => {
  const model = buildReviewOverviewModel(files);
  const behavior = model.sections.find((section) => section.category === "behavior");
  assert.equal(behavior?.rows[0].label, "Discount before tax");
  assert.equal(behavior?.rows[0].location, "src/checkout.ts:44");
  assert.equal(behavior?.rows[0].command, "openNativeDiff");
  assert.equal(behavior?.rows[0].payload.relativePath, "src/checkout.ts");
  // A meaningful change in prose is labelled as content, never "Meaningful".
  const content = model.sections.find((section) => section.category === "content");
  assert.equal(content?.rows[0].label, "Reword intro");
});

test("overview rows never show engine rule ids or an unchanged label pair", () => {
  const model = buildReviewOverviewModel([
    file("edit.py", {
      diff: {
        language: "python",
        change_groups: [{
          kind: "MEANINGFUL_CHANGE", raw_change_indices: [0], old_labels: ["g"], new_labels: ["g"],
          rule_id: "refinement.entity_child_content_changed", confidence: 0.9,
        }, {
          kind: "MEANINGFUL_CHANGE", raw_change_indices: [1], old_labels: ["h"], new_labels: ["h"],
          rule_id: "refinement.entity_child_content_changed", confidence: 0.9,
        }],
        changes: [
          { change_type: "MODIFICATION", new_node: { node_type: "integer", position: position(1) } },
          { change_type: "MODIFICATION", description: "Update integer('1') -> integer('2') in function_definition('h')",
            new_node: { node_type: "integer", position: position(4) } },
        ],
      },
    } as Partial<ReviewFile>),
  ]);
  const rows = model.sections.find((section) => section.category === "behavior")?.rows ?? [];
  assert.deepEqual(rows.map((row) => [row.label, row.detail]), [
    ["g", "Changes a literal value"],
    ["Update integer('1') -> integer('2') in function_definition('h')", "Changes a literal value"],
  ]);
  assert.doesNotMatch(renderReviewOverview(model), /refinement\.|\(90%\)/u);
});

test("an empty or in-progress review has an honest sentence and no bar", () => {
  assert.equal(buildReviewOverviewModel([]).sentence, "No intent changes to review.");
  const pending = buildReviewOverviewModel([file("src/a.ts", { status: "pending" })]);
  assert.equal(pending.sentence, "Review in progress.");
  assert.doesNotMatch(renderReviewOverview(pending), /overview-bar/u);
  assert.equal(renderReviewOverview(undefined), "");
});

test("the review page leads with the overview, before files and engine diagnostics", () => {
  const html = renderDashboardHtml(buildReviewDashboardModel(files, []), { nonce: "n", cspSource: "c" });
  const overview = html.indexOf('class="overview"');
  const byFile = html.indexOf('class="dashboard-file-list"');
  const fuel = html.indexOf('class="dashboard-fuel-panel"');
  assert.ok(overview > 0 && overview < byFile && byFile < fuel, "overview, then files, then fuel diagnostics");
  assert.match(html, /class="overview-callout"/u);
  assert.match(html, /data-command="openNativeDiff"/u);
  // Acceptance (realSuite) waits on this element after opening the review page.
  assert.match(html, /class="dashboard-pills"/u);
});

test("per-file evidence uses the overview's plain words, with the rule id as secondary text", () => {
  const ruleFile = file("edit.py", {
    diff: {
      language: "python",
      change_groups: [{
        kind: "MEANINGFUL_CHANGE", raw_change_indices: [0], old_labels: ["g"], new_labels: ["g"],
        rule_id: "refinement.entity_child_content_changed", confidence: 0.9,
      }],
      changes: [{ change_type: "MODIFICATION", new_node: { node_type: "integer", position: position(1) } }],
    },
  } as Partial<ReviewFile>);
  const dashboard = buildReviewDashboardModel([ruleFile], []);
  const [entry] = dashboard.files[0].entries;
  assert.equal(entry.plainLabel, "g");
  assert.equal(entry.plainDetail, "Changes a literal value");
  assert.match(entry.ruleId ?? "", /^refinement\.entity_child_content_changed/u);

  const html = renderDashboardHtml(dashboard, { nonce: "n", cspSource: "c" });
  // The visible row; its hover tooltip (title attribute) keeps the engine's full details on purpose.
  const signal = /<button class="dashboard-signal[^"]*"[^>]*>([\s\S]*?)<\/button>/u.exec(html)?.[1] ?? "";
  assert.match(signal, /<strong>g<\/strong>/u, "the plain label leads");
  assert.doesNotMatch(signal, /g -&gt; g|Meaningful change:/u, "an unchanged label pair is named once");
  assert.match(signal, /· Changes a literal value<\/small>/u);
  // The rule id stays available, but only in its own small, non-uppercased line.
  assert.match(signal, /<small class="dashboard-signal-rule">refinement\.entity_child_content_changed/u);
  assert.equal((signal.match(/refinement\./gu) ?? []).length, 1);
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  groupReviewEntriesByIntent,
  normalizeReviewGroupBy,
  reviewIntentCategory,
} from "../src/reviewIntentGroups";
import { reviewEntriesForFile, type ReviewFile } from "../src/reviewModel";

const file = (relativePath: string, extra: Partial<ReviewFile>): ReviewFile => ({
  folderName: "repo",
  folderUri: "file:///repo",
  relativePath,
  status: "ready",
  ...extra,
});

test("group-by setting defaults to intent and only accepts file as the alternative", () => {
  assert.equal(normalizeReviewGroupBy(undefined), "intent");
  assert.equal(normalizeReviewGroupBy("file"), "file");
  assert.equal(normalizeReviewGroupBy("language"), "intent");
});

test("every entry lands in exactly one intent group; none is dropped", () => {
  const files = [
    file("src/a.ts", {
      diff: {
        language: "typescript",
        change_groups: [
          { kind: "REFACTORING", raw_change_indices: [0], refactoring_kind: "RENAME_VARIABLE" },
          { kind: "MEANINGFUL_CHANGE", raw_change_indices: [1] },
          { kind: "IGNORED_STYLE", raw_change_indices: [2] },
        ],
        changes: [
          { change_type: "REFACTORING", description: "Rename a to b" },
          { change_type: "MODIFICATION", description: "Change limit" },
          { change_type: "MODIFICATION", description: "Reformat" },
        ],
      },
    } as Partial<ReviewFile>),
    file("src/broken.ts", { status: "error", error: "Diff failed" }),
    file("src/queued.ts", { status: "pending" }),
    file("src/skip.bin", { status: "skipped", skippedReason: "Binary" }),
  ];
  const groups = groupReviewEntriesByIntent(files);
  const total = files.reduce((sum, item) => sum + reviewEntriesForFile(item).length, 0);
  assert.equal(groups.reduce((sum, group) => sum + group.items.length, 0), total);
  assert.deepEqual(groups.map((group) => group.category), ["behavior", "refactor", "attention", "pending", "evidence"]);
  assert.deepEqual(
    groups.find((group) => group.category === "attention")?.items.map((item) => item.file.relativePath),
    ["src/broken.ts", "src/skip.bin"],
  );
  const evidence = groups.find((group) => group.category === "evidence");
  assert.equal(evidence?.collapsed, true);
  assert.equal(evidence?.description, "1 hidden");
});

test("a clean file is kept as evidence instead of vanishing", () => {
  const clean = file("src/same.ts", { diff: { language: "typescript", changes: [], change_groups: [] } } as Partial<ReviewFile>);
  const [entry] = reviewEntriesForFile(clean);
  assert.equal(reviewIntentCategory(clean, entry), "evidence");
});

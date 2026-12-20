// Groups a review's entries by what they do (intent), across files.
//
// This is presentation only: every category is read off the entry kind the engine's change
// groups already produced (reviewEntriesForFile) plus the file's content class. Nothing here
// classifies a change; an entry kind this module does not know is kept under "evidence".

import { contentClassForDiff } from "./contentClass";
import { reviewEntriesForFile, type ReviewEntry, type ReviewEntryKind, type ReviewFile } from "./reviewModel";

export type ReviewIntentCategory =
  | "guardrail"
  | "behavior"
  | "refactor"
  | "moved"
  | "content"
  | "visual"
  | "files"
  | "attention"
  | "pending"
  | "evidence";

export type ReviewGroupBy = "intent" | "file";

export interface ReviewIntentItem {
  file: ReviewFile;
  entry: ReviewEntry;
}

export interface ReviewIntentGroup {
  category: ReviewIntentCategory;
  label: string;
  /** Item count, phrased for the tree's description column. */
  description: string;
  /** Review-first groups open expanded; formatting, noise and raw evidence stay collapsed. */
  collapsed: boolean;
  items: ReviewIntentItem[];
}

/** Review order: what can break first, then what was restructured, then everything else. */
export const REVIEW_INTENT_ORDER: readonly ReviewIntentCategory[] = [
  "guardrail",
  "behavior",
  "refactor",
  "moved",
  "content",
  "visual",
  "files",
  "attention",
  "pending",
  "evidence",
];

const LABELS: Record<ReviewIntentCategory, string> = {
  guardrail: "Guardrails",
  behavior: "Behavior",
  refactor: "Refactor",
  moved: "Moved",
  content: "Content",
  visual: "Visual",
  files: "Added and deleted files",
  attention: "Needs attention",
  pending: "Analyzing",
  evidence: "Formatting, noise and evidence",
};

const CATEGORY_BY_KIND: Partial<Record<ReviewEntryKind, ReviewIntentCategory>> = {
  guardrail: "guardrail",
  refactoring: "refactor",
  "moved-code": "moved",
  asset: "visual",
  "file-lifecycle": "files",
  incomplete: "attention",
  error: "attention",
  skipped: "attention",
};

export function normalizeReviewGroupBy(value: unknown): ReviewGroupBy {
  return value === "file" ? "file" : "intent";
}

export function reviewIntentLabel(category: ReviewIntentCategory): string {
  return LABELS[category];
}

/** The intent category one entry of one file is shown under. */
export function reviewIntentCategory(file: ReviewFile, entry: ReviewEntry): ReviewIntentCategory {
  if (file.status === "pending") {
    return "pending";
  }
  if (entry.kind === "meaningful") {
    // A meaningful change to prose, config or data is a content edit, never "Behavior".
    return contentClassForDiff(file.diff) === "code" ? "behavior" : "content";
  }
  if (entry.kind === "schema-status" && entry.severity !== undefined && entry.severity !== "info") {
    return "attention";
  }
  return CATEGORY_BY_KIND[entry.kind] ?? "evidence";
}

/**
 * Every entry of every file, bucketed by intent in review order. Files keep the order they
 * were given in, and entries keep their per-file order. No entry is dropped.
 */
export function groupReviewEntriesByIntent(files: readonly ReviewFile[]): ReviewIntentGroup[] {
  const buckets = new Map<ReviewIntentCategory, ReviewIntentItem[]>();
  for (const file of files) {
    for (const entry of reviewEntriesForFile(file)) {
      const category = reviewIntentCategory(file, entry);
      const items = buckets.get(category);
      if (items) {
        items.push({ file, entry });
      } else {
        buckets.set(category, [{ file, entry }]);
      }
    }
  }
  const groups: ReviewIntentGroup[] = [];
  for (const category of REVIEW_INTENT_ORDER) {
    const items = buckets.get(category);
    if (!items) {
      continue;
    }
    groups.push({
      category,
      label: LABELS[category],
      description: category === "evidence" ? `${items.length} hidden` : String(items.length),
      collapsed: category === "evidence",
      items,
    });
  }
  return groups;
}

import assert from "node:assert/strict";
import test from "node:test";
import { isReviewInProgressStatus, statusForOwner, statusSeverityForDiff } from "../src/statusOwnership";
import type { SemanticDiff } from "../src/types";

const owner = (diff?: SemanticDiff, extra: { pending?: boolean; error?: boolean } = {}) =>
  ({ relativePath: "a.ts", baseline: "HEAD", diff, ...extra });

test("status severity: a clean review carries no background colour", () => {
  const diff = { language: "typescript", changes: [], change_groups: [] } as SemanticDiff;
  assert.equal(statusSeverityForDiff(diff), undefined);
  assert.equal(statusForOwner("IntentumDiff", owner(diff)).severity, undefined);
});

test("status severity: guardrails and fuel exhaustion warn", () => {
  const guarded = { language: "typescript", changes: [], guardrail_violations: [{ message: "x" }] } as unknown as SemanticDiff;
  assert.equal(statusSeverityForDiff(guarded), "warning");
  const fuel = { language: "typescript", changes: [], parse_errors: ["FUEL_EXCEEDED: parser"] } as SemanticDiff;
  assert.equal(statusSeverityForDiff(fuel), "warning");
});

test("status severity: an errored comparison is an error; pending is neutral", () => {
  assert.equal(statusForOwner("IntentumDiff", owner(undefined, { error: true })).severity, "error");
  assert.equal(statusForOwner("IntentumDiff", owner(undefined, { pending: true })).severity, undefined);
  assert.equal(statusForOwner("IntentumDiff: reviewing 0/1").severity, undefined);
});

test("status severity: a workspace-owned outcome keeps its severity (#157 review)", () => {
  const error = statusForOwner("IntentumDiff: review 2 error", undefined, undefined, undefined, "error");
  assert.equal(error.severity, "error");
  assert.equal(statusForOwner("IntentumDiff: review 1 guardrail", undefined, undefined, undefined, "warning").severity, "warning");
  // A file the user is looking at still owns the status over the workspace outcome.
  const clean = { language: "typescript", changes: [], change_groups: [] } as SemanticDiff;
  assert.equal(statusForOwner("IntentumDiff: review 2 error", owner(clean), undefined, undefined, "error").severity, undefined);
});

test("a queued or running workspace review shows view progress; a settled one does not", () => {
  assert.equal(isReviewInProgressStatus("IntentumDiff: review queued"), true);
  assert.equal(isReviewInProgressStatus("IntentumDiff: reviewing 0/2"), true);
  assert.equal(isReviewInProgressStatus("IntentumDiff: reviewing 3 pending"), true);
  for (const settled of [
    "IntentumDiff: review 4 changes",
    "IntentumDiff: review 1 guardrail",
    "IntentumDiff: review 2 error",
    "$(warning) IntentumDiff: review 1 incomplete",
    "IntentumDiff",
  ]) {
    assert.equal(isReviewInProgressStatus(settled), false, settled);
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { engineFailureHint, isReviewStatusPath } from "../src/engineFailure";

test("engine failures map to one plain cause and one fix", () => {
  assert.match(engineFailureHint("spawn intentumdiff ENOENT").cause, /wasn't found/u);
  assert.match(engineFailureHint("'intentumdiff' is not recognized as an internal command").fix, /intentumdiff\.executable/u);
  assert.match(engineFailureHint("spawn /opt/id EACCES").cause, /can't be run/u);
  assert.match(engineFailureHint("unsupported_protocol: server speaks protocol v1").cause, /too old/u);
  assert.match(engineFailureHint("request timed out after 30s").fix, /Restart LiveServer/u);
  assert.match(engineFailureHint("segfault").cause, /stopped/u);
  assert.match(engineFailureHint(undefined).fix, /output log/u);
});

test("both synthetic status rows are recognised as non-files", () => {
  assert.equal(isReviewStatusPath(".intentumdiff-review"), true);
  assert.equal(isReviewStatusPath(".intentumdiff-liveserver"), true);
  assert.equal(isReviewStatusPath("src/app.py"), false);
});

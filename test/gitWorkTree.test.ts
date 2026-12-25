import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test from "node:test";
import { GitWorkTreeCache, classifyRevParse, probeGitWorkTree, type GitWorkTreeState } from "../src/gitWorkTree";
import { loadManifest } from "./manifest";

test("git's answer decides; only a definite 'not a git repository' turns the extension quiet", () => {
  assert.equal(classifyRevParse(null, "true\n", ""), "repository");
  assert.equal(classifyRevParse({ code: 128 }, "", "fatal: not a git repository (or any of the parent directories): .git\n"), "not-a-repository");
  assert.equal(classifyRevParse({ code: "ENOENT" }, "", ""), "unknown", "git not installed: let the engine try, as before");
  assert.equal(classifyRevParse({ code: 128 }, "", "fatal: detected dubious ownership"), "unknown");
});

test("a real folder outside git, then inside one after git init", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "intentumdiff-nogit-"));
  // A temp dir could sit inside a repository on some machines; only assert when it doesn't.
  const before = await probeGitWorkTree(folder);
  if (before !== "repository") {
    assert.equal(before, "not-a-repository");
  }
  execFileSync("git", ["init", "-q"], { cwd: folder });
  assert.equal(await probeGitWorkTree(folder), "repository");
});

test("the cache asks git once per folder, then again after it expires or is cleared", async () => {
  let calls = 0;
  let clock = 0;
  let answer: GitWorkTreeState = "not-a-repository";
  const cache = new GitWorkTreeCache(async () => { calls += 1; return answer; }, 1000, () => clock);
  assert.equal(cache.peek("/a"), undefined, "peek never probes");
  assert.equal(await cache.check("/a"), "not-a-repository");
  assert.equal(await cache.check("/a"), "not-a-repository");
  assert.equal(cache.peek("/a"), "not-a-repository");
  assert.equal(calls, 1);
  answer = "repository"; // git init in a terminal
  clock = 1500;
  assert.equal(cache.peek("/a"), undefined, "a stale answer is not trusted");
  assert.equal(await cache.check("/a"), "repository");
  cache.clear();
  await cache.check("/a");
  assert.equal(calls, 3);
});

test("a failing probe counts as unknown, never as 'not a repository'", async () => {
  const cache = new GitWorkTreeCache(async () => { throw new Error("spawn failed"); });
  assert.equal(await cache.check("/a"), "unknown");
});

test("the extension starts no engine outside git, and the Changes view explains why", () => {
  const root = path.join(__dirname, "../..");
  const source = readFileSync(path.join(root, "src", "extension.ts"), "utf8");
  const ensure = source.slice(source.indexOf("private ensureSession("));
  assert.match(ensure.slice(0, 400), /gitWorkTrees\.peek\(folder\.uri\.fsPath\) === "not-a-repository"\) \{\s*return undefined;/u);
  const pkg = loadManifest() as {
    contributes: { viewsWelcome: Array<{ view: string; contents: string; when?: string }> };
  };
  for (const view of ["intentumdiff.review", "intentumdiff.semanticChanges"]) {
    const entries = pkg.contributes.viewsWelcome.filter((entry) => entry.view === view);
    const noGit = entries.find((entry) => entry.when === "intentumdiff.noGitRepository");
    assert.ok(noGit, `${view} has a not-a-repository welcome`);
    assert.match(noGit.contents, /\(command:git\.init\)/u);
    assert.ok(entries.filter((entry) => entry !== noGit).every((entry) => entry.when?.startsWith("!intentumdiff.noGitRepository")));
  }
});

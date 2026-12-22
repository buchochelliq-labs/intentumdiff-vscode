import { execFile } from "child_process";

/**
 * Whether a folder is inside a git work tree. IntentumDiff compares against git history, so a
 * folder outside one has nothing to review: starting the engine there only produced a red
 * "review 1 error" in every non-repository folder the user opened.
 *
 * "unknown" (git not installed, or an unexpected git error) keeps the old behaviour and lets
 * the engine try; only a definite "not a git repository" turns the extension quiet.
 */
export type GitWorkTreeState = "repository" | "not-a-repository" | "unknown";

export type GitWorkTreeProbe = (folderPath: string) => Promise<GitWorkTreeState>;

/** The answer from `git rev-parse --is-inside-work-tree`, as a state. */
export function classifyRevParse(error: { code?: unknown } | null, stdout: string, stderr: string): GitWorkTreeState {
  if (!error) {
    return stdout.trim() === "true" ? "repository" : "not-a-repository";
  }
  if (/not a git repository/iu.test(stderr)) {
    return "not-a-repository";
  }
  return "unknown";
}

export const probeGitWorkTree: GitWorkTreeProbe = (folderPath) => new Promise((resolve) => {
  execFile(
    "git",
    ["-c", `safe.directory=${folderPath}`, "rev-parse", "--is-inside-work-tree"],
    { cwd: folderPath, windowsHide: true, timeout: 10_000, encoding: "utf8" },
    (error, stdout, stderr) => resolve(classifyRevParse(error, String(stdout ?? ""), String(stderr ?? ""))),
  );
});

/**
 * Caches each folder's answer for a short while: the live diff asks on every edit, and a
 * `git init` in a terminal should still be noticed without reloading the window.
 */
export class GitWorkTreeCache {
  private readonly entries = new Map<string, { state: Promise<GitWorkTreeState>; settled?: GitWorkTreeState; at: number }>();

  constructor(
    private readonly probe: GitWorkTreeProbe = probeGitWorkTree,
    private readonly ttlMs = 30_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** The last answer for this folder, if one is known and fresh. Never starts a probe. */
  peek(folderPath: string): GitWorkTreeState | undefined {
    const entry = this.entries.get(folderPath);
    return entry && this.now() - entry.at < this.ttlMs ? entry.settled : undefined;
  }

  check(folderPath: string): Promise<GitWorkTreeState> {
    const entry = this.entries.get(folderPath);
    if (entry && this.now() - entry.at < this.ttlMs) {
      return entry.state;
    }
    const fresh: { state: Promise<GitWorkTreeState>; settled?: GitWorkTreeState; at: number } = {
      at: this.now(),
      state: this.probe(folderPath).catch((): GitWorkTreeState => "unknown"),
    };
    fresh.state = fresh.state.then((state) => {
      fresh.settled = state;
      return state;
    });
    this.entries.set(folderPath, fresh);
    return fresh.state;
  }

  clear(): void {
    this.entries.clear();
  }
}

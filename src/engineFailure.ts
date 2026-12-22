// Plain-language cause and single fix for an engine (LiveServer) start or run failure.
//
// Pure and vscode-free so it is unit-testable. The extension keeps the engine's message
// verbatim in the tooltip and output log; this only picks the headline a reader sees first.

/** Synthetic review entry that carries an engine failure for a workspace folder. */
export const ENGINE_STATUS_PATH = ".intentumdiff-liveserver";

/** Synthetic review entry that carries review-level status for a workspace folder. */
export const REVIEW_STATUS_PATH = ".intentumdiff-review";

/** True for the synthetic status rows, which are never real files to diff or group. */
export function isReviewStatusPath(relativePath: string): boolean {
  return relativePath === REVIEW_STATUS_PATH || relativePath === ENGINE_STATUS_PATH;
}

export interface EngineFailureHint {
  cause: string;
  fix: string;
}

// Order matters: the first match wins. The session manager rewrites a spawn ENOENT into the
// friendlier messages from config.ts (enoentFailureDetails), so match those, not only raw errors.
const HINTS: Array<[RegExp, EngineFailureHint]> = [
  [
    /bundled IntentumDiff engine is missing/iu,
    {
      cause: "The engine bundled with the extension is missing",
      fix: "Reinstall the IntentumDiff extension.",
    },
  ],
  [
    /\bENOENT\b|not found|no such file|is not recognized|cannot find|command not found|could not find|does not exist|engine is missing/iu,
    {
      cause: "The IntentumDiff engine wasn't found",
      fix: "Install IntentumDiff, or set intentumdiff.executable to its path.",
    },
  ],
  [
    /\bEACCES\b|permission denied|not executable/iu,
    {
      cause: "The IntentumDiff engine can't be run",
      fix: "Make the file executable, or set intentumdiff.executable to another install.",
    },
  ],
  [
    // An engine from before LiveServer: argparse rejects the subcommand.
    /invalid choice: '?live-server'?|unsupported_protocol|protocol v\d|protocol version/iu,
    {
      cause: "The IntentumDiff engine is too old for this extension",
      fix: "Update IntentumDiff to a release that speaks LiveServer protocol v2.",
    },
  ],
  [
    /\bModuleNotFoundError\b|\bImportError\b|No module named/u,
    {
      cause: "The IntentumDiff engine is installed incorrectly",
      fix: "Reinstall it: pip install --pre --force-reinstall intentumdiff-python.",
    },
  ],
  [
    /timed? ?out|\bETIMEDOUT\b/iu,
    {
      cause: "The IntentumDiff engine didn't respond",
      fix: "Restart it with \"IntentumDiff: Restart LiveServer\"; see the output log if it repeats.",
    },
  ],
];

const FALLBACK: EngineFailureHint = {
  cause: "The IntentumDiff engine stopped",
  fix: "Open the IntentumDiff output log for the engine's message.",
};

export function engineFailureHint(message: string | undefined): EngineFailureHint {
  const text = message ?? "";
  for (const [pattern, hint] of HINTS) {
    if (pattern.test(text)) {
      return hint;
    }
  }
  return FALLBACK;
}

// The same idea for a review that could not run (git or engine, not the engine starting).
const REVIEW_HINTS: Array<[RegExp, EngineFailureHint]> = [
  [
    // git's own wording, and the engine's ("'<path>' is not inside a git repository work tree").
    /not a git repository|not inside a git repository/iu,
    { cause: "This folder isn't a git repository", fix: "Open a folder inside a git repository, or run 'git init' and commit." },
  ],
  [
    /does not have any commits|no commits yet|bad (?:default )?revision '?HEAD'?|unknown revision[^\n]*HEAD/iu,
    { cause: "The repository has no commits yet", fix: "Make a first commit, or compare with another ref." },
  ],
  [
    /bad revision|unknown revision|ambiguous argument|invalid reference|not a valid object name/iu,
    { cause: "The ref to compare with doesn't exist", fix: "Pick another with 'IntentumDiff: Compare With Branch, Tag or Commit…'." },
  ],
  [
    /native_review_uncertified|did not complete every file/iu,
    { cause: "The engine couldn't review every file", fix: "Edit or save a file to review it on its own; the output log has the engine's message." },
  ],
];

const REVIEW_FALLBACK: EngineFailureHint = {
  cause: "The review couldn't run",
  fix: "Open the IntentumDiff output log for the message.",
};

export function reviewFailureHint(message: string | undefined): EngineFailureHint {
  const text = message ?? "";
  for (const [pattern, hint] of REVIEW_HINTS) {
    if (pattern.test(text)) {
      return hint;
    }
  }
  return REVIEW_FALLBACK;
}

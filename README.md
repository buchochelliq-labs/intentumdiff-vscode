# IntentumDiff VS Code Extension

[![CI](https://github.com/buchochelliq-labs/intentumdiff-vscode/actions/workflows/ci.yml/badge.svg)](https://github.com/buchochelliq-labs/intentumdiff-vscode/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**See what a change means, not which lines moved.** IntentumDiff groups your changes by what they
do, puts the reason above the code, and shows what your change broke elsewhere. It works on top of
VS Code's own diff editor and runs entirely on your machine.

![A review in VS Code: changes grouped by what they do, a protected setting, the Impact view, the reasons above the code, Intent Review, release notes and an image comparison](docs/media/tour.gif)

## Highlights

- **Changes grouped by what they do.** Guardrails and behavior come first, then refactors, moves
  and content. Formatting and noise stay folded away.
- **The reason above the code.** Each change says what it is and why it matters, in the editor
  and in VS Code's native diff.
- **What else your change affects.** The **Impact** view lists the code that uses what you
  deleted, renamed or gave new parameters (Python).
- **Protected settings.** A change to something you marked as protected is pinned to the top and
  reported in the Problems panel.
- **Images compared as pictures.** Side by side, onion skin, swipe or difference.
- **Release notes** written from the change itself, ready to copy as Markdown.

### The reason sits above the code

Click the text above a change to peek at the evidence. After a rename, **Check for leftover uses**
lists the places that still say the old name.

![Python code with a line above each change: a renamed function with Check for leftover uses, a changed signature, and two behavior changes](docs/media/codelens.png)

### See what your change broke

The **Impact** view sits under Semantic Changes. Imports that will fail come first. Click a place
to open it, or expand it to see what uses it in turn. Files in other languages are named as not
followed.

**Open Impact Graph**, the button in the view's title, draws the same thing as boxes and arrows, from the
change to everything it reaches. Fold a box to hide what uses it, open one to see the lines of code, and
point at one to pick out its path.

![The Impact Graph: arrows lead from the changed functions to the code that uses them, and an open box shows the lines](docs/media/impact-graph.png)

![The Impact view: discount has new parameters and is used in build_invoice; total was renamed, so an import in invoice.py will fail and two more places use the old name](docs/media/impact.png)

### Protected settings come first

![A protected database host changed in deploy.yaml: pinned under Guardrails, underlined in the diff and shown in the status bar](docs/media/guardrail.png)

### Images are compared as pictures

![Two versions of a picture side by side, with the share of pixels changed and a list of the changed regions](docs/media/image-review.png)

### It follows your theme

![The same review in a light theme](docs/media/light-theme.png)

## 🔒 Privacy — your code stays yours

**IntentumDiff is local-first by design. In its default configuration, nothing
about your code — not the files, not the diffs, not the semantic analysis —
leaves your machine.** The diff engine, semantic review, and the built-in
intent explanations all run locally. We do not bundle an API key, do not run a
proxy, and collect no analytics on your code, diffs, or usage.

The **optional** AI intent explainer is **off by default**. Even when you turn it
on, IntentumDiff sends the model a **locally-derived semantic summary — not your
source code**:

| `intentumdiff.intent.llm.codeSharing` | Sent to the model | Bodies / literals |
|---|---|:---:|
| `signatures` *(default)* | Summary + symbol names + param/return types | ❌ |
| `facts` | Structural facts only (no identifiers) | ❌ |
| `full` | Actual source — **local endpoints only**; cloud/Copilot auto-downgrade to `signatures` | ✅ (local only) |

**Your raw source is only ever transmitted to a local model you run yourself**
(e.g. Ollama / LM Studio / vLLM). Cloud providers and GitHub Copilot never
receive it. Cloud use is Bring-Your-Own-Key; keys live in VS Code SecretStorage,
never in `settings.json`.

👉 **Full policy: [PRIVACY.md](PRIVACY.md).**

## Requirements

- **The Python runtime:** `pip install --pre intentumdiff-python` (0.0.3b6, a
  pre-release, so `--pre` is needed). This is the default on every platform.
- *Optional:* the native Rust runtime (`intentumdiff-live-server`), built from
  source. 0.0.3 publishes **no native binaries**: build it from the
  [live-server repository](https://github.com/buchochelliq-labs/intentumdiff-live-server),
  or install the verified Linux x64 CI candidate for testing with the
  [native installation steps](docs/BUILDING.md#native-runtime-candidate).
- VS Code 1.90 or newer
- A workspace folder backed by git, on disk: IntentumDiff doesn't run in virtual workspaces such
  as vscode.dev or GitHub Repositories, where there is no local git or engine

**Which runtime the extension uses (engine 0.0.3):**

| Platform | Default (`intentumdiff.liveServer.engine: auto`) |
|---|---|
| All platforms | Python runtime: `pip install --pre intentumdiff-python` |

To use the native Rust runtime instead, set `intentumdiff.liveServer.engine` to
`native` and put `intentumdiff-live-server` on your `PATH` (or set
`intentumdiff.executable` to its absolute path). When the native runtime is selected
and missing, that is an error; the extension does not silently switch to Python.
Because no native release is published, `auto` never selects the native runtime.

Full guide: **https://buchochelliq-labs.github.io/intentumdiff-docs/getting-started/**

## Install

1. Install the Python runtime: `pip install --pre intentumdiff-python`.
2. Install **IntentumDiff** from the VS Code Marketplace or Open VSX, extension ID
   `buchochelliq-labs.intentumdiff`. The extension ships on the **pre-release channel**:
   on the extension page, choose "Switch to Pre-Release Version".

Both steps are needed: the extension is a front end and the engine does the work. If the
engine isn't found, the notification has **Copy Install Command**, and the walkthrough
(**Help → Welcome → Get started with IntentumDiff**) starts with installing it. If you installed the
engine while VS Code was open and it still isn't found, restart VS Code so it picks up the
new `PATH`.

### It changes one VS Code default: every diff hides unchanged regions

IntentumDiff relies on VS Code's own diff editor, and turns on **Hide Unchanged Regions** so
a review opens on the changes. VS Code applies an extension's defaults to **every** diff
editor, not only IntentumDiff's, so after installing you will also see Git's and other
extensions' diffs collapse unchanged code:

| Setting | IntentumDiff's default | VS Code's default |
|---|---|---|
| `diffEditor.hideUnchangedRegions.enabled` | `true` | `false` |
| `diffEditor.hideUnchangedRegions.contextLineCount` | `1` | `3` |
| `diffEditor.hideUnchangedRegions.minimumLineCount` | `2` | `3` |
| `diffEditor.hideUnchangedRegions.revealLineCount` | `10` | `20` |

To get the old behaviour back everywhere, set `"diffEditor.hideUnchangedRegions.enabled": false`
in your user settings; your own value always wins over an extension's default. You can also
toggle it per diff with **Toggle Collapse Unchanged Regions** (the diff editor's title bar or the Command Palette). VS Code
has no way to scope this to IntentumDiff's diffs only.

## Incomplete reviews

Sometimes the engine finds that the old and new file differ but cannot explain
the change. IntentumDiff then says so instead of showing "no changes":

- the review panel, the **Semantic Changes** tree, the semantic-only diff and the
  status bar tooltip show the engine's own message, word for word, labelled
  **Incomplete review**;
- in the native diff editor, the lines the engine could not explain are
  highlighted as *IntentumDiff: changed but unexplained*. Only their line
  positions are used.

### Reporting a bug

Choose **Report bug…** in the review panel, use the inline action on the tree
entry, or run **IntentumDiff: Report Incomplete Review…**. A dialog first shows
the issue title and body the engine wrote. Nothing happens until you choose
**Open GitHub issue**, which opens a pre-filled issue in your browser. If the
link can only carry a shortened report, the dialog says so and offers
**Copy full report** so you can paste the whole text into the issue.

Nothing is sent automatically. The report holds only the text the engine wrote:
no file names, paths or source code.

## Files with a syntax error

A file the engine cannot read, because it has a syntax error, is listed as **not reviewed** with
the parser's message. The other files are still reviewed. Clicking it opens the plain diff. This
needs an engine newer than 0.0.3b6; with 0.0.3b6, one such file stops the whole review.

## Equivalent reviews

When the sources differ but the engine proves they mean the same thing (for
example JSON keys that were only reordered), the review is shown as
**Equivalent (style-only)**, with the name of the rule that proved it when the
engine gives one (for example `proof: <rule>` next to the entry).

## Documentation

**https://buchochelliq-labs.github.io/intentumdiff-docs/**

- [Getting started](https://buchochelliq-labs.github.io/intentumdiff-docs/getting-started/)
- [What the annotations mean](https://buchochelliq-labs.github.io/intentumdiff-docs/vscode/)
- [Diffing images](https://buchochelliq-labs.github.io/intentumdiff-docs/assets/)
- [Troubleshooting](https://buchochelliq-labs.github.io/intentumdiff-docs/troubleshooting/)

## Settings

Open **Settings** and search for `intentumdiff`; settings are grouped into Comparison,
Review, Display, Intent explainer, and Engine and diagnostics. The ones you are most likely
to change:

| Setting | Default | Purpose |
|---|---|---|
| `intentumdiff.ref` | `HEAD` | Git ref to compare against. **Compare With Branch, Tag or Commit…** sets it for you |
| `intentumdiff.enabled` | `true` | Live semantic diff feedback while you type |
| `intentumdiff.debounceMs` | `250` | Delay before a live diff request is sent |
| `intentumdiff.review.groupBy` | `"intent"` | Group the Semantic Changes tree by intent or by file |
| `intentumdiff.review.groupFilesBy` | `"auto"` | How files are grouped in Intent Review |
| `intentumdiff.review.diffSurface` | `"native"` | What a tree selection opens: VS Code's native diff, or the review panel |
| `intentumdiff.review.showInSourceControl` | `false` | Also show the Semantic Changes tree in the Source Control view |
| `intentumdiff.review.nativeDiffMode` | `"full"` | `full` diff, or a semantic-only diff of just the changed regions |
| `intentumdiff.review.nativeDiffContextLines` | `3` | Context lines around each change in a semantic-only diff |
| `intentumdiff.visualization.lineHighlight` | `"range"` | Highlight the exact changed range, or a strip on each changed `line` |
| `intentumdiff.visualization.showAdditions` / `showDeletions` / `showModifications` / `movedCode` | `true` | Which change types are decorated (**Configure Visible Change Types** sets these) |
| `intentumdiff.visualization.inlineDeletionMarkers` | `true` | Markers where removed text used to be |
| `intentumdiff.visualization.hideComments` | `false` | Hide changes that are only to comments |
| `intentumdiff.visualization.fallbackDiff` | `true` | Show a plain token/text diff when a parser falls back |
| `intentumdiff.intent.explainer` | `"deterministic"` | Intent "why": `deterministic` (offline) or `llm` (opt-in) |
| `intentumdiff.intent.llm.provider` | `"vscode-lm"` | `vscode-lm` (your Copilot, no key), `anthropic` (BYOK) or `openai-compatible` (BYOK or local). User settings only |
| `intentumdiff.intent.llm.baseUrl` | `""` | Endpoint for `anthropic` / `openai-compatible` (e.g. `http://localhost:11434` for Ollama). User settings only |
| `intentumdiff.intent.llm.model` | `""` | Model id (BYOK) or family filter (vscode-lm) |
| `intentumdiff.intent.llm.codeSharing` | `"signatures"` | What the LLM may see: `signatures`, `facts` (most private) or `full` (local endpoints only) |
| `intentumdiff.executable` | `"intentumdiff"` | Command or absolute path of the engine. User settings only |
| `intentumdiff.liveServer.engine` | `"auto"` | `auto`, `python` or `native` runtime |
| `intentumdiff.trace` | `false` | Write protocol traffic and engine output to the IntentumDiff output log |
| `intentumdiff.schemas.fetchMode` | `"cache-only"` | JSON/YAML schema fetching: `auto`, `cache-only` or `off`. User settings only |

Engine tuning (`intentumdiff.fuel`, `intentumdiff.diagnostics.fuel*`,
`intentumdiff.review.maxAutoRetries`, `intentumdiff.review.pollIntervalMs`,
`intentumdiff.schemas.cacheTtlHours`, `intentumdiff.schemas.allowPrivateHosts`) is under
Engine and diagnostics. The old `intentumdiff.diff.*` keys still work and are marked
deprecated; see the [changelog](CHANGELOG.md) for their new names.

See **[PRIVACY.md](PRIVACY.md)** for exactly what the intent explainer sends at
each `codeSharing` level and the local-only guarantee for `full`.

## Commands

Reviewing:

- `IntentumDiff: Refresh Semantic Review` · `Clear Semantic Review` · `Reveal Active File in Semantic Review`
- `IntentumDiff: Compare With Branch, Tag or Commit…`
- `IntentumDiff: Open Intent Review` · `Open Custom Review`
- `IntentumDiff: Group Changes by Intent or by File` · `Cycle Review File Grouping`
- `IntentumDiff: Next Semantic Change` / `Previous Semantic Change`
- `IntentumDiff: Open Semantic-Only Native Diff` · `Open Full VS Code Diff` · `Expand` / `Collapse Semantic Diff Context`
- `IntentumDiff: Diff Active File`
- `IntentumDiff: Report Incomplete Review…`

Display:

- `IntentumDiff: Toggle Live Semantic Diff` · `Toggle Semantic Diff Overlay`
- `IntentumDiff: Configure Visible Change Types`
- `IntentumDiff: Toggle Exact-Range / Whole-Line Highlights`
- `IntentumDiff: Toggle Comment Changes` (also `Show` / `Hide Comment Changes`)

Engine and intent explainer:

- `IntentumDiff: Copy Engine Install Command` · `Restart LiveServer` · `Show Output`
- `IntentumDiff: Open Diagnostics` · `Export Diagnostics Report`
- `IntentumDiff: Set Intent Explainer Key (BYOK)` — stores a cloud LLM key in VS Code SecretStorage
- `IntentumDiff: Clear Intent Explainer Key` · `Revoke LLM Consent`

## Semantic Changes Side Panel

Click the **IntentumDiff** icon in the Activity Bar to open **Semantic Changes**. (To also
show it in the Source Control view, turn on `intentumdiff.review.showInSourceControl`.) The view
auto-refreshes saved working-tree semantic changes against `intentumdiff.ref` when it
becomes visible, then keeps itself current from file saves, creates, deletes,
renames, Git status changes, and a fallback poll. Use the refresh button when
you want to rerun the review immediately.

The panel lists changed files directly for a single workspace. In multi-root
workspaces, results are grouped by workspace and file:

- protected guardrail violations are pinned first
- cross-file refactorings such as moved symbols, cross-file renames, and file
  splits appear next
- semantic intent groups for moved code, refactorings, meaningful changes,
  ignored style, and suppressed noise follow
- raw changes remain visible as supporting evidence under the same file
- style-only, clean, skipped, not reviewed and error entries are kept visible

Selecting a file or entry opens a native VS Code diff editor against
`intentumdiff.ref`. The left side is a read-only `intentumdiff-base:` document fetched from git;
the right side is the working-tree file. If the entry has a semantic position,
the relevant diff side reveals it and reuses the existing diagnostics/decorations
mapping. Deleted text is selected on the base side because it no longer exists
in the working-tree file; when the file itself was deleted, the right side is an
empty read-only review document.

Cross-file rows also reveal the moved or renamed target symbol when the
commit-level index includes position metadata. When a parser cannot provide
that evidence, the extension falls back to opening the target file diff.

Semantic overlays are side-aware:

- additions, modifications, refactorings, and moves decorate the modified side
- deletions decorate the base side when an old position is available
- inline deletion markers on the modified side can only indicate the gap where
  removed text used to be
- guardrail diagnostics stay attached to the working-tree URI so Problems entries
  remain actionable

The side-panel review is snapshot-based: it reads saved git/working-tree
content through LiveServer review and incremental diff operations. Unsaved
buffers are still covered by active-file live feedback, but are intentionally
excluded from cross-file review.

## Extending

Language support is a **plugin, not a feature of the engine**. Each of the 70+ languages is an
independent, sandboxed WebAssembly component built against a published SDK, so adding one
needs no change to the engine and no engine release. See
[extending](https://buchochelliq-labs.github.io/intentumdiff-docs/extending/).

## Contributing

Contributions are welcome — bug reports, languages, UX fixes, docs. See
[CONTRIBUTING.md](CONTRIBUTING.md). You do not need permission to open a pull request.

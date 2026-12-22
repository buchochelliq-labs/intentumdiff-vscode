# IntentumDiff VS Code Extension

[![CI](https://github.com/buchochelliq-labs/intentumdiff-vscode/actions/workflows/ci.yml/badge.svg)](https://github.com/buchochelliq-labs/intentumdiff-vscode/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Bring IntentumDiff into VS Code with live semantic diff feedback, a
group-first **Semantic Changes** review tree, native diff navigation,
guardrail diagnostics, and cross-file refactoring visibility.

Actual prerelease candidate, using the installed VSIX and external Rust-backed CLI. [Capture provenance and review scope](https://github.com/buchochelliq-labs/intentumdiff-vscode/tree/3630a6891f13d20f0287f2fc7d598e8cae0e7319/docs/evidence/2026-09-20-desktop).

![Actual IntentumDiff candidate workflow](https://raw.githubusercontent.com/buchochelliq-labs/intentumdiff-vscode/3630a6891f13d20f0287f2fc7d598e8cae0e7319/docs/evidence/2026-09-20-desktop/workflow-reviewed.gif)

![Actual light-theme asset review](https://raw.githubusercontent.com/buchochelliq-labs/intentumdiff-vscode/3630a6891f13d20f0287f2fc7d598e8cae0e7319/docs/evidence/2026-09-20-desktop/asset-light.png)

## Highlights

- Review moved code, refactorings, meaningful edits, ignored style, and
  suppressed noise as semantic intent groups.
- Open any file, group, or raw evidence entry in VS Code's native diff editor
  with semantic decorations on the relevant side.
- Keep protected configuration changes visible with pinned guardrail review
  entries and editor diagnostics.
- See which JSON/YAML/config schema or profile was used, or when a detected
  schema provider is unavailable and would improve review quality.
- Install from the VS Marketplace or Open VSX after publication, or dogfood
  locally from a packaged VSIX before the listing is live.

![Native semantic diff overlay](media/native-diff-overlay.png)

![Guardrail review](media/guardrail-review.png)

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

- **The Python runtime:** `pip install --pre intentumdiff-python` (0.0.3b5, a
  pre-release, so `--pre` is needed). This is the default on every platform.
- *Optional:* the native Rust runtime (`intentumdiff-live-server`), built from
  source. 0.0.3 publishes **no native binaries**: build it from the
  [live-server repository](https://github.com/buchochelliq-labs/intentumdiff-live-server),
  or install the verified Linux x64 CI candidate for testing with the
  [native installation steps](docs/BUILDING.md#native-runtime-candidate).
- VS Code 1.90 or newer
- A workspace folder backed by git

**Which runtime the extension uses (0.0.3):**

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
   `buchochelliq-labs.intentumdiff`. 0.0.3 is on the **pre-release channel**: on the
   extension page, choose "Switch to Pre-Release Version".

Both steps are needed: the extension is a front end and the engine does the work.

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

The `intentumdiff.*` setting namespace is retained as a compatibility alias for the
first public IntentumDiff release.

| Setting | Default | Purpose |
|---|---|---|
| `intentumdiff.executable` | `intentumdiff` | Command or absolute path for the IntentumDiff executable; `intentumdiff` remains a supported compatibility command |
| `intentumdiff.ref` | `HEAD` | Git ref to compare live buffers against |
| `intentumdiff.enabled` | `true` | Enables live semantic diffing |
| `intentumdiff.debounceMs` | `250` | Debounce before sending a diff request |
| `intentumdiff.fuel` | `null` | Optional `--fuel` override for active-file live diffs. Defaults to IntentumDiff's bounded parser fuel; use `"inf"` only in trusted workspaces. |
| `intentumdiff.trace` | `false` | Writes protocol/server logs to the output channel |
| `intentumdiff.schemas.fetchMode` | `"cache-only"` | Controls runtime JSON/YAML schema fetches: `auto`, `cache-only`, or `off`; workspace values are ignored |
| `intentumdiff.schemas.cacheTtlHours` | `24` | Hours before cached remote schemas are considered stale |
| `intentumdiff.schemas.allowPrivateHosts` | `false` | Allows schema URLs on private/internal hosts; workspace values are ignored |
| `intentumdiff.visualization.fallbackDiff` | `true` | Shows fallback token/text diffs when semantic parsing falls back |
| `intentumdiff.visualization.hideComments` | `false` | Hides changes whose semantic nodes are comments |
| `intentumdiff.visualization.showAdditions` | `true` | Shows addition decorations |
| `intentumdiff.visualization.showDeletions` | `true` | Shows deletion decorations and inline deletion markers |
| `intentumdiff.visualization.showModifications` | `true` | Shows modification decorations |
| `intentumdiff.visualization.inlineDeletionMarkers` | `true` | Shows subtle modified-editor markers for inline deletions |
| `intentumdiff.visualization.movedCode` | `true` | Shows move/refactoring decorations |
| `intentumdiff.intent.explainer` | `"deterministic"` | Intent "why" source: `deterministic` (offline, local) or `llm` (opt-in AI enrichment) |
| `intentumdiff.intent.llm.provider` | `"vscode-lm"` | LLM backend when the explainer is on: `vscode-lm` (your Copilot, no key), `anthropic` (BYOK), or `openai-compatible` (BYOK or local) |
| `intentumdiff.intent.llm.codeSharing` | `"signatures"` | Privacy level of the LLM payload: `signatures` (names/types, no bodies), `facts` (most private, no identifiers), or `full` (source — **local endpoints only**; cloud auto-downgrades) |
| `intentumdiff.intent.llm.baseUrl` | `""` | Base URL for the anthropic / openai-compatible provider (e.g. `http://localhost:11434` for Ollama). Blank = provider default |
| `intentumdiff.intent.llm.model` | `""` | Model id (BYOK) or family filter (vscode-lm). Blank = a sensible default |

See **[PRIVACY.md](PRIVACY.md)** for exactly what the intent explainer sends at
each `codeSharing` level and the local-only guarantee for `full`.

## Commands

- `IntentumDiff: Toggle Live Semantic Diff`
- `IntentumDiff: Toggle Semantic Diff Overlay`
- `IntentumDiff: Configure Visible Change Types`
- `IntentumDiff: Show Comment Changes` / `IntentumDiff: Hide Comment Changes`
- `IntentumDiff: Restart LiveServer`
- `IntentumDiff: Diff Active File`
- `IntentumDiff: Refresh Semantic Review`
- `IntentumDiff: Open Semantic Diff`
- `IntentumDiff: Clear Semantic Review`
- `IntentumDiff: Reveal Active File in Semantic Review`
- `IntentumDiff: Show Output`
- `IntentumDiff: Set Intent Explainer Key (BYOK)` — stores a cloud LLM key in VS Code SecretStorage
- `IntentumDiff: Clear Intent Explainer Key`

## Semantic Changes Side Panel

Open the Source Control sidebar and expand **Semantic Changes**. The view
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
- style-only, clean, skipped, and error entries are kept visible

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
excluded from cross-file review V1. A custom webview renderer, inline semantic
comments, and hosted PR review remain future slices.

## Extending

Language support is a **plugin, not a feature of the engine**. Each of the 78 languages is an
independent, sandboxed WebAssembly component built against a published SDK, so adding one
needs no change to the engine and no engine release. See
[extending](https://buchochelliq-labs.github.io/intentumdiff-docs/extending/).

## Contributing

Contributions are welcome — bug reports, languages, UX fixes, docs. See
[CONTRIBUTING.md](CONTRIBUTING.md). You do not need permission to open a pull request.

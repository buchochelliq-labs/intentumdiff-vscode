# Run a semantic review

A semantic review parses every changed file with the Rust core and groups the raw
edits into **intent** — meaningful behavior changes, refactorings, moves, and
style/noise that's safely ignored.

[Refresh Semantic Review](command:intentumdiff.refreshReview)

Then open the **IntentumDiff** view in the Activity Bar to see the results:

- **Semantic Changes** — a tree of changes grouped by what they do: guardrails and
  behavior first, then refactors, moves and content, with formatting and noise collapsed.
  The title bar switches to a per-file tree.
- **Impact** — the code that uses what you deleted, renamed or gave new parameters (Python).
- **Intent Review** — a page in the editor area with a one-line summary, the changes by
  intent, then per-file metrics, fuel telemetry and review history.

[Open Intent Review](command:intentumdiff.openReviewDashboard)

Images route to the **perceptual asset diff** instead of a text diff — open a changed
`.png` / `.jpg` / `.webp` to compare side-by-side, onion-skin, swipe, or difference,
with change outlines and per-channel histograms.

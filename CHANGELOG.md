# Changelog

## Unreleased

- **The Impact Graph draws what your change affects**, as boxes and arrows from each change to the code that
  uses it, and on to what uses that. Open it from the button in the Impact view's title or with
  **IntentumDiff: Open Impact Graph**. A box folds away what depends on it, or opens to show the lines of code
  that use the change; both work for all boxes at once too. Point at a box to pick out its path, and click it to
  open the code beside the graph. A large graph opens with its nearest steps.
- A renamed file with a syntax error opens beside its old version. It opened beside an empty file, so
  every line looked added.
- An edit of code with a negative index, such as `xs[-1]` to `xs[-2]`, is no longer explained as "xs1 -> xs2".
- The **Impact** view is ready for JavaScript and TypeScript, which a newer engine follows. It no longer says
  "Python only", and interfaces and objects have their own icons.

## 0.0.7 — pre-release (unreleased)

Ships on the pre-release channel, like 0.0.6. It is tested with the released
intentumdiff-python `0.0.3b6` (core `357dee9`) and the matching native live server. It shows what
a change affects elsewhere, finds what a rename left behind, and keeps reviewing when one file
has a syntax error. It asks before sending anything to each LLM host, and says plainly what is
wrong when the engine or a review fails.

- A changed signature is no longer described as "behavior preserved". It now says to check the call
  sites, in the panel, the release notes and above the code.
- The Evidence page uses its full width again, with the filters in a row above the list, and the
  numbers on the Intent page are no longer stretched.
- The status bar says "no semantic changes" for a file you have not changed, instead of
  "style-only", and "1 change" instead of "1 changes".
- **Refresh** and **Clear** have icons in the view's title bar.
- New pictures and a short film in the README, taken from the real extension. The old drawn ones
  are gone, which also makes the download smaller. `npm run docs:media` regenerates them.
- One changed file with a syntax error no longer hides the review of the others. It is listed as
  **not reviewed**, with the parser's message, and clicking it opens the plain diff. The status
  bar says how many files were not reviewed. Needs a newer intentumdiff-python than 0.0.3b6.
- The status bar no longer stays on "diffing" while the open file has a syntax error. It says
  "not reviewed (syntax error)", with the parser's message in the tooltip. Half-typed files no
  longer count towards pausing automatic reviews.
- Groundwork for an extension that needs no Python: a VSIX per platform with the Rust engine
  inside. When the engine is inside, the welcome text and walkthrough no longer ask you to
  install one. These VSIXs are not published yet; their engines must be signed first.
- **Impact** view, under Semantic Changes: what your change deleted, renamed or gave new
  parameters, and beneath each the places that use it. Imports that will fail come first.
  Expand a place to see what uses it in turn, and click any place to open it at its line. It
  works from saved files, refreshes with the review, and names what it could not follow.
  Python only for now. It needs intentumdiff-python 0.0.3b6 or newer.
- **Check for leftover uses** on a renamed function, method or type (above the declaration, in
  the hover and in the lightbulb menu). It lists the places in the repository that still say
  the old name, leaving out those your editor's language support shows belong to a different
  symbol of the same name, and says how many uses of the new name it confirmed. It runs only
  when you click it, on your machine; without language support for the file it is a text search
  and says so. The engine makes the decision; it needs intentumdiff-python
  0.0.3b6 or newer.
- The LLM explainer asks before sending to each host, not once for all of them. The dialog
  names the host and says whether your API key goes with the summary; declining stops it
  asking again for the rest of the session. The provider and endpoint
  (`intentumdiff.intent.llm.provider` and `.baseUrl`) are now read from user settings only,
  so a repository's `.vscode/settings.json` can no longer send your summaries and key
  elsewhere. **IntentumDiff: Revoke LLM Consent** withdraws consent; clearing the key does
  too. Consent given to an earlier version is asked for again once.
- **Configure Visible Change Types** works again. It failed with "movedCode is not a
  registered configuration" because `intentumdiff.visualization.movedCode` was never
  registered; it is now a setting under Display. The picker writes only the types you
  changed, at the scope that already defines each one (your user settings otherwise), so it
  no longer fills the repository's `.vscode/settings.json` and works with no folder open.
- When the engine fails, the status bar says so in the error colour instead of staying on
  "IntentumDiff: diffing", and the engine's own error output (the last 20 lines it printed)
  is written to the IntentumDiff output log on every exit. It was only logged with tracing
  on. An engine too old for LiveServer and a broken install are now named as such. After
  three failed starts in a row the extension stops restarting the engine on every edit;
  **IntentumDiff: Restart LiveServer** tries again.
- New users are told to install the engine. The walkthrough starts with **Install the
  engine** (`pip install --pre intentumdiff-python`, with Copy and Check buttons), the empty
  Changes view names the prerequisite, and the "IntentumDiff was not found" notification
  has **Copy Install Command**, which then offers to open a terminal or restart the engine.
  The not-found message now says to restart VS Code if a fresh install still isn't on its
  PATH, instead of "reload the window", which keeps the old PATH.
- The review panel shows only what the engine reported. The Intent tab's "Score" and
  "Overall confidence" percentage are gone: they were computed by the extension, not the
  engine, and read 89% for a file with no changes. The Release Notes headline says
  "Incomplete review" when the engine could not explain a change, and "No changes in this
  file." when there are none, instead of "formatting or noise only". A change the engine put
  only in a style or noise group is no longer counted as a semantic change, and a block with
  no semantic line is labelled "Text change", not "Semantic hunk".
- Keyboard and screen-reader fixes in the review webviews. Arrow keys, Home and End scroll
  the Intent Review page again (they were captured even with nothing to step through). The
  closed Filters and Selection panels no longer take Tab focus while invisible, and no
  longer make the page scroll sideways. Review tabs are announced as tabs with the selected
  one marked, and group, file, panel and filter toggles announce whether they are expanded,
  pinned or active.
- No more dead ends on files IntentumDiff couldn't review. Opening a file the engine failed
  on or skipped shows its plain native diff and says why there is no semantic view, instead
  of a notification and nothing else; its review page offers **Open native diff**, and no
  longer offers Retry for a skipped file, which could never succeed. Changed images open in
  their own image editor from the Changes tree and the Intent Review page too, not in the
  shared review panel.
- The LLM explainer says why it fell back to the built-in explanation instead of failing
  silently: no API key stored, the host rejecting the key (with the HTTP status), a server
  error, no Copilot model, a timeout or a network error. Each reason is shown once per
  session, with **Set Key** or **Open Settings**, and written to the IntentumDiff output
  log every time. Closing a hover while it waits is not reported.
- Documented that installing IntentumDiff turns on **Hide Unchanged Regions** in every diff
  editor, Git's included (VS Code applies an extension's defaults globally), with the four
  values it sets and how to turn it back off. It was never written down.
- Clearer states when there is nothing to review. With no folder open the status bar says
  "no folder open" instead of "review clean". When the workspace review fails, the Changes
  view says "Review couldn't run" with the reason in plain words (the folder isn't a git
  repository, the repository has no commits yet, the base ref doesn't exist), not the raw
  engine message. **Open Semantic Diff** and **Open Semantic Change**, which only work on a
  tree row, are no longer listed in the Command Palette. **Show/Hide Comment Changes**
  writes where the setting is already set, like the other display toggles, and counts read
  "1 group", "1 guardrail" instead of "1 groups".
- Folders that aren't git repositories no longer show an error. The engine isn't started there,
  the status bar says "not a git repository" (not in the error colour, and no longer stuck on
  "diffing"), and the Changes view explains that there is no git history to compare with,
  with **Initialize Repository** and **Check Again**.
- IntentumDiff no longer adds icons to every editor's title bar. Plain files and Git's own diffs
  show none; an IntentumDiff diff keeps only its navigation (semantic-only/full, previous/next,
  context). Open Custom Review, the overlay, comment changes, line highlights and visible
  change types are in the editor's **…** menu, where they were available before.
- In a virtual workspace (vscode.dev, GitHub Repositories) VS Code now leaves IntentumDiff off and
  lists it under "Disabled in virtual workspaces", instead of starting it to fail with an error. It
  needs a folder on disk and git.
- **Alt+]** / **Alt+[** step through the changed regions in the image diff editor too, as they do
  in text diffs and the review panel. Before, only the on-screen arrows worked there.
- The review panel and Intent Review fit narrow editors (a split editor, a small window). Below
  560px the diff becomes one code column, each change reading old line then new line at full
  width instead of two wrapped half-columns, and Intent Review's Filters and Selection tabs sit
  above the content instead of taking width at its sides.

## 0.0.6 — 2026-12-25 (pre-release)

Ships on the pre-release channel, like 0.0.5, on the same runtime: intentumdiff-python
`0.0.3b5` (core `05bbdab`) and the matching native live server. It finishes the intent-first
redesign: configurable highlights, onboarding and settings, and image review.

- When the engine can't start, the Changes view shows "Engine couldn't start" with the
  cause in plain words (not found, can't be run, too old, not responding) and the one fix;
  the engine's own message is in the tooltip. Clicking it opens the output log. It used to
  show the raw error and try to open a diff of a file that doesn't exist.
- Region numbers on an image diff use the theme's badge colours, so they are readable in
  dark themes.
- An image review opens on the before and after pictures side by side when the engine
  produced both; the heatmap is under Difference. (It used to open on the heatmap.)
- Each changed region shows the engine's severity as a label: High, Medium or Low.
- Next and previous (the arrows above the image, or Alt+] / Alt+[) step through the changed
  regions. In an image review they used to do nothing.
- Images have their own colour, `intentumdiff.semanticChanges.visual`, in the Changes tree
  and the Intent Review overview, instead of sharing another category's.
- New command "Compare With Branch, Tag or Commit…" (also in the Changes view title bar): a
  quick pick of HEAD, HEAD~1, unpushed commits, recent branches and tags, or any ref you
  type. It checks that the ref is a commit, then sets `intentumdiff.ref` for the workspace.
- The empty Changes view offers actions instead of describing a setting: Review Changes,
  Compare With…, and a link to the walkthrough.
- The walkthrough's steps run their action (pick a base ref, run the review, open Intent
  Review), and a new step explains the intent explainer choices and what each one may send.
- While a review runs, the Changes view shows VS Code's progress bar over the last result.
- Settings are grouped into sections: Comparison, Review, Display, Intent explainer, and
  Engine and diagnostics. No setting was renamed.
- Line highlights are configurable: `intentumdiff.visualization.lineHighlight` is `range`
  (default: the exact changed range, down to a single argument) or `line` (a strip in the
  change category colour at the start of each changed line). A button in IntentumDiff diff
  editors and the command "Toggle Exact-Range / Whole-Line Highlights" switch between them.
- The Semantic Changes tree in Source Control is off by default; the IntentumDiff side bar
  has the tree. Turn the Source Control copy back on with
  `intentumdiff.review.showInSourceControl`.
- Show/Hide comment changes is back in every file editor's title bar and in the Command
  Palette, not only in diff editors.
- Intent Review's per-file evidence uses the same plain words as the overview: the engine's
  description or the changed name ("g", not "Meaningful change: g -> g"), then a plain
  impact ("Changes a literal value"). The engine rule id stays as small secondary text.
- Four settings moved to the section they belong to:
  `intentumdiff.diff.defaultMode` is now `intentumdiff.review.nativeDiffMode`,
  `intentumdiff.diff.contextLines` is now `intentumdiff.review.nativeDiffContextLines`,
  `intentumdiff.diff.hideComments` is now `intentumdiff.visualization.hideComments`, and
  `intentumdiff.diff.fallbackDiff` is now `intentumdiff.visualization.fallbackDiff`.
  Values in your user settings move to the new key the first time the extension starts.
  Workspace and folder values are not rewritten (they live in your repository); they keep
  working, and VS Code marks the old key as deprecated so you can rename it when convenient.
- Changed images open in their own read-only editor, "IntentumDiff Image Diff", one tab per
  image, instead of sharing the single review panel. It shows the same comparison (side by
  side, onion, swipe, difference, regions). It is also under "Open With…" for any PNG, JPG
  or WEBP; an image with no changes says so and offers VS Code's own image viewer. A deleted
  image still opens in the review panel. VS Code's image preview stays the default editor.

## 0.0.5 — 2026-12-22 (pre-release)

Ships on the pre-release channel, like 0.0.4. The review is reorganised around intent: what a
change does comes first, the files it touches second.

- Runs on intentumdiff-python `0.0.3b5` (core `05bbdab`); install it with
  `pip install --pre intentumdiff-python`. Acceptance pins the published b5 Linux wheel
  (python `72aab97`, run 50761148233, wheel sha256 `677e19a1…3dec`, the same bytes PyPI
  serves).
- Intent CodeLens titles use the same names as the Changes tree and stay short: "Behavior ·
  Guard null input" instead of "Meaningful · Behavior · Guard null input", with the
  description cut at about 60 characters (the tooltip keeps the full text). Hovers and the
  "Explain intent" quick action use the same names.
- Inline hints no longer repeat each line's category, which the CodeLens already shows. They
  now appear only for what a refactoring left behind: "was total" after a renamed symbol, or
  "now subtotal" on the base side.
- Stepping through semantic changes (Alt+] / Alt+[) briefly shows "change 3 of 7".
- Semantic Changes groups a review by what it does, across files: Guardrails and Behavior
  first, then Refactor, Moved, Content, Visual, added and deleted files and anything that
  needs attention, with formatting, noise and raw evidence collapsed. Each row names its
  file and opens the diff at the change. A title-bar button (or
  `intentumdiff.review.groupBy`: `intent` | `file`) switches back to the per-file tree.
- The review page opens in the editor area as **Intent Review** instead of living in the side
  bar, which now holds only the Changes tree. It leads with a one-line summary, a proportion
  bar, guardrails as a callout and the changes by intent; per-file detail, fuel diagnostics
  and review history follow.
- Intent Review's overview rows say what changed in plain words: the engine's description of
  the change ("Update integer('1') -> integer('2') in function_definition('h')") and its impact
  ("Changes a literal value"), never an internal rule id such as
  `refinement.entity_child_content_changed (90%)` or an unchanged pair like "g -> g".
- One IntentumDiff status bar item. Guardrails, fuel exhaustion and incomplete reviews colour it
  with the theme's warning background, errors with the error background. Clicking it opens the
  review, or the output log on an error. Toggle confirmations ("overlays shown", "comments
  hidden", "semantic context N") flash briefly instead of replacing the review status. The
  separate diff-mode item is gone: the editor title already toggles semantic-only and full diff,
  and the mode now shows in the status tooltip.
- Overlay, comment and change-type buttons appear in diff editors only, not on every file.
  Commands that only work in a semantic diff or the review panel are hidden from the Command
  Palette elsewhere. Show/Hide variants stay out of the palette; the Toggle commands remain.
- New keybindings: Alt+] / Alt+[ step to the next and previous semantic change in an
  IntentumDiff diff or the review panel. They give way to inline suggestions, which use the
  same keys.
- The review webviews follow the editor theme: 353 hard-coded `rgba()` colours (a navy
  palette that ignored light themes) now derive from `--vscode-*` tokens. A new test fails on
  any colour literal or custom SVG in the rendered panel, dashboard or diagnostics HTML.

## 0.0.4 — 2026-12-04 (pre-release)

Ships on the pre-release channel, like 0.0.3.

- Runs on intentumdiff-python `0.0.3b2` (core `97bb60c`): repeated Terraform blocks are matched
  in order, the CMake and JSON parser fixes are in, and a file mid-edit is reported as a parse
  error instead of failing the review. Acceptance pins the reviewed b2 Linux wheel (python
  `0428504`, run 46212183468, wheel sha256 `af0358a9…e29c`) and the live-server native build
  made from the same wheel and core.
- Release media is required again (#103). Every acceptance run on a release branch builds an
  `rc-release-media` artifact from its own installed-VSIX captures: the same 13 surfaces each
  release (review, native diff, CodeLens, Peek, intent, evidence, release notes, dashboard,
  diagnostics, binary image, light theme, narrow, language sweep), each tied to the candidate's
  version, commit and VSIX SHA-256. Publishing requires it; pinning it is the approval.
- Releases can be orchestrated from `buchochelliq-labs/intentumdiff-release` as well as from a
  tag pushed here. `publish.yml`'s Release mode job only reads the tag's `Release-Orchestrator:`
  line in a shell step (repo, orchestrated, deferred, orchestrated-dry-run or rehearsal) and
  names the run after it; the orchestrator owns the decision and every pin. A repo release is
  unchanged; an orchestrated one never reads repository variables and publishes only on a tag
  the orchestrator made.

## 0.0.3 — 2026-11-18 (pre-release)

Ships on the Marketplace and Open VSX **pre-release channel**, like 0.0.2: install it with
"Switch to Pre-Release Version" on the extension page.

### Which engine runs your reviews

- **The Python runtime is still the default on every platform.** Install it with
  `pip install --pre intentumdiff-python` (0.0.3b1 is a pre-release).
- 0.0.3 publishes **no native binaries**. The native Rust runtime (`intentumdiff-live-server`)
  can be built from source and selected with `intentumdiff.liveServer.engine: native`;
  `auto` does not select it.

### Incomplete and equivalent reviews

The engine now says how complete each review is. The extension shows that instead of
deciding it:

- **Incomplete reviews are never shown as "no changes".** Sometimes the engine finds that
  the old and new file differ but cannot explain the change. The review panel, the Semantic
  Changes tree, the semantic-only diff and the status bar tooltip then show the engine's own
  message word for word. The lines it could not explain are marked as "changed but
  unexplained" in the native diff editor, using their line positions only.
- **Report a bug, with a preview first.** "Report bug…" in the review panel, the inline
  action on the tree entry, or *IntentumDiff: Report Incomplete Review…* shows the engine's
  issue title and body in a dialog. The GitHub issue opens only when you choose "Open GitHub
  issue". If the link holds a shortened report, the dialog says so and offers "Copy full
  report" to copy the whole text. Nothing is sent automatically. The report holds only the
  text the engine wrote: no file names, paths or source code.
- **Equivalent changes** (for example JSON keys that were only reordered) are shown as
  "Equivalent (style-only)", with the name of the rule that proved them when the engine
  gives one.
- A Python runtime that does not report completeness yet behaves exactly as before.

### Building from source

- **Packaging and publishing now need Node 22.** The VSIX is built with `@vscode/vsce` 4
  (was 3.9) and published to Open VSX with `ovsx` 1.4 (was 1.0). Both require Node 22 or
  newer, which CI and `.nvmrc` already use. The extension itself is unchanged and still
  supports VS Code 1.90 and later. See `docs/BUILDING.md`.
- The upgrade clears the glob and minimatch advisories in the packaging tools. One picomatch
  advisory has no fixed release yet. It affects only the build tools, never the installed
  extension.

## 0.0.2 — 2026-11-05 (pre-release)

Published on the Marketplace and Open VSX **pre-release channel**: install it with
"Switch to Pre-Release Version" on the extension page. It stays a pre-release until it has
been used in anger; the next stable release will be a later version, as the Marketplace
does not let a pre-release version be re-published as stable.

### Which engine runs your reviews

- **The Python runtime is the default on every platform** (`intentumdiff.liveServer.engine:
  auto`). Install it with `pip install --pre intentumdiff-python` (0.0.2b2 is a pre-release).
  A native Rust runtime (`intentumdiff-live-server`) exists, but 0.0.2 publishes no native
  release, so `auto` does not select it. To use a native build anyway, set `intentumdiff.liveServer.engine` to
  `native`.
- With `auto` or `python`, a runtime installed in the workspace's `.venv` is found without
  adding it to `PATH`.
- Both runtimes now use the same Rust engine for every semantic judgement, so the extension,
  the CLI and the native server give the same answer for the same change.

### Fixed: changes that were shown as formatting-only

These change behaviour, but could appear as "style only" with nothing to review. They are now
shown as real changes:

- operator changes (`a + b` → `a - b`, `<` → `>`, `and` → `or`);
- `for await (…)` → `for (…)` and `for (k in o)` → `for (k of o)` in JavaScript and TypeScript;
- dropping `async` from a Python `async for`, `async with` or async comprehension.

Comment-only and whitespace-only edits are still shown as formatting-only.

### Release process

- The published VSIX is the exact package that passed the installed-extension acceptance tests
  on both runtimes. It is promoted, not rebuilt from the tag, and is scanned for malware
  before upload.

## 0.0.2-beta.1 — 2026-08-09

A beta. 0.0.1 was pulled from the Marketplace and Open VSX the same day it went up: it had
faults that only appear once the extension is packaged and installed, not while running from
a source checkout, so they survived local testing and showed up immediately on a real install.

0.0.2 fixes those and adds a release gate that tests the packaged artifact rather than the
source tree. It stays a beta until it has been used in anger.

### Upgrading from 0.0.1 — action required

**The extension ID changed**, from `buchochelliq-labs.intentdiff` to
`buchochelliq-labs.intentumdiff`. VS Code treats those as two different extensions, so
installing this version does **not** replace the old one — you end up with both installed at
once, each registering its own commands, status-bar items and providers. The symptom is
confusing rather than obvious: whichever loads first wins, and the other appears broken.

Uninstall the old one:

```bash
code --uninstall-extension buchochelliq-labs.intentdiff
```

The extension now detects the old one and says so on startup, rather than leaving you to work
out why two copies are fighting.

Or find "IntentDiff" (no *um*) in the Extensions view and remove it. Only people who installed
0.0.1 during the short window it was published are affected — it has since been removed from
both marketplaces, so it cannot be installed fresh.

### Fixed

- **Image assets never showed a perceptual diff.** The review panel always reported
  "PERCEPTUAL DIFF PENDING" because the extension synthesised a placeholder instead of asking
  the engine — which had been able to produce overlay, heatmap, mask and difference artifacts
  the whole time.
- **Two notifications reported ordinary states as problems.** "Needs a ready semantic review"
  appeared while a review was simply still running, and a second narrated a fallback that had
  already succeeded. Both are now transient status-bar messages.
- **The image summary starved its own heading**, wrapping the description one word per line.
- **Every chrome icon was blank once installed.** The packaged extension excluded the codicon
  font it links at runtime, so the stylesheet 404'd in any Marketplace install. It looked
  correct in every source checkout, because there the font sits exactly where the code expects
  — which is why it survived the whole test suite. The packaging step now checks that every
  asset the interface loads is actually in the artefact.

### Changed

- **Requires the engine.** The extension runs the `intentumdiff` command, so
  `pip install intentumdiff-python` is a prerequisite — now stated first in the listing rather
  than implied. 0.0.1 said the executable must be on `PATH` without saying how to get it.
- The listing no longer carries developer setup instructions; they moved to `CONTRIBUTING.md`.

### Internal

- **CI ran 17 of the repository's 260 unit tests.** A deleted test's stale compiled output kept
  failing, and the fix at the time excluded it by name — silently excluding sixteen healthy
  files too. Those tests all passed; nothing was watching them. The build now clears stale
  output and discovers tests by glob.

### Known limitations

- Perceptual image diff is wired to the engine but the demo scene still needs work
  (buchochelliq-labs/intentumdiff-vscode#25).

## 0.0.1 - 2026-08-04

First stable release, and the first under the **IntentumDiff** name (previously IntentDiff).

- Added natural-language intent explanations ("what + why") on hovers, CodeLens,
  inlay hints, and release notes, with honest no-op/stub detection.
- Added an **opt-in** AI intent explainer (off by default) supporting your
  existing GitHub Copilot (`vscode-lm`), Anthropic, or an OpenAI-compatible /
  local endpoint — Bring-Your-Own-Key, key stored in VS Code SecretStorage.
- **Privacy-first LLM policy:** the explainer sends a locally-derived semantic
  summary, **not your source code**. New `intentumdiff.intent.llm.codeSharing`
  levels (`signatures` default / `facts` / `full`); verbatim source is only ever
  sent to a **local** endpoint — cloud providers and Copilot auto-downgrade. See
  [PRIVACY.md](PRIVACY.md).

## 0.0.1-beta.1 - 2026-06-03

- Added live semantic diff feedback through `intentumdiff live-server --stdio`.
- Added the Source Control **Semantic Changes** tree for saved working-tree
  review.
- Added group-first review entries for moved code, refactorings, meaningful
  changes, ignored style, and suppressed noise.
- Added native VS Code diff navigation with side-aware semantic decorations.
- Added guardrail diagnostics and pinned guardrail review entries.
- Added Marketplace-ready icon, banner metadata, and curated release media.

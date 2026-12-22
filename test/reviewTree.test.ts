import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";
import type { ReviewFile } from "../src/reviewModel";
import type * as vscodeTypes from "vscode";

const vscode = installVscodeMock();
const { SemanticReviewTreeProvider } = require("../src/reviewTree") as typeof import("../src/reviewTree");

const reviewFile: ReviewFile = {
  folderName: "repo",
  folderUri: "file:///repo",
  relativePath: "src/app.py",
  status: "ready",
  diff: {
    language: "python",
    metadata: {
      schema: {
        provider_id: "databricks:bundle",
        status: "cache_hit",
        detected: true,
        available: true,
        identity_fields: ["resources.jobs"],
      },
    },
    guardrail_violations: [{
      rule_id: "protected-symbol",
      severity: "immutable",
      file: "src/app.py",
      language: "python",
      semantic_path: "calc_hash",
      message: "Protected symbol changed",
      position: { start_line: 1, start_col: 0, end_line: 1, end_col: 8 },
    }],
    change_groups: [
      {
        kind: "MOVED_CODE",
        raw_change_indices: [0],
        old_labels: ["calc_hash"],
        new_labels: ["calc_hash"],
      },
      {
        kind: "REFACTORING",
        raw_change_indices: [1],
        old_labels: ["addr"],
        new_labels: ["address"],
        refactoring_kind: "RENAME_VARIABLE",
      },
      {
        kind: "MEANINGFUL_CHANGE",
        raw_change_indices: [2],
        old_labels: ["md5"],
        new_labels: ["sha256"],
      },
      {
        kind: "IGNORED_STYLE",
        raw_change_indices: [3],
        rule_id: "python.formatting.call_wrapping_equivalence",
      },
      {
        kind: "NOISE_SUPPRESSED",
        raw_change_indices: [4],
        metadata: { suppressed_count: 8 },
        rule_id: "presentation.suppress_descendant_noise",
      },
    ],
    changes: [
      {
        change_type: "MOVE",
        description: "Move calc_hash",
        new_node: { position: { start_line: 8, start_col: 0, end_line: 12, end_col: 0 } },
      },
      {
        change_type: "REFACTORING",
        refactoring_kind: "RENAME_VARIABLE",
        description: "Rename addr to address",
        new_node: { label: "address", position: { start_line: 20, start_col: 4, end_line: 20, end_col: 11 } },
      },
      {
        change_type: "MODIFICATION",
        description: "Update md5 to sha256",
        new_node: { label: "sha256", position: { start_line: 9, start_col: 16, end_line: 9, end_col: 24 } },
      },
      {
        change_type: "MODIFICATION",
        description: "Formatting wrapper evidence",
        new_node: { label: "foo", position: { start_line: 40, start_col: 2, end_line: 40, end_col: 8 } },
      },
      {
        change_type: "REORDER",
        description: "Suppressed reorder evidence",
        new_node: { label: "child", position: { start_line: 50, start_col: 2, end_line: 50, end_col: 7 } },
      },
      {
        change_type: "ADDITION",
        description: "Insert retry option",
        new_node: { label: "retry_limit", position: { start_line: 61, start_col: 8, end_line: 61, end_col: 19 } },
      },
    ],
  },
};

test("semantic review tree separates review groups, raw evidence, schema, and guardrails", () => {
  const provider = new SemanticReviewTreeProvider();
  const fileItem = provider.getTreeItem({ kind: "file", file: reviewFile });

  assert.equal(fileItem.description, "python | 1 guardrail | 4 groups | 6 raw | 1 suppressed | Databricks bundle schema");
  assert.equal(themeIconId(fileItem.iconPath), "shield");
  assert.equal(themeIconColorId(fileItem.iconPath), "intentumdiff.semanticChanges.guardrail");

  const entryNodes = provider.getChildren({ kind: "file", file: reviewFile });
  assert.deepEqual(entryNodes.map((node) => node.kind === "entry" ? node.entry.kind : node.kind), [
    "guardrail",
    "schema-status",
    "moved-code",
    "refactoring",
    "meaningful",
    "ignored-style",
    "noise-suppressed",
    "raw-evidence",
  ]);

  // Selecting an intent group opens the native diff at its representative line.
  const meaningfulNode = entryNodes.find((node) => node.kind === "entry" && node.entry.kind === "meaningful");
  assert.ok(meaningfulNode?.kind === "entry");
  assert.equal(provider.getTreeItem(meaningfulNode).command?.command, "intentumdiff.openSemanticDiff");

  const rawNode = entryNodes.find((node) => node.kind === "entry" && node.entry.kind === "raw-evidence");
  assert.ok(rawNode?.kind === "entry");
  const rawItem = provider.getTreeItem(rawNode);
  assert.equal(rawItem.label, "Ungrouped raw evidence");
  assert.equal(rawItem.description, "ungrouped | 1 change");
  assert.equal(rawItem.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);

  const evidenceNode = provider.getChildren(rawNode)[0];
  assert.ok(evidenceNode?.kind === "evidence");
  const evidenceItem = provider.getTreeItem(evidenceNode);
  assert.equal(evidenceItem.label, "Evidence: Insert retry option");
  assert.equal(evidenceItem.description, "raw | ADDITION");
  // Selecting evidence opens the native diff at the representative line (spec surface B).
  assert.equal(evidenceItem.command?.command, "intentumdiff.openSemanticDiff");
  const evidenceArgs = evidenceItem.command?.arguments?.[0] as { relativePath?: string } | undefined;
  assert.equal(evidenceArgs?.relativePath, reviewFile.relativePath);
});

test("diffSurface setting routes tree selections between native diff and the panel", () => {
  const provider = new SemanticReviewTreeProvider();
  // Default is native.
  assert.equal(
    provider.getTreeItem({ kind: "file", file: reviewFile }).command?.command,
    "intentumdiff.openSemanticDiff",
  );

  provider.setDiffSurface("panel");
  assert.equal(
    provider.getTreeItem({ kind: "file", file: reviewFile }).command?.command,
    "intentumdiff.openReviewPanel",
  );
  const meaningfulNode = provider
    .getChildren({ kind: "file", file: reviewFile })
    .find((node) => node.kind === "entry" && node.entry.kind === "meaningful");
  assert.ok(meaningfulNode?.kind === "entry");
  assert.equal(provider.getTreeItem(meaningfulNode).command?.command, "intentumdiff.openReviewPanel");

  provider.setDiffSurface("native");
  assert.equal(
    provider.getTreeItem({ kind: "file", file: reviewFile }).command?.command,
    "intentumdiff.openSemanticDiff",
  );
});

test("semantic review tree uses vivid IntentumDiff icons for tree entries", () => {
  const provider = new SemanticReviewTreeProvider();
  const entries = provider.getChildren({ kind: "file", file: reviewFile });
  const icons = new Map(entries.map((node) => [
    node.kind === "entry" ? node.entry.kind : node.kind,
    provider.getTreeItem(node).iconPath,
  ]));

  assert.equal(themeIconId(icons.get("guardrail")), "circle-slash");
  assert.equal(themeIconColorId(icons.get("guardrail")), "intentumdiff.semanticChanges.guardrail");
  assert.equal(themeIconId(icons.get("schema-status")), "database");
  assert.equal(themeIconColorId(icons.get("schema-status")), "intentumdiff.semanticChanges.schemaStatus");
  assert.equal(themeIconId(icons.get("moved-code")), "diff-renamed");
  assert.equal(themeIconColorId(icons.get("moved-code")), "intentumdiff.semanticChanges.movedCode");
  assert.equal(themeIconId(icons.get("refactoring")), "symbol-variable");
  assert.equal(themeIconColorId(icons.get("refactoring")), "intentumdiff.semanticChanges.refactoring");
  assert.equal(themeIconId(icons.get("meaningful")), "sparkle");
  assert.equal(themeIconColorId(icons.get("meaningful")), "intentumdiff.semanticChanges.meaningful");
  assert.equal(themeIconId(icons.get("ignored-style")), "eye-closed");
  assert.equal(themeIconColorId(icons.get("ignored-style")), "intentumdiff.semanticChanges.ignoredStyle");
  assert.equal(themeIconId(icons.get("noise-suppressed")), "eye-closed");
  assert.equal(themeIconColorId(icons.get("noise-suppressed")), "intentumdiff.semanticChanges.noiseSuppressed");
});

test("semantic review tree lists image assets as semantic change entries", () => {
  const provider = new SemanticReviewTreeProvider();
  const imageFile: ReviewFile = {
    folderName: "repo",
    folderUri: "file:///repo",
    relativePath: "media/hero.png",
    status: "ready",
    diff: {
      old_filename: "media/hero.png",
      new_filename: "media/hero.png",
      language: "png",
      has_semantic_changes: true,
      is_style_only: false,
      change_groups: [{
        kind: "asset",
        raw_change_indices: [0],
        new_labels: ["hero.png"],
        metadata: {
          asset_provider: "image",
        },
      }],
      changes: [{
        change_type: "MODIFICATION",
        description: "hero.png image asset modified",
        old_node: {
          node_type: "image_asset",
          label: "hero.png",
          position: null,
        },
        new_node: {
          node_type: "image_asset",
          label: "hero.png",
          position: null,
        },
      }],
      metadata: {
        asset_diff: {
          status: "preview",
          summary: "hero.png is a changed image asset.",
        },
      },
    },
  };

  const fileItem = provider.getTreeItem({ kind: "file", file: imageFile });
  assert.equal(fileItem.description, "png | 1 group | 1 raw");
  // A changed PNG opens through the normal open path, which gives it its own image editor
  // (one tab per image), not the shared review panel.
  assert.equal(fileItem.command?.command, "intentumdiff.openSemanticDiff");

  const entries = provider.getChildren({ kind: "file", file: imageFile });
  assert.deepEqual(entries.map((node) => node.kind === "entry" ? node.entry.kind : node.kind), ["asset"]);

  const assetNode = entries[0];
  assert.ok(assetNode?.kind === "entry");
  const assetItem = provider.getTreeItem(assetNode);
  assert.equal(assetItem.label, "Image asset: hero.png");
  assert.equal(assetItem.description, "asset | image asset review");
  assert.equal(themeIconId(assetItem.iconPath), "file-media");
  assert.equal(themeIconColorId(assetItem.iconPath), "intentumdiff.semanticChanges.visual");
  assert.equal(assetItem.command?.command, "intentumdiff.openSemanticDiff", "the image row opens its image editor too");

  const evidenceNode = provider.getChildren(assetNode)[0];
  assert.ok(evidenceNode?.kind === "evidence");
  assert.equal(provider.getTreeItem(evidenceNode).label, "Evidence: hero.png image asset modified");
});

test("semantic review tree groups ordinary files while guardrails stay pinned", () => {
  const provider = new SemanticReviewTreeProvider();
  const pythonFile: ReviewFile = {
    folderName: "repo",
    folderUri: "file:///repo",
    relativePath: "src/worker.py",
    status: "ready",
    diff: {
      language: "python",
      changes: [{ change_type: "ADDITION", description: "Add worker" }],
    },
  };
  const jsonFile: ReviewFile = {
    folderName: "repo",
    folderUri: "file:///repo",
    relativePath: "bundle.json",
    status: "ready",
    diff: {
      language: "json",
      metadata: {
        schema: {
          provider_id: "databricks:bundle",
          status: "cache_hit",
          detected: true,
          available: true,
        },
      },
      changes: [{ change_type: "MODIFICATION", description: "Update bundle" }],
    },
  };
  provider.setReview([pythonFile, reviewFile, jsonFile], []);

  const children = provider.getChildren();

  assert.deepEqual(children.map((node) => node.kind), ["file", "fileGroup", "fileGroup"]);
  assert.ok(children[0].kind === "file");
  assert.equal(children[0].file.relativePath, "src/app.py");

  const groupLabels = children
    .map((node) => node.kind === "fileGroup" ? provider.getTreeItem(node).label : undefined)
    .filter((label): label is string => typeof label === "string");
  assert.deepEqual(groupLabels, ["JSON · Databricks bundle schema", "Python"]);

  const jsonGroup = children.find((node) => node.kind === "fileGroup" && node.group.label.startsWith("JSON"));
  assert.ok(jsonGroup?.kind === "fileGroup");
  assert.equal(themeIconId(provider.getTreeItem(jsonGroup).iconPath), "database");
  assert.deepEqual(
    provider.getChildren(jsonGroup).map((node) => node.kind === "file" ? node.file.relativePath : node.kind),
    ["bundle.json"],
  );
});

function themeIconId(iconPath: vscodeTypes.TreeItem["iconPath"]): string | undefined {
  return iconPath instanceof vscode.ThemeIcon
    ? iconPath.id
    : undefined;
}

function themeIconColorId(iconPath: vscodeTypes.TreeItem["iconPath"]): string | undefined {
  return iconPath instanceof vscode.ThemeIcon
    ? iconPath.color?.id
    : undefined;
}

function installVscodeMock(): typeof vscodeTypes {
  const originalLoad = (Module as unknown as {
    _load: (request: string, parent: NodeModule | null, isMain: boolean) => unknown;
  })._load;

  class ThemeColor {
    constructor(readonly id: string) {}
  }

  class ThemeIcon {
    constructor(
      readonly id: string,
      readonly color?: ThemeColor,
    ) {}
  }

  class TreeItem {
    label: string;
    description?: string;
    tooltip?: string;
    contextValue?: string;
    iconPath?: ThemeIcon;
    command?: { command: string; title: string; arguments?: unknown[] };
    resourceUri?: unknown;

    constructor(label: string, readonly collapsibleState = TreeItemCollapsibleState.None) {
      this.label = label;
    }
  }

  const TreeItemCollapsibleState = {
    None: 0,
    Collapsed: 1,
    Expanded: 2,
  } as const;

  class EventEmitter<T> {
    readonly event = (() => undefined) as unknown;
    fire(_value: T): void {}
    dispose(): void {}
  }

  const mock = {
    ThemeColor,
    ThemeIcon,
    TreeItem,
    TreeItemCollapsibleState,
    EventEmitter,
    Uri: {
      parse(value: string): { fsPath: string } {
        return { fsPath: value.replace(/^file:\/\/\/?/u, "/") };
      },
      file(value: string): { fsPath: string } {
        return { fsPath: value };
      },
    },
  } as unknown as typeof vscodeTypes;

  (Module as unknown as {
    _load: (request: string, parent: NodeModule | null, isMain: boolean) => unknown;
  })._load = function load(request, parent, isMain) {
    if (request === "vscode") {
      return mock;
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  return mock;
}

test("grouped by intent, the tree lists changes by what they do across files", () => {
  const docsFile: ReviewFile = {
    folderName: "repo",
    folderUri: "file:///repo",
    relativePath: "docs/guide.md",
    status: "ready",
    diff: {
      language: "markdown",
      change_groups: [{ kind: "MEANINGFUL_CHANGE", raw_change_indices: [0], old_labels: ["intro"], new_labels: ["intro"] }],
      changes: [{ change_type: "MODIFICATION", description: "Reword intro" }],
    },
  };
  const provider = new SemanticReviewTreeProvider();
  provider.setGroupBy("intent");
  provider.setFiles([reviewFile, docsFile]);

  const groups = provider.getChildren();
  assert.deepEqual(
    groups.map((node) => node.kind === "intentGroup" ? node.group.category : node.kind),
    ["guardrail", "behavior", "refactor", "moved", "content", "evidence"],
  );

  // Review-first groups open expanded; formatting, noise and raw evidence stay collapsed.
  const [guardrails, behavior, , , content, evidence] = groups;
  assert.equal(provider.getTreeItem(guardrails).collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
  assert.equal(provider.getTreeItem(evidence).collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
  assert.equal(themeIconColorId(provider.getTreeItem(behavior).iconPath), "intentumdiff.semanticChanges.meaningful");

  // A row under an intent group names its file and still opens the diff at its line.
  const [behaviorRow] = provider.getChildren(behavior);
  assert.ok(behaviorRow?.kind === "entry");
  const behaviorItem = provider.getTreeItem(behaviorRow);
  assert.match(String(behaviorItem.description), /^app\.py/u);
  assert.equal(behaviorItem.command?.command, "intentumdiff.openSemanticDiff");
  assert.equal((behaviorItem.command?.arguments?.[0] as { relativePath?: string }).relativePath, "src/app.py");

  // A meaningful change in prose is a content edit, never "Behavior".
  const contentRows = provider.getChildren(content);
  assert.deepEqual(contentRows.map((node) => node.kind === "entry" ? node.file.relativePath : ""), ["docs/guide.md"]);

  // Switching back restores the per-file tree.
  provider.setGroupBy("file");
  assert.ok(provider.getChildren().every((node) => node.kind !== "intentGroup"));
});

test("engine failure row says the cause and one fix, and opens the output log", () => {
  const provider = new SemanticReviewTreeProvider();
  const engineFile: ReviewFile = {
    folderName: "repo",
    folderUri: "file:///repo",
    relativePath: ".intentumdiff-liveserver",
    status: "error",
    error: "spawn intentumdiff ENOENT",
  };
  const item = provider.getTreeItem({ kind: "file", file: engineFile });
  assert.equal(item.label, "Engine couldn't start");
  assert.equal(item.description, "The IntentumDiff engine wasn't found");
  assert.match(String(item.tooltip), /Fix: Install IntentumDiff/u);
  assert.match(String(item.tooltip), /spawn intentumdiff ENOENT/u);
  assert.equal(item.command?.command, "intentumdiff.showOutput");
  assert.equal(item.resourceUri, undefined);
});

test("the review's own row says what happened, never '.intentumdiff-review' (#small-ux)", () => {
  const provider = new SemanticReviewTreeProvider();
  const status = (extra: Partial<ReviewFile>) => provider.getTreeItem({ kind: "file", file: {
    folderName: "repo", folderUri: "file:///repo", relativePath: ".intentumdiff-review", ...extra } as ReviewFile });
  const failed = status({ status: "error", error: "fatal: not a git repository (or any of the parent directories): .git" });
  assert.equal(failed.label, "Review couldn't run");
  assert.equal(failed.description, "This folder isn't a git repository");
  assert.match(String(failed.tooltip), /Fix: Open a folder inside a git repository/u);
  assert.equal(failed.command?.command, "intentumdiff.showOutput");
  assert.equal(status({ status: "pending", pendingMessage: "Starting semantic review..." }).label, "Reviewing…");
  assert.equal(status({ status: "ready" }).label, "Review finished");
});

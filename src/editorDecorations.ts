// The live semantic overlay in text editors: decoration types, the per-file decoration cache,
// and the display toggles that filter it (overlay on/off, comment changes, visible change
// types, exact-range vs whole-line highlights). Extracted from PysdController, which keeps the
// diagnostics and decides when to show what; this class only paints.
import * as vscode from "vscode";
import { toDecorationOption, wordRangeForInlineDeletion } from "./extensionEditorUtils";
import { readRenamedSetting } from "./settingsMigration";
import type { DecorationLike } from "./types";

export type LineHighlightStyle = "range" | "line";

export function normalizeLineHighlight(value: unknown): LineHighlightStyle {
  return value === "line" ? "line" : "range";
}

function lineStrip(color: string): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    borderStyle: "solid",
    borderWidth: "0 0 0 3px",
    borderColor: new vscode.ThemeColor(`intentumdiff.semanticChanges.${color}`),
    overviewRulerColor: new vscode.ThemeColor(`intentumdiff.semanticChanges.${color}`),
    overviewRulerLane: vscode.OverviewRulerLane.Right,
  });
}

export class EditorDecorations implements vscode.Disposable {
  /** Whether the overlay is shown at all (Show/Hide Semantic Diff Overlay). */
  overlaysVisible = true;
  hideComments = false;
  /** "range" marks the exact changed range; "line" draws a strip at the start of each changed line. */
  lineHighlight: LineHighlightStyle = "range";

  private readonly cache = new Map<string, DecorationLike[]>();
  private readonly lineHintCache = new Map<string, vscode.DecorationOptions[]>();

  // Category accents (overview-ruler ticks, borders, inline markers) use the
  // contributed intentumdiff.semanticChanges.* tokens so the live overlay shares
  // one palette with every other surface. Line backgrounds keep the
  // theme-native translucent diffEditor.* tokens (the contributed tokens are
  // vivid foregrounds, unsuitable as a full-strength background).
  private readonly types = {
    addition: vscode.window.createTextEditorDecorationType({
      backgroundColor: new vscode.ThemeColor("diffEditor.insertedTextBackground"),
      overviewRulerColor: new vscode.ThemeColor("intentumdiff.semanticChanges.addition"),
      overviewRulerLane: vscode.OverviewRulerLane.Right,
    }),
    deletion: vscode.window.createTextEditorDecorationType({
      backgroundColor: new vscode.ThemeColor("diffEditor.removedTextBackground"),
      overviewRulerColor: new vscode.ThemeColor("intentumdiff.semanticChanges.deletion"),
      overviewRulerLane: vscode.OverviewRulerLane.Right,
    }),
    modification: vscode.window.createTextEditorDecorationType({
      backgroundColor: new vscode.ThemeColor("diffEditor.changedTextBackground"),
      overviewRulerColor: new vscode.ThemeColor("intentumdiff.semanticChanges.modification"),
      overviewRulerLane: vscode.OverviewRulerLane.Right,
    }),
    move: vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      border: "1px dashed",
      borderColor: new vscode.ThemeColor("intentumdiff.semanticChanges.movedCode"),
      overviewRulerColor: new vscode.ThemeColor("intentumdiff.semanticChanges.movedCode"),
      overviewRulerLane: vscode.OverviewRulerLane.Right,
    }),
    refactoring: vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      border: "1px solid",
      borderColor: new vscode.ThemeColor("intentumdiff.semanticChanges.refactoring"),
      overviewRulerColor: new vscode.ThemeColor("intentumdiff.semanticChanges.refactoring"),
      overviewRulerLane: vscode.OverviewRulerLane.Right,
    }),
    style: vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      opacity: "0.65",
      overviewRulerColor: new vscode.ThemeColor("intentumdiff.semanticChanges.muted"),
      overviewRulerLane: vscode.OverviewRulerLane.Right,
    }),
    inlineDeletionWord: vscode.window.createTextEditorDecorationType({
      backgroundColor: new vscode.ThemeColor("diffEditor.changedTextBackground"),
      border: "1px dotted",
      borderColor: new vscode.ThemeColor("intentumdiff.semanticChanges.deletion"),
      overviewRulerColor: new vscode.ThemeColor("intentumdiff.semanticChanges.deletion"),
      overviewRulerLane: vscode.OverviewRulerLane.Right,
    }),
    inlineDeletionGap: vscode.window.createTextEditorDecorationType({
      textDecoration: "none; border-left: 1px dotted; border-right: 1px dotted;",
      after: {
        color: new vscode.ThemeColor("intentumdiff.semanticChanges.deletion"),
        backgroundColor: new vscode.ThemeColor("diffEditor.removedTextBackground"),
        margin: "0 0 0 0.25em",
      },
      overviewRulerColor: new vscode.ThemeColor("intentumdiff.semanticChanges.deletion"),
      overviewRulerLane: vscode.OverviewRulerLane.Right,
    }),
    // Core issue 252: lines core reported as changed but could not explain (positions only).
    unexplained: vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      border: "1px dashed",
      borderColor: new vscode.ThemeColor("intentumdiff.semanticChanges.incomplete"),
      overviewRulerColor: new vscode.ThemeColor("intentumdiff.semanticChanges.incomplete"),
      overviewRulerLane: vscode.OverviewRulerLane.Full,
    }),
  };

  // The whole-line alternative to the range styles above: a 3 px strip in the category colour
  // at the start of each changed line, plus the same overview-ruler tick.
  private readonly lineStripTypes: Partial<Record<DecorationLike["kind"], vscode.TextEditorDecorationType>> = {
    addition: lineStrip("addition"),
    deletion: lineStrip("deletion"),
    modification: lineStrip("modification"),
    move: lineStrip("movedCode"),
    refactoring: lineStrip("refactoring"),
  };

  private readonly lineHintType = vscode.window.createTextEditorDecorationType({
    before: {
      color: new vscode.ThemeColor("editorLineNumber.foreground"),
      margin: "0 1.5em 0 0",
    },
  });

  /** Re-read the display settings that decide what is painted. */
  readSettings(): void {
    const config = vscode.workspace.getConfiguration("intentumdiff");
    this.hideComments = readRenamedSetting(config, "visualization.hideComments", false);
    this.lineHighlight = normalizeLineHighlight(config.get("visualization.lineHighlight"));
    void vscode.commands.executeCommand("setContext", "intentumdiff.lineHighlight", this.lineHighlight);
  }

  /** Paint an editor from the cache, after filtering by the current display settings. */
  applyCached(editor: vscode.TextEditor): void {
    this.apply(editor, this.filter(this.cache.get(editor.document.uri.toString()) ?? []));
    this.applyLineHints(editor);
  }

  setForUri(uri: vscode.Uri, decorations: DecorationLike[]): void {
    this.cache.set(uri.toString(), decorations);
    for (const editor of this.editorsFor(uri)) {
      this.apply(editor, this.filter(decorations));
    }
  }

  setLineHintsForUri(uri: vscode.Uri, decorations: vscode.DecorationOptions[]): void {
    this.lineHintCache.set(uri.toString(), decorations);
    for (const editor of this.editorsFor(uri)) {
      this.applyLineHints(editor);
    }
  }

  clearUri(uri: vscode.Uri): void {
    this.cache.delete(uri.toString());
    this.lineHintCache.delete(uri.toString());
    for (const editor of this.editorsFor(uri)) {
      this.unpaint(editor);
    }
  }

  /** Forget the line hints of the last review without repainting (a new review replaces them). */
  forgetLineHints(): void {
    this.lineHintCache.clear();
  }

  clearAll(): void {
    this.cache.clear();
    this.lineHintCache.clear();
    for (const editor of vscode.window.visibleTextEditors) {
      this.unpaint(editor);
    }
  }

  dispose(): void {
    for (const decorationType of [...Object.values(this.types), ...Object.values(this.lineStripTypes)]) {
      decorationType?.dispose();
    }
    this.lineHintType.dispose();
  }

  filter(decorations: DecorationLike[]): DecorationLike[] {
    if (!this.overlaysVisible) {
      return [];
    }
    const config = vscode.workspace.getConfiguration("intentumdiff");
    const showAdditions = config.get("visualization.showAdditions", true);
    const showDeletions = config.get("visualization.showDeletions", true);
    const showModifications = config.get("visualization.showModifications", true);
    const inlineDeletionMarkers = config.get("visualization.inlineDeletionMarkers", true);
    const movedCode = config.get("visualization.movedCode", true);
    return decorations.filter((decoration) => {
      if (this.hideComments && decoration.isComment === true) {
        return false;
      }
      if (!showAdditions && decoration.kind === "addition") {
        return false;
      }
      if (!showDeletions && (
        decoration.kind === "deletion"
        || decoration.kind === "inlineDeletionWord"
        || decoration.kind === "inlineDeletionGap"
      )) {
        return false;
      }
      if (!showModifications && decoration.kind === "modification") {
        return false;
      }
      if (!inlineDeletionMarkers && (
        decoration.kind === "inlineDeletionWord"
        || decoration.kind === "inlineDeletionGap"
      )) {
        return false;
      }
      if (!movedCode && (
        decoration.kind === "move"
        || decoration.kind === "refactoring"
      )) {
        return false;
      }
      return true;
    });
  }

  private apply(editor: vscode.TextEditor, decorations: DecorationLike[]): void {
    const byKind = new Map<DecorationLike["kind"], vscode.DecorationOptions[]>();
    for (const decoration of decorations) {
      const options = toDecorationOption(decoration, editor.document);
      if (decoration.kind === "inlineDeletionWord") {
        options.range = wordRangeForInlineDeletion(editor, options.range);
      }
      const current = byKind.get(decoration.kind) ?? [];
      current.push(options);
      byKind.set(decoration.kind, current);
    }
    const strips = this.lineHighlight === "line";
    for (const [kind, decorationType] of Object.entries(this.types)) {
      const stripped = strips && this.lineStripTypes[kind as DecorationLike["kind"]] !== undefined;
      editor.setDecorations(decorationType, stripped ? [] : byKind.get(kind as DecorationLike["kind"]) ?? []);
    }
    for (const [kind, decorationType] of Object.entries(this.lineStripTypes)) {
      if (decorationType) {
        editor.setDecorations(decorationType, strips ? byKind.get(kind as DecorationLike["kind"]) ?? [] : []);
      }
    }
  }

  private applyLineHints(editor: vscode.TextEditor): void {
    editor.setDecorations(this.lineHintType, this.lineHintCache.get(editor.document.uri.toString()) ?? []);
  }

  private unpaint(editor: vscode.TextEditor): void {
    this.apply(editor, []);
    editor.setDecorations(this.lineHintType, []);
  }

  private editorsFor(uri: vscode.Uri): vscode.TextEditor[] {
    return vscode.window.visibleTextEditors.filter((editor) => editor.document.uri.toString() === uri.toString());
  }
}

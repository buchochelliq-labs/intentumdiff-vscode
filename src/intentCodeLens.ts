import { contentLabel, type ContentClass } from "./contentClass";
import type { ChangeGroup, SemanticChange, SemanticDiff } from "./types";

/**
 * Intent CodeLens logic for the native diff editor (pure — no vscode import so
 * it stays unit-testable under `node --test`; the provider lives in
 * intentCodeLensProvider.ts).
 *
 * The engine emits a per-group intent category (ChangeGroupKind) which we
 * surface as a CodeLens above each changed hunk: `‹icon› CATEGORY · why`.
 * Risk (behavior vs internal) is derived from the category — the engine does
 * not emit a discrete risk field (see spec §8).
 *
 * Line numbers follow the same convention as `toRange` in extension.ts: engine
 * NodePosition line numbers are already 0-based and map directly onto VS Code
 * ranges.
 */

export type IntentSide = "base" | "modified";
/** "content" = a non-code (docs/config/data/text) change — not runtime behavior. */
export type IntentRisk = "behavior" | "internal" | "content";

export interface IntentCategory {
  /** ChangeGroupKind, e.g. "MEANINGFUL_CHANGE". */
  kind: string;
  /** Human label, e.g. "Meaningful". */
  label: string;
  /** Codicon id (no `$(...)` wrapper), e.g. "lightbulb". */
  icon: string;
  risk?: IntentRisk;
}

export interface IntentLens {
  /** 0-based line the lens anchors to (matches toRange convention). */
  line: number;
  side: IntentSide;
  category: IntentCategory;
  why: string;
  groupIndex: number;
}

interface CategoryMeta {
  label: string;
  icon: string;
  risk?: IntentRisk;
  /** Whether the category earns a CodeLens (style/noise are suppressed). */
  show: boolean;
}

const CATEGORY_META: Record<string, CategoryMeta> = {
  MEANINGFUL_CHANGE: { label: "Meaningful", icon: "lightbulb", risk: "behavior", show: true },
  REFACTORING: { label: "Refactoring", icon: "symbol-variable", risk: "internal", show: true },
  MOVED_CODE: { label: "Moved", icon: "arrow-swap", risk: "internal", show: true },
  IGNORED_STYLE: { label: "Style", icon: "paintcan", show: false },
  NOISE_SUPPRESSED: { label: "Noise", icon: "mute", show: false },
  // Presentation-only bucket for an ungrouped change whose change_type the
  // engine did not state in a form we know: shown (never dropped), but with NO
  // risk — missing engine evidence stays unknown (issue 133).
  UNCLASSIFIED: { label: "Unclassified", icon: "question", show: true },
};

export function categoryForKind(kind: string): IntentCategory | undefined {
  const meta = CATEGORY_META[kind];
  if (!meta || !meta.show) {
    return undefined;
  }
  return { kind, label: meta.label, icon: meta.icon, risk: meta.risk };
}

/** Derived risk label for a category kind (behavior vs internal). */
export function riskForKind(kind: string): IntentRisk | undefined {
  return CATEGORY_META[kind]?.risk;
}

/**
 * Content-aware risk: on non-code files a change is never runtime "behavior" — any
 * change the engine deemed notable becomes a "content" edit; style/noise stay unrisked.
 */
export function riskForContent(kind: string, contentClass: ContentClass): IntentRisk | undefined {
  if (contentClass === "code") {
    return riskForKind(kind);
  }
  return riskForKind(kind) ? "content" : undefined;
}

/** Relabel a category for non-code content (Meaningful → Docs/Config/Data/Content). */
export function categoryForContent(category: IntentCategory, contentClass: ContentClass): IntentCategory {
  if (contentClass === "code" || category.risk === undefined) {
    return category;
  }
  return { ...category, label: contentLabel(contentClass), risk: "content" };
}

/**
 * Category descriptor for ANY known kind — including style/noise which are
 * suppressed from CodeLens but still useful on hover / in evidence.
 */
export function describeKind(kind: string): IntentCategory | undefined {
  const meta = CATEGORY_META[kind];
  return meta ? { kind, label: meta.label, icon: meta.icon, risk: meta.risk } : undefined;
}

export interface IntentAtLine {
  category: IntentCategory;
  why: string;
  groupIndex: number;
}

/**
 * The intent covering a given 0-based line on one side of the diff (matches any
 * line within a group's change positions, not just the representative line).
 * Pure so it backs both the hover and the code-action providers.
 */
export function intentForLine(diff: SemanticDiff, side: IntentSide, line: number): IntentAtLine | undefined {
  const changes = diff.changes ?? [];
  const groups = diff.change_groups ?? [];
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    const group = groups[groupIndex];
    const category = describeKind(group.kind);
    if (!category) {
      continue;
    }
    for (const change of groupChanges(group, changes)) {
      const position = (side === "base" ? change.old_node : change.new_node)?.position;
      if (!position) {
        continue;
      }
      const start = Math.max(position.start_line, 0);
      const end = Math.max(position.end_line, start);
      if (line >= start && line <= end) {
        return { category, why: groupWhy(group, changes), groupIndex };
      }
    }
  }
  // Per-change fallback for any change NOT owned by a group — either when the engine
  // emits no groups, or when a real change (e.g. a new function) is left ungrouped after
  // the engine drops mis-indexed groups. Classify it directly so it isn't lost.
  const covered = coveredChangeIndices(groups, changes.length);
  for (let index = 0; index < changes.length; index += 1) {
    if (covered.has(index)) {
      continue;
    }
    const change = changes[index];
    const category = describeKind(kindForChange(change));
    const position = (side === "base" ? change.old_node : change.new_node)?.position;
    if (!category || !position) {
      continue;
    }
    const start = Math.max(position.start_line, 0);
    const end = Math.max(position.end_line, start);
    if (line >= start && line <= end) {
      return { category, why: changeWhy(change), groupIndex: -(index + 1) };
    }
  }
  return undefined;
}

/** Set of change indices owned by any group (in range), so the per-change fallback skips them. */
export function coveredChangeIndices(groups: ChangeGroup[], changeCount: number): Set<number> {
  const covered = new Set<number>();
  for (const group of groups) {
    for (const index of group.raw_change_indices ?? []) {
      if (index >= 0 && index < changeCount) {
        covered.add(index);
      }
    }
  }
  return covered;
}

function groupChanges(group: ChangeGroup, changes: SemanticChange[]): SemanticChange[] {
  const indices = group.raw_change_indices ?? [];
  const result: SemanticChange[] = [];
  for (const index of indices) {
    const change = changes[index];
    if (change) {
      result.push(change);
    }
  }
  return result;
}

/** Representative anchor line for a group on the requested side (lowest line). */
function representativeLine(
  group: ChangeGroup,
  changes: SemanticChange[],
  side: IntentSide,
): number | undefined {
  let best: number | undefined;
  for (const change of groupChanges(group, changes)) {
    const position = (side === "base" ? change.old_node : change.new_node)?.position;
    if (!position) {
      continue;
    }
    const line = Math.max(position.start_line, 0);
    if (best === undefined || line < best) {
      best = line;
    }
  }
  return best;
}

function humanize(value: string): string {
  return value
    .replace(/[_-]+/gu, " ")
    .toLowerCase()
    .replace(/^\w/u, (c) => c.toUpperCase());
}

/** One-line "why" for a group: refactoring kind → first description → labels → kind. */
export function groupWhy(group: ChangeGroup, changes: SemanticChange[]): string {
  if (group.refactoring_kind) {
    return humanize(group.refactoring_kind);
  }
  for (const change of groupChanges(group, changes)) {
    const description = change.description?.trim();
    if (description) {
      return description;
    }
  }
  const oldLabel = group.old_labels?.find((label) => label.trim());
  const newLabel = group.new_labels?.find((label) => label.trim());
  if (oldLabel && newLabel && oldLabel !== newLabel) {
    return `${oldLabel} → ${newLabel}`;
  }
  return newLabel ?? oldLabel ?? humanize(group.kind);
}

/** Map a raw change to a ChangeGroupKind when the engine emits no groups. */
/**
 * Display bucket for a change NO change_group owns. This is a fixed 1:1
 * rendering of the engine's own `change_type` / `refactoring_kind` enums
 * (presentation), not a semantic judgement: the host never inspects source or
 * trees to decide. A change_type outside the engine enum (or missing) is
 * UNCLASSIFIED — shown, with no derived risk — rather than assumed meaningful.
 * See docs/ARCHITECTURE.md "Responsibility map".
 */
export function kindForChange(change: SemanticChange): string {
  if (change.refactoring_kind || change.change_type === "REFACTORING") {
    return "REFACTORING";
  }
  if (change.change_type === "MOVE" || change.change_type === "REORDER") {
    return "MOVED_CODE";
  }
  if (change.change_type === "STYLE_ONLY") {
    return "IGNORED_STYLE";
  }
  if (change.change_type === "ADDITION" || change.change_type === "DELETION" || change.change_type === "MODIFICATION") {
    return "MEANINGFUL_CHANGE";
  }
  return "UNCLASSIFIED";
}

function changeWhy(change: SemanticChange): string {
  const description = change.description?.trim();
  if (description) {
    return description;
  }
  if (change.refactoring_kind) {
    return humanize(change.refactoring_kind);
  }
  const label = change.new_node?.label?.trim() || change.old_node?.label?.trim();
  return label ?? humanize(change.change_type);
}

/**
 * Build the intent lenses for one side of a diff. Pure and vscode-free so it
 * can be unit-tested with `node --test`. Falls back to the raw `changes[]` when
 * the engine emits no `change_groups` (common for simple files), so intent still
 * surfaces on every semantic change.
 */
export function buildIntentLenses(diff: SemanticDiff, side: IntentSide): IntentLens[] {
  const changes = diff.changes ?? [];
  const groups = diff.change_groups ?? [];
  const lenses: IntentLens[] = [];
  groups.forEach((group, groupIndex) => {
    const category = categoryForKind(group.kind);
    if (!category) {
      return;
    }
    const line = representativeLine(group, changes, side);
    if (line === undefined) {
      return;
    }
    lenses.push({
      line,
      side,
      category,
      why: groupWhy(group, changes),
      groupIndex,
    });
  });
  // Emit a lens for every meaningful change NOT owned by a group (engine emitted none,
  // or left it ungrouped after dropping mis-indexed groups — e.g. a new function).
  const covered = coveredChangeIndices(groups, changes.length);
  changes.forEach((change, index) => {
    if (covered.has(index)) {
      return;
    }
    const category = categoryForKind(kindForChange(change));
    if (!category) {
      return;
    }
    const position = (side === "base" ? change.old_node : change.new_node)?.position;
    if (!position) {
      return;
    }
    lenses.push({
      line: Math.max(position.start_line, 0),
      side,
      category,
      why: changeWhy(change),
      groupIndex: -(index + 1),
    });
  });
  lenses.sort((a, b) => a.line - b.line || a.groupIndex - b.groupIndex);
  return lenses;
}

/** Longest "what" shown in a CodeLens title; the tooltip carries the full text. */
export const LENS_WHAT_MAX = 60;

/**
 * The category name shown in the editor, matching the Semantic Changes tree: a code
 * change with behavior risk reads "Behavior", a refactoring reads "Refactor". Non-code
 * content keeps its content label (Docs/Config/…). The engine-facing `label` is unchanged.
 */
export function intentDisplayLabel(category: IntentCategory): string {
  if (category.risk === "behavior") {
    return "Behavior";
  }
  if (category.kind === "REFACTORING") {
    return "Refactor";
  }
  return category.label;
}

/** The display name for a change in a file of this content class: never "Behavior" for non-code. */
export function intentDisplayLabelForContent(category: IntentCategory, contentClass: ContentClass): string {
  return intentDisplayLabel(categoryForContent(category, contentClass));
}

/** Cut `text` to `max` characters at a word boundary where possible, ending in "…". */
export function shortenWhat(text: string, max: number = LENS_WHAT_MAX): string {
  const clean = text.replace(/\s+/gu, " ").trim();
  if (clean.length <= max) {
    return clean;
  }
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Rendered CodeLens title, e.g. `$(lightbulb) Behavior · Guard null input`. */
export function lensTitle(lens: IntentLens, what: string = lens.why): string {
  return `$(${lens.category.icon}) ${intentDisplayLabel(lens.category)} · ${shortenWhat(what)}`;
}

/**
 * What a refactoring left behind that the diff no longer shows on this side: the old
 * name next to a renamed symbol ("was total"), or the new name on the base side
 * ("now subtotal"). Read from the engine's group labels or the change's node labels;
 * undefined for every other kind, so inlay hints only appear where they add something.
 */
export function refactorResidue(diff: SemanticDiff, groupIndex: number, side: IntentSide): string | undefined {
  let oldLabel: string | undefined;
  let newLabel: string | undefined;
  if (groupIndex >= 0) {
    const group = (diff.change_groups ?? [])[groupIndex];
    if (!group || group.kind !== "REFACTORING") {
      return undefined;
    }
    oldLabel = group.old_labels?.find((label) => label.trim())?.trim();
    newLabel = group.new_labels?.find((label) => label.trim())?.trim();
  } else {
    const change = (diff.changes ?? [])[-groupIndex - 1];
    if (!change || kindForChange(change) !== "REFACTORING") {
      return undefined;
    }
    oldLabel = change.old_node?.label?.trim() || undefined;
    newLabel = change.new_node?.label?.trim() || undefined;
  }
  if (!oldLabel || !newLabel || oldLabel === newLabel) {
    return undefined;
  }
  return side === "modified" ? `was ${oldLabel}` : `now ${newLabel}`;
}

/** The bits of an opened diff the provider needs, resolved per document URI. */
export interface IntentLensContext {
  diff?: SemanticDiff;
  mode: string;
  side: IntentSide;
  folderUri: string;
  relativePath: string;
  /** The running engine serves the `rename_check` operation. */
  canCheckRename?: boolean;
}

export interface PeekIntentArgs {
  folderUri: string;
  relativePath: string;
  side: IntentSide;
  line: number;
  groupIndex: number;
}

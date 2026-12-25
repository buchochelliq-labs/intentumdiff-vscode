import type {
  DecorationLike,
  DiagnosticLike,
  DiffSummary,
  NodePosition,
  SemanticChange,
  SemanticDiff,
} from "./types";
import {
  equivalenceProof,
  incompleteMessage,
  reviewCompleteness,
  unexplainedDecorations,
} from "./reviewCompleteness";

export function summarizeDiff(diff: SemanticDiff): DiffSummary {
  const violations = diff.guardrail_violations ?? [];
  return {
    changeCount: diff.changes?.length ?? 0,
    guardrailCount: violations.length,
    immutableCount: violations.filter((item) => item.severity === "immutable").length,
    importantCount: violations.filter((item) => item.severity === "important").length,
    styleOnly: diff.is_style_only === true || reviewCompleteness(diff) === "equivalent",
    hasParseErrors: (diff.parse_errors?.length ?? 0) > 0,
    language: diff.language,
    ...completenessSummary(diff),
  };
}

/** Completeness keys only when core sent a verdict, so older DTOs summarise exactly as before. */
function completenessSummary(diff: SemanticDiff): Pick<DiffSummary, "completeness" | "incompleteMessage" | "equivalenceProof"> {
  const completeness = reviewCompleteness(diff);
  if (!completeness) {
    return {};
  }
  const message = incompleteMessage(diff);
  const proof = equivalenceProof(diff);
  return {
    completeness,
    ...(message !== undefined ? { incompleteMessage: message } : {}),
    ...(proof !== undefined ? { equivalenceProof: proof } : {}),
  };
}

export function diffToDiagnostics(diff: SemanticDiff): DiagnosticLike[] {
  const diagnostics: DiagnosticLike[] = [];
  for (const violation of diff.guardrail_violations ?? []) {
    diagnostics.push({
      severity: violation.severity === "immutable" ? "error" : "warning",
      message: violation.message,
      source: "IntentumDiff",
      position: violation.position,
      code: violation.rule_id,
    });
  }

  for (const parseError of diff.parse_errors ?? []) {
    const isFuel = parseError.includes("FUEL_EXCEEDED");
    diagnostics.push({
      severity: isFuel ? "error" : "warning",
      message: parseError,
      source: "IntentumDiff",
      position: { start_line: 0, start_col: 0, end_line: 0, end_col: 1 },
      code: isFuel ? "fuel_exceeded" : "parse_error",
    });
  }
  // Suppress this only when a parse_error already said the same thing. The engine sets
  // `is_fallback` AND pushes a `parse_errors` entry for the same event, so emitting both put
  // two warnings on line 1 of every fallback file — "tree-sitter reported parse errors;
  // token-level fallback used" immediately followed by "Parser fallback used; semantic
  // precision may be reduced". That is one sentence twice, with less detail the second time,
  // and the parse-error entry wins because it says WHY.
  //
  // Deliberately NOT suppressed by fuel_exceeded. Fuel says why the engine stopped; it says
  // nothing about what was produced instead, so dropping the fallback warning there would
  // lose "semantic precision may be reduced" entirely. The two are distinct facts, which is
  // exactly what `diffToDiagnostics distinguishes fuel failures and parser fallback` asserts.
  const fallbackAlreadyExplained = diagnostics.some((d) => d.code === "parse_error");
  if (diff.is_fallback === true && !fallbackAlreadyExplained) {
    diagnostics.push({
      severity: "warning",
      message: "Parser fallback used; semantic precision may be reduced.",
      source: "IntentumDiff",
      position: { start_line: 0, start_col: 0, end_line: 0, end_col: 1 },
      code: "parser_fallback",
    });
  }
  for (const hotspot of fuelHotspots(diff)) {
    diagnostics.push({
      severity: "warning",
      message: fuelHotspotMessage(hotspot),
      source: "IntentumDiff",
      position: { start_line: 0, start_col: 0, end_line: 0, end_col: 1 },
      code: "fuel_hotspot",
    });
  }

  for (const group of diff.change_groups ?? []) {
    if (group.kind === "REFACTORING") {
      const label = group.refactoring_kind ?? group.kind;
      diagnostics.push({
        severity: "information",
        message: `Refactoring detected: ${label}`,
        source: "IntentumDiff",
        code: "refactoring",
      });
    }
  }
  return diagnostics;
}

export function diffToDecorations(diff: SemanticDiff): DecorationLike[] {
  return diffToModifiedDecorations(diff);
}

export type SemanticChangeTargetSide = "base" | "modified";

export interface SemanticChangeTarget {
  position: NodePosition;
  side: SemanticChangeTargetSide;
}

export function reviewTargetForChange(change: SemanticChange): SemanticChangeTarget | undefined {
  const newPosition = change.new_node?.position ?? undefined;
  if (newPosition) {
    return { position: newPosition, side: "modified" };
  }
  const oldPosition = change.old_node?.position ?? undefined;
  if (oldPosition) {
    return { position: oldPosition, side: "base" };
  }
  return undefined;
}

export function diffToModifiedDecorations(diff: SemanticDiff): DecorationLike[] {
  const decorations: DecorationLike[] = [];
  const engineNoise = engineNoiseChangeIndices(diff);
  for (const [index, change] of (diff.changes ?? []).entries()) {
    if (engineNoise.has(index)) {
      continue;
    }
    if (change.change_type === "DELETION") {
      continue;
    }
    const position = change.new_node?.position ?? undefined;
    if (!position) {
      continue;
    }
    const decorationPosition = compactStructuralWrapperPosition(diff, change, position);
    decorations.push({
      kind: decorationKind(change),
      message: change.description || change.refactoring_kind || change.change_type,
      position: decorationPosition,
      isComment: isCommentChange(change),
    });
    if (hasInlineGenericDeletionEvidence(diff, change)) {
      const deletionPoint = inlineDeletionPoint(change);
      if (deletionPoint) {
        decorations.push(...inlineDeletionDecorations(change, deletionPoint));
      }
    }
  }
  decorations.push(...unexplainedDecorations(diff, "new"));
  return decorations;
}

function hasInlineGenericDeletionEvidence(diff: SemanticDiff, change: SemanticChange): boolean {
  return (
    diff.language === "generic"
    && change.change_type === "MODIFICATION"
    && change.new_node?.position !== undefined
    && change.old_node?.node_type === "text_span"
    && change.old_node.position?.start_line === change.old_node.position?.end_line
    && change.text_diff?.includes("[-") === true
  );
}

function inlineDeletionPoint(change: SemanticChange): NodePosition | undefined {
  const position = change.new_node?.position;
  if (!position) {
    return undefined;
  }
  return {
    ...position,
    end_line: position.start_line,
    end_col: position.start_col,
  };
}

function inlineDeletionDecorations(
  change: SemanticChange,
  position: NodePosition,
): DecorationLike[] {
  const message = change.description || change.text_diff || change.change_type;
  const decorations: DecorationLike[] = [];
  const insideWordDeletion = isInsideWordDeletion(change);
  if (insideWordDeletion) {
    decorations.push({
      kind: "inlineDeletionWord",
      message,
      position,
      isComment: isCommentChange(change),
    });
  }
  decorations.push({
    kind: "inlineDeletionGap",
    message,
    position,
    deletedText: insideWordDeletion ? undefined : deletedTextLabel(change),
    isComment: isCommentChange(change),
  });
  return decorations;
}

function deletedTextLabel(change: SemanticChange): string | undefined {
  const deletedText = (change.old_node?.label ?? "").trim();
  return deletedText ? deletedText : undefined;
}

function isInsideWordDeletion(change: SemanticChange): boolean {
  const deletedText = change.old_node?.label ?? "";
  if (!deletedText || /^\s|\s$/u.test(deletedText)) {
    return false;
  }

  for (const marker of deletionMarkers(change.text_diff ?? "")) {
    if (marker.deletedText !== deletedText) {
      continue;
    }
    const before = marker.markerStart > 0 ? marker.textDiff[marker.markerStart - 1] : "";
    const after = marker.markerEnd < marker.textDiff.length
      ? marker.textDiff[marker.markerEnd]
      : "";
    return isWordCharacter(before) && isWordCharacter(after);
  }

  return false;
}

function deletionMarkers(textDiff: string): Array<{
  deletedText: string;
  markerStart: number;
  markerEnd: number;
  textDiff: string;
}> {
  const markers: Array<{
    deletedText: string;
    markerStart: number;
    markerEnd: number;
    textDiff: string;
  }> = [];
  let searchFrom = 0;
  while (searchFrom < textDiff.length) {
    const markerStart = textDiff.indexOf("[-", searchFrom);
    if (markerStart === -1) {
      break;
    }
    const deletedStart = markerStart + 2;
    const markerEnd = textDiff.indexOf("]", deletedStart);
    if (markerEnd === -1) {
      break;
    }
    markers.push({
      deletedText: textDiff.slice(deletedStart, markerEnd),
      markerStart,
      markerEnd: markerEnd + 1,
      textDiff,
    });
    searchFrom = markerEnd + 1;
  }
  return markers;
}

function isWordCharacter(value: string): boolean {
  return /^[A-Za-z0-9_]$/u.test(value);
}

export function diffToBaseDecorations(diff: SemanticDiff): DecorationLike[] {
  const decorations: DecorationLike[] = [];
  const engineNoise = engineNoiseChangeIndices(diff);
  for (const [index, change] of (diff.changes ?? []).entries()) {
    if (engineNoise.has(index)) {
      continue;
    }
    if (change.change_type !== "DELETION") {
      continue;
    }
    const position = change.old_node?.position ?? undefined;
    if (!position) {
      continue;
    }
    const decorationPosition = compactStructuralWrapperPosition(diff, change, position);
    decorations.push({
      kind: "deletion",
      message: change.description || change.change_type,
      position: decorationPosition,
      isComment: isCommentChange(change),
    });
  }
  decorations.push(...unexplainedDecorations(diff, "old"));
  return decorations;
}

export function statusText(diff: SemanticDiff): string {
  const summary = summarizeDiff(diff);
  if (summary.guardrailCount > 0) {
    return `IntentumDiff: ${summary.guardrailCount} guardrail${summary.guardrailCount === 1 ? "" : "s"}`;
  }
  if ((diff.parse_errors ?? []).some((error) => error.includes("FUEL_EXCEEDED"))) {
    return "IntentumDiff: fuel exceeded";
  }
  if ((diff.parse_errors?.length ?? 0) > 0) {
    return `IntentumDiff: ${diff.parse_errors?.length} parser warning${diff.parse_errors?.length === 1 ? "" : "s"}`;
  }
  if (diff.is_fallback === true) {
    return "IntentumDiff: parser fallback";
  }
  const hotspotCount = fuelHotspots(diff).length;
  if (hotspotCount > 0) {
    return `IntentumDiff: ${hotspotCount} fuel warning${hotspotCount === 1 ? "" : "s"}`;
  }
  if (summary.incompleteMessage !== undefined) {
    // Never "clean": core could not explain a source delta (core issue 252).
    return "IntentumDiff: incomplete review";
  }
  if (summary.completeness === "equivalent") {
    return "IntentumDiff: equivalent (style-only)";
  }
  if (summary.styleOnly) {
    // An untouched file is also "style-only" to the engine, but carries no style evidence.
    if (diff.change_groups?.length === 0 && summary.changeCount === 0) {
      return "IntentumDiff: no semantic changes";
    }
    return "IntentumDiff: style-only";
  }
  if (summary.changeCount === 0) {
    return "IntentumDiff: clean";
  }
  return `IntentumDiff: ${summary.changeCount} change${summary.changeCount === 1 ? "" : "s"}`;
}

function fuelHotspots(diff: SemanticDiff): Record<string, unknown>[] {
  const telemetry = diff.metadata?.engine_telemetry;
  if (!telemetry || typeof telemetry !== "object" || Array.isArray(telemetry)) {
    return [];
  }
  const hotspots = (telemetry as { fuel_hotspots?: unknown }).fuel_hotspots;
  return Array.isArray(hotspots)
    ? hotspots.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
    : [];
}

function fuelHotspotMessage(hotspot: Record<string, unknown>): string {
  const language = typeof hotspot.language === "string" && hotspot.language ? hotspot.language : "unknown language";
  const method = typeof hotspot.function === "string" && hotspot.function ? hotspot.function : "plugin call";
  const consumed = typeof hotspot.fuel_consumed === "number" ? hotspot.fuel_consumed.toLocaleString("en-US") : "unknown";
  const filename = typeof hotspot.filename === "string" && hotspot.filename ? ` in ${hotspot.filename}` : "";
  return `Excessive ${language} ${method} fuel${filename}: ${consumed}`;
}

function decorationKind(change: SemanticChange): DecorationLike["kind"] {
  if (change.change_type === "ADDITION") {
    return "addition";
  }
  if (change.change_type === "MOVE" || change.change_type === "REORDER") {
    return "move";
  }
  if (change.change_type === "REFACTORING" || change.refactoring_kind) {
    return "refactoring";
  }
  if (change.change_type === "STYLE_ONLY") {
    return "style";
  }
  return "modification";
}

function isCommentChange(change: SemanticChange): boolean {
  return isCommentNode(change.old_node) || isCommentNode(change.new_node);
}

function isCommentNode(node: SemanticChange["old_node"]): boolean {
  const nodeType = node?.node_type?.toLowerCase() ?? "";
  return nodeType === "comment" || nodeType.endsWith("_comment") || nodeType.includes("comment");
}

/**
 * Indices of changes the ENGINE classified as noise: owned by a
 * `NOISE_SUPPRESSED` change group and by no other group. The extension may hide
 * these from editor decorations (the tree still lists them as suppressed
 * evidence). It never decides noise itself by comparing node trees (issue 131).
 * Out-of-range indices are ignored (index-space contract).
 */
export function engineNoiseChangeIndices(diff: SemanticDiff): Set<number> {
  return changeIndicesOwnedOnlyBy(diff, ["NOISE_SUPPRESSED"]);
}

/**
 * Indices the engine classified as formatting or noise: owned only by `IGNORED_STYLE` or
 * `NOISE_SUPPRESSED` groups. They are evidence, not semantic changes, so counts and
 * "semantic hunk" marking leave them out.
 */
export function engineStyleOrNoiseChangeIndices(diff: SemanticDiff | undefined): Set<number> {
  return diff ? changeIndicesOwnedOnlyBy(diff, ["IGNORED_STYLE", "NOISE_SUPPRESSED"]) : new Set();
}

function changeIndicesOwnedOnlyBy(diff: SemanticDiff, kinds: readonly string[]): Set<number> {
  const changeCount = diff.changes?.length ?? 0;
  const noise = new Set<number>();
  const shown = new Set<number>();
  for (const group of diff.change_groups ?? []) {
    const target = kinds.includes(group.kind) ? noise : shown;
    for (const index of group.raw_change_indices ?? []) {
      if (Number.isInteger(index) && index >= 0 && index < changeCount) {
        target.add(index);
      }
    }
  }
  for (const index of shown) {
    noise.delete(index);
  }
  return noise;
}

const COMPACT_WRAPPER_LANGUAGES = new Set(["javascript", "typescript", "tsx"]);
const COMPACT_WRAPPER_NODE_TYPES = new Set(["array", "statement_block"]);

function compactStructuralWrapperPosition(
  diff: SemanticDiff,
  change: SemanticChange,
  position: NodePosition,
): NodePosition {
  const language = diff.language?.toLowerCase() ?? "";
  const node = change.new_node ?? change.old_node ?? undefined;
  if (
    !COMPACT_WRAPPER_LANGUAGES.has(language)
    || !node
    || !COMPACT_WRAPPER_NODE_TYPES.has(node.node_type?.toLowerCase() ?? "")
    || (node.children?.length ?? 0) === 0
    || position.start_line === position.end_line
  ) {
    return position;
  }
  return {
    ...position,
    end_line: position.start_line,
    end_col: position.start_col + 1,
  };
}

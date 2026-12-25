import { statusText, summarizeDiff } from "./mapper";
import { incompleteMessage } from "./reviewCompleteness";
import type { SemanticDiff } from "./types";

export interface StatusContext {
  relativePath: string;
  baseline: string;
  diff?: SemanticDiff;
  pending?: boolean;
  error?: boolean;
  /** Why the engine could not read the file, for a file that is half typed. */
  notReviewed?: string;
}
export type StatusSeverity = "warning" | "error";
export interface StatusPresentation { text: string; tooltip: string; severity?: StatusSeverity; }

/** Warning-worthy outcomes of a settled review: guardrails, fuel exhaustion, incomplete coverage. */
export function statusSeverityForDiff(diff: SemanticDiff): StatusSeverity | undefined {
  const summary = summarizeDiff(diff);
  const fuelExceeded = (diff.parse_errors ?? []).some((error) => error.includes("FUEL_EXCEEDED"));
  return summary.guardrailCount > 0 || fuelExceeded || summary.incompleteMessage !== undefined ? "warning" : undefined;
}

// The visible comparison owns its status, even when background/live work finishes.
export function statusForOwner(
  background: string,
  comparison?: StatusContext,
  live?: StatusContext,
  backgroundTooltip?: string,
  backgroundSeverity?: StatusSeverity,
): StatusPresentation {
  const owner = comparison ?? live;
  if (!owner) {
    return {
      text: background,
      tooltip: backgroundTooltip ? `IntentumDiff workspace review\n\n${backgroundTooltip}` : "IntentumDiff workspace review",
      severity: backgroundSeverity,
    };
  }
  if (owner.notReviewed !== undefined && !owner.pending) {
    return {
      text: "IntentumDiff: not reviewed (syntax error)",
      tooltip: `${owner.relativePath}\nComparison: ${owner.baseline}\n\n${owner.notReviewed}`,
      severity: "warning",
    };
  }
  const settled = !owner.error && !owner.pending && owner.diff !== undefined;
  const text = owner.error ? "IntentumDiff: review error"
    : !settled ? (comparison ? "IntentumDiff: review pending" : "IntentumDiff: diffing")
    : statusText(owner.diff!);
  // Core issue 252: an incomplete review carries core's message verbatim in the tooltip.
  const incomplete = settled ? incompleteMessage(owner.diff) : undefined;
  const tooltip = `${owner.relativePath}\nComparison: ${owner.baseline}`;
  const severity: StatusSeverity | undefined = owner.error ? "error" : settled ? statusSeverityForDiff(owner.diff!) : undefined;
  return { text, tooltip: incomplete !== undefined ? `${tooltip}\n\n${incomplete}` : tooltip, severity };
}

// The intent-first overview at the top of the review page: one summary sentence, a proportion
// bar, guardrails as a callout, then the review's entries listed by what they do.
//
// Presentation only. Categories come from reviewIntentGroups (engine change-group kinds plus
// content class); the sentence is a count of those categories, never a judgement of the code.

import {
  groupReviewEntriesByIntent,
  type ReviewIntentCategory,
  type ReviewIntentGroup,
} from "./reviewIntentGroups";
import { impactForNodeType } from "./intentExplain";
import { isReviewStatusPath } from "./engineFailure";
import type { ReviewEntry, ReviewFile } from "./reviewModel";
import { commandAttributes, escapeHtml } from "./reviewWebviewHtml";
import type { ReviewWebviewPayload } from "./reviewWebviewModel";

export interface ReviewOverviewRow {
  label: string;
  /** Workspace-relative path, with the 1-based line when the entry has a position. */
  location: string;
  detail?: string;
  severity?: ReviewEntry["severity"];
  /** Images open in the perceptual review panel; everything else in the native diff. */
  command: "openNativeDiff" | "openCustomDiff";
  payload: ReviewWebviewPayload;
}

export interface ReviewOverviewSection {
  category: ReviewIntentCategory;
  label: string;
  hint: string;
  rows: ReviewOverviewRow[];
}

export interface ReviewOverviewSegment {
  category: ReviewIntentCategory;
  label: string;
  count: number;
}

export interface ReviewOverviewModel {
  sentence: string;
  /** Categories drawn in the proportion bar, in review order. */
  segments: ReviewOverviewSegment[];
  guardrails: ReviewOverviewRow[];
  sections: ReviewOverviewSection[];
  /** Formatting, noise and raw evidence entries, summarised as a count. */
  hiddenCount: number;
  pendingCount: number;
}

/** Categories that get a section of rows, in review order. Guardrails render as the callout. */
const SECTION_CATEGORIES: readonly ReviewIntentCategory[] = [
  "behavior",
  "refactor",
  "moved",
  "content",
  "visual",
  "files",
  "attention",
];

/** Categories in the proportion bar: what a reviewer reads, not diagnostics or noise. */
const SEGMENT_CATEGORIES: readonly ReviewIntentCategory[] = ["behavior", "refactor", "moved", "content", "visual", "files"];

const HINTS: Partial<Record<ReviewIntentCategory, string>> = {
  behavior: "review these first",
  refactor: "classified as restructuring",
  moved: "relocated or reordered",
  content: "docs, config and data",
  visual: "images",
  attention: "not fully reviewed",
};

const ROWS_SHOWN = 8;

export function buildReviewOverviewModel(files: readonly ReviewFile[]): ReviewOverviewModel {
  const groups = groupReviewEntriesByIntent(files.filter((file) => !isReviewStatusPath(file.relativePath)));
  const byCategory = new Map(groups.map((group) => [group.category, group]));
  const count = (category: ReviewIntentCategory): number => byCategory.get(category)?.items.length ?? 0;
  const segments = SEGMENT_CATEGORIES
    .filter((category) => count(category) > 0)
    .map((category) => ({ category, label: byCategory.get(category)!.label, count: count(category) }));
  const sections = SECTION_CATEGORIES
    .filter((category) => count(category) > 0)
    .map((category) => {
      const group = byCategory.get(category)!;
      return { category, label: group.label, hint: HINTS[category] ?? "", rows: rowsFor(group) };
    });
  const guardrailGroup = byCategory.get("guardrail");
  const model: ReviewOverviewModel = {
    sentence: "",
    segments,
    guardrails: guardrailGroup ? rowsFor(guardrailGroup) : [],
    sections,
    hiddenCount: count("evidence"),
    pendingCount: count("pending"),
  };
  model.sentence = overviewSentence(count, model);
  return model;
}

function rowsFor(group: ReviewIntentGroup): ReviewOverviewRow[] {
  return group.items.map(({ file, entry }) => ({
    label: plainEntryLabel(entry, group.label),
    location: entry.position ? `${file.relativePath}:${entry.position.start_line + 1}` : file.relativePath,
    detail: plainEntryDetail(entry),
    severity: entry.severity,
    command: group.category === "visual" ? "openCustomDiff" : "openNativeDiff",
    payload: {
      folderUri: file.folderUri,
      relativePath: file.relativePath,
      position: entry.position,
      positionSide: entry.positionSide,
    },
  }));
}

/**
 * The engine's own description of the change is the row's text when it has one: it says what
 * happened ("Update number('1') -> number('2') in pair('retries')"). Otherwise the group's label
 * is used without the generic "Meaningful change" prefix (the section heading already names the
 * category); a bare one becomes "<Category> change" (a prose edit is not "Meaningful"), and a
 * label pair that did not change ("g -> g") is named once.
 */
export function plainEntryLabel(entry: ReviewEntry, categoryLabel: string): string {
  const described = entry.change?.description?.trim();
  if (entry.group && described) {
    return described;
  }
  const match = /^Meaningful change(?::\s*(.+))?$/u.exec(entry.label);
  if (!match) {
    return entry.label;
  }
  const pair = match[1] ? /^(.+?) -> (.+)$/u.exec(match[1]) : null;
  if (pair && pair[1] === pair[2]) {
    return pair[1];
  }
  return match[1] ?? `${categoryLabel} change`;
}

/** The engine rule id behind an entry, for secondary display; undefined when it has none. */
export function entryRuleId(entry: ReviewEntry): string | undefined {
  const description = entry.description?.trim();
  return description && RULE_ID.test(description) ? description : undefined;
}

/** Engine rule ids such as `refinement.entity_child_content_changed (90%)`: internal, never shown. */
const RULE_ID = /^[a-z0-9_]+(?:\.[a-z0-9_]+)+(?: \(\d+%(?: hidden)?\))?$/u;

/**
 * A plain-language impact ("Changes a literal value") in place of the engine's rule id; other
 * descriptions (an asset provider, a guardrail message) are already prose and pass through.
 */
export function plainEntryDetail(entry: ReviewEntry): string | undefined {
  const description = entry.description?.trim();
  if (!description || !RULE_ID.test(description)) {
    return description || undefined;
  }
  const node = entry.change?.new_node ?? entry.change?.old_node;
  const impact = impactForNodeType(node?.node_type);
  return impact ? impact.replace(/^\w/u, (c) => c.toUpperCase()) : undefined;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function overviewSentence(
  count: (category: ReviewIntentCategory) => number,
  model: Pick<ReviewOverviewModel, "guardrails" | "hiddenCount" | "pendingCount">,
): string {
  const parts: string[] = [];
  const behavior = count("behavior");
  const restructuring = [
    count("refactor") > 0 ? plural(count("refactor"), "refactor") : "",
    count("moved") > 0 ? plural(count("moved"), "move") : "",
  ].filter(Boolean);
  if (model.guardrails.length > 0) {
    parts.push(`${plural(model.guardrails.length, "guardrail")} to resolve.`);
  }
  if (behavior > 0) {
    parts.push(`${plural(behavior, "behavior change")} to review first.`);
  }
  if (restructuring.length > 0) {
    const total = count("refactor") + count("moved");
    parts.push(`${restructuring.join(" and ")} ${total === 1 ? "is" : "are"} classified as restructuring.`);
  }
  const other = [
    count("content") > 0 ? plural(count("content"), "content edit") : "",
    count("visual") > 0 ? plural(count("visual"), "image change") : "",
    count("files") > 0 ? plural(count("files"), "added or deleted file") : "",
  ].filter(Boolean);
  if (other.length > 0) {
    parts.push(`${other.join(", ")}.`);
  }
  if (count("attention") > 0) {
    parts.push(`${plural(count("attention"), "file entry", "file entries")} could not be fully reviewed.`);
  }
  if (parts.length === 0) {
    parts.push(model.pendingCount > 0 ? "Review in progress." : "No intent changes to review.");
  }
  if (model.hiddenCount > 0) {
    parts.push(`${plural(model.hiddenCount, "formatting, noise or evidence entry", "formatting, noise and evidence entries")} hidden.`);
  }
  return parts.join(" ");
}

export function renderReviewOverview(model: ReviewOverviewModel | undefined): string {
  if (!model) {
    return "";
  }
  const total = model.segments.reduce((sum, segment) => sum + segment.count, 0);
  const bar = total > 0
    ? `<div class="overview-bar" role="img" aria-label="${escapeHtml(model.segments.map((segment) => `${segment.count} ${segment.label}`).join(", "))}">
        ${model.segments.map((segment) => `<span class="overview-seg intent-${segment.category}" data-style="flex:${segment.count}"></span>`).join("")}
      </div>
      <ul class="overview-legend">
        ${model.segments.map((segment) => `<li><span class="overview-dot intent-${segment.category}"></span>${segment.count} ${escapeHtml(segment.label.toLowerCase())}</li>`).join("")}
        ${model.hiddenCount > 0 ? `<li class="overview-muted">${model.hiddenCount} hidden</li>` : ""}
      </ul>`
    : "";
  const guardrails = model.guardrails.length > 0
    ? `<section class="overview-callout" aria-label="Guardrails">
        <h3><span class="codicon codicon-shield" aria-hidden="true"></span>${model.guardrails.length === 1 ? "Guardrail" : `${model.guardrails.length} guardrails`}</h3>
        ${overviewRows(model.guardrails, "guardrails")}
      </section>`
    : "";
  const sections = model.sections.map((section) => `<section class="overview-section" aria-label="${escapeHtml(section.label)}">
      <h3><span class="overview-dot intent-${section.category}"></span>${escapeHtml(section.label)} <span class="overview-count">${section.rows.length}</span>${section.hint ? `<span class="overview-hint">${escapeHtml(section.hint)}</span>` : ""}</h3>
      ${overviewRows(section.rows, section.category)}
    </section>`).join("");
  return `<section class="overview" aria-label="Intent overview">
    <p class="overview-sentence">${escapeHtml(model.sentence)}</p>
    ${bar}
    ${guardrails}
    ${sections}
  </section>`;
}

/** `key` names the section so the page script can keep its "Show N more" open across refreshes. */
function overviewRows(rows: ReviewOverviewRow[], key: string): string {
  const row = (item: ReviewOverviewRow): string => `<li><button class="overview-row" type="button" ${commandAttributes(item.command, item.payload)} title="Open ${escapeHtml(item.location)}">
      <span class="overview-row-label">${escapeHtml(item.label)}</span>
      ${item.detail ? `<span class="overview-row-detail">${escapeHtml(item.detail)}</span>` : ""}
      <span class="overview-row-location">${escapeHtml(item.location)}</span>
    </button></li>`;
  const shown = rows.slice(0, ROWS_SHOWN).map(row).join("");
  const rest = rows.slice(ROWS_SHOWN);
  return `<ul class="overview-rows">${shown}</ul>${rest.length > 0
    ? `<details class="overview-more" data-overview-more="${escapeHtml(key)}"><summary>Show ${rest.length} more</summary><ul class="overview-rows">${rest.map(row).join("")}</ul></details>`
    : ""}`;
}

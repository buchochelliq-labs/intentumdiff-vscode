/**
 * The engine's impact graph (live operation `impact`), read into the shape the Impact view shows.
 * The engine decides what is affected and why; this only checks the answer's shape and arranges
 * it. Kept free of the `vscode` module so it runs under `node --test`; the view is impactTree.ts.
 */

export interface ImpactNode {
  id: string;
  file: string;
  /** Empty for a place outside any function or class. */
  name: string;
  kind: string;
  /** 0-based; undefined for a declaration that is gone. */
  startLine?: number;
  /** Set on what the change deleted, renamed or re-signed. */
  change?: string;
  /** Where a renamed or moved declaration went, when the engine knows. */
  now?: { file: string; name: string };
}

/** One place that uses another, in the direction the view reads: down the tree. */
export interface ImpactUse {
  node: ImpactNode;
  reason: string;
  /** 0-based. */
  lines: number[];
}

export interface ImpactGraph {
  changed: ImpactNode[];
  usesOf(id: string): ImpactUse[];
  /** Changed declarations the engine could not follow. */
  notFollowed: Array<{ file: string; name: string; reason: string }>;
  unreadFiles: string[];
  otherLanguages: string[];
}

/** Limits on following an affected place further, which is not the change going unfollowed. */
const FURTHER_STEP_REASONS = new Set(["affected_class_or_nested_function"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function parseNode(raw: Record<string, unknown>): ImpactNode {
  const now = isRecord(raw.now) ? { file: text(raw.now.file), name: text(raw.now.name) } : undefined;
  return {
    id: text(raw.id),
    file: text(raw.file),
    name: text(raw.name),
    kind: text(raw.kind),
    ...(typeof raw.start_line === "number" ? { startLine: raw.start_line } : {}),
    ...(typeof raw.change === "string" ? { change: raw.change } : {}),
    ...(now ? { now } : {}),
  };
}

/** Undefined when the answer is not an impact graph. */
export function parseImpactGraph(raw: Record<string, unknown>): ImpactGraph | undefined {
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) {
    return undefined;
  }
  const nodes = new Map(records(raw.nodes).map((item) => [text(item.id), parseNode(item)]));
  const uses = new Map<string, ImpactUse[]>();
  for (const edge of records(raw.edges)) {
    const node = nodes.get(text(edge.affected));
    if (!node || !nodes.has(text(edge.used))) {
      return undefined;
    }
    const list = uses.get(text(edge.used)) ?? [];
    list.push({
      node,
      reason: text(edge.reason),
      lines: Array.isArray(edge.lines) ? edge.lines.filter((line): line is number => typeof line === "number") : [],
    });
    uses.set(text(edge.used), list);
  }
  // What fails outright comes first; the rest reads in file order.
  const order = (use: ImpactUse): string =>
    `${importFails(use) ? 0 : 1}\0${use.node.file}\0${String(use.lines[0] ?? 0).padStart(9, "0")}`;
  for (const list of uses.values()) {
    list.sort((left, right) => (order(left) < order(right) ? -1 : 1));
  }
  return {
    changed: [...nodes.values()].filter((node) => node.change !== undefined),
    usesOf: (id) => uses.get(id) ?? [],
    notFollowed: records(raw.not_followed)
      .map((item) => ({ file: text(item.file), name: text(item.name), reason: text(item.reason) }))
      .filter((item) => !FURTHER_STEP_REASONS.has(item.reason)),
    unreadFiles: records(raw.unread_files).map((item) => text(item.path)),
    otherLanguages: Array.isArray(raw.other_languages) ? raw.other_languages.filter((item): item is string => typeof item === "string") : [],
  };
}

/** The place imports a name that is gone. */
export function importFails(use: ImpactUse): boolean {
  return use.reason === "import_statement";
}

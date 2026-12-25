import type { SemanticChange, SemanticDiff } from "./types";

/**
 * What the extension gathers for "Check for leftover uses" (pure: no vscode import, so it runs
 * under `node --test`; the editor shell is renameCheckCommand.ts).
 *
 * The extension finds where the old name still appears and asks the editor's language support
 * about each place, because only the editor can. The ENGINE decides what those answers mean
 * (live operation `rename_check`): which places belong to a different symbol and which stay
 * unconfirmed. Nothing here draws that conclusion.
 */

export interface RenamedSymbol {
  oldName: string;
  newName: string;
  /** 0-based lines of the renamed declaration in the modified file. */
  startLine: number;
  endLine: number;
}

/** One place the old name appears. `line` and `column` are 0-based (UTF-16 columns). */
export interface NameOccurrence {
  path: string;
  line: number;
  column: number;
  lineText: string;
}

/** The facts sent with a `rename_check` request. */
export interface RenameCheckFacts {
  old_name: string;
  new_name: string;
  /** What the language server found for the renamed declaration; null when none answered. */
  references: { found: number; includes_declaration: boolean } | null;
  /** One per occurrence, in order: the text of each line said to define the name there. */
  places: Array<{ definitions: Array<string | null> }>;
}

/** The engine's answer. `places` lines up with the places that were sent. */
export interface RenameCheckVerdict {
  confirmed_uses: number | null;
  places: string[];
  other_symbols: number;
}

export interface RenameCheckResult {
  /** Uses of the new name, excluding the declaration; undefined = no language support answered. */
  confirmedUses: number | undefined;
  /** Places the old name appears that the engine did not tie to a different symbol. */
  unconfirmed: NameOccurrence[];
  /** How many places the engine tied to a different symbol. */
  otherSymbols: number;
}

/** The engine's verdict, or undefined when the response is not one for `count` places. */
export function parseVerdict(value: Record<string, unknown>, count: number): RenameCheckVerdict | undefined {
  const { confirmed_uses: uses, places, other_symbols: other } = value;
  if (!Array.isArray(places) || places.length !== count || typeof other !== "number"
    || !(uses === null || typeof uses === "number")) {
    return undefined;
  }
  return { confirmed_uses: uses, places: places.map(String), other_symbols: other };
}

const IDENTIFIER = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;
const WORD_CHAR = /[\p{L}\p{N}_$]/u;

function renamedSymbolOf(change: SemanticChange | undefined): RenamedSymbol | undefined {
  // Only declarations. RENAME_VARIABLE is a local, whose uses the diff already shows in full.
  if (change?.refactoring_kind?.toUpperCase() !== "RENAME_SYMBOL") {
    return undefined;
  }
  const oldName = change.old_node?.label?.trim() ?? "";
  const newName = change.new_node?.label?.trim() ?? "";
  const position = change.new_node?.position;
  if (!position || oldName === newName || !IDENTIFIER.test(oldName) || !IDENTIFIER.test(newName)) {
    return undefined;
  }
  const startLine = Math.max(position.start_line, 0);
  return { oldName, newName, startLine, endLine: Math.max(position.end_line, startLine) };
}

/** The renamed declaration behind a lens (`groupIndex` as in IntentLens), when there is one. */
export function renamedSymbolFor(diff: SemanticDiff, groupIndex: number): RenamedSymbol | undefined {
  const changes = diff.changes ?? [];
  if (groupIndex < 0) {
    return renamedSymbolOf(changes[-groupIndex - 1]);
  }
  const group = (diff.change_groups ?? [])[groupIndex];
  if (group?.kind !== "REFACTORING") {
    return undefined;
  }
  for (const index of group.raw_change_indices ?? []) {
    const symbol = renamedSymbolOf(changes[index]);
    if (symbol) {
      return symbol;
    }
  }
  return undefined;
}

/** Columns where `name` appears in `text` as a whole word. */
export function wholeWordColumns(text: string, name: string): number[] {
  const columns: number[] = [];
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) {
    const before = at > 0 ? text[at - 1] : "";
    const after = text[at + name.length] ?? "";
    if (!WORD_CHAR.test(before) && !WORD_CHAR.test(after)) {
      columns.push(at);
    }
  }
  return columns;
}

/** `git grep` arguments: tracked and untracked files, git-ignored and binary files left out. */
export function gitGrepArgs(name: string): string[] {
  return ["grep", "-n", "-z", "-I", "-F", "-w", "--no-color", "--untracked", "-e", name];
}

/** Parse `git grep -n -z` output (`path NUL line NUL text`) into whole-word occurrences. */
export function parseGitGrep(output: string, name: string): NameOccurrence[] {
  const occurrences: NameOccurrence[] = [];
  for (const row of output.split("\n")) {
    const match = /^([^\0]+)\0(\d+)[\0:](.*)$/u.exec(row);
    if (match) {
      occurrences.push(...occurrencesInLine(match[1], Number(match[2]) - 1, match[3], name));
    }
  }
  return occurrences;
}

export function occurrencesInText(path: string, text: string, name: string): NameOccurrence[] {
  return text.split(/\r\n|\r|\n/u).flatMap((line, index) => occurrencesInLine(path, index, line, name));
}

function occurrencesInLine(path: string, line: number, lineText: string, name: string): NameOccurrence[] {
  return wholeWordColumns(lineText, name).map((column) => ({ path, line, column, lineText }));
}

/** Position of the renamed declaration's own name: the first whole-word match inside it. */
export function declarationNamePosition(
  lines: readonly string[],
  symbol: RenamedSymbol,
): { line: number; column: number } | undefined {
  for (let line = symbol.startLine; line <= Math.min(symbol.endLine, lines.length - 1); line += 1) {
    const [column] = wholeWordColumns(lines[line], symbol.newName);
    if (column !== undefined) {
      return { line, column };
    }
  }
  return undefined;
}

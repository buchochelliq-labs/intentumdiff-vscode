import type { SemanticChange, SemanticDiff } from "./types";

/**
 * Rename check logic (pure: no vscode import, so it runs under `node --test`; the editor
 * shell is renameCheckCommand.ts).
 *
 * After a rename the open question is whether anything still says the old name. A text search
 * finds every place, but counts unrelated symbols that share the name. A language server knows
 * which symbol a name refers to, but misses strings and untyped calls. So both are used: text
 * search finds the places, and the server is only allowed to CLEAR one, by showing that the
 * name there belongs to a different symbol. Whatever is not cleared is reported as unconfirmed,
 * never as safe.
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

/** Where a language server says a name is defined. */
export interface DefinitionTarget {
  path: string;
  line: number;
}

export interface RenameCheckResult {
  /** Uses of the new name the server resolved, excluding the declaration; undefined = no answer. */
  confirmedUses: number | undefined;
  /** Places the old name appears that nothing ties to a different symbol. */
  unconfirmed: NameOccurrence[];
  /** Places the old name appears that the server resolved to a different symbol. */
  otherSymbols: number;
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

/**
 * Whether a line only brings a name in from elsewhere (or lists it, as in a multi-line import).
 * Servers answer "defined at this import" when the import itself no longer resolves, so such a
 * line does not show that the name still exists.
 */
export function onlyImportsName(lineText: string, name: string): boolean {
  if (/\b(?:import|from|require|include|using|use)\b|\bexport\s*(?:type\s*)?\{/u.test(lineText)) {
    return true;
  }
  // A line inside a multi-line import: names between commas, perhaps renamed, perhaps commented.
  // Object members can look the same; those stay listed, which is the safe way to be wrong.
  const code = lineText.replace(/\/\*.*?(?:\*\/|$)|\/\/.*$|#.*$/gu, "");
  const item = "(?:type\\s+)?[\\p{L}\\p{N}_$]+(?:\\s*(?:\\bas\\b|:)\\s*[\\p{L}\\p{N}_$]+)?";
  return new RegExp(`^[\\s(){}]*${item}(?:\\s*,\\s*${item})*[\\s,(){}\\\\]*$`, "u").test(code)
    && wholeWordColumns(code, name).length > 0;
}

/**
 * Whether the server showed that this occurrence belongs to a different symbol: at least one
 * definition that is not merely an import of the old name.
 */
export function belongsToOtherSymbol(
  targets: readonly DefinitionTarget[],
  occurrences: readonly NameOccurrence[],
  name: string,
): boolean {
  return targets.some((target) => {
    const sameName = occurrences.find((item) => item.path === target.path && item.line === target.line);
    return !sameName || !onlyImportsName(sameName.lineText, name);
  });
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

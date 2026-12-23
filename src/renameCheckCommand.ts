// "Check for leftover uses" on a renamed function, method or type. Runs only when clicked, uses
// the language support already installed in the editor, and never changes the review itself.
import { execFile } from "child_process";
import { realpathSync } from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { l10n } from "./l10n";
import {
  belongsToOtherSymbol,
  declarationNamePosition,
  gitGrepArgs,
  occurrencesInText,
  parseGitGrep,
  type NameOccurrence,
  type RenameCheckResult,
  type RenamedSymbol,
} from "./renameCheck";

/** Ask the server about at most this many places; the rest stay unconfirmed. */
const MAX_LOOKUPS = 200;
const PARALLEL_LOOKUPS = 8;
/** A server that has not answered one request by now is treated as having no answer. */
const REQUEST_TIMEOUT_MS = 10_000;
/**
 * VS Code answers "no references" while a file's language support is still starting, which looks
 * the same as having none. Ask again for this long before concluding there is none.
 */
const STARTUP_WAIT_MS = 8_000;
/** How long a count below the text search's is given to rise while the project loads. */
const SETTLE_WAIT_MS = 5_000;
const STARTUP_RETRY_MS = 400;

function gitGrep(folderPath: string, name: string, token?: vscode.CancellationToken): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      ["-c", `safe.directory=${folderPath}`, ...gitGrepArgs(name)],
      { cwd: folderPath, windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 30_000, encoding: "utf8" },
      // Exit code 1 is git's "no matches", not a failure.
      (error, stdout) => (error && error.code !== 1 ? reject(error) : resolve(stdout)),
    );
    token?.onCancellationRequested(() => child.kill());
  });
}

/** A language feature's answer, or undefined if it failed or took too long. */
async function ask<T>(command: string, uri: vscode.Uri, position: vscode.Position): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      Promise.resolve(vscode.commands.executeCommand<T>(command, uri, position)),
      new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), REQUEST_TIMEOUT_MS); }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** One spelling per file, so a symlinked folder does not make a server's answer look like another file. */
function realPath(filePath: string): string {
  try {
    return realpathSync.native(filePath);
  } catch {
    return filePath;
  }
}

/**
 * Uses of the new name, not counting the declaration, or undefined when no language support
 * answers. `expected` is how many a text search finds: some servers first answer for the open
 * file only while the project loads, so a lower count is asked again for a short while.
 */
async function confirmedUses(
  uri: vscode.Uri,
  symbol: RenamedSymbol,
  expected: number,
  token?: vscode.CancellationToken,
): Promise<number | undefined> {
  const document = await vscode.workspace.openTextDocument(uri);
  const name = declarationNamePosition(document.getText().split(/\r\n|\r|\n/u), symbol);
  if (!name) {
    return undefined;
  }
  const at = new vscode.Position(name.line, name.column);
  const startupDeadline = Date.now() + STARTUP_WAIT_MS;
  let settleDeadline: number | undefined;
  let best: number | undefined;
  for (;;) {
    const found = await ask<vscode.Location[]>("vscode.executeReferenceProvider", uri, at);
    // A server that knows the symbol reports at least its declaration, so nothing means no answer.
    if (found?.length) {
      const uses = found.filter((item) => !(item.uri.toString() === uri.toString() && item.range.contains(at))).length;
      best = Math.max(best ?? 0, uses);
      settleDeadline ??= Date.now() + SETTLE_WAIT_MS;
    }
    if ((best ?? -1) >= expected || token?.isCancellationRequested || Date.now() >= (settleDeadline ?? startupDeadline)) {
      return best;
    }
    await new Promise((resolve) => setTimeout(resolve, STARTUP_RETRY_MS));
  }
}

/** Every place a name appears, preferring unsaved editor text over what is on disk. */
async function findOccurrences(folderPath: string, name: string, token?: vscode.CancellationToken): Promise<NameOccurrence[]> {
  const onDisk = parseGitGrep(await gitGrep(folderPath, name, token), name)
    .map((item) => ({ ...item, path: path.join(folderPath, item.path) }));
  const unsaved = vscode.workspace.textDocuments.filter((document) =>
    document.isDirty && document.uri.scheme === "file" && document.uri.fsPath.startsWith(folderPath + path.sep));
  const unsavedPaths = new Set(unsaved.map((document) => document.uri.fsPath));
  return [
    ...onDisk.filter((item) => !unsavedPaths.has(item.path)),
    ...unsaved.flatMap((document) => occurrencesInText(document.uri.fsPath, document.getText(), name)),
  ];
}

export async function checkRename(
  folderPath: string,
  uri: vscode.Uri,
  symbol: RenamedSymbol,
  token?: vscode.CancellationToken,
): Promise<RenameCheckResult> {
  const [occurrences, newNamePlaces] = await Promise.all([
    findOccurrences(folderPath, symbol.oldName, token),
    findOccurrences(folderPath, symbol.newName, token),
  ]);
  // Before the lookups below: opening the renamed file is what starts a server not yet running.
  const uses = await confirmedUses(uri, symbol, Math.max(newNamePlaces.length - 1, 0), token);
  const comparable = occurrences.map((item) => ({ ...item, path: realPath(item.path) }));
  const cleared = new Set<NameOccurrence>();
  if (uses !== undefined) {
    const queue = occurrences.slice(0, MAX_LOOKUPS);
    const worker = async (): Promise<void> => {
      for (let item = queue.shift(); item && !token?.isCancellationRequested; item = queue.shift()) {
        const found = await ask<Array<vscode.Location | vscode.LocationLink>>(
          "vscode.executeDefinitionProvider",
          vscode.Uri.file(item.path),
          new vscode.Position(item.line, item.column),
        );
        const targets = (found ?? []).map((target) => "targetUri" in target
          ? { path: realPath(target.targetUri.fsPath), line: (target.targetSelectionRange ?? target.targetRange).start.line }
          : { path: realPath(target.uri.fsPath), line: target.range.start.line });
        if (belongsToOtherSymbol(targets, comparable, symbol.oldName)) {
          cleared.add(item);
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_LOOKUPS }, worker));
  }
  return {
    confirmedUses: uses,
    unconfirmed: occurrences.filter((item) => !cleared.has(item)),
    otherSymbols: cleared.size,
  };
}

/** The result in one message. Says what was not established as plainly as what was. */
export function renameCheckMessage(symbol: RenamedSymbol, result: RenameCheckResult): string {
  const { oldName, newName } = symbol;
  const left = result.unconfirmed.length;
  const parts = [
    left === 0
      ? l10n.t("No leftover uses of \"{0}\" found.", oldName)
      : left === 1
        ? l10n.t("1 place still says \"{0}\" and may need updating.", oldName)
        : l10n.t("{0} places still say \"{1}\" and may need updating.", left, oldName),
  ];
  if (result.confirmedUses === undefined) {
    parts.push(l10n.t("No language support answered for this file, so this is a text search only."));
  } else {
    parts.push(result.confirmedUses === 1
      ? l10n.t("1 use of \"{0}\" confirmed.", newName)
      : l10n.t("{0} uses of \"{1}\" confirmed.", result.confirmedUses, newName));
  }
  if (result.otherSymbols > 0) {
    parts.push(l10n.t("Left out: {0} that belong to a different \"{1}\".", result.otherSymbols, oldName));
  }
  return parts.join(" ");
}

export async function runRenameCheck(folderPath: string, uri: vscode.Uri, symbol: RenamedSymbol): Promise<void> {
  let result: RenameCheckResult | undefined;
  let cancelled = false;
  try {
    result = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: l10n.t("Checking for leftover uses of \"{0}\"…", symbol.oldName),
        cancellable: true,
      },
      async (_progress, token) => {
        token.onCancellationRequested(() => { cancelled = true; });
        const checked = await checkRename(folderPath, uri, symbol, token);
        return token.isCancellationRequested ? undefined : checked;
      },
    );
  } catch (error) {
    if (cancelled) {
      return; // Cancelling stops git mid-search, which git reports as a failure.
    }
    void vscode.window.showWarningMessage(
      l10n.t("Couldn't check for leftover uses: {0}", error instanceof Error ? error.message.split("\n")[0] : String(error)),
    );
    return;
  }
  if (!result) {
    return;
  }
  const message = renameCheckMessage(symbol, result);
  if (result.unconfirmed.length === 0) {
    void vscode.window.showInformationMessage(message);
    return;
  }
  const show = l10n.t("Show Places");
  if (await vscode.window.showWarningMessage(message, show) !== show) {
    return;
  }
  const locations = result.unconfirmed.map((item) => new vscode.Location(
    vscode.Uri.file(item.path),
    new vscode.Range(item.line, item.column, item.line, item.column + symbol.oldName.length),
  ));
  await vscode.window.showTextDocument(uri, { preview: true });
  await vscode.commands.executeCommand(
    "editor.action.showReferences",
    uri,
    new vscode.Position(symbol.startLine, 0),
    locations,
  );
}

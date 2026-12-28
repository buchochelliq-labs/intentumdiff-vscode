// The Impact view: what the change deleted, renamed or re-signed, and under each the places that
// use it, then the places that use those. Shows the engine's graph and adds no judgement to it.
import * as path from "path";
import * as vscode from "vscode";
import { importFails, type ImpactGraph, type ImpactNode, type ImpactUse } from "./impactGraph";
import { l10n } from "./l10n";

export interface FolderImpact {
  folderUri: string;
  folderName: string;
  graph: ImpactGraph;
}

export type ImpactTreeNode =
  | { kind: "root"; impact: FolderImpact }
  | { kind: "changed"; impact: FolderImpact; node: ImpactNode }
  | { kind: "use"; impact: FolderImpact; use: ImpactUse; above: string[] };

/** As far as the engine goes. The graph comes whole, so opening a row asks for nothing. */
export const IMPACT_DEPTH = 20;

export class ImpactTreeProvider implements vscode.TreeDataProvider<ImpactTreeNode> {
  private readonly changeEmitter = new vscode.EventEmitter<ImpactTreeNode | undefined>();
  private impacts: FolderImpact[] = [];
  readonly onDidChangeTreeData = this.changeEmitter.event;

  dispose(): void {
    this.changeEmitter.dispose();
  }

  setImpacts(impacts: FolderImpact[]): void {
    this.impacts = impacts;
    this.changeEmitter.fire(undefined);
  }

  getChildren(element?: ImpactTreeNode): ImpactTreeNode[] {
    if (!element) {
      const shown = this.impacts.filter((impact) => usedChanges(impact.graph).length > 0);
      return this.impacts.length > 1
        ? shown.map((impact) => ({ kind: "root", impact }))
        : shown.flatMap((impact) => this.getChildren({ kind: "root", impact }));
    }
    const { impact } = element;
    if (element.kind === "root") {
      return usedChanges(impact.graph).map((node) => ({ kind: "changed", impact, node }));
    }
    const [id, above] = element.kind === "changed" ? [element.node.id, []] : [element.use.node.id, element.above];
    // A place already on the way down here is not repeated, so a loop of calls ends.
    return impact.graph.usesOf(id)
      .filter((use) => use.node.id !== id && !above.includes(use.node.id))
      .map((use) => ({ kind: "use", impact, use, above: [...above, id] }));
  }

  getTreeItem(element: ImpactTreeNode): vscode.TreeItem {
    if (element.kind === "root") {
      const item = new vscode.TreeItem(element.impact.folderName, vscode.TreeItemCollapsibleState.Expanded);
      item.iconPath = new vscode.ThemeIcon("repo");
      return item;
    }
    if (element.kind === "changed") {
      const { node } = element;
      const count = this.getChildren(element).length;
      const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
      item.description = `${changeText(node)} · ${count === 1 ? l10n.t("1 place") : l10n.t("{0} places", count)}`;
      item.tooltip = `${node.name}: ${changeText(node)}\n${node.now?.file || node.file}`;
      item.iconPath = nodeIcon(node);
      if (node.startLine !== undefined) {
        item.command = openCommand(element.impact.folderUri, node.file, [node.startLine]);
      }
      return item;
    }
    const { use } = element;
    const lines = use.lines.map((line) => line + 1).join(", ");
    const place = lines ? `${use.node.file}:${lines}` : use.node.file;
    const item = new vscode.TreeItem(
      use.node.name || path.posix.basename(use.node.file),
      this.getChildren(element).length > 0 ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
    );
    const fails = importFails(use);
    item.description = fails ? `${l10n.t("import will fail")} · ${place}` : place;
    const used = element.above.at(-1) ?? "";
    const usedName = used.slice(used.indexOf("::") + 2);
    item.tooltip = element.above.length === 1
      ? l10n.t("Uses {0} directly\n{1}", usedName, place)
      : l10n.t("Uses {0}, which is affected\n{1}", usedName, place);
    item.iconPath = fails ? new vscode.ThemeIcon("error", new vscode.ThemeColor("list.errorForeground")) : nodeIcon(use.node);
    item.command = openCommand(element.impact.folderUri, use.node.file, use.lines);
    return item;
  }
}

/** The line above the tree: why it is empty, and what the engine did not follow. */
export function impactMessage(graphs: ImpactGraph[]): string | undefined {
  const parts: string[] = [];
  if (graphs.every((graph) => usedChanges(graph).length === 0)) {
    parts.push(graphs.some((graph) => graph.changed.length > 0)
      ? l10n.t("No other code was found using what this change deleted, renamed or gave new parameters.")
      : l10n.t("This change deletes, renames or gives new parameters to no function or class that can be followed."));
  }
  const notFollowed = graphs.flatMap((graph) => graph.notFollowed.map((item) => item.name || item.file));
  if (notFollowed.length > 0) {
    parts.push(l10n.t("Not followed: {0}.", someOf(notFollowed)));
  }
  const unread = graphs.flatMap((graph) => graph.unreadFiles);
  if (unread.length > 0) {
    parts.push(l10n.t("Could not be read in full: {0}.", someOf(unread)));
  }
  const others = graphs.flatMap((graph) => graph.otherLanguages);
  if (others.length > 0) {
    parts.push(others.length === 1
      ? l10n.t("1 other changed file is in a language that is not followed.")
      : l10n.t("{0} other changed files are in languages that are not followed.", others.length));
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
}

function usedChanges(graph: ImpactGraph): ImpactNode[] {
  return graph.changed.filter((node) => graph.usesOf(node.id).some((use) => use.node.id !== node.id));
}

function someOf(names: string[]): string {
  const shown = names.slice(0, 3).join(", ");
  return names.length > 3 ? l10n.t("{0} and {1} more", shown, names.length - 3) : shown;
}

function changeText(node: ImpactNode): string {
  if (node.change === "signature") {
    return l10n.t("parameters changed");
  }
  if (node.now && node.now.name !== node.name) {
    return l10n.t("renamed to {0}", node.now.name);
  }
  if (node.now && node.now.file !== node.file) {
    return l10n.t("moved to {0}", node.now.file);
  }
  return node.change === "renamed" ? l10n.t("renamed") : l10n.t("deleted");
}

function nodeIcon(node: ImpactNode): vscode.ThemeIcon {
  const icons: Record<string, string> = {
    function: "symbol-function", method: "symbol-method", class: "symbol-class", interface: "symbol-interface", object: "symbol-object",
  };
  return new vscode.ThemeIcon(icons[node.kind] ?? "symbol-file");
}

/** Opens the first of the lines; the working file is what the engine read. */
function openCommand(folderUri: string, file: string, lines: number[]): vscode.Command {
  const line = lines[0] ?? 0;
  return {
    command: "vscode.open",
    title: l10n.t("Open"),
    arguments: [
      vscode.Uri.file(path.join(vscode.Uri.parse(folderUri).fsPath, file)),
      { selection: new vscode.Range(line, 0, line, 0), preview: true, preserveFocus: true },
    ],
  };
}

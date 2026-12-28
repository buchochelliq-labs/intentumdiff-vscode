// The Impact graph: the same places as the Impact view, drawn as boxes and arrows in an editor tab.
// A box folds away what depends on it, and opens to show the lines of code that use the change.
import * as path from "path";
import { TextDecoder } from "util";
import * as vscode from "vscode";
import { escapeHtml } from "./diagnosticsReport";
import { arrowPath, BOX, layOut, usedChanges, type Diagram, type DiagramBox } from "./impactDiagram";
import type { ImpactGraph } from "./impactGraph";
import { changeText, nodeIcon, openCommand, type FolderImpact } from "./impactTree";
import { l10n } from "./l10n";
import { createNonce } from "./reviewWebview";

/** What the page asks for. A box is named by its folder and its node's id. */
export interface GraphMessage {
  do: "ready" | "open" | "fold" | "code" | "foldAll" | "unfoldAll" | "codeAll";
  folder?: number;
  id?: string;
  line?: number;
}

const HEADING = 28;
const CODE_ROW = 20;
const MAX_CODE_ROWS = 6;

/** The lines that use the change, for a box that is open. */
interface Code {
  rows: Array<{ line: number; text: string }>;
  more: number;
}

export class ImpactGraphPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  /** Undefined until the engine has answered. */
  private impacts: FolderImpact[] | undefined;
  private note: string | undefined;
  /** What someone folded, unfolded or opened; a new review keeps it. */
  private readonly folds = new Map<string, boolean>();
  private readonly opened = new Set<string>();
  private diagrams: Diagram[] = [];
  private drawing = 0;

  constructor(private readonly extensionUri: vscode.Uri, private readonly visibilityChanged: () => void) {}

  get visible(): boolean {
    return this.panel?.visible === true;
  }

  open(): void {
    if (this.panel) {
      this.panel.reveal();
      return;
    }
    const codicons = vscode.Uri.joinPath(this.extensionUri, "node_modules", "@vscode", "codicons", "dist");
    const panel = vscode.window.createWebviewPanel(
      "intentumdiff.impactGraph",
      l10n.t("Impact Graph"),
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [codicons] },
    );
    panel.iconPath = {
      light: vscode.Uri.joinPath(this.extensionUri, "resources", "review-icon-light.svg"),
      dark: vscode.Uri.joinPath(this.extensionUri, "resources", "review-icon-dark.svg"),
    };
    this.panel = panel;
    panel.webview.onDidReceiveMessage((message: GraphMessage) => this.receive(message));
    panel.onDidChangeViewState(() => {
      // A hidden page is sent nothing, so it is brought up to date when it is seen again.
      if (panel.visible) void this.draw();
      this.visibilityChanged();
    });
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.visibilityChanged();
    });
    const nonce = createNonce();
    const { cspSource } = panel.webview;
    const icons = panel.webview.asWebviewUri(vscode.Uri.joinPath(codicons, "codicon.css")).toString();
    panel.webview.html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}' ${cspSource}; font-src ${cspSource}; script-src 'nonce-${nonce}';">
<title>${escapeHtml(l10n.t("Impact Graph"))}</title><link rel="stylesheet" href="${icons}">
<style nonce="${nonce}">${STYLES}</style></head><body><header>${toolbar()}</header><main></main><script nonce="${nonce}">${SCRIPT}</script></body></html>`;
    this.visibilityChanged();
  }

  setImpacts(impacts: FolderImpact[] | undefined, note?: string): void {
    this.impacts = impacts;
    this.note = note;
    void this.draw();
  }

  dispose(): void {
    this.panel?.dispose();
  }

  receive(message: GraphMessage): void {
    const everyBox = (act: (key: string, box: DiagramBox) => void): void => this.diagrams.forEach((diagram, folder) => {
      for (const box of diagram.boxes) act(this.key(folder, box.node.id), box);
    });
    if (message.do === "foldAll" || message.do === "unfoldAll") {
      const fold = message.do === "foldAll";
      (this.impacts ?? []).forEach((impact, folder) => {
        for (const id of everyPlace(impact.graph)) this.folds.set(this.key(folder, id), fold);
      });
    } else if (message.do === "codeAll") {
      // Hides them all once each one is shown.
      const all = this.diagrams.every((diagram, folder) => diagram.boxes.every((box) => this.opened.has(this.key(folder, box.node.id))));
      everyBox((key) => (all ? this.opened.delete(key) : this.opened.add(key)));
    } else if (message.do !== "ready") {
      const impact = this.impacts?.[message.folder ?? -1];
      const box = this.diagrams[message.folder ?? -1]?.boxes.find(({ node }) => node.id === message.id);
      if (!impact || !box) {
        return;
      }
      const key = this.key(message.folder as number, box.node.id);
      if (message.do === "fold") {
        this.folds.set(key, !box.folded);
      } else if (message.do === "code") {
        if (!this.opened.delete(key)) this.opened.add(key);
      } else {
        const lines = message.line === undefined ? linesOf(box) : [message.line];
        // Beside the graph, so that it stays in sight.
        const { command, arguments: args } = openCommand(impact.folderUri, box.node.file, lines, vscode.ViewColumn.Beside);
        void vscode.commands.executeCommand(command, ...(args ?? []));
        return;
      }
    }
    void this.draw();
  }

  private key(folder: number, id: string): string {
    return `${this.impacts?.[folder].folderUri ?? ""}\0${id}`;
  }

  private async draw(): Promise<void> {
    if (!this.panel) {
      return;
    }
    const drawing = ++this.drawing;
    const impacts = this.impacts;
    const code = new Map<string, Code>();
    await Promise.all((impacts ?? []).map(async (impact, folder) => {
      const uses = usedLines(impact.graph);
      await Promise.all([...uses].filter(([id]) => this.opened.has(this.key(folder, id))).map(async ([id, place]) => {
        code.set(this.key(folder, id), await readCode(impact.folderUri, place.file, place.lines));
      }));
    }));
    if (!this.panel || drawing !== this.drawing) {
      return; // Something changed meanwhile, and is being drawn.
    }
    this.diagrams = (impacts ?? []).map((impact, folder) => layOut(impact.graph, {
      folded: (id) => this.folds.get(this.key(folder, id)),
      extraHeight: (id) => {
        const shown = code.get(this.key(folder, id));
        return shown ? 8 + CODE_ROW * (Math.max(shown.rows.length, 1) + (shown.more > 0 ? 1 : 0)) : 0;
      },
    }));
    const body = impacts === undefined
      ? `<p class="note" role="status">${escapeHtml(l10n.t("Working out what the change affects..."))}</p>`
      : (this.note ? `<p class="note">${escapeHtml(this.note)}</p>` : "")
        + this.diagrams.map((diagram, folder) => section(impacts, diagram, folder, (id) => code.get(this.key(folder, id)))).join("");
    void this.panel.webview.postMessage({ body });
  }
}

/** The change and everything it reaches. */
function everyPlace(graph: ImpactGraph): Set<string> {
  const met = new Set(usedChanges(graph).map((node) => node.id));
  for (const id of met) for (const use of graph.usesOf(id)) met.add(use.node.id);
  return met;
}

/** For each place, the lines that use what is affected, or its own first line if it is a change. */
function usedLines(graph: ImpactGraph): Map<string, { file: string; lines: number[] }> {
  const places = new Map<string, { file: string; lines: number[] }>();
  for (const node of usedChanges(graph)) {
    places.set(node.id, { file: node.file, lines: node.startLine === undefined ? [] : [node.startLine] });
  }
  for (const id of everyPlace(graph)) {
    for (const use of graph.usesOf(id)) {
      const place = places.get(use.node.id) ?? { file: use.node.file, lines: [] };
      place.lines = [...new Set([...place.lines, ...use.lines])].sort((left, right) => left - right);
      places.set(use.node.id, place);
    }
  }
  return places;
}

/** The working file is what the engine read. */
async function readCode(folderUri: string, file: string, lines: number[]): Promise<Code> {
  let source: string[] = [];
  if (lines.length > 0) {
    try {
      const uri = vscode.Uri.file(path.join(vscode.Uri.parse(folderUri).fsPath, file));
      source = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)).split(/\r?\n/u);
    } catch {
      // Gone since the review; the box says so.
    }
  }
  const rows = lines.filter((line) => source[line] !== undefined).map((line) => ({ line, text: source[line].trim() }));
  return { rows: rows.slice(0, MAX_CODE_ROWS), more: Math.max(0, rows.length - MAX_CODE_ROWS) };
}

/** Where a click goes; for a declaration that is gone, the file it was in. */
function linesOf(box: DiagramBox): number[] {
  return box.use ? box.use.lines : box.node.startLine === undefined ? [] : [box.node.startLine];
}

function toolbar(): string {
  const button = (asks: string, icon: string, label: string): string =>
    `<button data-do="${asks}"><i class="codicon codicon-${icon}"></i>${escapeHtml(label)}</button>`;
  const zoom = (way: string, icon: string, label: string): string =>
    `<button data-zoom="${way}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"><i class="codicon codicon-${icon}"></i></button>`;
  return `<h1>${escapeHtml(l10n.t("Impact Graph"))}</h1><div class="bar">
${button("unfoldAll", "expand-all", l10n.t("Expand all"))}${button("foldAll", "collapse-all", l10n.t("Collapse all"))}${button("codeAll", "code", l10n.t("Show or hide code"))}
<span class="gap"></span>${zoom("out", "zoom-out", l10n.t("Zoom out"))}${zoom("fit", "screen-normal", l10n.t("Fit to width"))}${zoom("in", "zoom-in", l10n.t("Zoom in"))}</div>`;
}

function section(impacts: FolderImpact[], diagram: Diagram, folder: number, codeOf: (id: string) => Code | undefined): string {
  const { boxes, arrows } = diagram;
  if (boxes.length === 0) {
    return "";
  }
  const heads = Array.from({ length: Math.max(...boxes.map((box) => box.step)) + 1 }, (_, step) => {
    const label = step === 0 ? l10n.t("Changed") : step === 1 ? l10n.t("Uses it directly") : l10n.t("{0} steps away", step);
    return `<h3 data-at="${step * (BOX.width + BOX.columnGap)},0">${escapeHtml(label)}</h3>`;
  }).join("");
  const marker = (name: string): string =>
    `<marker id="${name}${folder}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L8 4L0 8z"/></marker>`;
  const lines = arrows.map(({ from, to, fails }) =>
    `<path class="arrow${fails ? " fails" : ""}" data-from="${from}" data-to="${to}" marker-end="url(#${fails ? "bad" : "head"}${folder})" d="${arrowPath(boxes[from], boxes[to])}"/>`).join("");
  // In the order they are read: by column, from the top.
  const order = boxes.map((_, index) => index).sort((left, right) => boxes[left].step - boxes[right].step || boxes[left].y - boxes[right].y);
  const left = diagram.left === 0 ? "" : `<p class="note">${escapeHtml(diagram.left === 1
    ? l10n.t("1 more place is not drawn. The Impact view lists it.")
    : l10n.t("{0} more places are not drawn. The Impact view lists them.", diagram.left))}</p>`;
  return `<section>${impacts.length > 1 ? `<h2>${escapeHtml(impacts[folder].folderName)}</h2>` : ""}${left}
<div class="scroll"><div class="canvas" data-folder="${folder}" data-size="${diagram.width},${diagram.height + HEADING + 8}">${heads}
<svg width="${diagram.width}" height="${diagram.height + 4}" aria-hidden="true"><defs>${marker("head")}${marker("bad")}</defs>${lines}</svg>
${order.map((index) => boxHtml(boxes[index], index, codeOf(boxes[index].node.id))).join("")}</div></div></section>`;
}

function boxHtml(box: DiagramBox, index: number, code: Code | undefined): string {
  const { node } = box;
  const [line] = linesOf(box);
  const place = line === undefined ? node.file : `${node.file}:${line + 1}`;
  const name = node.name || path.posix.basename(node.file);
  // A method by its own name: a long class name would leave no room for it.
  const dot = node.name.lastIndexOf(".");
  const [owner, title] = dot > 0 ? [node.name.slice(0, dot), node.name.slice(dot + 1)] : ["", name];
  const what = box.step === 0 ? changeText(node) : box.fails ? l10n.t("import will fail") : "";
  const kind = box.step === 0 ? " changed" : box.fails ? " fails" : "";
  const icon = box.fails ? "error" : nodeIcon(node).id;
  const codeLabel = code ? l10n.t("Hide the code of {0}", name) : l10n.t("Show the code of {0}", name);
  const foldLabel = box.folded ? l10n.t("Show what uses {0} ({1})", name, box.users) : l10n.t("Hide what uses {0}", name);
  const rows = code && `<div class="code">${code.rows.map((row) =>
    `<button data-do="open" data-line="${row.line}" title="${escapeHtml(row.text)}"><span>${row.line + 1}</span><code>${escapeHtml(row.text)}</code></button>`).join("")
    || `<p>${escapeHtml(l10n.t("No longer in {0}", path.posix.basename(node.file)))}</p>`}${code.more > 0 ? `<p>${escapeHtml(l10n.t("and {0} more lines", code.more))}</p>` : ""}</div>`;
  return `<div class="box${kind}" data-box="${index}" data-id="${escapeHtml(node.id)}" data-at="${box.x},${box.y + HEADING},${box.height}">
<button class="title" data-do="open" title="${escapeHtml([name, what, place].filter(Boolean).join("\n"))}"><span class="name"><i class="codicon codicon-${escapeHtml(icon)}"></i><b>${escapeHtml(title)}</b></span>
<span class="sub">${what ? `<em>${escapeHtml(what)}</em>` : ""}${escapeHtml(owner ? `${path.posix.basename(place)} · ${owner}` : ending(place, what ? 16 : 34))}</span></button>
<button class="more" data-do="code" aria-expanded="${code !== undefined}" title="${escapeHtml(codeLabel)}" aria-label="${escapeHtml(codeLabel)}"><i class="codicon codicon-chevron-${code ? "up" : "down"}"></i></button>
${box.users === 0 ? "" : `<button class="fold" data-do="fold" aria-expanded="${!box.folded}" title="${escapeHtml(foldLabel)}" aria-label="${escapeHtml(foldLabel)}">${box.folded ? `+${box.users}` : "−"}</button>`}${rows ?? ""}</div>`;
}

/** The end of a long path says more than its start. */
function ending(place: string, room: number): string {
  if (place.length <= room) return place;
  const parts = place.split("/");
  let kept = parts.pop() as string;
  while (parts.length > 0 && kept.length + parts[parts.length - 1].length + 3 <= room) kept = `${parts.pop() as string}/${kept}`;
  return parts.length > 0 ? `…/${kept}` : kept;
}

const STYLES = `
body{margin:0;padding:0 20px 16px;color:var(--vscode-foreground);background:var(--vscode-editor-background);font:13px/1.4 var(--vscode-font-family,system-ui,sans-serif)}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:left}
button:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:1px}
header{position:sticky;left:0;top:0;z-index:3;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 16px;padding:12px 0;background:var(--vscode-editor-background)}
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:2px}.bar button{display:flex;align-items:center;gap:5px;border-radius:5px;padding:4px 7px}.bar button:hover,.more:hover{background:var(--vscode-toolbar-hoverBackground)}.gap{width:10px}
h1{font-size:16px;font-weight:600;margin:0}h2{font-size:13px;margin:16px 0 8px}h3{position:absolute;margin:0;font-size:11px;font-weight:600;color:var(--vscode-descriptionForeground)}
.note{margin:0 0 12px;color:var(--vscode-descriptionForeground)}
.scroll{overflow-x:auto;padding:2px 2px 12px}.canvas{position:relative}
svg{position:absolute;left:0;top:${HEADING}px;overflow:visible}
.arrow{fill:none;stroke:var(--vscode-descriptionForeground);stroke-width:1.4;opacity:.75}.arrow.fails{stroke:var(--vscode-list-errorForeground)}
marker path{fill:var(--vscode-descriptionForeground)}marker[id^=bad] path{fill:var(--vscode-list-errorForeground)}
.box{position:absolute;box-sizing:border-box;width:${BOX.width}px;background:var(--vscode-editorWidget-background);border:1px solid var(--vscode-contrastBorder,var(--vscode-widget-border,var(--vscode-panel-border)));border-radius:6px}
.box:hover{border-color:var(--vscode-focusBorder)}.box.changed{border-left:3px solid var(--vscode-intentumdiff-semanticChanges-root,var(--vscode-charts-blue))}.box.fails{border-color:var(--vscode-list-errorForeground)}
.title{box-sizing:border-box;width:calc(100% - 38px);height:${BOX.height - 2}px;display:flex;flex-direction:column;justify-content:center;gap:1px;padding:0 0 0 10px;border-radius:5px}
.name{display:flex;align-items:center;gap:6px;min-width:0}.name b,.sub,.code code{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.name b{font-weight:600}
.name i{font-size:14px;color:var(--vscode-symbolIcon-functionForeground,var(--vscode-foreground))}.fails .name i,.fails .sub em{color:var(--vscode-list-errorForeground)}
.sub{font-size:11px;color:var(--vscode-descriptionForeground)}.sub em{font-style:normal;color:var(--vscode-foreground)}.sub em::after{content:" · "}
.more{position:absolute;right:14px;top:11px;width:22px;height:22px;display:flex;align-items:center;justify-content:center;border-radius:5px}
.fold{position:absolute;right:-11px;top:12px;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;text-align:center;font-size:11px;line-height:18px;border-radius:10px;color:var(--vscode-badge-foreground);background:var(--vscode-badge-background);border:1px solid var(--vscode-contrastBorder,var(--vscode-editor-background))}
.code{border-top:1px solid var(--vscode-panel-border);padding:3px 0}.code button{display:flex;gap:8px;width:100%;height:${CODE_ROW}px;align-items:center;padding:0 10px;box-sizing:border-box}.code button:hover{background:var(--vscode-list-hoverBackground)}
.code span{min-width:20px;text-align:right;font-size:11px;color:var(--vscode-editorLineNumber-foreground)}.code code{font:11px var(--vscode-editor-font-family,monospace);color:inherit;background:none;padding:0}.code p{margin:0;height:${CODE_ROW}px;line-height:${CODE_ROW}px;padding:0 10px;font-size:11px;color:var(--vscode-descriptionForeground)}
.canvas.tracing .box:not(.on){opacity:.35}.canvas.tracing .arrow:not(.on){opacity:.12}.canvas.tracing .arrow.on{opacity:1;stroke-width:2}
@media (prefers-reduced-motion:no-preference){.box,.arrow{transition:opacity .12s}}
`;

const SCRIPT = `
const api = acquireVsCodeApi();
const main = document.querySelector('main');
const all = (query, within = main) => [...within.querySelectorAll(query)];
let scale = 0;
const fitting = () => Math.min(1, ...all('.canvas').map((c) => (c.parentElement.clientWidth - 6) / parseFloat(c.style.width)));
const zoom = (to) => { scale = Math.min(2, Math.max(.3, to)); for (const c of all('.canvas')) c.style.zoom = scale; };
// Positions go in here: the page's security policy refuses style attributes.
const arrange = () => {
  for (const c of all('.canvas')) { const [w, h] = c.dataset.size.split(','); c.style.width = w + 'px'; c.style.height = h + 'px'; }
  for (const item of all('[data-at]')) { const [x, y, h] = item.dataset.at.split(','); item.style.left = x + 'px'; item.style.top = y + 'px'; if (h) item.style.height = h + 'px'; }
};
const nameOf = (button) => { const box = button?.closest('.box'); return box && [box.closest('.canvas').dataset.folder, box.dataset.id, button.dataset.do, button.dataset.line].join('|'); };
window.addEventListener('message', ({ data }) => {
  if (main.dataset.shown === data.body) return;
  // The reader keeps their place, and the keyboard its button.
  const focused = nameOf(document.activeElement), scrolled = all('.scroll').map((s) => s.scrollLeft);
  main.innerHTML = data.body; main.dataset.shown = data.body; arrange();
  if (all('.canvas').length) zoom(scale || Math.max(.6, fitting()));
  all('.scroll').forEach((s, index) => { s.scrollLeft = scrolled[index] || 0; });
  if (focused) all('.box button').find((button) => nameOf(button) === focused)?.focus({ preventScroll: true });
});
document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const way = button.dataset.zoom, box = button.closest('.box');
  if (way) zoom(way === 'fit' ? fitting() : scale * (way === 'in' ? 1.2 : 1 / 1.2));
  else api.postMessage({ do: button.dataset.do, ...(box && { folder: +box.closest('.canvas').dataset.folder, id: box.dataset.id }), ...(button.dataset.line && { line: +button.dataset.line }) });
});
document.addEventListener('wheel', (event) => {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault(); zoom(scale * Math.exp(-event.deltaY / 400));
}, { passive: false });
// Pointing at a box shows what leads to it and what it leads to.
const clear = () => { for (const c of all('.tracing')) { c.classList.remove('tracing'); for (const item of all('.on', c)) item.classList.remove('on'); } };
const trace = (event) => {
  clear();
  const box = event.target.closest?.('.box'), canvas = box?.closest('.canvas');
  if (!canvas) return;
  const arrows = all('.arrow', canvas);
  const follow = (here, there) => {
    const met = new Set([box.dataset.box]);
    for (const id of met) for (const arrow of arrows) if (arrow.dataset[here] === id) { arrow.classList.add('on'); met.add(arrow.dataset[there]); }
    return met;
  };
  const met = new Set([...follow('from', 'to'), ...follow('to', 'from')]);
  for (const other of all('.box', canvas)) other.classList.toggle('on', met.has(other.dataset.box));
  canvas.classList.add('tracing');
};
main.addEventListener('mouseover', trace); main.addEventListener('mouseleave', clear);
main.addEventListener('focusin', (event) => { if (event.target.matches(':focus-visible')) trace(event); }); main.addEventListener('focusout', clear);
api.postMessage({ do: 'ready' });
`;

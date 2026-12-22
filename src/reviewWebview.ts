import * as vscode from "vscode";
import {
  buildEmptyReviewDashboardModel,
  isReviewWebviewMessage,
  renderDashboardHtml,
  renderPanelHtml,
  type ReviewDashboardModel,
  type ReviewPanelModel,
  type ReviewWebviewMessage,
} from "./reviewWebviewModel";

type MessageHandler = (message: ReviewWebviewMessage) => void | Promise<void>;

function disposeAll(disposables: vscode.Disposable[]): void {
  for (const disposable of disposables.splice(0)) {
    disposable.dispose();
  }
}

/**
 * The intent review page, hosted in the editor area. One panel at most: opening it again
 * reveals the existing tab. The side bar keeps the native Changes tree.
 */
export class ReviewOverviewPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  /** Listeners on the current panel only; disposed with it, so reopening does not pile them up. */
  private readonly panelDisposables: vscode.Disposable[] = [];

  constructor(
    private readonly getModel: () => ReviewDashboardModel,
    private readonly handleMessage: MessageHandler,
    private readonly handleVisibilityChange?: (visible: boolean) => void,
    private readonly extensionUri?: vscode.Uri,
  ) {}

  get visible(): boolean {
    return this.panel?.visible === true;
  }

  open(): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Active, false);
      return;
    }
    const codiconsRoot = this.extensionUri
      ? vscode.Uri.joinPath(this.extensionUri, "node_modules", "@vscode", "codicons", "dist")
      : undefined;
    const panel = vscode.window.createWebviewPanel(
      "intentumdiff.reviewOverview",
      "Intent Review",
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: codiconsRoot ? [codiconsRoot] : [],
      },
    );
    if (this.extensionUri) {
      panel.iconPath = {
        light: vscode.Uri.joinPath(this.extensionUri, "resources", "review-icon-light.svg"),
        dark: vscode.Uri.joinPath(this.extensionUri, "resources", "review-icon-dark.svg"),
      };
    }
    this.panel = panel;
    let lastVisible = panel.visible;
    this.panelDisposables.push(
      panel.webview.onDidReceiveMessage((message: unknown) => {
        if (isReviewWebviewMessage(message)) {
          void this.handleMessage(message);
        }
      }),
      // No re-render here: the page is retained while hidden and refresh() runs whenever the
      // review data changes, so rebuilding on focus would only reset scroll and expanded rows.
      // The event also fires for active-state changes, so report visibility only when it flips.
      panel.onDidChangeViewState(() => {
        if (panel.visible !== lastVisible) {
          lastVisible = panel.visible;
          this.handleVisibilityChange?.(lastVisible);
        }
      }),
      panel.onDidDispose(() => {
        if (this.panel === panel) {
          this.panel = undefined;
          disposeAll(this.panelDisposables);
        }
        this.handleVisibilityChange?.(false);
      }),
    );
    this.handleVisibilityChange?.(panel.visible);
    this.refresh();
  }

  refresh(): void {
    if (!this.panel) {
      return;
    }
    const nonce = createNonce();
    const codiconsUri = this.extensionUri
      ? this.panel.webview.asWebviewUri(
        vscode.Uri.joinPath(this.extensionUri, "node_modules", "@vscode", "codicons", "dist", "codicon.css"),
      ).toString()
      : undefined;
    this.panel.webview.html = renderDashboardHtml(this.getModel() ?? buildEmptyReviewDashboardModel(), {
      nonce,
      cspSource: this.panel.webview.cspSource,
      codiconsUri,
    });
  }

  dispose(): void {
    disposeAll(this.panelDisposables);
    this.panel?.dispose();
    this.panel = undefined;
  }
}

export class ReviewPanelWebviewController implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private currentModel: ReviewPanelModel | undefined;
  /** Listeners on the current panel only; disposed with it, so reopening does not pile them up. */
  private readonly panelDisposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly handleMessage: MessageHandler,
    private readonly onActiveChange: () => void = () => {},
  ) {}

  get activeModel(): ReviewPanelModel | undefined {
    return this.panel?.active ? this.currentModel : undefined;
  }

  open(model: ReviewPanelModel): void {
    this.currentModel = model;
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel(
        "intentumdiff.reviewPanel",
        "IntentumDiff Review",
        vscode.ViewColumn.Active,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
          localResourceRoots: [],
        },
      );
      this.panel.iconPath = {
        light: vscode.Uri.joinPath(this.extensionUri, "resources", "review-icon-light.svg"),
        dark: vscode.Uri.joinPath(this.extensionUri, "resources", "review-icon-dark.svg"),
      };
      const panel = this.panel;
      this.panelDisposables.push(
        this.panel.webview.onDidReceiveMessage((message: unknown) => {
          if (isReviewWebviewMessage(message)) {
            void this.handleMessage(message);
          }
        }),
        this.panel.onDidChangeViewState(() => this.onActiveChange()),
        this.panel.onDidDispose(() => {
          if (this.panel === panel) {
            this.panel = undefined;
            this.currentModel = undefined;
            disposeAll(this.panelDisposables);
          }
          this.onActiveChange();
        }),
      );
    } else {
      this.panel.reveal(vscode.ViewColumn.Active, false);
    }
    this.panel.title = `IntentumDiff: ${model.file.relativePath}`;
    this.render();
    this.onActiveChange();
  }

  postPanelCommand(
    command: "previousChange" | "nextChange" | "toggleRail" | "toggleEvidenceDrawer" | "setReviewView",
    reviewView?: string,
  ): void {
    void this.panel?.webview.postMessage({ command, reviewView });
  }

  refresh(model?: ReviewPanelModel): void {
    if (model) {
      this.currentModel = model;
    }
    this.render();
    this.onActiveChange();
  }

  dispose(): void {
    disposeAll(this.panelDisposables);
    this.panel?.dispose();
    this.panel = undefined;
    this.currentModel = undefined;
  }

  private render(): void {
    if (!this.panel || !this.currentModel) {
      return;
    }
    renderReviewPanelInto(this.panel.webview, this.currentModel, this.extensionUri);
  }
}

/** Render a review panel model into any webview (the review panel, or an image diff editor). */
export function renderReviewPanelInto(
  webview: vscode.Webview,
  model: ReviewPanelModel,
  extensionUri: vscode.Uri,
): void {
  const folderUri = vscode.Uri.parse(model.file.folderUri);
  const mediaUri = vscode.Uri.joinPath(extensionUri, "media");
  const codiconsRoot = vscode.Uri.joinPath(extensionUri, "node_modules", "@vscode", "codicons", "dist");
  webview.options = {
    enableScripts: true,
    localResourceRoots: [folderUri, mediaUri, codiconsRoot],
  };
  const nonce = createNonce();
  const highlightUri = webview
    .asWebviewUri(vscode.Uri.joinPath(mediaUri, "highlight", "highlight.min.js"))
    .toString();
  const codiconsUri = webview
    .asWebviewUri(vscode.Uri.joinPath(codiconsRoot, "codicon.css"))
    .toString();
  webview.html = renderPanelHtml(model, {
    nonce,
    cspSource: webview.cspSource,
    highlightUri,
    codiconsUri,
    resolveResourceUri: (resourcePath) => {
      if (/^vscode-resource:/u.test(resourcePath) || /^https?:/iu.test(resourcePath) || /^data:/iu.test(resourcePath)) {
        return resourcePath;
      }
      return webview.asWebviewUri(vscode.Uri.file(resourcePath)).toString();
    },
  });
}

export function createNonce(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let result = "";
  for (let index = 0; index < 32; index += 1) {
    result += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return result;
}

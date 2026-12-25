// A read-only editor for changed images: one tab per image, showing the engine's perceptual
// comparison (side by side, onion, swipe, difference, regions). The webview only renders the
// engine's artifacts; it does no image processing.
//
// Registered with priority "option": the default image preview stays the default, and this
// editor is offered under "Open With…" and used when a changed image is opened from the
// IntentumDiff Changes view.
import * as path from "path";
import * as vscode from "vscode";
import { IMAGE_DIFF_REOPEN_DEFAULT, renderImageDiffEmptyHtml } from "./imageDiffEditorHtml";
import { createNonce, renderReviewPanelInto } from "./reviewWebview";
import { isReviewWebviewMessage, type ReviewPanelModel, type ReviewWebviewMessage } from "./reviewWebviewModel";

export const IMAGE_DIFF_VIEW_TYPE = "intentumdiff.imageDiff";

export interface ImageDiffEditorHost {
  /** The review model for this image, or undefined when it isn't in the current review. */
  modelForUri(uri: vscode.Uri): Promise<ReviewPanelModel | undefined>;
  handleMessage(message: ReviewWebviewMessage): void | Promise<void>;
  compareRef(): string;
  /** An image editor was opened, closed, shown or hidden: see ImageDiffEditorProvider.visible. */
  onVisibilityChanged(): void;
}

interface OpenImageEditor {
  uri: vscode.Uri;
  panel: vscode.WebviewPanel;
  generation: number;
}

export class ImageDiffEditorProvider implements vscode.CustomReadonlyEditorProvider {
  private readonly editors = new Set<OpenImageEditor>();

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly host: ImageDiffEditorHost,
  ) {}

  /** Whether any image diff editor is on screen. The review keeps refreshing while one is, as
   *  it does for the Changes views and the dashboard, so the comparison never goes stale. */
  get visible(): boolean {
    for (const editor of this.editors) {
      if (editor.panel.visible) {
        return true;
      }
    }
    return false;
  }

  static register(extensionUri: vscode.Uri, host: ImageDiffEditorHost): {
    provider: ImageDiffEditorProvider;
    registration: vscode.Disposable;
  } {
    const provider = new ImageDiffEditorProvider(extensionUri, host);
    const registration = vscode.window.registerCustomEditorProvider(IMAGE_DIFF_VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    });
    return { provider, registration };
  }

  openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
    return { uri, dispose: () => {} };
  }

  async resolveCustomEditor(document: vscode.CustomDocument, panel: vscode.WebviewPanel): Promise<void> {
    const editor: OpenImageEditor = { uri: document.uri, panel, generation: 0 };
    this.editors.add(editor);
    panel.webview.options = { enableScripts: true, localResourceRoots: [] };
    panel.webview.onDidReceiveMessage((message: unknown) => {
      if ((message as { command?: unknown } | undefined)?.command === IMAGE_DIFF_REOPEN_DEFAULT) {
        void vscode.commands.executeCommand("vscode.openWith", document.uri, "default");
        return;
      }
      if (isReviewWebviewMessage(message)) {
        void this.host.handleMessage(message);
      }
    });
    panel.onDidDispose(() => {
      this.editors.delete(editor);
      this.host.onVisibilityChanged();
    });
    panel.onDidChangeViewState(() => this.host.onVisibilityChanged());
    // Opening one starts a review when none is running yet; its result re-renders this editor.
    this.host.onVisibilityChanged();
    await this.render(editor);
  }

  /**
   * Send next/previous to the image editor that has focus, so Alt+] / Alt+[ step through its
   * changed regions as they do in a text diff. Returns false when no image editor is active.
   */
  postToActive(command: "previousChange" | "nextChange"): boolean {
    for (const editor of this.editors) {
      if (editor.panel.active) {
        void editor.panel.webview.postMessage({ command });
        return true;
      }
    }
    return false;
  }

  /** Re-render every open image editor, e.g. when the engine's comparison arrives. */
  refreshAll(): void {
    for (const editor of this.editors) {
      void this.render(editor);
    }
  }

  private async render(editor: OpenImageEditor): Promise<void> {
    const generation = ++editor.generation;
    const model = await this.host.modelForUri(editor.uri);
    if (generation !== editor.generation || !this.editors.has(editor)) {
      return;
    }
    if (model) {
      renderReviewPanelInto(editor.panel.webview, model, this.extensionUri);
      return;
    }
    const nonce = createNonce();
    editor.panel.webview.options = { enableScripts: true, localResourceRoots: [] };
    editor.panel.webview.html = renderImageDiffEmptyHtml({
      fileName: path.basename(editor.uri.fsPath),
      ref: this.host.compareRef(),
      nonce,
      cspSource: editor.panel.webview.cspSource,
    });
  }
}

// The image diff editor's empty state: shown when the image isn't part of the current
// review (unchanged against the compared ref, outside the workspace, or no review yet).
//
// Pure and vscode-free so it is unit-testable. Theme-native: --vscode-* variables only.
import { escapeHtml } from "./reviewWebviewHtml";

export interface ImageDiffEmptyState {
  fileName: string;
  ref: string;
  nonce: string;
  cspSource: string;
}

export const IMAGE_DIFF_REOPEN_DEFAULT = "reopenWithDefault";

export function renderImageDiffEmptyHtml(state: ImageDiffEmptyState): string {
  const csp = [
    "default-src 'none'",
    `style-src ${state.cspSource} 'nonce-${state.nonce}'`,
    `script-src 'nonce-${state.nonce}'`,
  ].join("; ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(state.fileName)}</title>
<style nonce="${state.nonce}">
body{margin:0;padding:48px 24px;font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground);background:var(--vscode-editor-background)}
main{max-width:520px;margin:0 auto;display:flex;flex-direction:column;gap:12px}
h1{margin:0;font-size:1.3em;font-weight:600}
p{margin:0;color:var(--vscode-descriptionForeground);line-height:1.5}
code{font-family:var(--vscode-editor-font-family)}
button{align-self:flex-start;padding:4px 12px;border:1px solid var(--vscode-button-border, transparent);border-radius:2px;background:var(--vscode-button-background);color:var(--vscode-button-foreground);font:inherit;cursor:pointer}
button:hover{background:var(--vscode-button-hoverBackground)}
button:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:2px}
</style>
</head>
<body>
<main>
<h1>No changes to compare</h1>
<p><code>${escapeHtml(state.fileName)}</code> is the same as in <code>${escapeHtml(state.ref)}</code>, or it isn't part of the current IntentumDiff review.</p>
<button id="reopen" type="button">Open with the default image viewer</button>
</main>
<script nonce="${state.nonce}">
const vscode = acquireVsCodeApi();
document.getElementById("reopen").addEventListener("click", () => vscode.postMessage({ command: "${IMAGE_DIFF_REOPEN_DEFAULT}" }));
</script>
</body>
</html>`;
}

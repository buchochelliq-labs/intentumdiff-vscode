// Translatable runtime text. l10n.t(message, ...values) is vscode.l10n.t: VS Code looks the
// message up in l10n/bundle.l10n.<locale>.json and falls back to the English source. Where the
// API is missing (the vscode stand-ins in unit tests), the English text is formatted here, so
// behaviour and assertions are unchanged. `npm run l10n:export` regenerates
// l10n/bundle.l10n.json from these calls.
import * as vscode from "vscode";

// undefined/null print as they did in the template literals these calls replaced.
type Arg = string | number | boolean | undefined | null;

function format(message: string, args: Arg[]): string {
  return message.replace(/\{(\d+)\}/gu, (match, index: string) => {
    const position = Number(index);
    return position < args.length ? String(args[position]) : match;
  });
}

export const l10n = {
  t(message: string, ...args: Arg[]): string {
    const api = (vscode as { l10n?: { t?: (message: string, ...args: Array<string | number | boolean>) => string } }).l10n;
    return typeof api?.t === "function" ? api.t(message, ...args.map((arg) => typeof arg === "number" || typeof arg === "boolean" ? arg : String(arg))) : format(message, args);
  },
};

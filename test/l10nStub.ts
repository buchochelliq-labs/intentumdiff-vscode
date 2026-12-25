// What vscode.l10n.t does for an English user: fill {0}, {1}… with the arguments. For tests that
// fake the vscode module, or load extension modules with their own require.
export const l10nStub = {
  t: (message: string, ...args: unknown[]): string =>
    message.replace(/\{(\d+)\}/gu, (match, index: string) => (Number(index) < args.length ? String(args[Number(index)]) : match)),
};

/** The ./l10n module, for vm-loaded modules whose require map is built by hand. */
export const l10nModule = { l10n: l10nStub };

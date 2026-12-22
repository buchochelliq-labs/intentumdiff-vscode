import * as vscode from "vscode";
import { l10n } from "./l10n";
import { readTrustedValue } from "./config";
import {
  anthropicRequest,
  buildExplainPrompt,
  buildPromptInput,
  buildReleaseNarrativePrompt,
  explainCacheKey,
  openAiRequest,
  parseAnthropic,
  parseOpenAi,
  releaseNarrativeCacheKey,
  type IntentExplainInput,
  type ReleaseNarrativeInput,
  type IntentShareLevel,
} from "./intentLlmPrompt";

const SECRET_KEY = "intentumdiff.intentExplainerKey";
/** Origins (scheme://host[:port]) the user has allowed explainer traffic to. Consent is per
 *  origin: allowing api.anthropic.com says nothing about any other host. The earlier single
 *  boolean (`intentumdiff.intentExplainerConsent`) is no longer honoured. */
const CONSENT_ORIGINS_KEY = "intentumdiff.intentExplainerConsentOrigins";
const TIMEOUT_MS = 6000;

type Provider = "vscode-lm" | "anthropic" | "openai-compatible";
type ExplainerFailure = "no-key" | "auth" | "http" | "no-model" | "timeout" | "network";

/**
 * Opt-in, BYOK LLM intent explainer. Off by default; only runs for
 * behavior-affecting changes; caches by change facts; any failure/refusal
 * returns undefined so the deterministic explanation is used instead.
 *
 * Providers: `vscode-lm` (the user's GitHub Copilot via VS Code's Language Model
 * API — no key, native consent), `anthropic` (BYOK), `openai-compatible` (BYOK or
 * a local endpoint via baseUrl).
 */
export class IntentLlmExplainer {
  private readonly cache = new Map<string, string>();
  /** Origins declined this session: hovers fire often, so ask once, not on every hover. */
  private readonly declinedOrigins = new Set<string>();

  /** Failure kinds already shown this session: the reason is logged every time, the
   *  notification once, so hovers do not stack warnings. */
  private readonly reportedFailures = new Set<ExplainerFailure>();

  constructor(
    private readonly secrets: vscode.SecretStorage,
    private readonly globalState: vscode.Memento,
    private readonly log: (line: string) => void = () => {},
  ) {}

  /** Says why the LLM explanation fell back to the built-in one, instead of failing silently. */
  private reportFailure(kind: ExplainerFailure, detail: string): void {
    this.log(`Intent explainer: ${detail}. Showing the built-in explanation.`);
    if (this.reportedFailures.has(kind)) {
      return;
    }
    this.reportedFailures.add(kind);
    const actions = kind === "no-key" || kind === "auth" ? ["Set Key", "Open Settings"] : ["Open Settings"];
    void vscode.window.showWarningMessage(
      l10n.t("IntentumDiff: the LLM explainer couldn't explain this change: {0}. Showing the built-in explanation.", detail),
      ...actions,
    ).then((choice) => {
      if (choice === "Set Key") {
        void vscode.commands.executeCommand("intentumdiff.setIntentExplainerKey");
      } else if (choice === "Open Settings") {
        void vscode.commands.executeCommand("workbench.action.openSettings", "intentumdiff.intent");
      }
    });
  }

  private reportThrown(error: unknown, token: vscode.CancellationToken): void {
    // A hover closed mid-request cancels it: that is the user moving on, not a failure.
    if (token.isCancellationRequested) {
      return;
    }
    if (error instanceof Error && error.name === "AbortError") {
      this.reportFailure("timeout", `the model did not answer within ${TIMEOUT_MS / 1000} s`);
      return;
    }
    this.reportFailure("network", `the request failed (${error instanceof Error ? error.message : String(error)})`);
  }

  private config() {
    return vscode.workspace.getConfiguration("intentumdiff.intent");
  }

  isEnabled(): boolean {
    return this.config().get<string>("explainer", "deterministic") === "llm";
  }

  /** User settings only, like `intentumdiff.executable`: a repository's .vscode/settings.json
   *  must never choose where the explainer sends summaries and the stored API key. */
  private provider(): Provider {
    const value = readTrustedValue<string>(this.config(), "llm.provider", "vscode-lm");
    return value === "anthropic" || value === "openai-compatible" ? value : "vscode-lm";
  }

  private baseUrl(provider: Exclude<Provider, "vscode-lm">): string {
    const configured = readTrustedValue<string>(this.config(), "llm.baseUrl", "").trim();
    return (configured || defaultBaseUrl(provider)).replace(/\/+$/u, "");
  }

  /**
   * Effective privacy level for the payload. "full" (verbatim code) is only ever
   * honoured for a **local** endpoint; a cloud provider (or Copilot/vscode-lm) is
   * downgraded to "signatures" so raw source never leaves the machine.
   */
  private shareLevel(): IntentShareLevel {
    // Workspace Trust gates all identifier/source egress (#74): an untrusted
    // workspace is capped at privacy-safe facts regardless of configuration.
    if (!vscode.workspace.isTrusted) {
      return "facts";
    }
    const configured = this.config().get<string>("llm.codeSharing", "signatures");
    const level: IntentShareLevel = configured === "facts" || configured === "full" ? configured : "signatures";
    if (level !== "full") {
      return level;
    }
    const provider = this.provider();
    if (provider === "vscode-lm") {
      this.notifyDowngrade("the vscode-lm provider never receives raw source");
      return "signatures";
    }
    const baseUrl = this.baseUrl(provider);
    if (isLocalUrl(baseUrl)) {
      return "full";
    }
    this.notifyDowngrade(`${baseUrl} is not a local endpoint`);
    return "signatures";
  }

  /**
   * The silent full→signatures cap confused users (#74): surface it once per
   * session so the configured `full` visibly did not take effect.
   */
  private notifyDowngrade(reason: string): void {
    if (this.downgradeNotified) {
      return;
    }
    this.downgradeNotified = true;
    void vscode.window.showWarningMessage(
      l10n.t("IntentumDiff: codeSharing \"full\" was capped to \"signatures\" — {0}. Raw source is only ever sent to loopback endpoints.", reason),
    );
  }

  private downgradeNotified = false;

  /** Synchronous cache lookup for UI providers that can't await (e.g. hovers). */
  peekCache(input: IntentExplainInput): string | undefined {
    return this.cache.get(explainCacheKey(buildPromptInput(input, this.shareLevel()))) || undefined;
  }

  async setKey(): Promise<void> {
    const key = await vscode.window.showInputBox({
      title: l10n.t("IntentumDiff — LLM API key (BYOK)"),
      prompt: l10n.t("Stored securely in VS Code SecretStorage. Not needed for the Copilot (vscode-lm) provider or a keyless local endpoint."),
      password: true,
      ignoreFocusOut: true,
    });
    if (key) {
      await this.secrets.store(SECRET_KEY, key.trim());
      this.forgetFailures();
      void vscode.window.showInformationMessage(l10n.t("IntentumDiff: LLM API key saved to SecretStorage."));
    }
  }

  async clearKey(): Promise<void> {
    await this.secrets.delete(SECRET_KEY);
    await this.forgetConsent();
    void vscode.window.showInformationMessage(l10n.t("IntentumDiff: LLM API key cleared, and consent to send to any host revoked."));
  }

  async revokeConsent(): Promise<void> {
    const origins = this.allowedOrigins();
    await this.forgetConsent();
    void vscode.window.showInformationMessage(origins.length > 0
      ? `IntentumDiff: consent revoked for ${origins.join(", ")}. You will be asked again before anything is sent.`
      : "IntentumDiff: no host had consent. You will be asked before anything is sent.");
  }

  private allowedOrigins(): string[] {
    const stored = this.globalState.get<unknown>(CONSENT_ORIGINS_KEY);
    return Array.isArray(stored) ? stored.filter((value): value is string => typeof value === "string") : [];
  }

  /**
   * A declined or failed request is cached as "" so a hover doesn't retry it on every
   * render. Once consent or the key changes, those changes deserve another try.
   */
  private forgetFailures(): void {
    for (const [key, text] of this.cache) {
      if (text === "") {
        this.cache.delete(key);
      }
    }
  }

  private async forgetConsent(): Promise<void> {
    this.declinedOrigins.clear();
    this.forgetFailures();
    await this.globalState.update(CONSENT_ORIGINS_KEY, undefined);
  }

  /** Returns a one-sentence LLM explanation, or undefined to fall back to deterministic. */
  async explain(input: IntentExplainInput, token: vscode.CancellationToken): Promise<string | undefined> {
    // Only enrich behavior-affecting changes (bounds cost/noise).
    if (!this.isEnabled() || input.risk !== "behavior") {
      return undefined;
    }
    const promptInput = buildPromptInput(input, this.shareLevel());
    const cacheKey = explainCacheKey(promptInput);
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) {
      return cached || undefined;
    }
    try {
      const provider = this.provider();
      const prompt = buildExplainPrompt(promptInput);
      const text = provider === "vscode-lm"
        ? await this.viaVscodeLm(prompt, token)
        : await this.viaFetch(provider, prompt, token);
      this.cache.set(cacheKey, text ?? "");
      return text;
    } catch (error) {
      this.reportThrown(error, token);
      return undefined;
    }
  }

  /**
   * Opt-in AI-drafted release narrative from the already-derived release notes.
   * Sends only the locally-derived note buckets — never source code. Any failure /
   * disabled / empty state returns undefined so the deterministic notes stand alone.
   */
  async draftReleaseNarrative(notes: ReleaseNarrativeInput, token: vscode.CancellationToken): Promise<string | undefined> {
    if (!this.isEnabled()) {
      return undefined;
    }
    if (notes.behavior.length + notes.internal.length + notes.guardrails.length === 0) {
      return undefined;
    }
    // The note buckets carry identifiers (symbol names). At the "facts" tier —
    // configured or forced by an untrusted workspace — identifiers may not be
    // shared with any model, so the deterministic notes stand alone (#74).
    if (this.shareLevel() === "facts") {
      return undefined;
    }
    const cacheKey = releaseNarrativeCacheKey(notes);
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) {
      return cached || undefined;
    }
    try {
      const provider = this.provider();
      const prompt = buildReleaseNarrativePrompt(notes);
      const text = provider === "vscode-lm"
        ? await this.viaVscodeLm(prompt, token)
        : await this.viaFetch(provider, prompt, token);
      this.cache.set(cacheKey, text ?? "");
      return text;
    } catch (error) {
      this.reportThrown(error, token);
      return undefined;
    }
  }

  private async viaVscodeLm(prompt: string, token: vscode.CancellationToken): Promise<string | undefined> {
    if (!vscode.lm?.selectChatModels) {
      this.reportFailure("no-model", "this VS Code has no Language Model API");
      return undefined;
    }
    const family = this.config().get<string>("llm.model", "").trim();
    const models = await vscode.lm.selectChatModels({ vendor: "copilot", ...(family ? { family } : {}) });
    if (models.length === 0) {
      this.reportFailure("no-model", family
        ? `no Copilot chat model "${family}" is available`
        : "no Copilot chat model is available (is GitHub Copilot installed and signed in?)");
      return undefined;
    }
    const response = await models[0].sendRequest(
      [vscode.LanguageModelChatMessage.User(prompt)],
      {},
      token,
    );
    let text = "";
    for await (const chunk of response.text) {
      text += chunk;
    }
    return text.trim() || undefined;
  }

  private async viaFetch(
    provider: Exclude<Provider, "vscode-lm">,
    prompt: string,
    token: vscode.CancellationToken,
  ): Promise<string | undefined> {
    const config = this.config();
    const baseUrl = this.baseUrl(provider);
    const model = config.get<string>("llm.model", "").trim() || defaultModel(provider);
    const isLocal = isLocalUrl(baseUrl);
    const key = await this.secrets.get(SECRET_KEY);
    if (!isLocal && provider === "anthropic" && !key) {
      this.reportFailure("no-key", "no Anthropic API key is stored (run 'IntentumDiff: Set Intent Explainer Key')");
      return undefined;
    }
    if (!isLocal && !(await this.ensureConsent(baseUrl, Boolean(key)))) {
      return undefined;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const cancel = token.onCancellationRequested(() => controller.abort());
    try {
      const url = provider === "anthropic" ? `${baseUrl}/v1/messages` : `${baseUrl}/v1/chat/completions`;
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (provider === "anthropic") {
        if (key) {
          headers["x-api-key"] = key;
        }
        headers["anthropic-version"] = "2023-06-01";
      } else if (key) {
        headers.authorization = `Bearer ${key}`;
      }
      const body = provider === "anthropic" ? anthropicRequest(prompt, model) : openAiRequest(prompt, model);
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        const status = `${consentOrigin(baseUrl)} answered HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
        this.reportFailure(response.status === 401 || response.status === 403 ? "auth" : "http",
          response.status === 401 || response.status === 403 ? `${status}; check the API key` : status);
        return undefined;
      }
      const json = await response.json();
      return provider === "anthropic" ? parseAnthropic(json) : parseOpenAi(json);
    } finally {
      clearTimeout(timeout);
      cancel.dispose();
    }
  }

  /** Consent before anything leaves the machine (cloud only), asked once per origin. A new
   *  host is a new question; a decline holds for the rest of the session. */
  private async ensureConsent(baseUrl: string, sendsKey: boolean): Promise<boolean> {
    const origin = consentOrigin(baseUrl);
    if (this.allowedOrigins().includes(origin)) {
      return true;
    }
    if (this.declinedOrigins.has(origin)) {
      return false;
    }
    const choice = await vscode.window.showWarningMessage(
      l10n.t("Send change summaries to {0}?", origin),
      {
        modal: true,
        detail: `IntentumDiff will send a structured summary of each change (symbol names, types and shape, NOT the source code)${sendsKey ? " and your stored API key" : ""} to ${origin} to explain its intent. You will be asked again for any other host. Revoke with 'IntentumDiff: Revoke LLM Consent'.`,
      },
      "Allow",
    );
    if (choice === "Allow") {
      await this.globalState.update(CONSENT_ORIGINS_KEY, [...this.allowedOrigins(), origin]);
      return true;
    }
    this.declinedOrigins.add(origin);
    return false;
  }
}

/**
 * Whether a base URL points at a local/self-hosted endpoint (nothing leaves the machine).
 * Loopback only (#74): exact `localhost`, any 127.0.0.0/8 address, or `[::1]`.
 * `0.0.0.0` is rejected (binds all interfaces; not a guarantee of locality), and
 * dotted hostnames like `localhost.evil.com` never match the exact-host rule.
 */
/** The scheme, host and port a base URL sends to: what consent is granted for. */
export function consentOrigin(baseUrl: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return baseUrl;
  }
}

function isLocalUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === "localhost" || host === "::1" || host === "[::1]") {
    return true;
  }
  const octets = host.split(".");
  return octets.length === 4 && octets[0] === "127" && octets.every((o) => /^\d{1,3}$/u.test(o) && Number(o) <= 255);
}

function defaultBaseUrl(provider: Exclude<Provider, "vscode-lm">): string {
  return provider === "anthropic" ? "https://api.anthropic.com" : "https://api.openai.com";
}

function defaultModel(provider: Exclude<Provider, "vscode-lm">): string {
  return provider === "anthropic" ? "claude-haiku-4-5-20251001" : "gpt-4o-mini";
}

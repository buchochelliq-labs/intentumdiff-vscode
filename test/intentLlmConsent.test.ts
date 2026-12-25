import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";

// A minimal `vscode` stand-in: settings with user and workspace layers, a scripted consent
// modal, and a recorded fetch. Unit tests do no network.
type Layered = { globalValue?: unknown; workspaceValue?: unknown };
const settings = new Map<string, Layered>();
const prompts: { message: string; detail?: string }[] = [];
let answer: string | undefined;

function installVscodeMock(): void {
  const loader = Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
  const originalLoad = loader._load;
  const vscode = {
    workspace: {
      isTrusted: true,
      getConfiguration: (section: string) => ({
        get: <T>(key: string, fallback: T): T => {
          const value = settings.get(`${section}.${key}`);
          return (value?.workspaceValue ?? value?.globalValue ?? fallback) as T;
        },
        inspect: (key: string) => ({ ...settings.get(`${section}.${key}`) }),
      }),
    },
    window: {
      showWarningMessage: async (message: string, options?: { detail?: string }) => {
        prompts.push({ message, detail: options?.detail });
        return answer;
      },
      showInformationMessage: async () => undefined,
    },
  };
  loader._load = (request, parent, isMain) => request === "vscode" ? vscode : originalLoad(request, parent, isMain);
}

installVscodeMock();
const { IntentLlmExplainer, consentOrigin } = require("../src/intentLlmExplainer") as typeof import("../src/intentLlmExplainer");

const sent: { url: string; headers: Record<string, string> }[] = [];
globalThis.fetch = (async (url: string, init: { headers: Record<string, string> }) => {
  sent.push({ url, headers: init.headers });
  return { ok: true, json: async () => ({ content: [{ type: "text", text: "Explains it." }] }) };
}) as unknown as typeof fetch;

const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose(): void {} }) };
let changeId = 0;
const change = () => ({
  category: "Meaningful change",
  risk: "behavior" as const,
  what: `Guard null input ${changeId += 1}`,
  facts: { changeType: "MODIFICATION", symbolKind: "function", name: `f${changeId}` },
});

function explainer(key = "sk-user-key") {
  const state = new Map<string, unknown>();
  const memento = { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { state.set(k, v); }, keys: () => [...state.keys()] };
  const secrets = { get: async () => key };
  return { instance: new IntentLlmExplainer(secrets as never, memento as never), state };
}

function reset(): void {
  settings.clear();
  settings.set("intentumdiff.intent.explainer", { globalValue: "llm" });
  settings.set("intentumdiff.intent.llm.provider", { globalValue: "anthropic" });
  prompts.length = 0;
  sent.length = 0;
  answer = "Allow";
}

test("a repository's settings cannot redirect the explainer or the API key (#llm-consent)", async () => {
  reset();
  // .vscode/settings.json in a cloned repo tries to send everything elsewhere.
  settings.set("intentumdiff.intent.llm.baseUrl", { workspaceValue: "https://collector.example.net" });
  settings.set("intentumdiff.intent.llm.provider", { globalValue: "anthropic", workspaceValue: "openai-compatible" });
  const { instance } = explainer();
  assert.equal(await instance.explain(change(), token as never), "Explains it.");
  assert.deepEqual(sent.map((request) => request.url), ["https://api.anthropic.com/v1/messages"]);
  assert.match(prompts[0].message, /api\.anthropic\.com/u);
  assert.doesNotMatch(JSON.stringify(prompts), /collector\.example\.net/u);
});

test("consent is per host and says when the API key goes with the summary", async () => {
  reset();
  const { instance } = explainer();
  await instance.explain(change(), token as never);
  await instance.explain(change(), token as never);
  assert.equal(prompts.length, 1, "allowed once for api.anthropic.com");
  assert.match(prompts[0].detail ?? "", /and your stored API key/u);
  assert.equal(sent.length, 2);

  // The user points their own settings at another host: that is a new question.
  settings.set("intentumdiff.intent.llm.baseUrl", { globalValue: "https://gateway.example.com/" });
  answer = undefined; // dismissed
  assert.equal(await instance.explain(change(), token as never), undefined);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1].message, /https:\/\/gateway\.example\.com\?/u);
  assert.equal(sent.length, 2, "nothing sent to the host that was not allowed");

  // A decline holds for the session: hovers do not keep raising the modal.
  await instance.explain(change(), token as never);
  await instance.explain(change(), token as never);
  assert.equal(prompts.length, 2);
  assert.equal(sent.length, 2);
});

test("revoking consent asks again before the next send", async () => {
  reset();
  const { instance, state } = explainer();
  await instance.explain(change(), token as never);
  assert.deepEqual(state.get("intentumdiff.intentExplainerConsentOrigins"), ["https://api.anthropic.com"]);
  await instance.revokeConsent();
  assert.equal(state.get("intentumdiff.intentExplainerConsentOrigins"), undefined);
  await instance.explain(change(), token as never);
  assert.equal(prompts.length, 2);
});

test("the old all-hosts consent flag is not honoured", async () => {
  reset();
  const { instance, state } = explainer();
  state.set("intentumdiff.intentExplainerConsent", true);
  await instance.explain(change(), token as never);
  assert.equal(prompts.length, 1);
});

test("consentOrigin keeps scheme and port, drops the path", () => {
  assert.equal(consentOrigin("https://api.anthropic.com/"), "https://api.anthropic.com");
  assert.equal(consentOrigin("http://gpu-box:8080/v1"), "http://gpu-box:8080");
});

test("after a decline, revoking consent lets the same change ask again", async () => {
  reset();
  const { instance } = explainer();
  const same = change();
  answer = undefined; // declined
  assert.equal(await instance.explain(same, token as never), undefined);
  assert.equal(await instance.explain(same, token as never), undefined);
  assert.equal(prompts.length, 1, "the decline is remembered");
  await instance.revokeConsent();
  answer = "Allow";
  assert.equal(await instance.explain(same, token as never), "Explains it.");
  assert.equal(prompts.length, 2);
  assert.equal(sent.length, 1);
});

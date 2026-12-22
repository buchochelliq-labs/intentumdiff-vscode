import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";

// A minimal `vscode`: user settings, recorded warnings/commands, a scripted Copilot model list.
const settings = new Map<string, unknown>();
const warnings: { message: string; actions: string[] }[] = [];
let models: unknown[] = [];

function installVscodeMock(): void {
  const loader = Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
  const originalLoad = loader._load;
  const vscode = {
    workspace: {
      isTrusted: true,
      getConfiguration: (section: string) => ({
        get: <T>(key: string, fallback: T): T => (settings.get(`${section}.${key}`) ?? fallback) as T,
        inspect: (key: string) => ({ globalValue: settings.get(`${section}.${key}`) }),
      }),
    },
    window: {
      showWarningMessage: (message: string, ...rest: unknown[]) => {
        const actions = rest.filter((item): item is string => typeof item === "string");
        warnings.push({ message, actions });
        return Promise.resolve(actions.includes("Allow") ? "Allow" : undefined);
      },
      showInformationMessage: async () => undefined,
    },
    commands: { executeCommand: async () => undefined },
    lm: { selectChatModels: async () => models },
    LanguageModelChatMessage: { User: (text: string) => text },
  };
  loader._load = (request, parent, isMain) => request === "vscode" ? vscode : originalLoad(request, parent, isMain);
}

installVscodeMock();
const { IntentLlmExplainer } = require("../src/intentLlmExplainer") as typeof import("../src/intentLlmExplainer");

let respond: () => Promise<unknown> = async () => ({ ok: true, json: async () => ({ content: [{ type: "text", text: "ok" }] }) });
globalThis.fetch = (async () => respond()) as unknown as typeof fetch;

const liveToken = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose(): void {} }) };
let changeId = 0;
const change = () => ({ category: "Meaningful change", risk: "behavior" as const, what: `Guard ${changeId += 1}`, facts: { changeType: "MODIFICATION", symbolKind: "function", name: `f${changeId}` } });

function setup(provider: string, key?: string) {
  settings.clear();
  settings.set("intentumdiff.intent.explainer", "llm");
  settings.set("intentumdiff.intent.llm.provider", provider);
  warnings.length = 0;
  const state = new Map<string, unknown>([["intentumdiff.intentExplainerConsentOrigins", ["https://api.anthropic.com", "https://api.openai.com"]]]);
  const memento = { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { state.set(k, v); } };
  const log: string[] = [];
  const explainer = new IntentLlmExplainer({ get: async () => key } as never, memento as never, (line) => log.push(line));
  return { explainer, log };
}

test("a missing Anthropic key is reported once, with Set Key, and logged each time (#llm-failures)", async () => {
  const { explainer, log } = setup("anthropic");
  assert.equal(await explainer.explain(change(), liveToken as never), undefined);
  assert.equal(await explainer.explain(change(), liveToken as never), undefined);
  assert.equal(warnings.length, 1, "one notification per kind per session");
  assert.match(warnings[0].message, /no Anthropic API key is stored/u);
  assert.deepEqual(warnings[0].actions, ["Set Key", "Open Settings"]);
  assert.equal(log.length, 2);
});

test("a rejected key names the host and status; a server error is reported separately", async () => {
  const { explainer } = setup("anthropic", "sk-bad");
  respond = async () => ({ ok: false, status: 401, statusText: "Unauthorized" });
  await explainer.explain(change(), liveToken as never);
  assert.match(warnings[0].message, /https:\/\/api\.anthropic\.com answered HTTP 401 Unauthorized; check the API key/u);
  assert.deepEqual(warnings[0].actions, ["Set Key", "Open Settings"]);
  respond = async () => ({ ok: false, status: 503, statusText: "Service Unavailable" });
  await explainer.explain(change(), liveToken as never);
  assert.match(warnings[1].message, /HTTP 503/u);
  assert.deepEqual(warnings[1].actions, ["Open Settings"]);
});

test("no Copilot model is reported", async () => {
  models = [];
  const { explainer } = setup("vscode-lm");
  await explainer.explain(change(), liveToken as never);
  assert.match(warnings[0].message, /no Copilot chat model is available/u);
});

test("a timeout is reported, but a hover closed mid-request is not", async () => {
  const { explainer } = setup("openai-compatible");
  respond = async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); };
  await explainer.explain(change(), { ...liveToken, isCancellationRequested: true } as never);
  assert.equal(warnings.length, 0, "the user moved on; nothing to report");
  await explainer.explain(change(), liveToken as never);
  assert.match(warnings[0].message, /did not answer within 6 s/u);
});

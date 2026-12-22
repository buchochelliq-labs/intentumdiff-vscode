# Choose how intent is explained

Every change in a review gets a short **what**, **why** and **risk**. You choose who writes
that text.

| Explainer | Setting | What leaves your machine |
|---|---|---|
| **Built-in** (default) | `intentumdiff.intent.explainer`: `deterministic` | Nothing. Rule-based text from the engine's facts. |
| **VS Code language model** | `llm` with provider `vscode-lm` | A fact sheet, through a model you already use in VS Code (for example Copilot). |
| **Your own key** | `llm` with provider `anthropic` or `openai-compatible` | A fact sheet, sent to the endpoint you configure. |

With a language model, `intentumdiff.intent.llm.codeSharing` sets how much it may see:

- **`facts`**: counts, enums and flags only. No names, no code.
- **`signatures`** (default): symbol and type names plus structural facts. No function
  bodies or literals.
- **`full`**: verbatim source. Allowed only for a local endpoint such as Ollama or LM Studio.

Keys are stored in VS Code's SecretStorage, never in `settings.json`. You are asked before
the first request goes to a cloud endpoint.

[Choose an explainer](command:workbench.action.openSettings?%22intentumdiff.intent%22)
· [Set a key](command:intentumdiff.setIntentExplainerKey)

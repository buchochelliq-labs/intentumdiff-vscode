// package.json with its %key% placeholders resolved from package.nls.json, the way VS Code shows
// it to an English user. Tests that check user-facing manifest text read it through this.
import { readFileSync } from "node:fs";
import * as path from "node:path";

const root = path.join(__dirname, "..", "..");

export function englishStrings(): Record<string, string> {
  return JSON.parse(readFileSync(path.join(root, "package.nls.json"), "utf8")) as Record<string, string>;
}

function resolve(value: unknown, strings: Record<string, string>): unknown {
  if (typeof value === "string") {
    const match = /^%([^%]+)%$/u.exec(value);
    return match && strings[match[1]] !== undefined ? strings[match[1]] : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolve(item, strings));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item, strings)]));
  }
  return value;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function loadManifest(): any {
  return resolve(JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")), englishStrings());
}

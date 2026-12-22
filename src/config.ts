import * as path from "path";
import { existsSync } from "fs";

import type { LiveServerSettings } from "./types";

interface ConfigurationInspection<T> {
  defaultValue?: T;
  globalValue?: T;
  workspaceValue?: T;
  workspaceFolderValue?: T;
}

export type SettingWriteScope = "workspaceFolder" | "workspace" | "global";

/** Where a toggle must write so the new value actually takes effect: the most specific scope
 *  that already defines the setting. Writing user settings under a workspace value would
 *  change nothing while the UI reports the change. */
export function settingWriteScope(inspection: ConfigurationInspection<unknown> | undefined): SettingWriteScope {
  if (inspection?.workspaceFolderValue !== undefined) {
    return "workspaceFolder";
  }
  if (inspection?.workspaceValue !== undefined) {
    return "workspace";
  }
  return "global";
}

interface ConfigurationReader {
  get<T>(section: string, defaultValue: T): T;
  inspect?<T>(section: string): ConfigurationInspection<T> | undefined;
}

function cleanExecutable(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

export function readTrustedValue<T>(
  config: ConfigurationReader,
  section: string,
  defaultValue: T,
): T {
  const inspected = config.inspect?.<T>(section);
  if (inspected !== undefined) {
    return inspected.globalValue ?? inspected.defaultValue ?? defaultValue;
  }
  return config.get(section, defaultValue);
}

export function readTrustedExecutable(config: ConfigurationReader): string {
  const inspected = config.inspect?.<string>("executable");
  if (inspected !== undefined) {
    return (
      cleanExecutable(inspected.globalValue)
      ?? cleanExecutable(inspected.defaultValue)
      ?? "intentumdiff"
    );
  }
  return (
    cleanExecutable(config.get("executable", "intentumdiff"))
    ?? "intentumdiff"
  );
}

export function readTrustedSchemaFetchMode(
  config: ConfigurationReader,
): LiveServerSettings["schemaFetchMode"] {
  const value = readTrustedValue<LiveServerSettings["schemaFetchMode"]>(
    config,
    "schemas.fetchMode",
    "cache-only",
  );
  return value === "auto" || value === "off" ? value : "cache-only";
}

export function readTrustedSchemaAllowPrivateHosts(config: ConfigurationReader): boolean {
  return readTrustedValue<boolean>(config, "schemas.allowPrivateHosts", false) === true;
}

export type LiveServerEngine = "auto" | "native" | "python";

export function normalizeLiveServerEngine(value: unknown): LiveServerEngine {
  return value === "native" || value === "python" ? value : "auto";
}

/** The bundled native live-server binary inside the installed extension (`<ext>/native/`), or
 *  undefined when the extension shipped without it. The binary discovers its parsers from the
 *  exe-adjacent `native/wasm/` on its own, so bundling needs zero configuration. */
export function bundledLiveServerPath(
  extensionPath: string,
  exists: (p: string) => boolean = existsSync,
): string | undefined {
  const exe = process.platform === "win32"
    ? "intentumdiff-live-server.exe"
    : "intentumdiff-live-server";
  const candidate = path.join(extensionPath, "native", exe);
  return exists(candidate) ? candidate : undefined;
}

export type LiveServerLaunch =
  | { kind: "native"; executable: string }
  | { kind: "python" };

/** Platforms (`<process.platform>-<process.arch>`) with a *published*, verified native
 *  live-server release. 0.0.3 still publishes none (live-server#25: CI artifacts only), so
 *  `auto` uses the Python runtime everywhere rather than defaulting to a binary users cannot
 *  get. Add a platform here only once its release asset is published (vscode#21). */
export const VERIFIED_NATIVE_PLATFORMS: readonly string[] = [];

export function currentPlatformKey(): string {
  return `${process.platform}-${process.arch}`;
}

/** Explicit executables win, then an explicit engine, then a bundled native server.
 *  `auto` without a bundle selects the external Rust server only on a platform with a
 *  verified native release, and the Python runtime elsewhere. */
export function chooseLiveServerLaunch(
  rawExecutable: string,
  engine: LiveServerEngine,
  bundledPath: string | undefined,
  platformKey: string = currentPlatformKey(),
  verifiedPlatforms: readonly string[] = VERIFIED_NATIVE_PLATFORMS,
): LiveServerLaunch {
  if (rawExecutable !== "intentumdiff") {
    return engine === "python"
      ? { kind: "python" }
      : { kind: "native", executable: rawExecutable };
  }
  if (engine === "python") {
    return { kind: "python" };
  }
  if (bundledPath) {
    return { kind: "native", executable: bundledPath };
  }
  if (engine === "auto" && !verifiedPlatforms.includes(platformKey)) {
    return { kind: "python" };
  }
  return { kind: "native", executable: "intentumdiff-live-server" };
}

/** What `ensure()` decided at spawn time — carried into failure handling so ENOENT advice
 *  matches what was actually launched (a user override vs the bundle vs the python CLI). */
export interface LiveServerLaunchContext {
  kind: "native" | "python";
  /** True when `intentumdiff.executable` is set to something other than the default. */
  userOverride: boolean;
  bundledPath?: string;
}

export interface LiveServerFailureDetails {
  message: string;
  toast: string;
  suggestedExecutable?: string;
  /** Offer a toast action that clears `intentumdiff.executable` so the bundled engine takes over. */
  offerBundledFallback?: boolean;
  /** Offer a toast action that copies this install command (the engine was not found). */
  installCommand?: string;
}

/** Spawn-ENOENT guidance, context-aware (issue 100 Phase C). Three distinct situations get
 *  three distinct fixes: a missing USER override points at the setting (and the bundled
 *  engine when we ship one — never at the .venv, which would be a downgrade); a missing
 *  bundle means a broken install; a missing python CLI means the workspace .venv. */
/** The Python runtime ships only as a pre-release (0.0.3b5): there is no installable stable
 *  release (0.0.1 is yanked), so plain `pip install` cannot pick it and the advice names `--pre`. */
export const PYTHON_INSTALL_COMMAND = "pip install --pre intentumdiff-python";

export function enoentFailureDetails(
  executable: string,
  launch: LiveServerLaunchContext,
  venvCandidate: string | undefined,
): LiveServerFailureDetails {
  // A freshly installed engine is only on VS Code's PATH after VS Code restarts (a window
  // reload keeps the old environment), so say so rather than "reload the window".
  const restart = "Then run 'IntentumDiff: Restart LiveServer'; if it is still not found, restart VS Code so it sees the new PATH.";
  if (launch.userOverride) {
    const fix = launch.bundledPath !== undefined
      ? "Remove the 'intentumdiff.executable' setting to use the extension's bundled engine, or point it at an existing executable."
      : "Point the 'intentumdiff.executable' setting at an existing executable.";
    return {
      message: `The configured IntentumDiff executable does not exist: ${executable}. ${fix} ${restart}`,
      toast: "IntentumDiff: the configured 'intentumdiff.executable' was not found.",
      offerBundledFallback: launch.bundledPath !== undefined,
    };
  }
  if (launch.kind === "native") {
    if (!launch.bundledPath) {
      return {
        message: `Could not find the external Rust server '${executable}'. Install intentumdiff-live-server with its verified wasm components, or set 'intentumdiff.executable' to its absolute path. ${restart}`,
        toast: "IntentumDiff: external Rust server not found.",
      };
    }
    return {
      message: `The bundled IntentumDiff engine is missing: ${executable}. Reinstall the IntentumDiff extension, or set 'intentumdiff.liveServer.engine' to 'python'. ${restart}`,
      toast: "IntentumDiff: the bundled engine is missing — reinstall the extension.",
    };
  }
  const install = venvCandidate !== undefined
    ? `Install IntentumDiff into the workspace .venv with '${PYTHON_INSTALL_COMMAND}' (expected at ${venvCandidate}), or set 'intentumdiff.executable' to an absolute path.`
    : `Install IntentumDiff with '${PYTHON_INSTALL_COMMAND}', then set 'intentumdiff.executable' to an absolute path.`;
  return {
    message: `Could not find '${executable}' on VS Code's PATH. ${install} ${restart}`,
    toast: "IntentumDiff was not found — install it or set 'intentumdiff.executable'.",
    suggestedExecutable: venvCandidate,
    installCommand: PYTHON_INSTALL_COMMAND,
  };
}

export function debounceSeconds(settings: Pick<LiveServerSettings, "debounceMs">): string {
  return Math.max(settings.debounceMs, 0) / 1000 + "";
}

export function buildLiveServerArgs(
  workspaceRoot: string,
  settings: LiveServerSettings,
): string[] {
  const args = [
    "live-server",
    workspaceRoot,
    "--stdio",
    "--ref",
    settings.ref,
    "--debounce",
    debounceSeconds(settings),
  ];
  if (settings.fuel !== undefined && settings.fuel !== null && settings.fuel !== "") {
    args.push("--fuel", String(settings.fuel));
  }
  return args;
}

export function buildLiveServerEnv(settings: LiveServerSettings): NodeJS.ProcessEnv {
  const ttlSeconds = Math.max(0, Math.round(settings.schemaCacheTtlHours * 60 * 60));
  return {
    INTENTUMDIFF_SCHEMA_FETCH: settings.schemaFetchMode,
    INTENTUMDIFF_SCHEMA_CACHE_TTL_SECONDS: String(ttlSeconds),
    INTENTUMDIFF_SCHEMA_ALLOW_PRIVATE_HOSTS: settings.schemaAllowPrivateHosts ? "1" : "0",
  };
}

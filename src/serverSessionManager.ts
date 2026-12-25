// LiveServer session lifecycle, extracted from PysdController (issue #79
// stage 2). Owns the per-folder session map: spawning the LiveServer process
// transport, wiring protocol events back to the host, and disposal. Failure
// UX (review-tree marking, toasts) stays in the controller via onFailure.
import * as vscode from "vscode";
import {
  buildLiveServerArgs,
  buildLiveServerEnv,
  bundledLiveServerPath,
  chooseLiveServerLaunch,
  enoentFailureDetails,
  type LiveServerFailureDetails,
  type LiveServerLaunchContext,
} from "./config";
import {
  readLiveServerEngine,
  readLiveServerRawExecutable,
  resolveExecutableForFolder,
  settingsForFolder,
  workspaceVenvIntentumDiffCandidates,
} from "./extensionSettings";
import { ProcessLineTransport } from "./processTransport";
import {
  LiveServerClient,
  type AssetDiffEnvelope,
  type DiffResultEnvelope,
  type ReviewFileEnvelope,
  type ReviewResultEnvelope,
} from "./protocol";
import type { LiveServerSettings } from "./types";

export interface ServerSession {
  folder: vscode.WorkspaceFolder;
  client: LiveServerClient;
  transport: ProcessLineTransport;
  /** Monotonic identity of this session within the manager. */
  generation: number;
}

export type { LiveServerFailureDetails } from "./config";

export interface ServerSessionHost {
  readonly output: vscode.OutputChannel;
  readonly extensionPath: string;
  trace(message: string): void;
  setStatusText(text: string, severity?: "error"): void;
  onDiff(folder: vscode.WorkspaceFolder, result: DiffResultEnvelope): void;
  onReviewResult(folder: vscode.WorkspaceFolder, result: ReviewResultEnvelope): void;
  onReviewFile(folder: vscode.WorkspaceFolder, result: ReviewFileEnvelope): void;
  onAssetDiff(folder: vscode.WorkspaceFolder, result: AssetDiffEnvelope): void;
  /** Return true when the error belonged to a full-review request. */
  onReviewError(folder: vscode.WorkspaceFolder, seq: number, message: string, code?: string): boolean;
  /** Return true when the error belonged to an incremental request. */
  onIncrementalReviewError(folder: vscode.WorkspaceFolder, seq: number, message: string, code?: string): boolean;
  /** Return true when the error belonged to a perceptual asset request. */
  onAssetDiffError(folder: vscode.WorkspaceFolder, seq: number, message: string): boolean;
  /** The live check of an open editor failed, usually because the file is half typed. */
  onLiveDiffError(folder: vscode.WorkspaceFolder, path: string, error: { code: string; message: string }): void;
  onProtocolError(error: { code: string; message: string }): void;
  onFailure(folder: vscode.WorkspaceFolder, details: LiveServerFailureDetails): Promise<void>;
}

/**
 * One monotonic request-sequence allocator for every session this manager
 * spawns: a replacement session never reuses a seq a retired session issued,
 * so a delayed answer cannot collide with folder+seq ownership in the host.
 */
/** stderr lines kept per session, written to the output when the engine stops. */
export const STDERR_TAIL_LINES = 20;
/** Consecutive starts that fail before the engine is ready, after which the manager stops
 *  respawning it on every edit and waits for "IntentumDiff: Restart LiveServer". */
export const MAX_FAILED_STARTS = 3;

let sharedSeq = 0;
function allocateSharedSeq(): number {
  sharedSeq += 1;
  return sharedSeq;
}

export class ServerSessionManager {
  private readonly sessions = new Map<string, ServerSession>();
  private generation = 0;
  /** Per folder: starts that failed before "ready", and the last failure's message. */
  private readonly failedStarts = new Map<string, { count: number; message: string }>();

  constructor(private readonly host: ServerSessionHost) {}

  get(folderUri: string): ServerSession | undefined {
    return this.sessions.get(folderUri);
  }

  ensure(folder: vscode.WorkspaceFolder): ServerSession {
    const key = folder.uri.toString();
    const existing = this.sessions.get(key);
    if (existing) {
      return existing;
    }
    const failed = this.failedStarts.get(key);
    if (failed && failed.count >= MAX_FAILED_STARTS) {
      // The cause stays first so engineFailureHint still names it (not found, too old, ...).
      throw new Error(`${failed.message}\n\nIntentumDiff stopped restarting the engine after ${failed.count} failed starts. `
        + "Fix the cause above, then run \"IntentumDiff: Restart LiveServer\".");
    }

    const settings = settingsForFolder(folder);
    // Engine selection lives in chooseLiveServerLaunch (docs/ARCHITECTURE.md "Topology"):
    // `auto` uses native only on a verified-release platform (none yet), else Python.
    const rawExecutable = readLiveServerRawExecutable();
    const engine = readLiveServerEngine();
    const bundled = bundledLiveServerPath(this.host.extensionPath);
    const launch = chooseLiveServerLaunch(rawExecutable, engine, bundled);
    const launchContext: LiveServerLaunchContext = {
      kind: launch.kind,
      userOverride: rawExecutable !== "intentumdiff",
      bundledPath: bundled,
    };
    // Resolve by what is actually launched, not the literal setting: `auto` resolving to
    // Python must find the workspace .venv exactly as an explicit `python` does.
    settings.executable = launch.kind === "native"
      ? launch.executable
      : resolveExecutableForFolder(settings.executable, folder);
    const args = buildLiveServerArgs(folder.uri.fsPath, settings);
    this.host.trace(`spawn [engine=${launch.kind}] ${settings.executable} ${args.join(" ")}`);
    let transport: ProcessLineTransport;
    const generation = ++this.generation;
    const stderrTail: string[] = [];
    let ready = false;
    const recordFailedStart = (message: string) => {
      if (ready) {
        this.failedStarts.delete(key);
        return;
      }
      this.failedStarts.set(key, { count: (this.failedStarts.get(key)?.count ?? 0) + 1, message });
    };
    // Every ingress path (stdout lines, protocol events, exit, error) is gated
    // on this exact session still being current for its folder.
    const isCurrentSession = () => {
      const current = this.sessions.get(key);
      return current?.transport === transport && current.generation === generation;
    };
    const client = new LiveServerClient({
      writeLine: (line) => {
        this.host.trace(`> ${line}`);
        transport.writeLine(line);
      },
    }, { allocateSeq: allocateSharedSeq });
    transport = new ProcessLineTransport(
      settings.executable,
      args,
      this.host.extensionPath,
      {
        onLine: (line) => {
          if (!isCurrentSession()) {
            this.host.trace(`< (retired session ${generation}, dropped) ${line}`);
            return;
          }
          this.host.trace(`< ${line}`);
          client.handleLine(line);
        },
        onStderr: (line) => {
          this.host.trace(`stderr: ${line}`);
          stderrTail.push(line);
          if (stderrTail.length > STDERR_TAIL_LINES) stderrTail.shift();
        },
        onExit: (code, signal) => {
          // disposeAll removes sessions before killing their processes. Ignore those exits,
          // and delayed exits from a process which has already been replaced.
          if (!isCurrentSession()) return;
          this.host.setStatusText("IntentumDiff: stopped", "error");
          this.host.output.appendLine(`LiveServer exited: code=${code ?? "null"} signal=${signal ?? "null"}`);
          // The engine's own words (an ImportError, argparse's "invalid choice", a protocol
          // mismatch) are on stderr; without them the log and the failure hint have nothing.
          if (stderrTail.length > 0) {
            this.host.output.appendLine(`Engine stderr (last ${stderrTail.length} lines):`);
            for (const line of stderrTail) this.host.output.appendLine(`  ${line}`);
          }
          this.sessions.delete(key);
          const exitLine = `LiveServer exited unexpectedly: code=${code ?? "null"} signal=${signal ?? "null"}`;
          const message = stderrTail.length > 0 ? `${exitLine}\n${stderrTail.slice(-5).join("\n")}` : exitLine;
          recordFailedStart(message);
          void this.host.onFailure(folder, {
            message,
            toast: "IntentumDiff LiveServer stopped unexpectedly. Refresh the review to retry.",
          });
        },
        onError: (error) => {
          if (!isCurrentSession()) return;
          this.host.setStatusText("IntentumDiff: error", "error");
          this.sessions.delete(key);
          const details = liveServerErrorDetails(error, settings, folder, launchContext);
          this.host.output.appendLine(`LiveServer error: ${details.message}`);
          recordFailedStart(details.message);
          void this.host.onFailure(folder, details);
        },
      },
      buildLiveServerEnv(settings),
    );
    client.onEvent((event) => {
      // A restart during dispatch retires this session mid-line; drop the rest.
      if (!isCurrentSession()) return;
      if (event.kind === "ready") {
        ready = true;
        this.failedStarts.delete(key);
        this.host.setStatusText("IntentumDiff: ready");
        if (event.ready.capabilities?.review !== true) {
          this.host.output.appendLine(JSON.stringify({
            liveServerWarning: {
              message: "LiveServer did not advertise review capability; Semantic Changes may not populate.",
              capabilities: event.ready.capabilities ?? {},
            },
          }, null, 2));
        }
        return;
      }
      if (event.kind === "diff") {
        this.host.onDiff(folder, event.result);
        return;
      }
      if (event.kind === "review") {
        this.host.onReviewResult(folder, event.result);
        return;
      }
      if (event.kind === "review_file") {
        this.host.onReviewFile(folder, event.result);
        return;
      }
      if (event.kind === "asset_diff") {
        this.host.onAssetDiff(folder, event.result);
        return;
      }
      if (event.kind === "error") {
        // An asset request that failed must be released from the client's in-flight map, or a
        // later response reusing the seq would be dropped as unknown.
        client.forgetAssetDiff(event.seq);
        if (event.livePath !== undefined) {
          this.host.onLiveDiffError(folder, event.livePath, event.error);
          return;
        }
        if (
          !this.host.onReviewError(folder, event.seq, event.error.message, event.error.code)
          && !this.host.onIncrementalReviewError(folder, event.seq, event.error.message, event.error.code)
          && !this.host.onAssetDiffError(folder, event.seq, event.error.message)
        ) {
          this.host.onProtocolError(event.error);
        }
        return;
      }
      this.host.output.appendLine(`Malformed IntentumDiff protocol line: ${event.message}`);
    });

    const session = { folder, client, transport, generation };
    this.sessions.set(key, session);
    return session;
  }

  /** Stops every engine. Also the manual retry: failed-start counts are forgotten. */
  disposeAll(): void {
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    this.failedStarts.clear();
    for (const session of sessions) {
      session.transport.dispose();
    }
  }
}

export function liveServerErrorDetails(
  error: Error & { code?: string },
  settings: LiveServerSettings,
  folder: vscode.WorkspaceFolder,
  launch: LiveServerLaunchContext,
): LiveServerFailureDetails {
  if (error.code === "ENOENT") {
    return enoentFailureDetails(
      settings.executable,
      launch,
      workspaceVenvIntentumDiffCandidates(folder)[0],
    );
  }
  return {
    message: error.message,
    toast: "IntentumDiff LiveServer failed.",
  };
}

// The engine's own client of the DevTools protocol (item 2026-12-08-001, finding 224): a browser
// started with --remote-debugging-pipe is spoken to over descriptors 3 and 4, JSON messages ended
// by a NUL byte, with Node alone. No port is opened, every wait has a bound, and the browser's
// process group and its temporary folder are gone when the pipe is closed.

import { type ChildProcess, spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";

/** A protocol event, with the session (the tab) it came from. */
export interface PipeEvent {
  method: string;
  params: Record<string, unknown>;
  sessionId?: string;
}

/** A command's answer: its result, the protocol's own error, or why the browser is no longer spoken to. */
export type Answer = { result: Record<string, unknown> } | { error: string } | { dead: string };

export interface PipeBounds {
  /** How long any command waits for its answer. */
  commandMs: number;
  /** The largest message the client accepts. */
  messageBytes: number;
}

/** What a client keeps of what the browser sends. */
export interface PipeKeep {
  /** The kind of an event the client reads, null for one it never reads. Asked of every event: it reads a few fields and builds nothing. */
  kindOf(event: PipeEvent): string | null;
  /** The event as kept: the fields the client reads, every string a copy that shares nothing with the message. Asked only of an event the pipe keeps. */
  cut(event: PipeEvent, kind: string): PipeEvent;
  /** The events kept of one kind for one session. */
  perKind: number;
}

export interface BrowserPipe {
  /** The browser's pid, the leader of its own process group. */
  pid: number | undefined;
  /** Sends one command and waits for its answer under the bound; a bound passed ends the browser. */
  send(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
    /** The bound of this command when it is not the pipe's, and the words said when it is passed. */
    own?: { ms: number; why: string },
  ): Promise<Answer>;
  /** The events of a session kept so far, as the client's keep cut them, in their order of arrival. */
  events(sessionId: string): PipeEvent[];
  /** The events of a kind a session sent past the bound: counted, not kept. */
  dropped(sessionId: string, kind: string): number;
  /** Waits for an event of a session, one already received or the next; false when the bound passes or the browser is ended. */
  waitFor(sessionId: string, method: string, ms: number): Promise<boolean>;
  /** Why the browser is no longer spoken to, null while it is. */
  dead(): string | null;
  /** Ends the browser's process group and removes its folder, whatever state it is in. */
  close(): Promise<void>;
}

export const ENDED = "the browser was ended";
/** Said of a pipe whose client's keep threw on an event: fixed words, never the error's own. */
export const KEEP_FAILED = "an event of the browser could not be kept";

/** Seconds as a bound is said: `0.3`, `30`. */
export const seconds = (ms: number): string => String(ms / 1000);
/** Bytes as a bound is said, in whole MiB where it is one. */
export const mebibytes = (bytes: number): string => `${bytes / (1024 * 1024)} MiB`;

/** The browser's flags: headless, the pipe, a profile of its own, nothing that loosens the browser. */
export function browserArgs(profile: string): string[] {
  return [
    "--headless=new",
    "--remote-debugging-pipe",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--disable-gpu",
    "--disable-extensions",
    "about:blank",
  ];
}

/**
 * Starts the browser by an argument list, with no shell, in its own process group, its profile
 * under `folder` (the engine's own, removed at the close). The pipe is returned at once: a browser
 * that could not be started, or that never answers, is found at the first command.
 */
export function openPipe(
  browser: string,
  folder: string,
  env: NodeJS.ProcessEnv,
  bounds: PipeBounds,
  keep: PipeKeep,
  platform: NodeJS.Platform = process.platform,
): BrowserPipe {
  let dead: string | null =
    platform === "win32" ? "the debugging pipe is not driven on win32" : null;
  let next = 0;
  const waiting = new Map<number, (answer: Answer) => void>();
  const received = new Map<string, PipeEvent[]>();
  // Per session and kind: how many events are kept, and how many came past the bound.
  const held = new Map<string, number>();
  const passed = new Map<string, number>();
  const slot = (sessionId: string, kind: string): string => `${sessionId}\u0000${kind}`;
  const listeners = new Set<() => void>();
  let child: ChildProcess | null = null;

  const killGroup = (): void => {
    const pid = child?.pid;
    if (pid === undefined) return;
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        child?.kill("SIGKILL");
      } catch {
        // already gone
      }
    }
  };
  const end = (why: string): void => {
    if (dead === null) dead = why;
    killGroup();
    for (const [id, resolve] of [...waiting]) {
      waiting.delete(id);
      resolve({ dead: dead ?? why });
    }
    for (const wake of [...listeners]) wake();
  };

  if (dead === null) {
    try {
      child = spawn(browser, browserArgs(join(folder, "profile")), {
        env,
        detached: true,
        stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
      });
    } catch (error) {
      dead = `it could not be started (${errorCode(error)})`;
    }
  }
  const toBrowser = (child?.stdio[3] ?? null) as Writable | null;
  const fromBrowser = (child?.stdio[4] ?? null) as Readable | null;
  if (child) {
    child.on("error", (error) => end(`it could not be started (${errorCode(error)})`));
    child.on("exit", () => end(ENDED));
    toBrowser?.on("error", () => end(ENDED));
    fromBrowser?.on("error", () => end(ENDED));
    fromBrowser?.on("close", () => end(ENDED));
  }

  // The message being received: its pieces and their size, read as bytes so a NUL is the only cut.
  let pieces: Buffer[] = [];
  let size = 0;
  const take = (message: Buffer): void => {
    // A message that does not parse, or parses to anything but an object, is passed over: the
    // bare null is JSON too, and reading a key of it throws where nothing above can catch
    // (finding 265).
    let parsed: unknown;
    try {
      parsed = JSON.parse(message.toString("utf8"));
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;
    if (typeof parsed.id === "number") {
      const resolve = waiting.get(parsed.id);
      if (!resolve) return;
      waiting.delete(parsed.id);
      if (isRecord(parsed.error))
        resolve({ error: String(parsed.error.message ?? "the browser refused the command") });
      else resolve({ result: isRecord(parsed.result) ? parsed.result : {} });
      return;
    }
    if (typeof parsed.method !== "string") return;
    const sessionId = typeof parsed.sessionId === "string" ? parsed.sessionId : "";
    const event: PipeEvent = {
      method: parsed.method,
      params: isRecord(parsed.params) ? parsed.params : {},
      ...(sessionId ? { sessionId } : {}),
    };
    // What a tab sends is bounded as it arrives (finding 260): an event the client does not read
    // is passed over, one past the bound of its kind is counted, and only a kept one is cut.
    // The keep is the client's code, run where nothing above can catch: a throw of it ends the
    // pipe with fixed words, since the error's own text may hold what a page sent (finding 264).
    try {
      const kind = keep.kindOf(event);
      if (kind !== null) {
        const key = slot(sessionId, kind);
        const count = held.get(key) ?? 0;
        if (count < keep.perKind) {
          const kept = keep.cut(event, kind);
          held.set(key, count + 1);
          const list = received.get(sessionId) ?? [];
          received.set(sessionId, list);
          list.push(kept);
        } else passed.set(key, (passed.get(key) ?? 0) + 1);
      }
    } catch {
      end(KEEP_FAILED);
      return;
    }
    for (const wake of [...listeners]) wake();
  };
  fromBrowser?.on("data", (chunk: Buffer) => {
    let rest = chunk;
    while (dead === null) {
      const at = rest.indexOf(0);
      const part = at === -1 ? rest : rest.subarray(0, at);
      size += part.length;
      if (size > bounds.messageBytes) {
        pieces = [];
        end(`a message over ${mebibytes(bounds.messageBytes)}`);
        return;
      }
      pieces.push(part);
      if (at === -1) return;
      const message = pieces.length === 1 ? (pieces[0] as Buffer) : Buffer.concat(pieces);
      pieces = [];
      size = 0;
      take(message);
      rest = rest.subarray(at + 1);
    }
  });

  return {
    pid: child?.pid,
    send(method, params = {}, sessionId, own) {
      if (dead !== null) return Promise.resolve({ dead });
      // A browser that could not be started says so in an event: the answer waits for it.
      if (!toBrowser)
        return new Promise<Answer>((resolve) =>
          setTimeout(() => resolve({ dead: dead ?? ENDED }), 100),
        );
      const id = ++next;
      return new Promise<Answer>((resolve) => {
        const ms = own?.ms ?? bounds.commandMs;
        const timer = setTimeout(() => {
          if (!waiting.has(id)) return;
          waiting.delete(id);
          const why = own?.why ?? `no answer to ${method} in ${seconds(ms)} seconds`;
          // The one that timed out is told why; whoever else waits is told the browser was ended.
          resolve({ dead: why });
          end(ENDED);
        }, ms);
        waiting.set(id, (answer) => {
          clearTimeout(timer);
          resolve(answer);
        });
        try {
          toBrowser.write(
            `${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`,
          );
        } catch {
          end(ENDED);
        }
      });
    },
    events: (sessionId) => received.get(sessionId) ?? [],
    dropped: (sessionId, kind) => passed.get(slot(sessionId, kind)) ?? 0,
    waitFor(sessionId, method, ms) {
      const has = (): boolean => (received.get(sessionId) ?? []).some((e) => e.method === method);
      if (has()) return Promise.resolve(true);
      if (dead !== null) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        const done = (value: boolean): void => {
          clearTimeout(timer);
          listeners.delete(wake);
          resolve(value);
        };
        const wake = (): void => {
          if (has()) done(true);
          else if (dead !== null) done(false);
        };
        const timer = setTimeout(() => done(false), ms);
        listeners.add(wake);
      });
    },
    dead: () => dead,
    async close() {
      if (dead === null && toBrowser) {
        // Asked to close first, so the profile is left whole; the group is ended whatever it answers.
        await Promise.race([
          this.send("Browser.close", {}, undefined, { ms: 2000, why: ENDED }),
          new Promise((r) => setTimeout(r, 2000)),
        ]);
      }
      end(ENDED);
      try {
        toBrowser?.destroy();
        fromBrowser?.destroy();
      } catch {
        // already closed
      }
      try {
        rmSync(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } catch {
        // The folder is the engine's own, under the temporary folder: what stays is the system's to clear.
      }
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorCode(error: unknown): string {
  const code = isRecord(error) ? error.code : undefined;
  return typeof code === "string" ? code : "the start failed";
}

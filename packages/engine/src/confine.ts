import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type JourneyRecord, journeyForRoot } from "./journey-record.ts";
import { canonical } from "./paths.ts";
import type { Confinement } from "./run.ts";

// The sandbox of a journey's session (finding 213, the user's decision of 2026-12-08). A script
// reaches the machine by two doors there, and each has its own sandbox over the same protected
// paths: a Bash call the session types runs inside Claude Code's own (`journeySandbox`, given by
// `--settings`), and a command the engine runs for the session runs under `sandbox-exec` with the
// profile below, because the `crew` command itself is excluded from Claude Code's.

/** macOS's own launcher of a sandboxed command. */
export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/** The journey's pieces a sandbox is built from; a record carries them. */
type Journey = Pick<JourneyRecord, "id" | "root" | "worktree" | "allow">;

/**
 * The name of the worktree's entry in the main checkout's git folder, read from the worktree's
 * pointer file (`gitdir: <root>/.git/worktrees/<name>`); the journey's id, which is the name the
 * worktree was added under, when the pointer cannot be read.
 */
function worktreeEntry(journey: Journey): string {
  try {
    const pointer = readFileSync(join(journey.worktree, ".git"), "utf8");
    const named = /^gitdir:\s*(.+)$/m.exec(pointer)?.[1]?.trim();
    if (named && basename(dirname(named)) === "worktrees") return basename(named);
  } catch {
    // No pointer to read: the name the worktree was added under.
  }
  return journey.id;
}

/**
 * What neither door may write, every path canonical: the engine's files of the worktree and of the
 * user, what aims git at a config and hooks, and the settings the journey's next session reads.
 */
export function protectedPaths(journey: Journey, userDir: string): string[] {
  const worktree = canonical(journey.worktree);
  const git = join(canonical(journey.root), ".git");
  const entry = join(git, "worktrees", worktreeEntry(journey));
  return [
    join(worktree, ".crew"),
    canonical(userDir),
    join(worktree, ".git"),
    join(entry, "commondir"),
    join(entry, "gitdir"),
    join(git, "config"),
    join(git, "hooks"),
    join(worktree, ".claude"),
  ];
}

/** The settings a journey's session is started with: Claude Code's sandbox for that session alone. */
export function journeySandbox(journey: Journey, userDir: string): Record<string, unknown> {
  return {
    sandbox: {
      enabled: true,
      // A session whose sandbox cannot start does not run without one, and the parameter that
      // takes one call out of it is ignored.
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      // The engine's command writes the engine's files; a push needs the network.
      excludedCommands: journey.allow.includes("push") ? ["crew *", "git push *"] : ["crew *"],
      filesystem: {
        denyWrite: protectedPaths(journey, userDir),
        // A commit in a worktree writes the main checkout's git folder.
        allowWrite: [join(canonical(journey.root), ".git")],
      },
    },
  };
}

/** A path as a Seatbelt string: the backslash and the quote escaped. */
const quoted = (path: string): string => `"${path.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** A path as the start of a Seatbelt regex, every character of it literal; the regex is written between quotes. */
const literalRegex = (path: string): string => path.replace(/[.*+?^${}()|[\]\\"]/g, "\\$&");

/**
 * What stays open under an item's `review/`, as `REVIEW_OPEN_SEGMENT` of paths.ts has it (`ui` or
 * `e2e`, right under it or under a todo's `T-n/`), in the syntax Seatbelt's regex reads.
 */
const REVIEW_OPEN = "(T-[0-9]+/)?(ui|e2e)";

/** One of macOS's per-user folders, which hold the user's temporary and cache folders side by side. */
const PER_USER = /^(\/private\/var\/folders\/[^/]+\/[^/]+)(\/|$)/;

/**
 * The temporary folders a confined command may write: `/private/tmp`, and the per-user folder
 * `TMPDIR` sits in, when it sits in one (this repository's own tests write a sibling of `TMPDIR`
 * there). A `TMPDIR` anywhere else adds nothing: the line a session types can set it, to the home
 * or to the root.
 */
function temporaryFolders(env: NodeJS.ProcessEnv): string[] {
  const named = env.TMPDIR?.trim();
  const perUser = named ? PER_USER.exec(canonical(named))?.[1] : undefined;
  return perUser ? ["/private/tmp", perUser] : ["/private/tmp"];
}

/**
 * The profile a command the engine runs in a journey's worktree is held by. It lists what may be
 * written, as Claude Code's sandbox does for a call on the line; the last rule that matches a path
 * wins. The network is left alone.
 */
export function seatbeltProfile(journey: Journey, userDir: string, env: NodeJS.ProcessEnv): string {
  const worktree = canonical(journey.worktree);
  const git = join(canonical(journey.root), ".git");
  const allowed = [worktree, git, "/dev", ...temporaryFolders(env)];
  const denied = protectedPaths(journey, userDir);
  // A folder above a protected path that the list allows is not to be moved or removed: under its
  // new name no rule would name what it holds. A literal leaves its children as the list has them.
  const above = [
    worktree,
    git,
    join(git, "worktrees"),
    join(git, "worktrees", worktreeEntry(journey)),
  ];
  const open = `^${literalRegex(join(worktree, ".crew", "work"))}/[^/]+/review/${REVIEW_OPEN}(/|$)`;
  return [
    "(version 1)",
    "(allow default)",
    '(deny file-write* (subpath "/"))',
    `(allow file-write* ${allowed.map((p) => `(subpath ${quoted(p)})`).join(" ")})`,
    `(deny file-write* ${denied.map((p) => `(subpath ${quoted(p)})`).join(" ")} ${above.map((p) => `(literal ${quoted(p)})`).join(" ")})`,
    // The folders the engine gives an e2e command to write its evidence in stay open.
    `(allow file-write* (regex #"${open}"))`,
  ].join("\n");
}

/**
 * How the commands the engine runs from `root` are held: not at all when `root` is no running
 * journey's worktree; under the profile when it is; refused where the sandbox cannot start. The
 * journey is read from the user folder's record, which a confined process cannot write, never
 * from a variable a script can unset.
 */
export function confinement(
  userDir: string,
  root: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform | string = process.platform,
  binary: string = SANDBOX_EXEC,
): Confinement | null {
  const journey = journeyForRoot(userDir, root);
  if (!journey) return null;
  if (platform !== "darwin")
    return { refused: `the engine's sandbox is not driven on ${platform}` };
  let file = false;
  try {
    file = existsSync(binary) && statSync(binary).isFile();
  } catch {
    file = false;
  }
  if (!file) return { refused: `${binary} is missing` };
  return { profile: seatbeltProfile(journey, userDir, env), binary };
}

/**
 * What `read` answers, and a refusal with the cause when it throws: a checkout whose journey
 * could not be read runs no command, never one with no sandbox.
 */
export function confinementOrRefusal(read: () => Confinement | null): Confinement | null {
  try {
    return read();
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return { refused: `how this checkout is held could not be read: ${why}` };
  }
}

/** The file of a journey's worktree that names the user folder its record is in. */
export const JOURNEY_HOME = ".crew/local/journey-home";

/**
 * The user folder a checkout's journey is read from: the one its own pointer names, written by
 * the engine when the session starts and inside the protected paths, and `fromEnv` where there is
 * none. The line a session types can set `HOME`, so the environment alone would let it name a
 * folder with no journey in it.
 */
export function journeyHome(root: string, fromEnv: string): string {
  let named = "";
  try {
    named = readFileSync(join(root, JOURNEY_HOME), "utf8").trim();
  } catch {
    // No pointer: no journey's session was started here.
  }
  return named || fromEnv;
}

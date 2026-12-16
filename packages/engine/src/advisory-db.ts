/**
 * The RustSec advisory database a cargo target's audit is judged against (item 2026-12-16-001). The
 * engine clones it itself, with git, into a folder that belongs to one run alone, so cargo-audit
 * never reaches the network and no two runs share a database.
 */

import { lstatSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { gitHead } from "./fingerprint.ts";
import type { CrewPaths } from "./paths.ts";
import { runCommand } from "./run.ts";
import { singleQuoted } from "./shell-words.ts";

/** Where the database is cloned from. A test names another through a run's `source`. */
export const ADVISORY_DB_ORIGIN = "https://github.com/rustsec/advisory-db.git";

/** How long the clone may take before git is killed: a figure chosen for this item (the measured clone takes 1.5 seconds). */
export const ADVISORY_DB_BOUND_MS = 120_000;

export interface AdvisoryDbSource {
  origin: string;
  boundMs: number;
}

/** The clone's outcome: the database's commit, or that it could not be had; `log` is the git output's path under the item's folder. */
export type AdvisoryDbResult = { commit: string; log: string } | { failed: true; log: string };

/** One run's database: a gate run, a todo's gate or an audit makes one and ends it. */
export interface AdvisoryDbRun {
  source?: AdvisoryDbSource;
  dir?: string;
  result?: Promise<AdvisoryDbResult>;
}

/** A run folder a killed engine left is removed once it is this old, and never while the process that made it is alive. */
const LEFTOVER_MS = 60 * 60 * 1000;

function auditRunsDir(paths: CrewPaths): string {
  return join(paths.crewDir, "local", "audit-run");
}

/** Whether the process a run folder is named after (`<pid>-<time>`) is still running: its folder is not a leftover. */
function madeByLiveProcess(name: string): boolean {
  const pid = Number(name.split("-")[0]);
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists and is another user's.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Removes the run folders, any item's, that are older than an hour and whose process is gone. Never throws: a leftover that cannot be removed is left. */
function sweepLeftovers(paths: CrewPaths, now: number): void {
  const root = auditRunsDir(paths);
  for (const item of namesIn(root))
    for (const name of namesIn(join(root, item))) {
      const dir = join(root, item, name);
      try {
        if (now - lstatSync(dir).mtimeMs > LEFTOVER_MS && !madeByLiveProcess(name))
          rmSync(dir, { recursive: true, force: true });
      } catch {
        // Gone already, or not ours to remove.
      }
    }
}

function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** The run's own folder under `.crew/local/audit-run/<item>/`, made at the first call. */
export function runDir(run: AdvisoryDbRun, paths: CrewPaths, workId: string): string {
  if (run.dir) return run.dir;
  const now = Date.now();
  sweepLeftovers(paths, now);
  const dir = join(auditRunsDir(paths), workId, `${process.pid}-${now}`);
  mkdirSync(dir, { recursive: true });
  run.dir = dir;
  return dir;
}

/** The database's folder inside the run's. */
export function advisoryDbDir(run: AdvisoryDbRun, paths: CrewPaths, workId: string): string {
  return join(runDir(run, paths, workId), "advisory-db");
}

/**
 * The run's database, cloned at the first call and shared by every later one. `logPath` is where
 * git's output goes, `log` the same path as the record names it.
 */
export function advisoryDbOnce(
  run: AdvisoryDbRun,
  paths: CrewPaths,
  workId: string,
  logPath: string,
  log: string,
): Promise<AdvisoryDbResult> {
  run.result ??= cloneAdvisoryDb(run, paths, workId, logPath, log);
  return run.result;
}

async function cloneAdvisoryDb(
  run: AdvisoryDbRun,
  paths: CrewPaths,
  workId: string,
  logPath: string,
  log: string,
): Promise<AdvisoryDbResult> {
  const source = run.source ?? { origin: ADVISORY_DB_ORIGIN, boundMs: ADVISORY_DB_BOUND_MS };
  try {
    const dir = runDir(run, paths, workId);
    // Git asks nothing, runs no hook, and is not pointed at another repository by the variables a
    // git hook that started the engine would have set.
    const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
    for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[name];
    // The engine's own step, as `git show` is: not held by a journey's confinement, so the write
    // lands under `.crew/`, where no confined command can plant a database.
    const result = await runCommand(
      `git -c core.hooksPath=/dev/null clone --depth 1 ${singleQuoted(source.origin)} advisory-db`,
      { cwd: dir, timeoutMs: source.boundMs, logPath, env, confine: null },
    );
    if (result.exit !== 0 || result.timedOut) return { failed: true, log };
    const commit = gitHead(join(dir, "advisory-db"));
    return commit === "none" ? { failed: true, log } : { commit, log };
  } catch {
    return { failed: true, log };
  }
}

/** Removes the run's folder, when one was made. Never throws. */
export function endAdvisoryDbRun(run: AdvisoryDbRun): void {
  if (!run.dir) return;
  try {
    rmSync(run.dir, { recursive: true, force: true });
  } catch {
    // Left for the next run's sweep.
  }
  run.dir = undefined;
  run.result = undefined;
}

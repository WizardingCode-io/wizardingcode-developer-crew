import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { exists, sha256 } from "./fs.ts";

export interface CrewPaths {
  root: string;
  crewDir: string;
  localDir: string;
  userDir: string;
  integrityFile: string;
  repoId: string;
}

/**
 * The absolute path with every symbolic link resolved, so that a folder has one name whatever
 * alias it was reached by (on macOS `/tmp` is `/private/tmp`). A part that does not exist yet is
 * kept as written under its nearest existing ancestor.
 */
export function canonical(path: string): string {
  const abs = resolve(path);
  const tail: string[] = [];
  let dir = abs;
  for (;;) {
    try {
      return join(realpathSync(dir), ...tail);
    } catch {
      const parent = dirname(dir);
      if (parent === dir) return abs;
      tail.unshift(basename(dir));
      dir = parent;
    }
  }
}

/**
 * The project root: the nearest ancestor (or the folder itself) that holds `.git`, else the folder
 * itself when it already holds `.crew/` (activated by `crew detect`), else null: crew is inactive.
 */
export function findRoot(cwd: string): string | null {
  const start = canonical(cwd);
  let dir = start;
  for (;;) {
    if (exists(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return exists(join(start, ".crew")) ? start : null;
}

/**
 * The OpenCode plugin's trace (item 2026-12-17-003): beside the engine's own folder and not inside
 * it, since the plugin writes it and not the crew command. The plugin's generated text computes
 * the same path by itself, because the home is read when the plugin runs.
 */
export function opencodeTracePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(dirname(userDirOf(env)), "crew-opencode", "trace.log");
}

/** Where the user's own state lives; it does not depend on any project. */
export function userDirOf(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.WIZARDINGCODE_HOME ?? join(homedir(), ".wizardingcode"), "crew");
}

export function resolvePaths(cwd: string, env: NodeJS.ProcessEnv = process.env): CrewPaths | null {
  const root = findRoot(cwd);
  if (root === null) return null;
  return pathsFor(root, canonical(userDirOf(env)));
}

/** The paths of a project root already known (a registered project read from another one), under the same user directory. */
export function pathsFor(root: string, userDir: string): CrewPaths {
  const repoId = sha256(root).slice(0, 16);
  return {
    root,
    crewDir: join(root, ".crew"),
    localDir: join(root, ".crew", "local"),
    userDir,
    integrityFile: join(userDir, "integrity", `${repoId}.json`),
    repoId,
  };
}

export function workDir(paths: CrewPaths, id: string): string {
  return join(paths.crewDir, "work", id);
}

/** The projects the engine has seen, for mail (SP2c §6). */
export function registryPath(userDir: string): string {
  return join(userDir, "projects.json");
}

/** A project's mailbox: its inbox, its outbox, the long bodies and the opened sessions' logs. */
export function mailboxDir(userDir: string, workspace: string | null, project: string): string {
  return join(userDir, "mail", workspace ?? "_alone", project);
}

/** The CTO's folder of a workspace (SP7 §6.5): the plans it filed and the reviews' inputs. */
export function ctoDir(userDir: string, workspace: string): string {
  return join(userDir, "cto", workspace);
}

/** The registrations of the packs the engine serves (SP6 Task 2): one file per pack under the user directory. */
export function packsDir(userDir: string): string {
  return join(userDir, "packs");
}

export function packPath(userDir: string, name: string): string {
  return join(packsDir(userDir), `${name}.json`);
}

const PROTECTED_TOP = new Set([
  ".crew/profile.json",
  ".crew/policy.json",
  ".crew/.gitignore",
  // The project's decision register (SP7 §6.6): appended by the engine at every decision.
  ".crew/decisions.json",
  // The project's kind and primary metric (item 2026-11-16-008): declared through `crew design`.
  ".crew/design-project.json",
]);
/** The files of a work folder only the engine writes; `crew accept <id>` re-trusts the same set. */
export const PROTECTED_WORK_FILES: readonly string[] = [
  "work.json",
  // A people-kind research item's .gitignore (item 2026-12-02-006): it keeps the quote files out of git.
  ".gitignore",
  "evidence.json",
  "report.md",
  "objections.json",
  "mail.json",
  "analysis/origin.json",
  "conclave/researcher.verification.json",
  // What the base listed at classification (SP4 Task 3): the skill reads and cites it, never edits it.
  "knowledge.md",
  // What the design commands record (item 2026-10-30-005): the session writes the brief, the direction and the copy beside them.
  "design/surface.json",
  "design/deal.json",
  "design/fingerprint.json",
  "design/score.json",
  // The references the user was asked to approve for the bar, with their digests (item 2026-11-18-008).
  "design/bar.json",
  "design/comp.json",
  "design/pictures.json",
  // The design choices with their proof labels (item 2026-11-16-008).
  "design/choices.json",
];
const PROTECTED_IN_WORK = new Set(PROTECTED_WORK_FILES);
/** The one source of what stays the session's under `review/` (SP7b decision 16): `ui` or `e2e`, right under it or under a todo's `T-n/`; the hook's text rule builds on it too. */
export const REVIEW_OPEN_SEGMENT = String.raw`(?:T-\d+\/)?(?:ui|e2e)`;
const REVIEW_OPEN = new RegExp(String.raw`^review\/${REVIEW_OPEN_SEGMENT}(?:\/|$)`);
/** The one source of what stays the lead's under `audit/` (SP8 Task 4): the business findings, the summary and the recommendations; the hook's text rule builds on it too. */
export const AUDIT_OPEN_FILES = String.raw`(?:business\.findings\.md|summary\.md|recommendations\.md)`;
const AUDIT_OPEN = new RegExp(String.raw`^audit\/${AUDIT_OPEN_FILES}$`);

/**
 * Whether a path lies under the `.crew/` of another worktree of the repository (triage L3): the
 * deepest worktree holding it, by real path, when that is not this checkout (a task's worktree
 * under `.crew/worktrees/` is its own checkout, and its source is not the lead's engine file).
 */
function inOtherWorktreeCrew(root: string, abs: string, worktrees: readonly string[]): boolean {
  const own = canonical(root);
  const holding = [own, ...worktrees]
    .filter((w) => abs === w || abs.startsWith(w + sep))
    .sort((a, b) => b.length - a.length)[0];
  return !!holding && holding !== own && abs.startsWith(join(holding, ".crew") + sep);
}

/** Files only the engine writes, in this checkout and under the `.crew/` of every other worktree given (`worktreeRoots`). The agent is denied direct writes to them. */
export function isProtectedPath(
  paths: CrewPaths,
  absPath: string,
  worktrees: readonly string[] = [],
): boolean {
  const abs = canonical(absPath);
  if (inOtherWorktreeCrew(paths.root, abs, worktrees)) return true;
  // The business priorities are the user's words (SP7 §10.2): the one file under the user directory
  // the engine never denies; the signature beside it stays the engine's.
  if (/^workspaces\/[^/]+\/priorities\.md$/.test(relative(paths.userDir, abs).replace(/\\/g, "/")))
    return false;
  if (abs === paths.userDir || abs.startsWith(paths.userDir + sep)) return true;
  const rel = relative(paths.root, abs).replace(/\\/g, "/");
  if (rel.startsWith("..") || rel === "") return false;
  if (PROTECTED_TOP.has(rel)) return true;
  if (rel === ".crew/local" || rel.startsWith(".crew/local/")) return true;
  const inWork = /^\.crew\/work\/[^/]+\/(.+)$/.exec(rel);
  if (!inWork) return false;
  const inner = inWork[1] ?? "";
  // The review folder is the engine's (the reviewers' answers, the rulings, the round copies, the
  // inputs), except the folders the session fills with captures and the e2e run writes.
  if (inner === "review" || inner.startsWith("review/")) return !REVIEW_OPEN.test(inner);
  // The audit folder is the engine's (the runs, the files, the scope, the report, the roles'
  // findings the hook files), except the three files the lead writes by hand.
  if (inner === "audit" || inner.startsWith("audit/")) return !AUDIT_OPEN.test(inner);
  // The engine runs' markers (finding 146): a forged one would be a forged Stop permit.
  if (inner === "running" || inner.startsWith("running/") || inner === "running.json") return true;
  // The reviewers' answers before the code (ADR 0019): written by the hook and the command alone.
  if (inner === "spec-review" || inner.startsWith("spec-review/")) return true;
  return PROTECTED_IN_WORK.has(inner) || inner.startsWith("logs/");
}

/** The knowledge base's folder under the user directory (ADR 0009): the lock lives in it. */
export function knowledgeDir(userDir: string): string {
  return join(userDir, "knowledge");
}
/** The one file of the knowledge base, read whole and written whole by the `crew` command alone. */
export function knowledgePath(userDir: string): string {
  return join(knowledgeDir(userDir), "base.json");
}

/** The first reader's file of a site's design review, and the shape of every reader's (item 2026-11-18-011), relative to the work folder. */
export const PLAIN_READING = "review/ui-ux.findings.md";
/** The heading a resumed reviewer's answers join under: written by the hook, read by the round, which takes the text above it as the first answer. */
export const CLARIFICATIONS_HEADING = "## Clarifications";
export const READING_FILE = /^review\/ui-ux(?:\.reading-[1-9]\d*)?\.findings\.md$/;

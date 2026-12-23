import { execFileSync } from "node:child_process";
import { accessSync, constants, mkdirSync, rmSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import {
  type AdvisoryDbRun,
  type AdvisoryDbSource,
  advisoryDbOnce,
  endAdvisoryDbRun,
  runDir,
} from "./advisory-db.ts";
import { type AuditToolName, parseAudit } from "./audit.ts";
import { auditState } from "./audit-state.ts";
import {
  excludedRiskPaths,
  type PersonalDataHit as Hit,
  personalDataRisk,
  personalDataTerms,
  riskAreasForPaths,
} from "./classify.ts";
import { designReasons, readScore, readSurface } from "./design.ts";
import { detectableFiles, runDesignDetect } from "./design-detect.ts";
import { runDesignLint } from "./design-lint.ts";
import { MANIFEST_MAX_BYTES } from "./detect/frameworks.ts";
import { proposedByPack } from "./detect/index.ts";
import { isWorkspaceRoot } from "./detect/rust.ts";
import { runE2e } from "./e2e.ts";
import { computeVerdict, loadEvidence, type PlannedGate, updateEvidence } from "./evidence.ts";
import {
  changedPaths,
  changedWatchedPaths,
  computeFingerprint,
  fingerprintMethod,
  gitHead,
  gitShowFile,
  isGitRepo,
  MAX_WATCHED_FILES,
  reviewPatch,
} from "./fingerprint.ts";
import {
  exists,
  isRegularFile,
  nowIso,
  readRegularText,
  readTextQuietly,
  regularFileSize,
  writeText,
} from "./fs.ts";
import { plannedJudgementGates, plannedTaskJudgement, writeReviewInputs } from "./judgement.ts";
import { loadLedger } from "./objections.ts";
import { packTemplates, recordPackUse } from "./packs.ts";
import { type CrewPaths, workDir } from "./paths.ts";
import { isFrontendPath } from "./paths-kind.ts";
import { decisionCounts, type StandingState, standingState, standingWhy } from "./policy.ts";
import { namedFiles } from "./problems.ts";
import { runProse } from "./prose.ts";
import { readResearchState } from "./research-answer.ts";
import { reviewSignals } from "./review-signals.ts";
import { gaveNoResult, runCommand, shellWord } from "./run.ts";
import { scanSecrets } from "./secrets.ts";
import { changedDesignRecords, removedItemRecords } from "./store.ts";
import { plannedSeats, primaryTeam, researchSeats, teamsFor } from "./team.ts";
import type {
  Evidence,
  GateName,
  GateRun,
  JudgementGateName,
  ObjectionLedger,
  PlannedJudgement,
  Policy,
  Profile,
  Route,
  Stack,
  Target,
  WorkItem,
} from "./types.ts";
import { e2eTarget, GATE_NAMES, isBuiltInGate } from "./types.ts";
import { type CaptureOptions, captureUi } from "./ui-capture.ts";
import { stampVerdict } from "./witness.ts";
import { kindOfItem, lineSkip, raiseRoute } from "./work.ts";

const MANIFESTS = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "composer.json",
  "composer.lock",
  "pyproject.toml",
  "uv.lock",
  "poetry.lock",
  "requirements.txt",
]);

export function manifestChanged(changed: string[]): boolean {
  return changed.some(
    (p) => MANIFESTS.has(basename(p)) || /^requirements.*\.txt$/.test(basename(p)),
  );
}

/** The manifests of a cargo target: they plan its audit, and no other stack's manifest does (ADR 0002, the note of 2026-12-16). */
const CARGO_MANIFESTS = new Set(["Cargo.toml", "Cargo.lock"]);

/**
 * cargo-audit as the gate runs it (item 2026-12-16-001): in a folder the engine wrote that holds the
 * lockfile alone, against the database the engine cloned two folders up, with no network step of
 * its own. Never without `--file`: with none and no lockfile it would run cargo.
 */
const CARGO_AUDIT_COMMAND =
  "cargo-audit audit --json --no-fetch --no-yanked --file Cargo.lock --db ../../advisory-db";

/** A lockfile is read up to this size; a larger one is not a lockfile the gate copies. */
const CARGO_LOCK_CAP = 16 * 1024 * 1024;

const UNBASED = "the base commit could not be audited, so every advisory counts";

/** A lockfile over the cap is not read: the reason, with what the person checks. */
const CARGO_LOCK_TOO_LARGE =
  "Cargo.lock is larger than 16 MB and is not read: check that it is the lockfile cargo wrote";
const CARGO_BASE_LOCK_TOO_LARGE =
  "the base commit's Cargo.lock is larger than 16 MB and is not read: run the gate again once the item's base holds the lockfile cargo wrote";

function isCargo(target: Target): boolean {
  return target.packageManager === "cargo";
}

/** A cargo target's lockfile as the gate may read it, or why it has none: a regular file git does not ignore. */
type CargoLock = { path: string } | { reason: string };

/** What a plan already asked of git, by target path: one answer per target per plan. */
type CargoLocks = Map<string, CargoLock>;

function cargoLock(target: Target, root: string, known?: CargoLocks): CargoLock {
  const seen = known?.get(target.path);
  if (seen) return seen;
  const answer = readCargoLock(target, root);
  known?.set(target.path, answer);
  return answer;
}

function readCargoLock(target: Target, root: string): CargoLock {
  const path = join(root, target.path, "Cargo.lock");
  if (!exists(path)) return { reason: "no lockfile" };
  const size = regularFileSize(path);
  if (size === null) return { reason: "Cargo.lock is not a regular file" };
  if (size > CARGO_LOCK_CAP) return { reason: CARGO_LOCK_TOO_LARGE };
  const rel = target.path === "." ? "Cargo.lock" : `${target.path}/Cargo.lock`;
  try {
    // Exit 0 says ignored. Exit 1 (not ignored) and 128 (no repository) throw, and are not ignored.
    execFileSync("git", ["check-ignore", "-q", "--", rel], { cwd: root, stdio: "ignore" });
    return { reason: "Cargo.lock is ignored by git: no lockfile is committed" };
  } catch {
    return { path };
  }
}

/** Whether the target's manifest makes it a workspace root, by the Rust detector's own reading of it. */
function hasWorkspaceTable(target: Target, root: string): boolean {
  const text = readRegularText(join(root, target.path, "Cargo.toml"), MANIFEST_MAX_BYTES);
  return text !== null && isWorkspaceRoot(text);
}

/**
 * The target a workspace member's audit belongs to: the nearest cargo target that covers it, holds
 * a lockfile and is a workspace root, when the member has no lockfile and is no root itself. A
 * nested crate that is its own workspace root, or under a crate that is none, is not a member.
 */
function lockOwner(
  target: Target,
  profile: Profile,
  root: string,
  known: CargoLocks,
): Target | undefined {
  if (!isCargo(target) || "path" in cargoLock(target, root, known)) return undefined;
  if (hasWorkspaceTable(target, root)) return undefined;
  return profile.targets
    .filter(
      (t) =>
        t !== target &&
        isCargo(t) &&
        t.path !== target.path &&
        covers(t, target.path) &&
        "path" in cargoLock(t, root, known) &&
        hasWorkspaceTable(t, root),
    )
    .sort((a, b) => b.path.length - a.path.length)[0];
}

/** Whether a target covers a path: the root covers every path, any other its own folder. */
function covers(target: Target, path: string): boolean {
  return target.path === "." || path === target.path || path.startsWith(`${target.path}/`);
}

/** Looks the program up on PATH without starting a process, so planning stays fast enough for a hook. */
function onPath(binary: string, env: NodeJS.ProcessEnv): boolean {
  const extensions =
    process.platform === "win32" ? ["", ...(env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";")] : [""];
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const extension of extensions) {
      try {
        accessSync(join(dir, binary + extension), constants.X_OK);
        return true;
      } catch {
        // Not here; keep looking.
      }
    }
  }
  return false;
}

interface AuditTool {
  binary: string;
  /** In the tool's JSON, so the advisories can be read and compared with the base commit (ADR 0006). */
  command: string;
  lockfiles: string[];
  tool: AuditToolName;
  /** The manifest the baseline needs beside the lockfile. */
  manifest: string;
}

const NODE_AUDIT: Record<string, AuditTool> = {
  npm: {
    binary: "npm",
    command: "npm audit --audit-level=high --json",
    lockfiles: ["package-lock.json", "npm-shrinkwrap.json"],
    tool: "npm",
    manifest: "package.json",
  },
  pnpm: {
    binary: "pnpm",
    command: "pnpm audit --audit-level=high --json",
    lockfiles: ["pnpm-lock.yaml"],
    tool: "pnpm",
    manifest: "package.json",
  },
  yarn: {
    binary: "yarn",
    command: "yarn audit --level high --json",
    lockfiles: ["yarn.lock"],
    tool: "yarn",
    manifest: "package.json",
  },
  bun: {
    binary: "bun",
    command: "bun audit --json",
    lockfiles: ["bun.lock", "bun.lockb"],
    tool: "bun",
    manifest: "package.json",
  },
};

// The same runner prefix the Python detector uses for the other gates.
const PYTHON_AUDIT: Record<string, string> = {
  uv: "uv run pip-audit",
  poetry: "poetry run pip-audit",
  pip: "python -m pip_audit",
};

/** A team's test flow may take this long before it is a problem (the user's figure, 2026-10-14). */
export const TEST_TIMEOUT_MS = 20 * 60 * 1000;

/** The gate's own limit when the profile gives one; else the target's, with the twenty-minute floor for the test gate. */
export function gateTimeoutMs(target: Target, gate: GateName): number {
  const own = target.gates[gate]?.timeoutMs;
  if (own !== undefined) return own;
  return gate === "test" ? Math.max(target.timeoutMs, TEST_TIMEOUT_MS) : target.timeoutMs;
}

/** An audit that can run: its command, its tool, and the manifest and lockfile a baseline at the base commit needs (none for pip-audit, which audits an environment). */
export interface ResolvedAudit {
  command: string;
  tool: AuditToolName;
  files: string[];
}
export type AuditCommand = ResolvedAudit | { reason: string };

/** The audit for a target, or why it cannot run: an audit without a lockfile or a tool proves nothing. */
export function depsAuditCommand(
  target: Target,
  root: string,
  env: NodeJS.ProcessEnv = process.env,
  known?: CargoLocks,
): AuditCommand {
  const dir = join(root, target.path);
  if (isCargo(target)) {
    const lock = cargoLock(target, root, known);
    if ("reason" in lock) return lock;
    if (!onPath("cargo-audit", env))
      return { reason: "cargo-audit not on PATH (cargo install cargo-audit --locked)" };
    return { command: CARGO_AUDIT_COMMAND, tool: "cargo-audit", files: ["Cargo.lock"] };
  }
  if (target.stack === "python") {
    if (!onPath("pip-audit", env)) return { reason: "pip-audit not on PATH" };
    // Own keys only: a package manager named like an inherited key (toString) is no runner.
    const own = Object.hasOwn(PYTHON_AUDIT, target.packageManager)
      ? PYTHON_AUDIT[target.packageManager]
      : undefined;
    const prefix = own ?? PYTHON_AUDIT.pip ?? "pip-audit";
    return { command: `${prefix} --format=json`, tool: "pip-audit", files: [] };
  }
  let tool: AuditTool | undefined;
  if (target.stack === "node") {
    tool = Object.hasOwn(NODE_AUDIT, target.packageManager)
      ? NODE_AUDIT[target.packageManager]
      : undefined;
    // Yarn Berry dropped `yarn audit`; its audit lives under `yarn npm`.
    if (tool && target.packageManager === "yarn" && exists(join(dir, ".yarnrc.yml")))
      tool = { ...tool, command: "yarn npm audit --severity high --json" };
  } else if (target.stack === "php") {
    // An abandoned package is reported, never a failure (finding 23).
    tool = {
      binary: "composer",
      command: "composer audit --format=json --abandoned=report",
      lockfiles: ["composer.lock"],
      tool: "composer",
      manifest: "composer.json",
    };
  }
  if (!tool) return { reason: `no audit tool for ${target.packageManager}` };
  const present = tool.lockfiles.filter((name) => exists(join(dir, name)));
  if (present.length === 0) return { reason: "no lockfile" };
  if (!onPath(tool.binary, env)) return { reason: `${tool.binary} not on PATH` };
  return { command: tool.command, tool: tool.tool, files: [tool.manifest, ...present] };
}

/**
 * The advisories the item's base commit already had (ADR 0006): the manifest and the lockfile at
 * `baseCommit` are audited in a scratch folder under `.crew/local/`. No lockfile at the base means
 * nothing was locked, so every advisory is the item's; a base that cannot be read or audited is
 * unreadable, and the caller counts every advisory and says why.
 */
async function baselineAdvisories(
  paths: CrewPaths,
  work: WorkItem,
  target: Target,
  audit: ResolvedAudit,
  where: string,
  env?: NodeJS.ProcessEnv,
): Promise<{ readable: boolean; advisories: string[] }> {
  if (!work.baseCommit || audit.files.length === 0) return { readable: false, advisories: [] };
  const scratch = join(paths.crewDir, "local", "audit-base", work.id, where || "root");
  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(scratch, { recursive: true });
  let lockfiles = 0;
  for (const [index, file] of audit.files.entries()) {
    const rel = target.path === "." ? file : `${target.path}/${file}`;
    const text = gitShowFile(paths.root, work.baseCommit, rel);
    if (text === null) continue;
    writeText(join(scratch, file), text);
    if (index > 0) lockfiles += 1;
  }
  if (lockfiles === 0) return { readable: true, advisories: [] };
  const log = join(workDir(paths, work.id), "logs", `deps-base-${where}-${Date.now()}.txt`);
  const result = await runCommand(audit.command, {
    cwd: scratch,
    timeoutMs: gateTimeoutMs(target, "deps"),
    logPath: log,
    env,
  });
  const report = parseAudit(audit.tool, readTextQuietly(log) ?? result.tail);
  return { readable: report.readable && !result.timedOut, advisories: report.advisories };
}

/**
 * The advisories of a run set beside the base commit's (ADR 0006): the ones the base already had,
 * the ones it lacked, and the sentence that counts them. A base of null could not be audited, so
 * every advisory is new. One function for every tool.
 */
function compareAdvisories(
  current: string[],
  base: string[] | null,
): { known: string[]; fresh: string[]; count: string | undefined } {
  const known = base ? current.filter((a) => base.includes(a)) : [];
  const fresh = base ? current.filter((a) => !base.includes(a)) : current;
  const count = fresh.length
    ? `${fresh.length} new: ${fresh.join(", ")}${known.length ? `; ${known.length} known before` : ""}`
    : known.length
      ? `${known.length} known before this item, none introduced`
      : undefined;
  return { known, fresh, count };
}

/** The deps gate judged against the base commit: new advisories fail, known ones are named, an unreadable report falls back to the exit code. */
async function judgeAudit(
  run: GateRun,
  audit: ResolvedAudit,
  paths: CrewPaths,
  work: WorkItem,
  target: Target,
  where: string,
  env?: NodeJS.ProcessEnv,
): Promise<GateRun> {
  const text = (run.log && readTextQuietly(join(workDir(paths, work.id), run.log))) || run.tail;
  const report = parseAudit(audit.tool, text);
  if (!report.readable) return { ...run, reason: "audit report unreadable; judged by exit code" };
  const started = Date.now();
  const baseline = await baselineAdvisories(paths, work, target, audit, where, env);
  const { known, fresh, count } = compareAdvisories(
    report.advisories,
    baseline.readable ? baseline.advisories : null,
  );
  const reason = fresh.length && !baseline.readable ? `${count}; ${UNBASED}` : count;
  return {
    ...run,
    status: fresh.length ? "fail" : "pass",
    durationMs: run.durationMs + (Date.now() - started),
    ...(reason ? { reason } : {}),
    advisories: {
      current: report.advisories.length,
      known: known.length,
      fresh,
      baselined: baseline.readable,
    },
  };
}

const cargoSentence = {
  fetch: (log: string) =>
    `the advisory database could not be fetched from github.com/rustsec/advisory-db (log: ${log}): check the network, then run the gate again`,
  lockfile: (log: string) =>
    `cargo-audit could not read Cargo.lock or write its report (exit 2, log: ${log}): update cargo-audit or regenerate the lockfile`,
  noReport: (log: string) => `cargo-audit gave no report (log: ${log}): run the gate again`,
  base: (log: string) =>
    `the base commit's Cargo.lock could not be audited (log: ${log}): run the gate again`,
};

/**
 * A cargo target's audit (item 2026-12-16-001; ADR 0006, the note of 2026-12-16). The lockfile as it
 * stands and as it was at the base commit are each copied into a folder of the run's own and audited
 * there with no network step, no project configuration and an empty home, against the one database
 * the run cloned. A run that gives no report is unavailable, never judged by its exit code: exit 1
 * is cargo-audit's answer both for a vulnerability and for a database it could not load.
 */
async function runCargoAudit(
  paths: CrewPaths,
  work: WorkItem,
  target: Target,
  base: GateRun,
  where: string,
  env: NodeJS.ProcessEnv | undefined,
  logName: string | undefined,
  dbRun: AdvisoryDbRun,
): Promise<GateRun> {
  const started = Date.now();
  const named = (suffix: string, fallback: string) =>
    logName ? logName.replace(/\.txt$/, `-${suffix}.txt`) : fallback;
  const log = logName ?? `logs/deps-${where}-${started}.txt`;
  const dbLog = named("db", `logs/deps-db-${started}.txt`);
  const baseLog = named("base", `logs/deps-base-${where}-${started}.txt`);
  const abs = (name: string) => join(workDir(paths, work.id), name);
  const shell: GateRun = {
    ...base,
    command: CARGO_AUDIT_COMMAND,
    commandSource: "detected",
    confirmed: true,
  };
  const unavailable = (reason: string, ran: Partial<GateRun> = {}): GateRun => ({
    ...shell,
    ...ran,
    status: "unavailable",
    reason,
    durationMs: Date.now() - started,
  });

  const db = await advisoryDbOnce(dbRun, paths, work.id, abs(dbLog), dbLog);
  if ("failed" in db) return unavailable(cargoSentence.fetch(db.log));

  const lockPath = join(paths.root, target.path, "Cargo.lock");
  const lockNow = readRegularText(lockPath, CARGO_LOCK_CAP);
  if (lockNow === null)
    return unavailable(
      isRegularFile(lockPath) ? CARGO_LOCK_TOO_LARGE : "Cargo.lock is not a regular file",
    );
  const scratch = join(runDir(dbRun, paths, work.id), where);
  rmSync(scratch, { recursive: true, force: true });
  const home = join(scratch, "cargo-home");
  for (const dir of ["current", "base", "cargo-home"])
    mkdirSync(join(scratch, dir), { recursive: true });
  writeText(join(scratch, "current", "Cargo.lock"), lockNow);
  // No audit.toml of the person's reaches the run either: cargo-audit looks in CARGO_HOME, then ~/.cargo.
  const runEnv = { ...(env ?? process.env), CARGO_HOME: home, HOME: home };
  const timeoutMs = gateTimeoutMs(target, "deps");

  const first = await runCommand(CARGO_AUDIT_COMMAND, {
    cwd: join(scratch, "current"),
    timeoutMs,
    logPath: abs(log),
    env: runEnv,
  });
  const ran: Partial<GateRun> = { exit: first.exit, log, tail: first.tail };
  if (first.timedOut)
    return {
      ...shell,
      ...ran,
      status: "fail",
      reason: "timed out",
      durationMs: Date.now() - started,
    };
  if (gaveNoResult(first)) return unavailable(first.refused ?? noResultReason(first.exit), ran);
  const report = parseAudit("cargo-audit", readTextQuietly(abs(log)) ?? first.tail);
  if (!report.readable)
    return unavailable(
      first.exit === 2 ? cargoSentence.lockfile(log) : cargoSentence.noReport(log),
      ran,
    );

  const notes: string[] = [];
  let baseAdvisories: string[] | null = [];
  let baselined = true;
  const rel = target.path === "." ? "Cargo.lock" : `${target.path}/Cargo.lock`;
  const lockBase = work.baseCommit ? gitShowFile(paths.root, work.baseCommit, rel) : null;
  if (!work.baseCommit) {
    // No base to compare with: every advisory counts, as for every tool (ADR 0006).
    baseAdvisories = null;
    baselined = false;
  } else if (lockBase === null) {
    // Nothing was locked at the base: every advisory is the item's.
    notes.push("Cargo.lock is not in the base commit");
  } else if (Buffer.byteLength(lockBase) > CARGO_LOCK_CAP) {
    // The same cap on both sides: a base lockfile the gate would not read now is not read then.
    return unavailable(CARGO_BASE_LOCK_TOO_LARGE, ran);
  } else {
    writeText(join(scratch, "base", "Cargo.lock"), lockBase);
    const second = await runCommand(CARGO_AUDIT_COMMAND, {
      cwd: join(scratch, "base"),
      timeoutMs,
      logPath: abs(baseLog),
      env: runEnv,
    });
    const baseReport = parseAudit("cargo-audit", readTextQuietly(abs(baseLog)) ?? second.tail);
    // The engine's own second run failing says nothing of the change: not a fail, not a pass.
    if (second.timedOut || gaveNoResult(second) || !baseReport.readable)
      return unavailable(cargoSentence.base(baseLog), ran);
    baseAdvisories = baseReport.advisories;
    if (lockBase === lockNow) notes.push("Cargo.lock is unchanged since the base commit");
  }
  notes.push(`advisory-db ${db.commit.slice(0, 12)}`);
  const { known, fresh, count } = compareAdvisories(report.advisories, baseAdvisories);
  const note = notes.join("; ");
  const counted = count && fresh.length && !baselined ? `${count}; ${UNBASED}` : count;
  return {
    ...shell,
    ...ran,
    status: fresh.length ? "fail" : "pass",
    durationMs: Date.now() - started,
    reason: [counted, note].filter(Boolean).join("; "),
    advisories: { current: report.advisories.length, known: known.length, fresh, baselined, note },
  };
}

/** The gate table from the spec, section 12, the same on every route since ADR 0002. Secrets and e2e are planned separately, once per item. */
export function gatesForTarget(target: Target, policy: Policy, changed: string[]): GateName[] {
  const has = (gate: GateName): boolean => !!target.gates[gate];
  const gates: GateName[] = [];
  if (has("build")) gates.push("build");
  // Tests run on every route: a target without a command is planned so the run says so, unless the
  // user unset the gate on purpose (finding 87: another target runs the same suite).
  if (!target.unset?.includes("test")) gates.push("test");
  if (has("lint")) gates.push("lint");
  if (has("typecheck")) gates.push("typecheck");
  // On every route the audit looks at the change: dependencies the item did not touch are the owner's standing debt (ADR 0002).
  // A cargo target is planned by its own manifests alone, and they plan no other stack's audit.
  const touchesManifest = isCargo(target)
    ? changed.some((p) => covers(target, p) && CARGO_MANIFESTS.has(basename(p)))
    : manifestChanged(changed);
  if (touchesManifest) gates.push("deps");
  // The built-in gates are planned by the change, never required per target (secrets on every item,
  // design-lint on a frontend path, e2e once per item).
  for (const gate of policy.requiredGates)
    if (!isBuiltInGate(gate) && gate !== "e2e" && !gates.includes(gate)) gates.push(gate);
  return gates;
}

/** Whether the item's change calls for the e2e gate (SP7 §8.2, SP9 Task 5): a frontend path (an interface file or a design contract), a public-api path, or the policy requiring it. */
function wantsE2e(policy: Policy, changed: string[]): boolean {
  return (
    policy.requiredGates.includes("e2e") ||
    changed.some(isFrontendPath) ||
    riskAreasForPaths(changed, policy).includes("public-api")
  );
}

/** An audit the standard route left out of a plan: its target, its stack where two targets share the path, and why it cannot run. */
export interface AuditLeftOut {
  target: string;
  stack?: Stack;
  reason: string;
  /** Set for a workspace's member: the target that holds its lockfile, where its audit runs. Such an entry is left out on every route. */
  auditedAt?: string;
}

/**
 * The gates a change plans, and beside them the audits the standard route left out because they
 * cannot run. One function makes both, so the plan and what is said of it come from one answer.
 */
function planOf(
  route: Route,
  profile: Profile,
  policy: Policy,
  changed: string[],
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): { planned: PlannedGate[]; leftOut: AuditLeftOut[] } {
  const leftOut: AuditLeftOut[] = [];
  // What this plan asked of git about each cargo target's lockfile, so it asks once.
  const locks: CargoLocks = new Map();
  // The prose scan right after the secret scan, on every item and route (2026-10-29-001, D-2).
  const planned: PlannedGate[] = [
    { gate: "secrets", target: "." },
    { gate: "prose", target: "." },
  ];
  // The design lint right after the scan, on a frontend path (an interface file or a design
  // contract), on every route (SP9 Task 6).
  if (changed.some(isFrontendPath)) planned.push({ gate: "design-lint", target: "." });
  // The detector right after the lint, when an interface file of the change exists for it to read
  // (item 2026-11-17-001).
  if (detectableFiles(root, changed).length > 0)
    planned.push({ gate: "design-detect", target: "." });
  const touched = profile.targets.filter(
    (t) => changed.length === 0 || changed.some((p) => covers(t, p)),
  );
  // Two manifests in one folder (composer.json beside package.json) are two targets at one path;
  // the stack then names which one a gate belongs to (finding 8 of the real-use phase).
  const atPath = new Map<string, number>();
  for (const t of profile.targets) atPath.set(t.path, (atPath.get(t.path) ?? 0) + 1);
  for (const target of touched) {
    const member =
      target.workspaceOf !== undefined &&
      profile.targets.some((t) => t.path === target.workspaceOf);
    const shared = (atPath.get(target.path) ?? 0) > 1;
    for (const gate of gatesForTarget(target, policy, changed)) {
      // A cargo workspace's member has no lockfile of its own: its audit is the owner's, on every
      // route and whatever the policy requires.
      const owner = gate === "deps" ? lockOwner(target, profile, root, locks) : undefined;
      if (owner) {
        const at = owner.path === "." ? "." : owner.path;
        leftOut.push({
          target: target.path,
          ...(shared ? { stack: target.stack } : {}),
          reason: `its dependencies are locked in ${at}/Cargo.lock, so its audit belongs to the target ${at}`,
          auditedAt: owner.path,
        });
        continue;
      }
      // A workspace member runs only the gates it defines; the package that lists it runs the rest once.
      if (member && !target.gates[gate]) continue;
      // On the standard route the audit is required only when a tool exists, unless the policy
      // requires it; on the full route it must be skipped explicitly.
      if (gate === "deps" && route === "standard" && !policy.requiredGates.includes("deps")) {
        const audit = depsAuditCommand(target, root, env, locks);
        if ("reason" in audit) {
          leftOut.push({
            target: target.path,
            ...(shared ? { stack: target.stack } : {}),
            reason: audit.reason,
          });
          continue;
        }
      }
      planned.push({ gate, target: target.path, ...(shared ? { stack: target.stack } : {}) });
    }
  }
  // A profile with no target, or a changed file no target covers, plans the test gate at the root
  // anyway: it ends unavailable until a command is set, so an item is never proven by the secrets
  // gate alone (finding #36 of the real-use phase).
  const uncovered =
    profile.targets.length === 0 ||
    changed.some((path) => !profile.targets.some((t) => covers(t, path)));
  if (uncovered && !planned.some((g) => g.gate === "test" && g.target === "."))
    planned.push({ gate: "test", target: "." });
  // The e2e gate runs the whole application once per item, never per target: on the first target
  // with a command, else at the root, where the run says what is missing (SP7 §8.2).
  if (wantsE2e(policy, changed)) {
    const runner = e2eTarget(profile);
    const shared = runner !== undefined && (atPath.get(runner.path) ?? 0) > 1;
    planned.push({
      gate: "e2e",
      target: runner?.path ?? ".",
      ...(shared && runner ? { stack: runner.stack } : {}),
    });
  }
  return { planned, leftOut };
}

export function plannedGates(
  route: Route,
  profile: Profile,
  policy: Policy,
  changed: string[],
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): PlannedGate[] {
  return planOf(route, profile, policy, changed, root, env).planned;
}

/** The audits the standard route leaves out of a change's plan; empty on the other routes and where the policy requires `deps`. */
export function auditsLeftOut(
  route: Route,
  profile: Profile,
  policy: Policy,
  changed: string[],
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): AuditLeftOut[] {
  return planOf(route, profile, policy, changed, root, env).leftOut;
}

/** One audit left out, as the gate run and the report say it. */
function planNote(entry: AuditLeftOut): string {
  const where = `${entry.target}${entry.stack ? `, ${entry.stack}` : ""}`;
  if (entry.auditedAt !== undefined) return `deps (${where}) not planned: ${entry.reason}`;
  return `deps (${where}) not planned: ${entry.reason}; no audit ran for this change, and on the standard route the verdict does not wait for it (the policy's requiredGates can require it)`;
}

/** The lines on the audits an item's change leaves out, as it stands now: worked out, never stored. */
export function planNotesFor(
  paths: CrewPaths,
  work: WorkItem,
  profile: Profile,
  policy: Policy,
): string[] {
  const changed = changedWatchedPaths(paths.root, profile, work);
  return auditsLeftOut(work.route, profile, policy, changed, paths.root).map(planNote);
}

/** Why a gate whose command gave no result is unavailable: fixed sentences, never a line of the command's output. */
export const NOT_FOUND_REASON =
  "its command did not run (exit 127, not found); the log holds the shell's message";
export const NOT_EXECUTABLE_REASON =
  "its command did not run (exit 126, not executable); the log holds the shell's message";
export const NO_EXIT_REASON =
  "its command ended with no exit status (not started, or ended by a signal); the log holds its output";

function noResultReason(exit: number | null): string {
  if (exit === 127) return NOT_FOUND_REASON;
  if (exit === 126) return NOT_EXECUTABLE_REASON;
  return NO_EXIT_REASON;
}

/** The target a planned gate belongs to: by path, and by stack where the plan names one. */
function targetOf(profile: Profile, planned: PlannedGate): Target | undefined {
  return profile.targets.find(
    (t) => t.path === planned.target && (planned.stack === undefined || t.stack === planned.stack),
  );
}

/** A run of the same gate at the same path that this plan supersedes: its own stack, a row from before stacks were recorded, or any row when the plan names no stack. */
function superseded(run: GateRun, planned: PlannedGate): boolean {
  return (
    run.gate === planned.gate &&
    run.target === planned.target &&
    (planned.stack === undefined || run.stack === undefined || run.stack === planned.stack)
  );
}

const SOURCE_EXTENSIONS = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|php|py|rb|go|rs|java|kt|cs)$/i;

/**
 * The test command of a todo (SP7 §8.1): the target's scoped template with the todo's source files
 * under the target substituted for `{files}`, or the target's whole test command when the profile
 * has no template or the todo touched no source file of the target; null with no test command.
 */
export function scopedTestCommand(target: Target, scope: readonly string[]): string | null {
  const whole = target.gates.test?.command;
  return whole === undefined ? null : narrowedTest(target, whole, scope);
}

/** `whole` narrowed to the todo's source files under the target by its scoped template, or `whole` itself. */
function narrowedTest(target: Target, whole: string, scope: readonly string[]): string {
  if (!target.testScoped) return whole;
  const prefix = target.path === "." ? "" : `${target.path}/`;
  const files = scope
    .filter((p) => (prefix ? p.startsWith(prefix) : true) && SOURCE_EXTENSIONS.test(p))
    .map((p) => (prefix ? p.slice(prefix.length) : p));
  if (!files.length) return whole;
  // A function replacer: a replacement string would read `$&`, `$'` or `$`+backtick inside a file name.
  return target.testScoped.command.replace("{files}", () => files.map(shellWord).join(" "));
}

/**
 * A todo's own gate (SP7 §8.1): the deterministic gates the todo's files plan, without the secrets
 * scan (the item's gate run scans the whole change) and without the e2e run (the item's run proves
 * the whole application), the test command scoped to those files. The
 * runs are returned to the todo's record, never written to the item's evidence; an `unavailable`
 * test gate fails the todo, since a todo with nothing to test is not proven.
 */
export async function runTaskGate(
  paths: CrewPaths,
  work: WorkItem,
  profile: Profile,
  policy: Policy,
  scope: string[],
  /** The environment of the gates' commands, the process's when none is given. */
  env?: NodeJS.ProcessEnv,
  /** Where a cargo target's advisory database comes from, when not the engine's own origin: a test's. */
  advisoryDb?: AdvisoryDbSource,
): Promise<{ status: "pass" | "fail"; runs: GateRun[]; judgement: PlannedJudgement[] }> {
  const planned = plannedGates(work.route, profile, policy, scope, paths.root, env).filter(
    (p) => p.gate !== "secrets" && p.gate !== "prose" && p.gate !== "e2e",
  );
  const stamp = gitHead(paths.root) ?? "none";
  const runs: GateRun[] = [];
  const dbRun: AdvisoryDbRun = { source: advisoryDb };
  try {
    for (const p of planned)
      runs.push(
        await runOneGate(
          paths,
          work,
          profile,
          p,
          stamp,
          scope,
          policy,
          scope,
          undefined,
          env,
          dbRun,
        ),
      );
  } finally {
    endAdvisoryDbRun(dbRun);
  }
  // The judgement the scope asks for is planned here and run by the roles, never by the engine (SP7b decision 14).
  return {
    status: runs.length && runs.every((r) => r.status === "pass") ? "pass" : "fail",
    runs,
    judgement: plannedTaskJudgement(scope, policy),
  };
}

/**
 * One planned gate run for one target: the profile's command in the target's folder under its
 * timeout, judged as the gate asks (the deps audit against the item's base commit, lint and
 * typecheck by the files they name, the secrets scan over the item's change). The audit (SP8
 * Task 4) calls it with an item whose base commit is null, so nothing is compared with a base, and
 * names each log itself.
 */
export async function runOneGate(
  paths: CrewPaths,
  work: WorkItem,
  profile: Profile,
  planned: PlannedGate,
  fingerprint: string,
  changed: string[],
  policy: Policy,
  scope?: readonly string[],
  logName?: string,
  env?: NodeJS.ProcessEnv,
  /** The run this line belongs to, whose advisory database it shares; a line run alone makes and ends its own. */
  advisoryDb?: AdvisoryDbRun,
): Promise<GateRun> {
  const { gate, target: targetPath } = planned;
  const at = nowIso();
  const base: GateRun = {
    gate,
    target: targetPath,
    ...(planned.stack ? { stack: planned.stack } : {}),
    command: null,
    commandSource: null,
    confirmed: true,
    exit: null,
    status: "unavailable",
    durationMs: 0,
    at,
    log: null,
    tail: "",
    fingerprint,
  };
  if (gate === "secrets") {
    // A change the scan could not read leaves the gate unavailable with the reason, as the prose
    // scan does (2026-10-29-001, AC-16).
    const started = Date.now();
    const scan = await scanSecrets(paths.root, profile, work.baseCommit);
    return {
      ...base,
      command: scan.usedGitleaks ? "built-in secret scan + gitleaks" : "built-in secret scan",
      exit: scan.status === "pass" ? 0 : 1,
      status: scan.status,
      durationMs: Date.now() - started,
      tail: scan.tail,
      ...(scan.status === "unavailable" ? { reason: scan.tail } : {}),
    };
  }
  if (gate === "prose") {
    // The prose scan (2026-10-29-001, P-5): the item's own change since its base; a change it
    // could not read leaves the gate unavailable with the reason, never a clean pass.
    const started = Date.now();
    const scan = runProse(paths.root, profile, work.baseCommit, changed);
    return {
      ...base,
      command: "built-in prose scan",
      exit: scan.status === "pass" ? 0 : 1,
      status: scan.status,
      durationMs: Date.now() - started,
      tail: scan.tail,
      ...(scan.status === "unavailable" ? { reason: scan.tail } : {}),
    };
  }
  if (gate === "design-lint") {
    // The design lint (SP9 Task 6): the item's change, or a todo's scope, read as text; the item's
    // run writes the file the reviewer reads, a todo's run writes nothing.
    return {
      ...base,
      ...runDesignLint({
        paths,
        work,
        profile,
        files: scope ?? changed,
        policy,
        writes: scope === undefined,
      }),
    };
  }
  if (gate === "design-detect") {
    // The detector (item 2026-11-17-001): the engine's own command over the change's interface
    // files, or a todo's; never a command of the profile.
    return {
      ...base,
      commandSource: "detected",
      ...(await runDesignDetect({ paths, work, files: scope ?? changed, env })),
    };
  }
  const target = targetOf(profile, planned);
  // A pack's command is never run unseen (SP6 Task 2 AC-3): proposed until a person confirms it
  // in this project, the gate says so and the item stays unproven; a core detector's own guess
  // runs. The hold stands before every runner that reads the target's command, the e2e's included
  // (round 3); the deps gate runs the audit tool, never a configured command.
  const held = (command: string, what: string, pack: string): GateRun => ({
    ...base,
    command,
    commandSource: "proposed",
    confirmed: false,
    reason: `pack ${pack}'s ${what} is not confirmed (crew profile confirm ${gate})`,
  });
  const own = gate === "deps" ? undefined : target?.gates[gate];
  const ownPack = proposedByPack(own);
  if (own && ownPack) return held(own.command, "command", ownPack);
  if (gate === "e2e") {
    const where = targetPath.replace(/[^a-z0-9]+/gi, "_");
    return runE2e({
      paths,
      work,
      profile,
      target: target ?? null,
      base,
      timeoutMs: target ? gateTimeoutMs(target, "e2e") : 0,
      log: `logs/e2e-${where}-${Date.now()}.txt`,
    });
  }
  if (!target)
    return {
      ...base,
      reason:
        gate === "test"
          ? 'no test command (crew profile set test "<cmd>")'
          : "target not in profile",
    };
  const where =
    targetPath.replace(/[^a-z0-9]+/gi, "_") + (planned.stack ? `-${planned.stack}` : "");
  let command: string | null;
  let source: GateRun["commandSource"] = "detected";
  let audit: ResolvedAudit | null = null;
  if (gate === "deps") {
    const found = depsAuditCommand(target, paths.root, env);
    if ("reason" in found) return { ...base, reason: found.reason };
    // cargo-audit runs in the engine's folders, never in the target's, and has its own verdict.
    if (found.tool === "cargo-audit") {
      const own: AdvisoryDbRun = advisoryDb ?? {};
      try {
        return await runCargoAudit(paths, work, target, base, where, env, logName, own);
      } finally {
        if (!advisoryDb) endAdvisoryDbRun(own);
      }
    }
    audit = found;
    command = found.command;
  } else {
    const configured = target.gates[gate];
    if (!configured) return { ...base, reason: "no command" };
    // A todo's gate runs the test command narrowed to the todo's files where the profile knows how (SP7 §8.1).
    command =
      gate === "test" && scope
        ? narrowedTest(target, configured.command, scope)
        : configured.command;
    source = configured.source;
    // The scoped template the same rule gave is held on its own confirmation (the security, risk
    // and architecture gates' finding): a todo's gate runs it, whatever the whole command's state.
    const scopedPack = proposedByPack(target.testScoped);
    if (gate === "test" && scope && command !== configured.command && scopedPack)
      return held(command, "scoped test command", scopedPack);
  }
  const log = logName ?? `logs/${gate}-${where}-${Date.now()}.txt`;
  const result = await runCommand(command, {
    cwd: join(paths.root, targetPath),
    timeoutMs: gateTimeoutMs(target, gate),
    logPath: join(workDir(paths, work.id), log),
    env,
  });
  const passed = result.exit === 0 && !result.timedOut;
  const run: GateRun = {
    ...base,
    command,
    commandSource: source,
    confirmed: source !== "proposed",
    exit: result.exit,
    status: passed ? "pass" : "fail",
    durationMs: result.durationMs,
    log,
    tail: result.tail,
    ...(result.timedOut ? { reason: "timed out" } : {}),
  };
  // The audit is judged against the item's base commit, not by its exit code alone (ADR 0006).
  if (result.timedOut) return run;
  // A command that gave no result is read neither as an audit's report nor for the files it names.
  if (gaveNoResult(result))
    return { ...run, status: "unavailable", reason: result.refused ?? noResultReason(result.exit) };
  if (audit) return judgeAudit(run, audit, paths, work, target, where, env);
  // Lint and typecheck are judged by the files they name (ADR 0006).
  if ((gate === "lint" || gate === "typecheck") && run.status === "fail")
    return judgeProblems(run, paths, work, targetPath, changed);
  return run;
}

/**
 * A failing lint or typecheck read for the files it names: problems only in files the item never
 * changed are the repository's standing debt, counted and not failing; a problem in a file the item
 * changed fails, named. A run that names no file is judged by its exit code as before. A run whose
 * command gave no result never reaches here.
 */
function judgeProblems(
  run: GateRun,
  paths: CrewPaths,
  work: WorkItem,
  targetPath: string,
  changed: string[],
): GateRun {
  const text = (run.log && readTextQuietly(join(workDir(paths, work.id), run.log))) || run.tail;
  const named = namedFiles(text, [join(paths.root, targetPath), paths.root], paths.root);
  if (named.length === 0) return run;
  const touched = named.filter((file) => changed.includes(file));
  const untouched = named.length - touched.length;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (touched.length === 0) {
    return {
      ...run,
      status: "pass",
      reason: `${plural(named.length, "file")} with problems, none changed by this item (pre-existing)`,
      problems: { touched, untouched },
    };
  }
  return {
    ...run,
    reason: `problems in files this item changed: ${touched.join(", ")}${untouched ? `; ${plural(untouched, "untouched file")} also` : ""}`,
    problems: { touched, untouched },
  };
}

export interface GateOutcome {
  evidence: Evidence;
  verdict: "proven" | "unproven";
  unproven: string[];
  planned: PlannedGate[];
  changed: string[];
  raised: Route | null;
  tampered: boolean;
  /** The judgement gates the item needs, printed before the roles run them (SP2 §10). */
  judgement: PlannedJudgement[];
  /** The review folder, written when a judgement gate is planned; null when none is. */
  review: string | null;
  /** What the review's patch lacks, when something could not be cut (review of SP2b, findings 9 and 10). */
  reviewNote: string | null;
  /** The files of the review folder this run removed as written for other code (finding 261). */
  reviewSetAside: string[];
  /** Lines the run prints about the project's standing e2e skip (finding 223): why it no longer holds. */
  standingNotes: string[];
  /** Lines the run prints about its plan: an audit the standard route left out, and why. */
  planNotes: string[];
  /** The lines of the engine's own capture (item 2026-12-08-001): empty when it did not apply. */
  captureLines: string[];
  /** Set when the evidence could not be saved (edited outside the engine during the run, or the lock held): nothing recorded, the verdict unproven on the in-memory evidence (finding 81). */
  saveRefused?: string;
}

/**
 * The files the reviewers read (finding 134): every path the item changed, watched or not (`all`,
 * git's view, so an ignored file stays out), but the engine's own `.crew/` (compared without
 * regard to case). Outside git, or with nothing there, the watched list the rest of the run reads.
 */
export function reviewPaths(all: readonly string[], watched: readonly string[]): string[] {
  const reviewed = all.filter((p) => !p.toLowerCase().startsWith(".crew/"));
  return reviewed.length ? reviewed : [...watched];
}

const hitText = (h: Hit) => `${h.term} (${h.file})`;

/** Every hit, named: `email (tests/a.test.ts), password (src/legacy/a.ts)`. */
function allHits(hits: readonly Hit[]): string {
  return hits.map(hitText).join(", ");
}

/** The first hit named and the others counted: `email (src/a.ts) and 2 more`. */
function firstHit(first: Hit, others: number): string {
  return `${hitText(first)}${others ? ` and ${others} more` : ""}`;
}

/**
 * What a change's added lines say of personal data (finding 149), as reasons on the item, each
 * written once and naming a term and a file, never a line: a patch that could not be cut, and the
 * hits of a test file or an excluded path, which never raise. Returns the hits that may raise.
 */
function notePersonalData(
  root: string,
  work: WorkItem,
  changed: readonly string[],
  policy: Policy,
): Hit[] {
  const cut = reviewPatch(root, work.baseCommit, changed);
  if (cut.note) noteOnce(work, `the change's lines were not read for personal data: ${cut.note}`);
  const { read, unread } = personalDataRisk(personalDataTerms(cut.patch), policy);
  if (unread.length)
    noteOnce(
      work,
      `personal data in lines not read for risk (test or excluded): ${allHits(unread)}`,
    );
  return read;
}

/**
 * The personal-data area and the security review whatever the agent answered (finding 149): a
 * fast item is raised to standard, never to full (a path does that). True when the route rose.
 */
function raiseForPersonalData(work: WorkItem, read: readonly Hit[]): boolean {
  const first = read[0];
  if (!first || work.riskAreas.includes("personal-data")) return false;
  work.riskAreas.push("personal-data");
  const reason = `the change's lines name personal data: ${firstHit(first, read.length - 1)}`;
  noteOnce(work, reason);
  return raiseRoute(work, "standard", reason);
}

function noteOnce(work: WorkItem, reason: string): void {
  if (!work.routeReasons.includes(reason)) work.routeReasons.push(reason);
}

export async function runGates(
  paths: CrewPaths,
  work: WorkItem,
  profile: Profile,
  policy: Policy,
  /** `env`: the environment of the gates' commands, the process's when none is given (finding 147). */
  options: {
    only?: readonly (GateName | JudgementGateName)[];
    tampered?: boolean;
    env?: NodeJS.ProcessEnv;
    /** The engine's own capture's pin and bounds, when not the gate run's (item 2026-12-08-001). */
    capture?: CaptureOptions;
    /** Where a cargo target's advisory database comes from, when not the engine's own origin: a test's. No command sets it. */
    advisoryDb?: AdvisoryDbSource;
  } = {},
): Promise<GateOutcome> {
  const base = work;
  const changed = changedWatchedPaths(paths.root, profile, base);
  const pathRisk = riskAreasForPaths(changed, policy);
  // A path the policy kept from raising the route is named once, so the loosening is on record.
  const excluded = excludedRiskPaths(changed, policy);
  const excludedNote = "risk paths excluded by the team policy: ";
  if (excluded.length && !work.routeReasons.some((r) => r.startsWith(excludedNote)))
    work.routeReasons.push(`${excludedNote}${excluded.join(", ")}`);
  let raised: Route | null = null;
  if (pathRisk.length) {
    for (const area of pathRisk) if (!work.riskAreas.includes(area)) work.riskAreas.push(area);
    const from = work.route;
    if (raiseRoute(work, "full", `the change touches ${pathRisk.join(", ")} paths`)) {
      raised = "full";
      // The raise at the gate, kept so the person may skip the review it now asks (finding 255).
      work.routeRaisedAtGate = { from, at: nowIso() };
    }
  }
  const personal = notePersonalData(paths.root, work, changed, policy);
  if (raiseForPersonalData(work, personal) && !raised) raised = "standard";
  const { planned, leftOut } = planOf(
    work.route,
    profile,
    policy,
    changed,
    paths.root,
    options.env,
  );
  const read = loadEvidence(paths, work.id);
  const evidence = read.evidence;
  // The caller knows about the work item and the profile; the evidence and the ledger are checked here.
  const tampered = !!options.tampered || read.tampered || loadLedger(paths, work.id).tampered;
  const fingerprintBefore = computeFingerprint(paths.root, profile, base);
  // The stamp the runs carry: the tree before them, or as the build gate left it (finding 18).
  let stamp = fingerprintBefore;
  // `--only` with judgement names alone runs no deterministic gate: the inputs are rewritten and the plan stands.
  const onlyGates = options.only?.filter((g): g is GateName => GATE_NAMES.includes(g as GateName));
  // The project's standing e2e skip, decided once for the run from the policy and the profile (finding 223).
  const standing = standingState(policy, profile);
  const standingNotes: string[] = [];
  // One advisory database for the run's cargo lines, in a folder of its own, removed at the end.
  const dbRun: AdvisoryDbRun = { source: options.advisoryDb };
  try {
    for (const one of planned) {
      const { gate, target } = one;
      if (onlyGates !== undefined && !onlyGates.includes(gate)) continue;
      // Read before the supersede filter drops it: whether the item's last e2e run was the standing one.
      const previousStanding =
        gate === "e2e" && evidence.runs.some((r) => r.gate === "e2e" && r.standing !== undefined);
      evidence.runs = evidence.runs.filter((r) => !superseded(r, one));
      // The gate's own skip, or one scoped to this line's target (item 2026-12-16-003).
      const counted = lineSkip(work, one, policy);
      const byStanding = gate === "e2e" && !counted && "holds" in standing ? standing.holds : null;
      if (counted || byStanding) {
        evidence.runs.push({
          gate,
          target,
          ...(one.stack ? { stack: one.stack } : {}),
          command: null,
          commandSource: null,
          confirmed: true,
          exit: null,
          status: "skipped",
          durationMs: 0,
          at: nowIso(),
          log: null,
          tail: "",
          reason: counted?.reason ?? byStanding?.reason,
          ...(byStanding && !counted ? { standing: byStanding.at } : {}),
          fingerprint: stamp,
        });
        continue;
      }
      if (gate === "e2e" && previousStanding)
        standingNotes.push(`standing e2e skip no longer holds: ${standingWhy(standing)}`);
      const run = await runOneGate(
        paths,
        work,
        profile,
        one,
        stamp,
        changed,
        policy,
        undefined,
        undefined,
        options.env,
        dbRun,
      );
      // A build that rewrote watched files is part of the proof, not a change against it: the stamp
      // moves to the tree as the build left it, and the run says what it wrote (finding 18).
      if (gate === "build" && run.status === "pass") {
        const after = computeFingerprint(
          paths.root,
          profile,
          base,
          MAX_WATCHED_FILES,
          fingerprintMethod(fingerprintBefore),
        );
        if (after !== stamp) {
          const now = changedWatchedPaths(paths.root, profile, base);
          run.wrote = now.filter((p) => !changed.includes(p));
          run.fingerprint = after;
          stamp = after;
        }
      }
      evidence.runs.push(run);
      // A real e2e run on another target ends the standing run at the root (finding 223).
      if (gate === "e2e" && target !== ".")
        evidence.runs = evidence.runs.filter(
          (r) => !(r.gate === "e2e" && r.target === "." && r.standing !== undefined),
        );
    }
  } finally {
    endAdvisoryDbRun(dbRun);
  }
  // Every run of this gate run carries the stamp; any other gate that edits files shows up as a change.
  if (stamp !== fingerprintBefore)
    for (const r of evidence.runs) if (r.fingerprint === fingerprintBefore) r.fingerprint = stamp;
  evidence.fingerprint = stamp;
  // The seats the route plans, recorded with the paths the change touched (SP7 §6.6); the caller
  // saves the work, as it does for the risk areas. The registry carries the registered packs'
  // templates and their globs read the change before the watch's exclusions, as `crew team` does
  // (SP6 Task 6), so a pack's seat survives to the report.
  const registry = teamsFor(policy, packTemplates(paths.userDir)).teams;
  // Planned after the route may have been raised, so a risk area the diff touched plans the
  // security gate; from the same registry as the seats.
  const judgement = itemJudgement(work, changed, policy, registry);
  // Every path the item changed, watched or not: the templates' globs and the reviewers read it.
  const allChanged = changedPaths(paths.root, base);
  work.seats =
    kindOfItem(work) === "research"
      ? researchSeats()
      : plannedSeats(work.route, work.riskAreas, changed, policy, {
          registry,
          templatePaths: allChanged,
        });
  // What crew team records at the conclave, recorded again with the paths the change touched (SP6
  // Task 6), so the report shows the packs and the expert's files even when crew team never ran.
  recordPackUse(work, { userDir: paths.userDir, profile, changed, policy, registry });
  work.primaryTeam = primaryTeam(changed);
  // The engine's own capture (item 2026-12-08-001, finding 224): where the ui-ux gate is planned
  // and no target holds an e2e command, so no fixture run can leave the gate its evidence; before
  // the review inputs, which list the captures.
  const captureLines =
    judgement.some((j) => j.gate === "ui-ux") &&
    !profile.targets.some((t) => t.gates.e2e) &&
    (options.only === undefined || options.only.includes("ui-ux"))
      ? (
          await captureUi({
            paths,
            work,
            profile,
            env: options.env ?? process.env,
            options: options.capture,
          })
        ).lines
      : [];
  const reviewInputs = judgement.length
    ? writeReviewInputs(paths, work, reviewPaths(allChanged, changed), stamp, {
        signals: reviewSignals(paths.root, profile, work.baseCommit, changed),
        judged: evidence.judgement,
      })
    : null;
  const currentFingerprint = computeFingerprint(
    paths.root,
    profile,
    base,
    MAX_WATCHED_FILES,
    fingerprintMethod(fingerprintBefore),
  );
  const ledger = loadLedger(paths, work.id).ledger;
  const verdictOf = (of: Evidence) =>
    computeVerdict({
      work,
      standing,
      evidence: of,
      expected: planned,
      expectedJudgement: judgement,
      policy,
      ledger,
      currentFingerprint,
      tampered,
      specText: specTextOf(paths, work),
      design: designGateReasons(paths, work.id, currentFingerprint),
      removed: removedItemRecords(paths, workDir(paths, work.id)),
    });
  // Saved into the evidence as it stands now, under the lock (finding 81): the runs and the stamp
  // are this run's, the test-first and the roles' records are whatever landed meanwhile, and the
  // verdict is computed on the merge. A refusal (the file edited outside the engine during the run,
  // a lock held) saves nothing and is said; the verdict is then unproven, on the in-memory evidence.
  const saved = updateEvidence(paths, work.id, (fresh) => {
    fresh.runs = evidence.runs;
    fresh.fingerprint = stamp;
    stampVerdict(fresh, verdictOf(fresh), work);
  });
  if ("refused" in saved) {
    evidence.verdict = "unproven";
    evidence.unproven = [saved.refused, ...verdictOf(evidence).unproven];
  }
  const final = "saved" in saved ? saved.saved : evidence;
  return {
    evidence: final,
    verdict: final.verdict,
    unproven: final.unproven,
    planned,
    changed,
    raised,
    tampered,
    judgement,
    review: reviewInputs?.dir ?? null,
    reviewNote: reviewInputs?.note ?? null,
    reviewSetAside: reviewInputs?.setAside ?? [],
    standingNotes,
    planNotes: leftOut.map(planNote),
    captureLines,
    ...("refused" in saved ? { saveRefused: saved.refused } : {}),
  };
}

export interface Assessment {
  /** Why a new site is not yet at the bar (item 2026-10-30-005). */
  design?: readonly string[];
  /** The ledger and the evidence file removed outside the engine (item 2026-11-18-013). */
  removed?: readonly string[];
  evidence: Evidence;
  verdict: "proven" | "unproven";
  unproven: string[];
  expected: PlannedGate[];
  changed: string[];
  /** The judgement gates planned for the item as it stands (SP2 §10). */
  judgement: PlannedJudgement[];
  /** The fingerprint of the code as it is now, by the method the evidence was made with. */
  currentFingerprint: string;
  /** The objection ledger as read, so a reassessment needs no second read. */
  ledger: ObjectionLedger;
  /** An audit's records as they stand (SP7 §7.5, SP8 Task 5): the run at HEAD or not, the report current or not. */
  audit: { run: boolean; runAtHead: boolean; report: boolean; reportCurrent: boolean };
  /** A research item's records (item 2026-11-29-001): the check's faults on the files as they are, their hash, the watched files changed and not committed, and whether there is git; the ruling is read from the evidence. */
  research?: { faults: string[]; hash: string | null; changed: readonly string[]; git: boolean };
  /** Whether any engine-owned file of the item was changed outside the engine. */
  tampered: boolean;
  /** The project's standing e2e skip as it stands (finding 223). */
  standing: StandingState;
  /** `spec.md` as it stands, null when the item has none (finding 209). */
  specText: string | null;
}

/**
 * The judgement gates an item is held to: the route's, then each gate the agent seated with
 * `crew team <id> seat` (finding 140), its reason the planned one's.
 */
export function itemJudgement(
  work: WorkItem,
  changed: readonly string[],
  policy: Policy,
  registry: Parameters<typeof plannedJudgementGates>[4],
): PlannedJudgement[] {
  const planned = plannedJudgementGates(work.route, work.riskAreas, changed, policy, registry);
  for (const seated of work.seatedJudgement ?? [])
    if (!planned.some((p) => p.gate === seated.gate))
      planned.push({ gate: seated.gate, reason: `seated: ${seated.reason}` });
  return planned;
}

/** The item's `spec.md` as it stands, null when it has none: what the leads' validations of the spec are read against. */
function specTextOf(paths: CrewPaths, work: WorkItem): string | null {
  return readTextQuietly(join(workDir(paths, work.id), "spec.md"));
}

/** Read-only: what the evidence says about the code as it is right now. Fast enough for a hook. */
export function assess(
  paths: CrewPaths,
  work: WorkItem,
  profile: Profile,
  policy: Policy,
  tampered = false,
): Assessment {
  const base = work;
  const changed = changedWatchedPaths(paths.root, profile, base);
  const expected = plannedGates(work.route, profile, policy, changed, paths.root);
  const judgement = itemJudgement(
    work,
    changed,
    policy,
    teamsFor(policy, packTemplates(paths.userDir)).teams,
  );
  const read = loadEvidence(paths, work.id);
  // Judged with the method the evidence was made with: a walk fingerprint from a process where
  // git could not run is compared to the walk here, not to git's name for the same code.
  const currentFingerprint = computeFingerprint(
    paths.root,
    profile,
    base,
    MAX_WATCHED_FILES,
    fingerprintMethod(read.evidence.fingerprint),
  );
  const led = loadLedger(paths, work.id);
  const audit = auditState(paths, work);
  return reassess(
    {
      evidence: read.evidence,
      expected,
      changed,
      judgement,
      currentFingerprint,
      ledger: led.ledger,
      tampered: tampered || read.tampered || led.tampered,
      standing: standingState(policy, profile),
      specText: specTextOf(paths, work),
      design: designGateReasons(paths, work.id, currentFingerprint),
      removed: removedItemRecords(paths, workDir(paths, work.id)),
      audit: {
        run: audit.run !== null,
        runAtHead: audit.runAtHead,
        report: audit.report !== null,
        reportCurrent: audit.reportCurrent,
      },
      ...(kindOfItem(work) === "research"
        ? { research: researchInputs(paths, work, profile, read.evidence) }
        : {}),
    },
    work,
    policy,
  );
}

/**
 * A research item's inputs to its verdict (item 2026-11-29-001): the check on the files as they
 * are, and the watched files changed and not committed, less what an earlier item proved and left
 * so. A research item writes no watched file, so a commit past its base is another item's and
 * holds nothing (finding 267).
 */
function researchInputs(
  paths: CrewPaths,
  work: WorkItem,
  profile: Profile,
  evidence: Evidence,
): NonNullable<Assessment["research"]> {
  const state = readResearchState(paths, work, evidence);
  const changed = changedWatchedPaths(paths.root, profile, {
    baseCommit: null,
    baseFiles: work.baseFiles,
  });
  return { faults: state.faults, hash: state.hash, changed, git: isGitRepo(paths.root) };
}

/** What an assessment is judged from: everything but the verdict. */
export type AssessmentInputs = Omit<Assessment, "verdict" | "unproven">;

/**
 * The verdict from inputs already read: the first time, and again after the evidence changed in
 * memory (a ruling recorded), so a command reads once and writes once, with the verdict
 * (review of SP2b, finding 8).
 */
export function reassess(a: AssessmentInputs, work: WorkItem, policy: Policy): Assessment {
  const verdict = computeVerdict({
    work,
    standing: a.standing,
    evidence: a.evidence,
    expected: a.expected,
    expectedJudgement: a.judgement,
    ledger: a.ledger,
    currentFingerprint: a.currentFingerprint,
    tampered: a.tampered,
    audit: a.audit,
    ...(a.research ? { research: a.research } : {}),
    policy,
    specText: a.specText,
    ...(a.design ? { design: a.design } : {}),
    ...(a.removed ? { removed: a.removed } : {}),
  });
  return { ...a, ...verdict };
}

/**
 * Why the design gate does not hold: each design record changed or removed outside the engine,
 * named with what undoes it (item 2026-11-18-012), then what the surface and the score say. A
 * surface changed by hand to `extend`, or removed, would otherwise give no reason at all.
 */
function designGateReasons(paths: CrewPaths, id: string, currentFingerprint: string): string[] {
  return [
    ...changedDesignRecords(paths, workDir(paths, id)).map(
      (name) =>
        `design record changed outside the engine: ${name} (the user accepts it with crew accept ${id})`,
    ),
    ...designReasons(readSurface(paths, id), readScore(paths, id), currentFingerprint),
  ];
}

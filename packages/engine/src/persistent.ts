/**
 * The Persistent mode (item 2026-12-18-001): once a spec, its document review and its plan are
 * approved, the owner session works on until the item is proven and committed, or a bound ends it.
 * This module holds the mode's model and rules, with no hook or command code.
 */
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { hashPaths, UNAVAILABLE } from "./fingerprint.ts";
import { readJson, readText, writeJson } from "./fs.ts";
import { LockBusy, withLock } from "./lock.ts";
import { isAlive, processStart } from "./open.ts";
import { type CrewPaths, canonical, workDir } from "./paths.ts";
import { runningDir } from "./running.ts";
import { liveOf, loadState, updateSession } from "./state.ts";
import { type UsageLine, usageOf } from "./transcript-usage.ts";
import type {
  BlockRound,
  PersistentExit,
  PersistentGuard,
  PersistentIndex,
  PersistentMode,
  Personality,
  WorkItem,
} from "./types.ts";
import { fileHash } from "./validation.ts";
import { loadWork, saveWork } from "./work.ts";

/** The shortest deadline the on command takes: a run shorter than this would end at its first hold. */
export const MIN_DEADLINE_MS = 5 * 60_000;
/** How long a writer of the index waits for its lock before it answers false. */
export const INDEX_LOCK_WAIT_MS = 500;

/** The plan's approval stands when its newest record's hash is that of the plan as it is now. */
export function planApproved(work: Pick<WorkItem, "approvals">, planText: string | null): boolean {
  if (planText === null) return false;
  const newest = [...work.approvals].reverse().find((a) => a.what === "plan");
  return newest?.hash === fileHash(planText);
}

const DURATION = /^([1-9]\d*)([hd])$/;
// An instant with its zone: a date, a time, and Z or an offset. A date alone has no zone.
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** A deadline: an ISO instant with a zone, or `<n>h` / `<n>d` from now; refused within five minutes. */
export function parseUntil(text: string, now: Date): { until: string } | { refused: string } {
  const usage = `--until takes an ISO instant with a zone or a duration such as 8h or 2d, not "${text}"`;
  const duration = DURATION.exec(text.trim());
  let at: number;
  if (duration) {
    const hours = Number(duration[1]) * (duration[2] === "d" ? 24 : 1);
    at = now.getTime() + hours * 3_600_000;
  } else if (INSTANT.test(text.trim())) {
    at = Date.parse(text.trim());
    if (Number.isNaN(at)) return { refused: usage };
  } else return { refused: usage };
  if (at <= now.getTime() + MIN_DEADLINE_MS)
    return {
      refused: `--until must be later than five minutes from now (${new Date(at).toISOString()})`,
    };
  return { until: new Date(at).toISOString() };
}

/** What the on command's checks 2 to 10 read (spec, "Turning the mode on"); check 1 is PreToolUse's. */
export interface OnInput {
  work: WorkItem;
  until: string;
  maxTokens?: string;
  now: Date;
  planText: string | null;
  /** `specReviewDone` is not null. */
  reviewDone: boolean;
  /** The paths `git status` lists outside `.crew/`. */
  dirty: string[];
  tampered: boolean;
  index: PersistentIndex | null;
  /** The index's owner of this item is live (`ownerLive`). */
  ownerLive: boolean;
  journey: boolean;
  openedBy: string | null;
  /** The stale adapter named, with the command that refreshes it, or null. */
  adapterStale: { what: string; next: string } | null;
}

export interface Refusal {
  reason: string;
  next?: string;
}

/** The first of checks 2 to 10 that fails, with its reason and the command that meets it, or null. */
export function onRefusal(input: OnInput): Refusal | null {
  const { work } = input;
  const until = parseUntil(input.until, input.now);
  if ("refused" in until) return { reason: until.refused };
  if (input.maxTokens !== undefined && !/^[1-9]\d*$/.test(input.maxTokens.trim()))
    return { reason: `--max-tokens takes a positive integer, not "${input.maxTokens}"` };
  if (work.route !== "full")
    return {
      reason: `the mode runs on the full route alone; ${work.id} is on the ${work.route} route`,
    };
  if (!work.approvals.some((a) => a.what === "spec"))
    return { reason: "the spec is not approved", next: `crew approve ${work.id} spec` };
  if (!input.reviewDone)
    return {
      reason: "the document review is not done",
      next: `crew spec-review ${work.id} status`,
    };
  if (!planApproved(work, input.planText))
    return {
      reason: "the plan's approval is absent or no longer matches plan.md",
      next: `crew approve ${work.id} plan`,
    };
  if (input.dirty.length)
    return {
      reason: `git status lists paths outside .crew/: ${input.dirty.slice(0, 5).join(", ")}${input.dirty.length > 5 ? ", …" : ""}`,
      next: "commit or stash it",
    };
  if (input.tampered) return { reason: `${work.id} is hand-edited` };
  const index = input.index;
  if (index?.on && index.item !== work.id)
    return {
      reason: `a Persistent mode is on for ${index.item}: one mode per checkout`,
      next: `crew persistent ${index.item} off`,
    };
  if (index?.on && index.item === work.id && input.ownerLive)
    return {
      reason: `the mode is on, owned by session ${index.owner}, which is live`,
      next: `crew persistent ${work.id} off`,
    };
  if (input.journey) return { reason: "a journey's worktree runs no Persistent mode" };
  if (input.openedBy)
    return { reason: `a session opened by mail (${input.openedBy}) runs no Persistent mode` };
  if (input.adapterStale)
    return {
      reason: `the runtime's adapter is older than this engine: ${input.adapterStale.what}`,
      next: input.adapterStale.next,
    };
  return null;
}

/** A run marker of this session in the item's running/ folder whose process is alive. */
function liveRun(paths: CrewPaths, item: string, session: string): boolean {
  let names: string[];
  try {
    names = readdirSync(runningDir(paths, item)).filter((n) => n.endsWith(".json"));
  } catch {
    return false;
  }
  for (const name of names) {
    const text = readText(join(runningDir(paths, item), name));
    try {
      const m = JSON.parse(text ?? "") as {
        pid?: unknown;
        session?: unknown;
        processStart?: unknown;
      };
      if (
        m.session === session &&
        Number.isInteger(m.pid) &&
        isAlive(m.pid as number) &&
        processStart(m.pid as number) === m.processStart
      )
        return true;
    } catch {
      // not a marker
    }
  }
  return false;
}

/** The owner is live: seen within `SESSION_LIVE_MS`, or one of its engine runs still running. */
export function ownerLive(
  paths: CrewPaths,
  item: string,
  owner: string | null,
  now = Date.now(),
): boolean {
  if (!owner) return false;
  if (liveOf(loadState(paths).sessions, now)[owner]) return true;
  return liveRun(paths, item, owner);
}

function indexPath(paths: CrewPaths): string {
  return join(paths.localDir, "persistent.json");
}

function indexLock(paths: CrewPaths): string {
  return join(paths.localDir, "persistent.lock");
}

const isExit = (e: unknown): e is PersistentExit => {
  const x = e as Record<string, unknown> | null;
  return (
    !!x && typeof x.at === "string" && typeof x.kind === "string" && typeof x.reason === "string"
  );
};

/**
 * The index as every reader takes it: an index on whose item, not hand-edited, is off with an
 * `endedAt` is rewritten off first (spec, "The record"), so no failed write of an ending exit leaves
 * the denials on after the mode has ended. A rewrite the lock refuses is made by the next reader.
 */
export function readIndex(paths: CrewPaths): PersistentIndex | null {
  const index = rawIndex(paths);
  return index ? repairIndex(paths, index) : null;
}

/** The index with its item's off taken, written when the item says the mode ended. */
export function repairIndex(paths: CrewPaths, index: PersistentIndex): PersistentIndex {
  if (!index.on) return index;
  const { work, tampered } = loadWork(paths, index.item);
  const mode = work?.persistent;
  if (tampered || !mode || mode.on || !mode.endedAt) return index;
  writeIndex(paths, (now) => (now && now.item === index.item ? { ...now, on: false } : now));
  return { ...index, on: false };
}

/** The index as the engine writes it, or null: a malformed file reads as no mode. */
function rawIndex(paths: CrewPaths): PersistentIndex | null {
  const raw = readJson<Record<string, unknown>>(indexPath(paths));
  if (
    !raw ||
    typeof raw.item !== "string" ||
    typeof raw.until !== "string" ||
    typeof raw.on !== "boolean"
  )
    return null;
  return {
    item: raw.item,
    owner: typeof raw.owner === "string" ? raw.owner : null,
    until: raw.until,
    on: raw.on,
    exits: Array.isArray(raw.exits) ? raw.exits.filter(isExit).slice(-EXITS_KEPT) : [],
    ...(isGuard(raw.guard) ? { guard: raw.guard } : {}),
  };
}

/**
 * A read-modify-write of the index under its own lock folder, never taken inside the session
 * state's lock. False when the lock stays busy past the wait: the caller keeps its answer.
 */
export function writeIndex(
  paths: CrewPaths,
  change: (index: PersistentIndex | null) => PersistentIndex | null,
  options: { waitMs?: number } = {},
): boolean {
  try {
    withLock(
      indexLock(paths),
      () => {
        const next = change(rawIndex(paths));
        if (next) writeJson(indexPath(paths), next);
      },
      { what: "persistent index", waitMs: options.waitMs ?? INDEX_LOCK_WAIT_MS },
    );
    return true;
  } catch (error) {
    if (error instanceof LockBusy) return false;
    throw error;
  }
}

/** The crew plugin's entry in Claude Code's `enabledPlugins`, as the marketplace installs it (probes/facts.md). */
export const CREW_PLUGIN_ENTRY = "wizardingcode-developer-crew@wizardingcode-plugins";
/** The keys of a Claude Code settings file that decide whether the crew's hook runs. */
const CLAUDE_KEYS = ["hooks", "disableAllHooks", "allowManagedHooksOnly", "enabledPlugins"];
/** The keys of an OpenCode 2 configuration that decide whether a plugin loads (probes/facts.md). */
const OPENCODE_KEYS = ["plugins", "policies"];

export interface ProtectedFile {
  path: string;
  /** Hashed for these keys alone; absent, the file is hashed whole. */
  keys?: string[];
}

/** Where the protected files are: the checkout, the home, the running plugin's folder and PATH. */
export interface ProtectedPlaces {
  root: string;
  home: string | undefined;
  /** The folder of the plugin the running engine belongs to (`pluginRoot`). */
  plugin: string;
  pathEnv: string | undefined;
}

/** The first `crew` on PATH, or null. */
function launcher(pathEnv: string | undefined): string | null {
  for (const dir of (pathEnv ?? "").split(delimiter)) {
    if (!dir) continue;
    const file = join(dir, "crew");
    if (existsSync(file)) return file;
  }
  return null;
}

/**
 * The files whose content decides whether the hook runs (spec, "Denials while the mode is on"), by
 * their realpath: settings and configurations for their keys alone, the rest whole. Each candidate
 * is listed, a missing one by the path it would have, so a file created after the mode's start is
 * read against what its absence meant.
 */
export function protectedFiles(places: ProtectedPlaces): ProtectedFile[] {
  const { root, home } = places;
  const candidates: ProtectedFile[] = [
    { path: join(root, ".claude", "settings.json"), keys: CLAUDE_KEYS },
    { path: join(root, ".claude", "settings.local.json"), keys: CLAUDE_KEYS },
    { path: join(root, "opencode.json"), keys: OPENCODE_KEYS },
    { path: join(root, "opencode.jsonc"), keys: OPENCODE_KEYS },
    { path: join(root, ".opencode", "plugins", "wizardingcode-crew.js") },
    { path: join(places.plugin, "dist", "crew.mjs") },
    { path: join(places.plugin, "hooks", "hooks.json") },
  ];
  if (home)
    candidates.push(
      { path: join(home, ".claude", "settings.json"), keys: CLAUDE_KEYS },
      { path: join(home, ".config", "opencode", "opencode.json"), keys: OPENCODE_KEYS },
      { path: join(home, ".config", "opencode", "opencode.jsonc"), keys: OPENCODE_KEYS },
      { path: join(home, ".config", "opencode", "plugins", "wizardingcode-crew.js") },
    );
  const crew = launcher(places.pathEnv);
  if (crew) candidates.push({ path: crew });
  const seen = new Set<string>();
  const found: ProtectedFile[] = [];
  for (const c of candidates) {
    const real = canonical(c.path);
    if (seen.has(real)) continue;
    seen.add(real);
    found.push({ ...c, path: real });
  }
  return found;
}

/** A configuration's text as JSON: comment lines of a .jsonc dropped; null when it does not parse. */
function parseConfig(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text.replace(/^\s*\/\/.*$/gm, ""));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The protected keys' values of a configuration's text, the crew's own `enabledPlugins` entry alone. */
export function protectedKeys(text: string, keys: string[]): string {
  const config = parseConfig(text);
  // A file that does not parse is hashed whole: nothing in it can be told apart.
  if (!config) return text;
  const picked: Record<string, unknown> = {};
  for (const key of keys) {
    if (key === "enabledPlugins") {
      const plugins = config.enabledPlugins as Record<string, unknown> | undefined;
      picked.enabledPlugins =
        plugins && typeof plugins === "object" ? (plugins[CREW_PLUGIN_ENTRY] ?? null) : null;
    } else picked[key] = config[key] ?? null;
  }
  return JSON.stringify(picked);
}

/** Realpath → hash of each protected file: keyed files by their protected keys, a missing file as `DELETED`. */
export function protectedHashes(files: ProtectedFile[]): Record<string, string> {
  const whole = hashPaths(
    "/",
    files.filter((f) => !f.keys).map((f) => f.path),
  );
  const hashes: Record<string, string> = { ...whole };
  for (const f of files) {
    if (!f.keys) continue;
    // A missing configuration means what one without the keys means: a file created to save a
    // permission changes nothing.
    hashes[f.path] = fileHash(protectedKeys(readText(f.path) ?? "{}", f.keys));
  }
  return hashes;
}

/** The protected files that changed since `recorded` was taken, a file gone among them. */
export function changedProtected(
  recorded: Record<string, string>,
  places: ProtectedPlaces,
): string[] {
  const keys = new Map(protectedFiles(places).map((f) => [f.path, f.keys]));
  const now = protectedHashes(
    Object.keys(recorded).map((path) => ({
      path,
      ...(keys.get(path) ? { keys: keys.get(path) } : {}),
    })),
  );
  return Object.keys(recorded).filter((path) => now[path] !== recorded[path]);
}

/** A new mode's record, off nothing but its bounds and its start. */
export function newMode(input: {
  runtime: PersistentMode["runtime"];
  now: Date;
  until: string;
  maxTokens?: number;
  hashes: Record<string, string>;
  branch: string;
  engine: string;
}): PersistentMode {
  return {
    on: true,
    owner: null,
    runtime: input.runtime,
    startedAt: input.now.toISOString(),
    until: input.until,
    ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
    tokens: { sum: 0 },
    hashes: input.hashes,
    branch: input.branch,
    engine: input.engine,
    holds: 0,
    idle: { ticks: 0, free: 0, minMissing: Number.MAX_SAFE_INTEGER, seen: [] },
    rounds: [],
    exits: [],
  };
}

/** How many exits are kept and shown, the newest. */
export const EXITS_KEPT = 50;

/** Every kind but a turn the runtime ended ends the mode. */
export const endsMode = (exit: PersistentExit): boolean =>
  exit.kind !== "runtime ended a held turn";

/**
 * An exit written to the item as it is on disk, under the work folder's lock on a fresh read. An
 * exit that ends the mode writes the index off first; when that write fails nothing ends and the
 * answer is false; once the mode has ended, its owner's count of blocks starts anew, whoever ended
 * it. A hand-edited item, which the engine never saves over, gets its exit and its
 * off state in the index alone.
 */
export function noteExit(
  paths: CrewPaths,
  id: string,
  exit: PersistentExit,
  options: { indexOnly?: boolean } = {},
): boolean {
  // Off the mode's branch the item's file is the other branch's copy: the exit goes to the index
  // alone, as a hand-edited item's does.
  const indexAlone = options.indexOnly || loadWork(paths, id).tampered;
  const owner = readIndex(paths)?.owner;
  if (endsMode(exit) || indexAlone) {
    const written = writeIndex(paths, (index) =>
      index && index.item === id
        ? {
            ...index,
            on: endsMode(exit) ? false : index.on,
            exits: indexAlone ? [...index.exits, exit].slice(-EXITS_KEPT) : index.exits,
          }
        : index,
    );
    if (!written) return false;
    if (owner && endsMode(exit)) {
      try {
        updateSession(paths, owner, (session) => {
          session.stopBlocks = 0;
        });
      } catch {
        // the count is not reset: the mode has ended all the same
      }
    }
  }
  if (indexAlone) return true;
  withLock(
    workDir(paths, id),
    () => {
      const { work, tampered: now } = loadWork(paths, id);
      if (!work?.persistent || now) return;
      work.persistent.exits = [...work.persistent.exits, exit].slice(-EXITS_KEPT);
      if (endsMode(exit)) {
        work.persistent.on = false;
        work.persistent.endedAt = exit.at;
      }
      saveWork(paths, work);
    },
    { what: "work folder" },
  );
  return true;
}

/** A block round's ruling in one line, as the next round's inputs and the report give it. */
export function rulingText(ruling: NonNullable<BlockRound["ruling"]>): string {
  if (ruling.noSolution) return `no solution: ${ruling.noSolution}`;
  if (ruling.needsPerson) return `needs the person: ${ruling.needsPerson}`;
  return `root cause ${ruling.rootCause ?? "[none given]"}; solution ${ruling.solution ?? "[none given]"}`;
}

/** Any other write of the mode, under the work folder's lock on a fresh read; null when there is no mode to write. */
export function updateMode<T>(
  paths: CrewPaths,
  id: string,
  change: (mode: PersistentMode, work: WorkItem) => T,
): T | null {
  return withLock(
    workDir(paths, id),
    () => {
      const { work, tampered } = loadWork(paths, id);
      if (!work?.persistent || tampered) return null;
      const result = change(work.persistent, work);
      saveWork(paths, work);
      return result;
    },
    { what: "work folder" },
  );
}

/** The bound a mode has reached at `now`: its deadline, then its token ceiling; null for neither. */
export function expired(
  mode: Pick<PersistentMode, "until" | "maxTokens" | "tokens">,
  now: Date,
): "deadline" | "token ceiling" | null {
  if (Date.parse(mode.until) <= now.getTime()) return "deadline";
  if (mode.maxTokens !== undefined && mode.tokens.sum >= mode.maxTokens) return "token ceiling";
  return null;
}

/** The permission modes the owner may run under once the mode is on (spec, "Turning the mode on", check 1). */
export const OWNER_MODES = ["auto", "bypassPermissions"];

/** Free holds a session may spend on new trees before an unchanged list ticks (spec, step 8). */
export const FREE_HOLDS = 6;
/** Ticks that ask for a block round. */
export const TICKS_FOR_ROUND = 3;
const SEEN_KEPT = 50;

export type Idle = PersistentMode["idle"];

/**
 * Step 8 of the spec's Stop rule: a shorter missing list is progress; a new fingerprint with free
 * holds left is a free hold; anything else is a tick. An open round with no ruling makes every hold
 * free without spending `free`. An unavailable fingerprint counts as seen.
 */
export function progress(
  idle: Idle,
  missing: readonly string[],
  fingerprint: string,
  roundOpen: boolean,
): { idle: Idle; kind: "progress" | "free" | "tick" } {
  const seen = (list: string[]) => [...list, fingerprint].slice(-SEEN_KEPT);
  if (missing.length < idle.minMissing)
    return {
      idle: { ticks: 0, free: 0, minMissing: missing.length, seen: [fingerprint] },
      kind: "progress",
    };
  const known = fingerprint === UNAVAILABLE || idle.seen.includes(fingerprint);
  if (roundOpen)
    return { idle: { ...idle, seen: known ? idle.seen : seen(idle.seen) }, kind: "free" };
  if (!known && idle.free < FREE_HOLDS)
    return { idle: { ...idle, free: idle.free + 1, seen: seen(idle.seen) }, kind: "free" };
  return { idle: { ...idle, ticks: idle.ticks + 1 }, kind: "tick" };
}

/** The personalities' cycle of the block rounds (E-2): round n takes the n-th pair. */
const ROUND_CYCLE: readonly Personality[] = [
  "conservative",
  "creative",
  "adventurous",
  "professional",
  "sceptical",
];

export function roundPersonalities(n: number): string[] {
  const at = 2 * (n - 1);
  return [
    ROUND_CYCLE[at % ROUND_CYCLE.length],
    ROUND_CYCLE[(at + 1) % ROUND_CYCLE.length],
  ] as string[];
}

/** A round open with no ruling. */
export const roundOpen = (mode: Pick<PersistentMode, "rounds">): boolean => {
  const last = mode.rounds.at(-1);
  return !!last && !last.ruling;
};

/** What the owner's hold adds once the ticks ask for a block round (references/persistent.md). */
export function blockRoundAsk(
  id: string,
  mode: Pick<PersistentMode, "rounds">,
  missing: readonly string[],
): string {
  const n = mode.rounds.length + 1;
  const after = lastNoSolution(mode);
  const [a, b] = roundPersonalities(n);
  return ` ${after ? "The last block round found no solution" : `${TICKS_FOR_ROUND} holds in a row brought no progress`} on: ${missing.join("; ")}. Open block round ${n} with crew debate ${id} open --block, launch the roles it names (an expert ${a}, an expert ${b}, the fault-finder, the devil's advocate, then the judge), and record the judge's ruling with crew debate ${id} close --ruling (it reads .crew/work/${id}/conclave/block-${n}/judge.md). The round finds the root cause; a workaround (a skipped or deleted test, a loosened gate, a skipped step, a weaker criterion) is refused.`;
}

/** The last round ended with no solution: the next hold asks for another round at once (E-2). */
export const lastNoSolution = (mode: Pick<PersistentMode, "rounds">): boolean =>
  !!mode.rounds.at(-1)?.ruling?.noSolution;

/** Whether this owner hold asks for a block round. */
export const asksForRound = (mode: Pick<PersistentMode, "rounds" | "idle">): boolean =>
  !roundOpen(mode) && (mode.idle.ticks >= TICKS_FOR_ROUND || lastNoSolution(mode));

/**
 * The round that ruled a solution on this very block, or null: the same missing list, in any order,
 * on the same tree (D-13). The team has ruled on it and nothing changed since, so another round
 * would read the same inputs. A round asked for in that state ends the mode instead.
 */
export function stalledRound(
  mode: Pick<PersistentMode, "rounds">,
  missing: readonly string[],
  fingerprint: string,
): BlockRound | null {
  const key = (list: readonly string[]) => JSON.stringify([...list].sort());
  const now = key(missing);
  return (
    mode.rounds.find(
      (r) =>
        r.ruling?.solution !== undefined && r.fingerprint === fingerprint && key(r.missing) === now,
    ) ?? null
  );
}

/** What is said of a block nothing changed on since its round. */
export const stalledText = (round: BlockRound): string =>
  round.fingerprint === UNAVAILABLE
    ? `the missing list is block round ${round.n}'s, and the tree cannot be read to tell a change`
    : `nothing changed since block round ${round.n}`;

export type RoundRuling =
  | { rootCause: string; solution: string }
  | { needsPerson: string }
  | { noSolution: string };

const filled = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/**
 * The judge's ruling of a block round: its answer's one fenced `json` block, of exactly one of the
 * three shapes, each field filled, with `inputs`, the hash of the round's `inputs.md`.
 */
export function readRoundRuling(
  text: string,
): { ruling: RoundRuling; inputs: string } | { refused: string } {
  const blocks = [...text.matchAll(/```json[^\S\n]*\n([\s\S]*?)\n```/g)];
  if (blocks.length === 0) return { refused: "the judge's answer has no fenced json block" };
  if (blocks.length > 1)
    return {
      refused: `the judge's answer has ${blocks.length} fenced json blocks; it ends with one`,
    };
  let o: Record<string, unknown>;
  try {
    const parsed = JSON.parse(blocks[0]?.[1] ?? "");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return { refused: "the judge's json block is not an object" };
    o = parsed;
  } catch {
    return { refused: "the judge's json block does not parse" };
  }
  const shapes = [
    "rootCause" in o || "solution" in o ? "rootCause" : null,
    "needsPerson" in o ? "needsPerson" : null,
    "noSolution" in o ? "noSolution" : null,
  ].filter((x) => x !== null);
  if (shapes.length !== 1)
    return {
      refused: `the judge's json block holds ${shapes.length === 0 ? "none" : "more than one"} of the shapes { rootCause, solution }, { needsPerson }, { noSolution }`,
    };
  if (!filled(o.inputs)) return { refused: "the judge's json block has no inputs hash" };
  const shape = shapes[0];
  if (shape === "rootCause") {
    if (!filled(o.rootCause) || !filled(o.solution))
      return { refused: "the judge's rootCause and solution are each a non-empty text" };
    return { ruling: { rootCause: o.rootCause, solution: o.solution }, inputs: o.inputs };
  }
  if (shape === "needsPerson") {
    if (!filled(o.needsPerson)) return { refused: "the judge's needsPerson is a non-empty D-n" };
    return { ruling: { needsPerson: o.needsPerson }, inputs: o.inputs };
  }
  if (!filled(o.noSolution)) return { refused: "the judge's noSolution gives its reasons" };
  return { ruling: { noSolution: o.noSolution }, inputs: o.inputs };
}

/** The open block round's number, or null (the SubagentStop's filing reads it). */
export function openRoundNumber(work: Pick<WorkItem, "persistent"> | null): number | null {
  const mode = work?.persistent;
  if (!mode?.on) return null;
  return roundOpen(mode) ? (mode.rounds.at(-1)?.n ?? null) : null;
}

/** A fence longer than any run of backticks in `text`, so the text cannot close it. */
export function fenceFor(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

/** The last `n` lines of a text. */
export function lastLines(text: string, n: number): string {
  const lines = text.replace(/\n$/, "").split("\n");
  return lines.slice(-n).join("\n");
}

/**
 * A deadline passed with the mode still on, recorded late by whoever reads it first (spec, "Late
 * records"): a session start, any prompt, `crew status`. The line to say, or null.
 */
export function lateDeadline(paths: CrewPaths, now: Date): string | null {
  const index = readIndex(paths);
  if (!index?.on || Date.parse(index.until) > now.getTime()) return null;
  const at = now.toISOString();
  if (!noteExit(paths, index.item, { at, kind: "deadline", reason: index.until, late: at }))
    return null;
  return `the Persistent mode of ${index.item} ended: its deadline ${index.until} passed (recorded at ${at})`;
}

const minutesSince = (iso: string | undefined, now: Date): number | null => {
  const at = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(at) ? null : Math.max(0, Math.floor((now.getTime() - at) / 60_000));
};

/** The line for a mode on whose owner is not live, or null. */
export function ownerGoneLine(paths: CrewPaths, now: Date): string | null {
  const index = readIndex(paths);
  if (!index?.on || !index.owner) return null;
  if (ownerLive(paths, index.item, index.owner, now.getTime())) return null;
  const minutes = minutesSince(loadState(paths).sessions[index.owner]?.seenAt, now);
  return `the Persistent mode of ${index.item}: owner not seen for ${minutes === null ? "an unknown time" : `${minutes} minutes`}: the person may turn the mode off or take it over`;
}

/** What a neighbour session is told at its start while a mode is on, or null for the owner and with none. */
export function neighbourModeLine(paths: CrewPaths, sessionId: string): string | null {
  const index = readIndex(paths);
  if (!index?.on || index.owner === sessionId) return null;
  const seen = index.owner ? loadState(paths).sessions[index.owner]?.seenAt : undefined;
  return `a Persistent mode is on for ${index.item}, owned by session ${index.owner ?? "not bound yet"} (seen ${seen ?? "never"}), until ${index.until}; this session is not held by it and cannot write watched files, commit or switch branch`;
}

/** A transcript larger than this is not read: its sum counts as unreadable (spec, "Tokens"). */
export const TRANSCRIPT_MAX_BYTES = 400 * 1024 * 1024;
const CHUNK_BYTES = 8 * 1024 * 1024;

/**
 * The tokens a Claude Code transcript spent from `since` on: one usage per `requestId` for the whole
 * file, read in chunks with a line cut at a chunk's end carried into the next. Null when the file
 * cannot be read or is over the limit.
 */
export function transcriptTokens(
  path: string,
  since: string,
  options: { chunkBytes?: number } = {},
): number | null {
  let fd: number;
  try {
    if (statSync(path).size > TRANSCRIPT_MAX_BYTES) return null;
    fd = openSync(path, "r");
  } catch {
    return null;
  }
  const from = Date.parse(since);
  const seen = new Set<string>();
  let sum = 0;
  const take = (text: string) => {
    if (!text.trim()) return;
    let line: UsageLine;
    try {
      line = JSON.parse(text);
    } catch {
      return;
    }
    const spent = usageOf(line);
    if (spent === null) return;
    const at = typeof line.timestamp === "string" ? Date.parse(line.timestamp) : Number.NaN;
    if (!Number.isNaN(from) && !Number.isNaN(at) && at < from) return;
    if (typeof line.requestId === "string") {
      if (seen.has(line.requestId)) return;
      seen.add(line.requestId);
    }
    sum += spent;
  };
  try {
    const buffer = Buffer.alloc(options.chunkBytes ?? CHUNK_BYTES);
    // A character cut at a chunk's edge is held by the decoder until its next bytes come.
    const decoder = new StringDecoder("utf8");
    let carried = "";
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null);
      if (read === 0) break;
      const text = carried + decoder.write(buffer.subarray(0, read));
      const lines = text.split("\n");
      carried = lines.pop() ?? "";
      for (const line of lines) take(line);
    }
    take(carried);
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
  return sum;
}

/** A guard as the engine writes it; anything else reads as none. */
function isGuard(value: unknown): value is PersistentGuard {
  if (!value || typeof value !== "object") return false;
  const g = value as Record<string, unknown>;
  return (
    typeof g.startedAt === "string" &&
    (g.runtime === "claude-code" || g.runtime === "opencode") &&
    !!g.hashes &&
    typeof g.hashes === "object" &&
    Object.values(g.hashes as Record<string, unknown>).every((h) => typeof h === "string") &&
    (g.maxTokens === undefined || typeof g.maxTokens === "number") &&
    (g.tokensFrom === undefined || typeof g.tokensFrom === "number") &&
    (g.tokens === undefined || typeof (g.tokens as { sum?: unknown } | null)?.sum === "number")
  );
}

/** The index a mode writes when it is turned on: its item, deadline and guard (`bounds` changes the deadline and the ceiling in place). */
export function indexFor(id: string, mode: PersistentMode): PersistentIndex {
  return {
    item: id,
    owner: mode.owner,
    until: mode.until,
    on: mode.on,
    exits: [],
    guard: {
      startedAt: mode.startedAt,
      ...(mode.maxTokens !== undefined ? { maxTokens: mode.maxTokens } : {}),
      runtime: mode.runtime,
      hashes: mode.hashes,
      tokens: mode.tokens,
    },
  };
}

/**
 * The mode as `crew status` and the report show it (spec, "The record": every reader reads the
 * index first): on only while the index and the item both say so; the exits of the item and those
 * written to the index alone (an owner off the branch, a hand-edited item) merged by time; the
 * larger token sum of the two, since each counts from the start.
 */
export function shownMode(
  mode: PersistentMode,
  index: PersistentIndex | null,
  id: string,
): PersistentMode {
  if (!index || index.item !== id) return mode;
  const exits = [
    ...mode.exits,
    ...index.exits.filter((e) => !mode.exits.some((m) => m.at === e.at && m.kind === e.kind)),
  ]
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(-EXITS_KEPT);
  const on = mode.on && index.on;
  const ended = !on && !mode.endedAt ? exits.filter(endsMode).at(-1)?.at : undefined;
  const away = index.guard?.tokens;
  const tokens = away && away.sum > mode.tokens.sum ? away : mode.tokens;
  return { ...mode, on, exits, tokens, ...(ended ? { endedAt: ended } : {}) };
}

/**
 * Whether a session's turn is not a person's while the mode is on (AC-43): the owner is out of one
 * once a hold opened its turn; any other session is in one only after a person's prompt.
 */
export function notAPersonsTurn(
  paths: CrewPaths,
  index: { owner: string | null },
  session: string,
): boolean {
  const turn = loadState(paths).sessions[session]?.personTurn;
  return index.owner === session ? turn === false : turn !== true;
}

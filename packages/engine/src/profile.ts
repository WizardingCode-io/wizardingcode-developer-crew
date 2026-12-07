import { join } from "node:path";
import { DEFAULT_WATCH_EXCLUDE, detectProfile, profileChanges } from "./detect/index.ts";
import { packRules } from "./packs.ts";
import type { CrewPaths } from "./paths.ts";
import { readProtectedJson, writeProtectedJson } from "./store.ts";
import {
  BUDGET_TYPES,
  type Budgets,
  type GateCommand,
  type GateName,
  type Profile,
  validBudget,
} from "./types.ts";

export function profilePath(paths: CrewPaths): string {
  return join(paths.crewDir, "profile.json");
}

/** The profiles `loadProfile` had to bring to the engine's shape (finding 251): a refresh saves the fresh detection over them. */
const RESHAPED = new WeakSet<Profile>();

export function loadProfile(paths: CrewPaths): { profile: Profile | null; tampered: boolean } {
  const read = readProtectedJson<Profile>(paths, profilePath(paths));
  // A saved value that is no object is no profile (finding 251): detection runs afresh.
  if (read.data !== null && !isRecord(read.data)) return { profile: null, tampered: read.tampered };
  // The deep audit's block (SP9 Task 7) is kept only in its shape: a non-empty command string and a
  // source the engine knows; anything else is dropped, so a malformed block never reaches a run.
  if (read.data && "browser" in read.data) {
    const browser = browserBlock(read.data.browser);
    if (browser) read.data.browser = browser;
    else delete read.data.browser;
  }
  // The budgets (item 2026-11-30-005) likewise: a known type holding a valid value, nothing else.
  if (read.data && "budgets" in read.data) {
    const budgets = budgetsBlock(read.data.budgets);
    if (budgets) read.data.budgets = budgets;
    else delete read.data.budgets;
  }
  // The targets, their gates and unset lists, and the watch list (finding 251): kept only in the
  // engine's shape, so no reader on the refresh path throws on a profile a person accepted.
  if (read.data) {
    const data = read.data as unknown as Record<string, unknown>;
    const before = JSON.stringify({ targets: data.targets, watch: data.watch });
    data.targets = savedTargets(data.targets);
    const exclude = (data.watch as { exclude?: unknown } | null | undefined)?.exclude;
    if (!Array.isArray(exclude) || !exclude.every((e) => typeof e === "string"))
      data.watch = { exclude: [...DEFAULT_WATCH_EXCLUDE] };
    if (JSON.stringify({ targets: data.targets, watch: data.watch }) !== before)
      RESHAPED.add(read.data);
  }
  return { profile: read.data, tampered: read.tampered };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** A saved profile's targets in the engine's shape: objects with a string path and stack, gates a record of commands, unset a list of gate names. */
function savedTargets(value: unknown): Profile["targets"] {
  if (!Array.isArray(value)) return [];
  const targets: Profile["targets"] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.path !== "string" || typeof entry.stack !== "string")
      continue;
    const gates: Record<string, GateCommand> = {};
    if (isRecord(entry.gates))
      for (const [gate, command] of Object.entries(entry.gates))
        if (isRecord(command) && typeof command.command === "string")
          gates[gate] = command as unknown as GateCommand;
    const target = { ...entry, gates } as unknown as Profile["targets"][number];
    if (Array.isArray(entry.unset))
      target.unset = entry.unset.filter(
        (gate): gate is GateName => typeof gate === "string",
      ) as GateName[];
    else delete target.unset;
    targets.push(target);
  }
  return targets;
}

/** The budgets block's types that hold a valid number of KiB; null when none does. */
function budgetsBlock(value: unknown): Budgets | null {
  const block: Budgets = {};
  for (const type of BUDGET_TYPES) {
    const entry = (value as Record<string, unknown> | null)?.[type];
    if (validBudget(entry)) block[type] = entry;
  }
  return Object.keys(block).length ? block : null;
}

/** The browser block's keys that hold a command with a known source; null when none does. */
function browserBlock(value: unknown): Profile["browser"] | null {
  const block: NonNullable<Profile["browser"]> = {};
  for (const key of ["devtools", "lighthouse"] as const) {
    const entry = (value as Record<string, unknown> | null)?.[key];
    if (isCommand(entry)) block[key] = entry;
  }
  return block.devtools || block.lighthouse ? block : null;
}

function isCommand(value: unknown): value is GateCommand {
  if (!value || typeof value !== "object") return false;
  const { command, source } = value as { command?: unknown; source?: unknown };
  return (
    typeof command === "string" &&
    command.trim() !== "" &&
    (source === "detected" || source === "proposed" || source === "confirmed")
  );
}

export function saveProfile(paths: CrewPaths, profile: Profile): void {
  writeProtectedJson(paths, profilePath(paths), profile);
}

/**
 * The profile follows the manifests (finding 23): detection runs again, a person's commands and
 * targets stay (`mergeProfile`), and when a target, a package manager or a detected command changed
 * the new profile is saved and the changes returned, one line each. Nothing is written when nothing
 * changed, and a profile changed outside the engine is left for the user to accept.
 */
export function refreshProfile(
  paths: CrewPaths,
  current: Profile,
  tampered = false,
): { profile: Profile; changed: string[] } {
  if (tampered) return { profile: current, changed: [] };
  const next = detectProfile(paths.root, current, packRules(paths.userDir));
  const changed = profileChanges(current, next);
  // A saved profile brought to the engine's shape is saved again, so the file holds it (finding 251).
  if (RESHAPED.has(current))
    changed.push("profile: a saved value not in the engine's shape was replaced by the detection");
  if (changed.length === 0) return { profile: current, changed };
  saveProfile(paths, next);
  return { profile: next, changed };
}

/** Detection is file reads only, so a missing profile is built on the spot. */
export function ensureProfile(paths: CrewPaths): { profile: Profile; tampered: boolean } {
  const existing = loadProfile(paths);
  if (existing.profile) return { profile: existing.profile, tampered: existing.tampered };
  // The registered packs' rules read with the core detectors (SP6 Task 2), here and at every refresh.
  const profile = detectProfile(paths.root, null, packRules(paths.userDir));
  // A profile that exists but does not parse was changed outside the engine: overwriting it would
  // hide that, so the fresh detection is used in memory only and the state stays tampered.
  if (existing.tampered) return { profile, tampered: true };
  saveProfile(paths, profile);
  return { profile, tampered: false };
}

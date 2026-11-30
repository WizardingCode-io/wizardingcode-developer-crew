import { join } from "node:path";
import { detectProfile, profileChanges } from "./detect/index.ts";
import { packRules } from "./packs.ts";
import type { CrewPaths } from "./paths.ts";
import { readProtectedJson, writeProtectedJson } from "./store.ts";
import {
  BUDGET_TYPES,
  type Budgets,
  type GateCommand,
  type Profile,
  validBudget,
} from "./types.ts";

export function profilePath(paths: CrewPaths): string {
  return join(paths.crewDir, "profile.json");
}

export function loadProfile(paths: CrewPaths): { profile: Profile | null; tampered: boolean } {
  const read = readProtectedJson<Profile>(paths, profilePath(paths));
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
  return { profile: read.data, tampered: read.tampered };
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

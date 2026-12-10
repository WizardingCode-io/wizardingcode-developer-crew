import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { nowIso } from "../fs.ts";
import { braceExpand, segmentGlobMatch } from "../glob.ts";
import { findBrowser, onPath } from "../pdf.ts";
import { SKIP_DIRS } from "../skip-dirs.ts";
import type { Environment, GateCommand, GateName, Profile, Target } from "../types.ts";
import { confirmedEnvironment, detectEnvironment, environmentChanges } from "./environment.ts";
import { goDetector } from "./go.ts";
import { nodeDetector } from "./node.ts";
import { phpDetector } from "./php.ts";
import { pythonDetector } from "./python.ts";
import { rustDetector } from "./rust.ts";
import { shownOf } from "./tools.ts";
import type { DetectedTarget, Detector, DetectorRule } from "./types.ts";

export const DETECTORS: readonly Detector[] = [
  nodeDetector,
  phpDetector,
  pythonDetector,
  goDetector,
  rustDetector,
];
/**
 * What is no source by default. `.playwright-mcp/` at the root is where Playwright's server writes
 * its snapshots, console logs and screenshots while a session drives a browser (finding 267).
 */
export const DEFAULT_WATCH_EXCLUDE = [
  "**/*.md",
  "docs/**",
  ".crew/**",
  ".claude/**",
  ".playwright-mcp/**",
];
export const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
/** Defaults of earlier releases. A saved list equal to one of them was never the user's choice, so it follows the current default. */
const FORMER_WATCH_EXCLUDES: readonly (readonly string[])[] = [
  ["**/*.md", "docs/**", ".crew/**"],
  ["**/*.md", "docs/**", ".crew/**", ".claude/**"],
];
const MAX_DEPTH = 3;

/** True when the saved watch list is the default of an earlier release, so a refresh would move it. */
export function isFormerWatchDefault(profile: Profile): boolean {
  const saved = JSON.stringify(profile.watch.exclude);
  return FORMER_WATCH_EXCLUDES.some((list) => JSON.stringify(list) === saved);
}

function watchOf(previous: Profile | null): Profile["watch"] {
  if (!previous) return { exclude: [...DEFAULT_WATCH_EXCLUDE] };
  return isFormerWatchDefault(previous) ? { exclude: [...DEFAULT_WATCH_EXCLUDE] } : previous.watch;
}

function* folders(root: string, depth = 0): Generator<string> {
  yield root;
  if (depth >= MAX_DEPTH) return;
  let names: string[];
  try {
    names = readdirSync(root).sort();
  } catch {
    return;
  }
  for (const name of names) {
    if (name.startsWith(".") || SKIP_DIRS.has(name)) continue;
    const path = join(root, name);
    try {
      // A folder reached through a link is not walked (finding 250).
      if (!lstatSync(path).isDirectory()) continue;
    } catch {
      continue;
    }
    yield* folders(path, depth + 1);
  }
}

/** A registered pack's rule, as the profile reads it (SP6 Task 2). */
export interface PackRule {
  pack: string;
  rule: DetectorRule;
}

/**
 * A pack rule as a detector: every marker present under the folder, the rule's target returned. A
 * marker with braces (`nuxt.config.{ts,js,mjs}`, SP9 Task 9) holds when any of its expansions is
 * there; `readManifest` refused one past the cap or left unexpanded, so every name probed is whole.
 */
export function dataDetector(rule: DetectorRule): Detector {
  return {
    stack: rule.stack,
    detect(dir: string): DetectedTarget | null {
      const present = (marker: string) =>
        braceExpand(marker).some((name) => existsSync(join(dir, name)));
      if (!rule.markers.every(present)) return null;
      return {
        stack: rule.stack,
        packageManager: rule.packageManager,
        gates: { ...rule.gates },
        ...(rule.testScoped ? { testScoped: rule.testScoped } : {}),
        proposed: true,
      };
    },
  };
}

/**
 * The pack rules after the core (SP6 Task 2 AC-3): a rule with `extends` refines the core target
 * of its stack at that folder (the gates it names replace the core's as proposed commands of the
 * pack, the others stay; the package manager and the scoped test taken; the rule's id added to the
 * target's tags) and is skipped where no such target exists; a rule without `extends` is a new
 * target of its own stack. The folders are the ones `detectTargets` walked, not walked again.
 */
function applyRules(
  root: string,
  dirs: readonly string[],
  targets: Target[],
  rules: readonly PackRule[],
): void {
  for (const dir of dirs) {
    const rel = relative(root, dir).replace(/\\/g, "/") || ".";
    for (const { pack, rule } of rules) {
      const found = dataDetector(rule).detect(dir);
      if (!found) continue;
      const gates: Target["gates"] = {};
      for (const [gate, command] of Object.entries(found.gates) as [GateName, string][])
        gates[gate] = { command, source: "proposed", pack };
      const testScoped: GateCommand | undefined = found.testScoped
        ? { command: found.testScoped, source: "proposed", pack }
        : undefined;
      if (rule.extends) {
        const core = targets.find((t) => t.path === rel && t.stack === rule.extends);
        if (!core) continue;
        Object.assign(core.gates, gates);
        // An empty manager on the rule keeps the core's (the lockfile's or the declared one, SP9 Task 9).
        if (found.packageManager) core.packageManager = found.packageManager;
        if (testScoped) core.testScoped = testScoped;
        core.tags = [...new Set([...(core.tags ?? []), rule.stack])];
        continue;
      }
      targets.push({
        path: rel,
        stack: rule.stack,
        packageManager: found.packageManager,
        gates,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        ...(testScoped ? { testScoped } : {}),
      });
    }
  }
}

export function detectTargets(root: string, rules: readonly PackRule[] = []): Target[] {
  const targets: Target[] = [];
  const workspaces = new Map<Target, string[]>();
  // The tree is walked once: the core's detectors and the packs' rules read the same folders.
  const dirs = [...folders(root)];
  for (const dir of dirs) {
    for (const detector of DETECTORS) {
      const found = detector.detect(dir);
      if (!found) continue;
      const gates: Target["gates"] = {};
      for (const [gate, command] of Object.entries(found.gates) as [GateName, string][]) {
        const guessed = found.proposed || (found.proposedGates ?? []).includes(gate);
        gates[gate] = { command, source: guessed ? "proposed" : "detected" };
      }
      const rel = relative(root, dir).replace(/\\/g, "/");
      const target: Target = {
        path: rel === "" ? "." : rel,
        stack: found.stack,
        packageManager: found.packageManager,
        gates,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        ...(found.testScoped
          ? {
              testScoped: {
                command: found.testScoped,
                source: found.proposed ? "proposed" : "detected",
              },
            }
          : {}),
      };
      // What the target's own manifest shows of the frameworks the engine knows: the detection's, no person's.
      const shown = shownOf(dir, found.stack);
      if (shown.frameworks.length) target.frameworks = shown.frameworks;
      if (shown.tools.length) target.tools = shown.tools;
      targets.push(target);
      if (found.workspaces) workspaces.set(target, found.workspaces);
    }
  }
  // A member runs under the package that lists it, so that package's gates cover what the member leaves undefined.
  for (const [parent, globs] of workspaces) {
    const prefix = parent.path === "." ? "" : `${parent.path}/`;
    for (const child of targets) {
      if (child === parent || child.stack !== parent.stack || !child.path.startsWith(prefix))
        continue;
      // Matched in time linear in glob and path: the project writes both (finding 250).
      const member = child.path.slice(prefix.length);
      if (globs.some((glob) => segmentGlobMatch(member, glob))) child.workspaceOf = parent.path;
    }
  }
  if (rules.length) applyRules(root, dirs, targets, rules);
  return targets;
}

/**
 * The pack whose proposed command this is, still waiting for a person's confirmation (SP6 Task 2),
 * or null: a core command, a confirmed one, or none. The gates hold such a command, `crew tdd`
 * runs it only when named, and a fresh detection replaces it.
 */
export function proposedByPack(command: GateCommand | undefined): string | null {
  return command?.pack && command.source === "proposed" ? command.pack : null;
}

/**
 * A command a person confirmed, which fresh detection never discards (finding 111). A proposed
 * command, a core detector's guess or a pack's (SP6 Task 2), is the detection's, not a person's:
 * it follows what the detectors and the packs give now, so a stale guess is replaced and a removed
 * pack's command goes.
 */
function theirs(command: GateCommand): boolean {
  return command.source === "confirmed";
}

/**
 * Fresh detection never discards what a person confirmed: their commands stay on a
 * re-detected target, and a target no detector finds (a Makefile folder set by hand) stays whole.
 */
export function mergeProfile(
  previous: Profile | null,
  detected: Target[],
  environment: Environment | null = null,
  browser: Profile["browser"] | null = null,
): Profile {
  const targets = detected.map((t) => ({ ...t, gates: { ...t.gates } }));
  if (previous) {
    for (const target of targets) {
      const old = previous.targets.find((t) => t.path === target.path && t.stack === target.stack);
      if (!old) continue;
      target.timeoutMs = old.timeoutMs;
      // A gate the user unset stays unset (finding 87): detection does not put it back.
      if (old.unset?.length) {
        target.unset = [...old.unset];
        for (const gate of old.unset) delete target.gates[gate];
      }
      for (const [gate, command] of Object.entries(old.gates) as [GateName, GateCommand][]) {
        if (theirs(command)) target.gates[gate] = command;
      }
      // A scoped test template the user set outlives the detection, like a confirmed gate.
      if (old.testScoped && theirs(old.testScoped)) target.testScoped = old.testScoped;
    }
    for (const old of previous.targets) {
      const found = targets.some((t) => t.path === old.path && t.stack === old.stack);
      if (!found && Object.values(old.gates).some(theirs)) {
        // Kept for the person's command; its manifest is gone, so nothing shows a framework any more.
        const { frameworks: _gone, tools: _alsoGone, ...kept } = old;
        targets.push({ ...kept, gates: { ...old.gates } });
      }
    }
  }
  // The environment the user confirmed outlives the detection whole, as a confirmed gate does;
  // a proposed one follows what the project declares now (SP7 §8.2).
  const kept =
    previous?.environment && confirmedEnvironment(previous.environment)
      ? previous.environment
      : (environment ?? undefined);
  const keptBrowser = mergeBrowser(previous?.browser, browser ?? undefined);
  return {
    version: 1,
    detectedAt: nowIso(),
    targets,
    watch: watchOf(previous),
    ...(kept ? { environment: kept } : {}),
    // The ui block is the person's (SP9 Task 3): it outlives the detection as the environment does.
    ...(previous?.ui ? { ui: previous.ui } : {}),
    // The budgets are the person's (item 2026-11-30-005): they outlive the detection as the ui block does.
    ...(previous?.budgets ? { budgets: previous.budgets } : {}),
    // The deep audit's block (SP9 Task 7): a confirmed one outlives the detection, a proposed one follows it.
    ...(keptBrowser ? { browser: keptBrowser } : {}),
  };
}

export function detectProfile(
  root: string,
  previous: Profile | null = null,
  rules: readonly PackRule[] = [],
  env?: NodeJS.ProcessEnv,
): Profile {
  const targets = detectTargets(root, rules);
  // The deep audit's command is proposed only when detection is given an environment to read (the
  // `crew detect` command's); `ensureProfile` and a test's detection give none, so no profile and
  // no row depends on the machine's PATH (SP9 Task 7).
  return mergeProfile(
    previous,
    targets,
    detectEnvironment(root, targets),
    env ? detectBrowser(env) : null,
  );
}

/**
 * The browser commands proposed when a Chrome is there (the one `WIZARDINGCODE_CREW_BROWSER` names,
 * which must exist, else the PDF's candidates), each when it is on the environment's PATH: the
 * chrome-devtools CLI (SP9 Task 7) and Lighthouse (item 2026-11-30-004).
 */
export function detectBrowser(
  env: NodeJS.ProcessEnv,
  candidates?: readonly string[],
): Profile["browser"] | null {
  const devtools = onPath("chrome-devtools", env);
  const lighthouse = onPath("lighthouse", env);
  if (!devtools && !lighthouse) return null;
  const named = env.WIZARDINGCODE_CREW_BROWSER?.trim();
  const chrome = named ? (existsSync(named) ? named : null) : findBrowser(env, candidates);
  if (!chrome) return null;
  return {
    ...(devtools ? { devtools: { command: "chrome-devtools", source: "proposed" as const } } : {}),
    ...(lighthouse ? { lighthouse: { command: "lighthouse", source: "proposed" as const } } : {}),
  };
}

/** A refresh's browser block: each key a person confirmed kept whole, the fresh detection's for the others. */
function mergeBrowser(
  previous: Profile["browser"],
  fresh: Profile["browser"],
): Profile["browser"] | undefined {
  const block: NonNullable<Profile["browser"]> = {};
  for (const key of ["devtools", "lighthouse"] as const) {
    const kept = previous?.[key]?.source === "confirmed" ? previous[key] : fresh?.[key];
    if (kept) block[key] = kept;
  }
  return block.devtools || block.lighthouse ? block : undefined;
}

/** A command as the profile's views print it: the text, `[proposed]` until a person confirms it. */
export function commandText(command: GateCommand): string {
  return `${command.command}${command.source === "proposed" ? " [proposed]" : ""}`;
}

/**
 * Whether a target's saved `frameworks` is level with the fresh detection: a list of exactly the
 * fresh ids in their order, an absent field being level with none. Anything else is a change, so a
 * value made by hand is replaced and never stays; the saved value is only compared, never called.
 */
function levelWith(saved: unknown, fresh: readonly string[]): boolean {
  if (saved === undefined) return fresh.length === 0;
  return (
    Array.isArray(saved) &&
    saved.length === fresh.length &&
    saved.every((id, at) => id === fresh[at])
  );
}

/**
 * What a re-detection changed, one line each ("test (.): bun run test", "packageManager (.): bun"),
 * so the gate run and the session say what the profile picked up (finding 23). The watch list and
 * `detectedAt` are not changes.
 */
export function profileChanges(previous: Profile, next: Profile): string[] {
  const lines: string[] = [];
  const same = (a: Target, b: Target) => a.path === b.path && a.stack === b.stack;
  for (const target of next.targets) {
    const old = previous.targets.find((t) => same(t, target));
    if (!old) {
      const gates = Object.entries(target.gates)
        .map(([g, c]) => `${g}=${c.command}`)
        .join(", ");
      lines.push(`target (${target.path}, ${target.stack}): ${gates || "no gates"}`);
      continue;
    }
    if (old.packageManager !== target.packageManager)
      lines.push(`packageManager (${target.path}): ${target.packageManager}`);
    for (const [gate, command] of Object.entries(target.gates) as [GateName, GateCommand][]) {
      const before = old.gates[gate];
      if (before?.command !== command.command || before.source !== command.source)
        lines.push(`${gate} (${target.path}): ${command.command}`);
    }
    for (const gate of Object.keys(old.gates) as GateName[])
      if (!target.gates[gate]) lines.push(`${gate} (${target.path}): removed`);
    // The ids are the fresh detection's: nothing of the earlier list is printed.
    const shown = target.frameworks ?? [];
    if (!levelWith(old.frameworks, shown))
      lines.push(`frameworks of ${target.path}: ${shown.length ? shown.join(", ") : "none"}`);
    const tools = target.tools ?? [];
    if (!levelWith(old.tools, tools))
      lines.push(`tools of ${target.path}: ${tools.length ? tools.join(", ") : "none"}`);
  }
  for (const old of previous.targets)
    if (!next.targets.some((t) => same(t, old)))
      lines.push(`target (${old.path}, ${old.stack}): removed`);
  lines.push(...environmentChanges(previous.environment, next.environment));
  for (const key of ["devtools", "lighthouse"] as const) {
    const before = previous.browser?.[key];
    const after = next.browser?.[key];
    if (before?.command !== after?.command || before?.source !== after?.source)
      lines.push(`browser.${key}: ${after ? commandText(after) : "removed"}`);
  }
  return lines;
}

export interface MissingCommand {
  target: string;
  gate: "test";
}

/**
 * Test is the one gate every path must have. A path counts as covered when any of its
 * targets has a test command, so a Laravel app with a Vite package.json is not nagged.
 */
export function missingTestCommands(profile: Profile): MissingCommand[] {
  if (profile.targets.length === 0) return [{ target: ".", gate: "test" }];
  const byPath = new Map(profile.targets.map((t) => [t.path, t]));
  const hasTest = (t: Target): boolean =>
    !!t.gates.test || (t.workspaceOf !== undefined && !!byPath.get(t.workspaceOf)?.gates.test);
  const covered = new Set(profile.targets.filter(hasTest).map((t) => t.path));
  const paths = [...new Set(profile.targets.map((t) => t.path))];
  return paths.filter((p) => !covered.has(p)).map((target) => ({ target, gate: "test" }));
}

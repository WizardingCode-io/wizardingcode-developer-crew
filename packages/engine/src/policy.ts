import { join } from "node:path";
import { nowIso } from "./fs.ts";
import { two } from "./jev.ts";
import { journeyForRoot } from "./journey-record.ts";
import type { CrewPaths } from "./paths.ts";
import { readProtectedJson, writeProtectedJson } from "./store.ts";
import { TEAMS } from "./team.ts";
import type {
  DecidedBy,
  DecisionMarks,
  GateName,
  MailPolicy,
  PermissionMode,
  Policy,
  Profile,
  RiskArea,
  Route,
  StandingE2eSkip,
  TeamName,
  TeamPolicy,
  UiPolicy,
  VerifyAsk,
  VerifyPolicy,
} from "./types.ts";
import {
  DEFAULT_VERIFY_ASKS,
  e2eTarget,
  GATE_NAMES,
  isJudgementGateName,
  isMailType,
  ROUTE_ORDER,
  VERIFY_ASKS,
} from "./types.ts";

export const MAIL_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** A lowercase word: a template's name, a pack's stack or knowledge key; one spelling for the policy and the packs. */
export const LOWERCASE_WORD = /^[a-z][a-z0-9-]*$/;
/** `..` or a relative path of plain segments: where task worktrees go (plan decision 12). */
export const WORKTREES = /^(\.\.|[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*)$/;

export const DEFAULT_MAIL_POLICY: MailPolicy = {
  workspace: null,
  name: null,
  accept: ["question", "notice"],
  open: "read-only",
  maxConcurrent: 2,
  maxHops: 2,
  maxTurns: 40,
  maxMinutes: 30,
  worktrees: "..",
  maxParties: 4,
};

/** The team block's defaults (SP7 §6.1): the core template, no team beyond the route, the caps at their ceilings. */
export const DEFAULT_TEAM_POLICY: TeamPolicy = {
  template: "core",
  always: [],
  specialists: [],
  maxExperts: 3,
  maxValidationRounds: 2,
  maxJudgementRounds: 2,
  maxGateRounds: 2,
  continuations: "ask",
  leads: "risk",
};

export const DEFAULT_VERIFY_POLICY: VerifyPolicy = {
  send: "claims",
  maxClaimsPerItem: 50,
  threshold: 0.8,
  asks: [...DEFAULT_VERIFY_ASKS],
};

/** The verify block key by key (SP3 decision 9): a value out of its range, or an unknown name, falls back alone. */
function loadVerifyPolicy(raw: unknown): VerifyPolicy {
  const v = (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<
    string,
    unknown
  >;
  const threshold =
    typeof v.threshold === "number" && v.threshold >= 0.5 && v.threshold <= 0.99
      ? v.threshold
      : DEFAULT_VERIFY_POLICY.threshold;
  const asks = Array.isArray(v.asks)
    ? v.asks.filter((a): a is VerifyAsk => VERIFY_ASKS.includes(a as VerifyAsk))
    : [];
  return {
    send: v.send === "claims-and-snippets" ? "claims-and-snippets" : "claims",
    maxClaimsPerItem: bounded(
      v.maxClaimsPerItem,
      RANGES.maxClaimsPerItem,
      DEFAULT_VERIFY_POLICY.maxClaimsPerItem,
    ),
    threshold,
    asks: asks.length ? asks : [...DEFAULT_VERIFY_POLICY.asks],
  };
}

export const DEFAULT_POLICY: Policy = {
  requiredGates: [],
  judgementGates: [],
  riskPaths: {},
  riskPathExclusions: [],
  minimumRoute: "fast",
  // Gates are mandatory: a gate is skipped only when a person lists it here (0.3.0; finding 20). The
  // e2e gate is the one exception by default (SP7b, decision 9): most projects cannot run it yet, and
  // the skip is the user's, recorded. A test-first step is not skipped by default either (finding
  // 164, ADR 0014): a red is traced to its origin; a team that wants the skip lists `tdd` by hand.
  allowSkips: ["e2e"],
  standingE2eSkip: null,
  artifacts: "commit",
  unattendedDecisions: "wait",
  unattendedPolicyChanges: "never",
  attendedDecisions: "relay",
  actingCommands: "off",
  // A copy: a caller that changes the default policy's mail block leaves the mail defaults as they are.
  mail: { ...DEFAULT_MAIL_POLICY, accept: [...DEFAULT_MAIL_POLICY.accept] },
  // Copies, as the mail block is: a caller that changes the default policy's team or verify block
  // leaves DEFAULT_TEAM_POLICY and DEFAULT_VERIFY_POLICY as they are (triage 6b).
  team: {
    ...DEFAULT_TEAM_POLICY,
    always: [...DEFAULT_TEAM_POLICY.always],
    specialists: [...DEFAULT_TEAM_POLICY.specialists],
  },
  verify: { ...DEFAULT_VERIFY_POLICY, asks: [...DEFAULT_VERIFY_POLICY.asks] },
  // The design lint's disabled rules (SP9 Task 6): a hand-written list, empty by default.
  ui: { lint: { disabled: [] } },
  // The open archives' search and the image tool (item 2026-10-30-005): off until the user sets them.
  design: { pictures: false, imageTool: null },
};

/** How `crew policy set` checks a value: one of a list, a name, or a whole number in a range. */
type Settable =
  | { values: readonly string[] }
  | { pattern: RegExp; hint: string }
  | { integer: { min: number; max: number } }
  /** A number with at most two decimals inside its range (SP3 Task 6: the verify threshold). */
  | { decimal: { min: number; max: number } }
  /** A comma-separated non-empty subset of the names, written as a list (SP3 Task 6: the verify asks). */
  | { subset: readonly string[] }
  /** A list the command changes one element at a time, each checked by shape (finding 120: the exclusions). */
  | { list: { pattern: RegExp; hint: string } };

/** What a mail name is, said the same by the policy and the commands that refuse one. */
export const NAME_HINT =
  "a lowercase name of letters, digits, dot, dash and underscore, up to 64 characters";

type Range = { min: number; max: number };

/** The whole-number limits of the mail policy, named once for the settable table and the reader. */
const RANGES = {
  maxConcurrent: { min: 1, max: 10 },
  maxHops: { min: 1, max: 10 },
  maxTurns: { min: 1, max: 500 },
  maxMinutes: { min: 1, max: 600 },
  // A thread's parties: the default is the ceiling (SP7 §18), so the key only tightens.
  maxParties: { min: 2, max: 4 },
  // The team's caps end at their defaults: a policy can only tighten them (SP7 §6.1).
  maxExperts: { min: 1, max: 3 },
  maxValidationRounds: { min: 1, max: 2 },
  maxJudgementRounds: { min: 1, max: 2 },
  maxGateRounds: { min: 1, max: 2 },
  // The claims one item may send to Jev in one ask (SP3 decision 9).
  maxClaimsPerItem: { min: 1, max: 200 },
} as const satisfies Record<string, Range>;

/**
 * One exclusion glob: relative to the repository (no leading `/` or `./`, since the matcher strips
 * `./` from the path and not from the pattern), no `..` segment, no whitespace or backslash, up to
 * 200 characters, and at least one literal character outside `*`, `?` and `/`: `**` alone would
 * match every path and turn the risk route off for the whole project with one command.
 */
const EXCLUSION_GLOB = /^(?!\.?\/)(?!.*(?:^|\/)\.\.(?:\/|$))(?=.*[^*?/])[^\s\\]{1,200}$/;
const EXCLUSION_HINT =
  "a relative glob of the repository with at least one literal character: no leading slash or ./, no .. segment, no whitespace or backslash, up to 200 characters";

/** The scalar keys `crew policy set` writes, and the one list it changes an element at a time (finding 120); the other lists (`mail.accept`, `allowSkips`, …) are hand-written and accepted. */
export const SETTABLE_POLICY_KEYS: Record<string, Settable> = {
  attendedDecisions: { values: ["prompt", "relay"] },
  unattendedDecisions: { values: ["wait", "count", "validator"] },
  "mail.workspace": { pattern: MAIL_NAME, hint: NAME_HINT },
  "mail.name": { pattern: MAIL_NAME, hint: NAME_HINT },
  "mail.open": { values: ["read-only", "branch"] },
  "mail.maxConcurrent": { integer: RANGES.maxConcurrent },
  "mail.maxHops": { integer: RANGES.maxHops },
  "mail.maxTurns": { integer: RANGES.maxTurns },
  "mail.maxMinutes": { integer: RANGES.maxMinutes },
  "mail.maxParties": { integer: RANGES.maxParties },
  "mail.worktrees": {
    pattern: WORKTREES,
    hint: "a relative path with no spaces (.. for the folder beside the root)",
  },
  "team.template": {
    pattern: LOWERCASE_WORD,
    hint: "core or a pack's template name (a lowercase word)",
  },
  "team.maxExperts": { integer: RANGES.maxExperts },
  "team.maxValidationRounds": { integer: RANGES.maxValidationRounds },
  "team.maxJudgementRounds": { integer: RANGES.maxJudgementRounds },
  "team.maxGateRounds": { integer: RANGES.maxGateRounds },
  "team.continuations": { values: ["ask", "granted"] },
  "team.leads": { values: ["risk", "standard"] },
  "verify.send": { values: ["claims", "claims-and-snippets"] },
  "verify.maxClaimsPerItem": { integer: RANGES.maxClaimsPerItem },
  "verify.threshold": { decimal: { min: 0.5, max: 0.99 } },
  "verify.asks": { subset: VERIFY_ASKS },
  // Who may change the policy where nobody watches (finding 122, ADR 0012): a person's key alone.
  unattendedPolicyChanges: { values: ["never", "validator"] },
  // The one loosening a policy may carry (ADR 0003), one glob per command, added or removed (finding 120).
  // Appended last: the messages that enumerate the table keep their first keys.
  riskPathExclusions: { list: { pattern: EXCLUSION_GLOB, hint: EXCLUSION_HINT } },
  actingCommands: { values: ["off", "ask"] },
};

/** The validator's rule for a policy change where nobody watches (ADR 0012), named once. */
export const POLICY_CHANGE_RULE = "policy-change";

/**
 * The caps the validator may lower where nobody watches, under `unattendedPolicyChanges: validator`
 * (finding 122, ADR 0012): a lower cap only makes the crew stop sooner and wait for a person; it
 * passes nothing. Every other key, a key added later included, is a person's.
 */
export const UNATTENDED_LOWERINGS = [
  "team.maxJudgementRounds",
  "team.maxValidationRounds",
  "team.maxGateRounds",
  "mail.maxConcurrent",
  "mail.maxHops",
  "mail.maxTurns",
  "mail.maxMinutes",
  "mail.maxParties",
] as const;

/** A cap's value in the policy as read: `team.maxGateRounds` is `policy.team.maxGateRounds`. */
function capValue(policy: Policy, key: (typeof UNATTENDED_LOWERINGS)[number]): number {
  const [block, name] = key.split(".") as ["team" | "mail", string];
  return (policy[block] as unknown as Record<string, number>)[name] as number;
}

/**
 * Whether the validator may make this policy change where nobody watches (finding 122, ADR 0012),
 * one answer for the PreToolUse hook and the command: the policy says `validator`, the rule is
 * `policy-change`, no `--remove`, the key is one of `UNATTENDED_LOWERINGS`, and the value passes
 * the table and is lower than the current one. The change with its old value, or why not.
 */
export function unattendedPolicyChange(
  policy: Policy,
  key: string,
  value: string,
  flags: { rule: unknown; remove: boolean },
): { key: string; from: number; to: number } | { refused: string } {
  if (policy.unattendedPolicyChanges !== "validator")
    return { refused: "the policy keeps its changes a person's (unattendedPolicyChanges: never)" };
  if (flags.rule !== POLICY_CHANGE_RULE)
    return {
      refused: `a policy change by the validator names the rule ${POLICY_CHANGE_RULE} (--validator ${POLICY_CHANGE_RULE})`,
    };
  if (flags.remove) return { refused: "--remove is a person's: the validator only lowers a cap" };
  const cap = UNATTENDED_LOWERINGS.find((k) => k === key);
  if (!cap)
    return {
      refused: `${key} is a person's: the validator only lowers ${UNATTENDED_LOWERINGS.join(", ")}`,
    };
  const rule = SETTABLE_POLICY_KEYS[cap] as Settable;
  const checked = checkSettable(cap, rule, value);
  if (isRefusal(checked)) return checked;
  const from = capValue(policy, cap);
  if (typeof checked !== "number" || checked >= from)
    return { refused: `${cap}: ${value} does not lower ${from}; raising a cap is a person's` };
  return { key: cap, from, to: checked };
}

/** The keys of the table `crew policy set … --remove` applies to. */
export const LIST_POLICY_KEYS = Object.entries(SETTABLE_POLICY_KEYS)
  .filter(([, rule]) => "list" in rule)
  .map(([key]) => key);

const TAMPERED_POLICY =
  "state changed outside the engine: .crew/policy.json; the user can accept it with crew policy accept";

function policyPath(paths: CrewPaths): string {
  return join(paths.crewDir, "policy.json");
}

function checkSettable(
  key: string,
  rule: Settable,
  value: string,
): string | number | string[] | { refused: string } {
  if ("decimal" in rule) {
    const { min, max } = rule.decimal;
    const n = Number(value);
    return /^\d+(?:\.\d{1,2})?$/.test(value) && n >= min && n <= max
      ? n
      : {
          refused: `${key} is a number from ${min} to ${max} with at most two decimals, not ${value}`,
        };
  }
  if ("subset" in rule) {
    const names = value
      .split(",")
      .map((n) => n.trim())
      .filter(Boolean);
    const unknown = names.filter((n) => !rule.subset.includes(n));
    return names.length && !unknown.length
      ? [...new Set(names)]
      : {
          refused: `${key} is a comma-separated subset of ${rule.subset.join(", ")}, not ${value || "nothing"}`,
        };
  }
  if ("values" in rule)
    return rule.values.includes(value)
      ? value
      : { refused: `${key} is one of ${rule.values.join(", ")}, not ${value}` };
  if ("pattern" in rule)
    return rule.pattern.test(value) ? value : { refused: `${key} is ${rule.hint}, not ${value}` };
  // Before the integer fallback: a rule with no branch of its own would be read as an integer.
  if ("list" in rule)
    return rule.list.pattern.test(value)
      ? value
      : { refused: `${key} is ${rule.list.hint}, not ${value}` };
  const n = Number(value);
  const { min, max } = rule.integer;
  return /^\d+$/.test(value) && n >= min && n <= max
    ? n
    : { refused: `${key} is a whole number from ${min} to ${max}, not ${value}` };
}

/**
 * Writes one settable key of `policy.json` through the engine: the file keeps everything else as
 * written and stays trusted. A file changed outside the engine is refused until a person accepts it.
 * A dotted key (`mail.workspace`) is written nested, inside its block.
 */
export function setPolicyValue(
  paths: CrewPaths,
  key: string,
  value: string,
): { key: string; value: string } | { refused: string } {
  // Own keys only (finding 27): an inherited name such as toString is no policy key.
  const rule = Object.hasOwn(SETTABLE_POLICY_KEYS, key) ? SETTABLE_POLICY_KEYS[key] : undefined;
  if (!rule) {
    return {
      refused: `unknown policy key: ${key} (crew policy set writes ${Object.keys(SETTABLE_POLICY_KEYS).join(", ")})`,
    };
  }
  // A list key goes through planListChange and writeListChange: written here, one glob would
  // replace the whole list with a string.
  if ("list" in rule) {
    return {
      refused: `${key} is a list: crew policy set ${key} "<glob>" adds one glob, --remove takes it out`,
    };
  }
  const checked = checkSettable(key, rule, value);
  if (isRefusal(checked)) return checked;
  const file = readPolicyFile(paths);
  if ("refused" in file) return file;
  const { raw } = file;
  const dot = key.indexOf(".");
  if (dot === -1) raw[key] = checked;
  else {
    const block = raw[key.slice(0, dot)];
    raw[key.slice(0, dot)] = {
      ...(typeof block === "object" && block !== null && !Array.isArray(block) ? block : {}),
      [key.slice(dot + 1)]: checked,
    };
  }
  writeProtectedJson(paths, policyPath(paths), raw);
  return { key, value };
}

/** One change of a list key of `policy.json`, decided before anything is recorded or written (finding 120). */
export type ListChange = {
  key: string;
  value: string;
  action: "added" | "removed" | "already listed";
  /** The list as the file will hold it after the change. */
  list: string[];
  raw: Record<string, unknown>;
};

/** The policy file as written, or the refusal a hand edit earns: one reading for every writer. */
function readPolicyFile(paths: CrewPaths): { raw: Record<string, unknown> } | { refused: string } {
  const read = readProtectedJson<Record<string, unknown>>(paths, policyPath(paths));
  if (read.tampered) return { refused: TAMPERED_POLICY };
  return { raw: { ...(read.data ?? {}) } };
}

/** `checkSettable`'s refusal: the one object among its values, since a list is an array. */
function isRefusal(checked: ReturnType<typeof checkSettable>): checked is { refused: string } {
  return typeof checked === "object" && !Array.isArray(checked);
}

/**
 * Reads and checks a list key's change, with or without `--remove`, and returns what the write
 * would do or the refusal. The caller records the user's decision first and writes after
 * (`writeListChange`), so a loosening never exists without its record. A tampered file is refused
 * as for a scalar key; the list is read as the loader reads it (`strings`), so a hand-written value
 * that is not an array, or holds non-strings, is stored cleaned at the next write.
 */
export function planListChange(
  paths: CrewPaths,
  key: string,
  value: string,
  remove: boolean,
): ListChange | { refused: string } {
  const rule = Object.hasOwn(SETTABLE_POLICY_KEYS, key) ? SETTABLE_POLICY_KEYS[key] : undefined;
  if (!rule || !("list" in rule)) {
    return { refused: `${key} is not a list key (${LIST_POLICY_KEYS.join(", ")})` };
  }
  const checked = checkSettable(key, rule, value);
  if (isRefusal(checked)) return checked;
  const file = readPolicyFile(paths);
  if ("refused" in file) return file;
  const { raw } = file;
  const list = strings(raw[key]);
  const listed = list.includes(value);
  if (remove && !listed) {
    const lists = list.length ? `it lists: ${list.join(", ")}` : "it lists nothing";
    return { refused: `${key} does not list ${value} (${lists})` };
  }
  if (remove) return { key, value, action: "removed", list: list.filter((g) => g !== value), raw };
  if (listed) return { key, value, action: "already listed", list, raw };
  return { key, value, action: "added", list: [...list, value], raw };
}

/** Writes the list a `planListChange` decided, the rest of the file kept as written. */
export function writeListChange(paths: CrewPaths, change: ListChange): void {
  writeProtectedJson(paths, policyPath(paths), { ...change.raw, [change.key]: change.list });
}

function mailName(value: unknown): string | null {
  return typeof value === "string" && MAIL_NAME.test(value) ? value : null;
}

/** A whole number inside its range; the fallback for anything else (a string, a fraction, out of range). */
function bounded(value: unknown, range: Range, fallback: number): number {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= range.min &&
    value <= range.max
    ? value
    : fallback;
}

/** The `mail` block, validated value by value: a name the mailbox folder cannot take is dropped, not folded. */
function loadMailPolicy(raw: unknown): MailPolicy {
  const m = (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<
    string,
    unknown
  >;
  return {
    workspace: mailName(m.workspace),
    name: mailName(m.name),
    accept: Array.isArray(m.accept) ? m.accept.filter(isMailType) : [...DEFAULT_MAIL_POLICY.accept],
    open: m.open === "branch" ? "branch" : "read-only",
    maxConcurrent: bounded(
      m.maxConcurrent,
      RANGES.maxConcurrent,
      DEFAULT_MAIL_POLICY.maxConcurrent,
    ),
    maxHops: bounded(m.maxHops, RANGES.maxHops, DEFAULT_MAIL_POLICY.maxHops),
    maxTurns: bounded(m.maxTurns, RANGES.maxTurns, DEFAULT_MAIL_POLICY.maxTurns),
    maxMinutes: bounded(m.maxMinutes, RANGES.maxMinutes, DEFAULT_MAIL_POLICY.maxMinutes),
    worktrees:
      typeof m.worktrees === "string" && WORKTREES.test(m.worktrees)
        ? m.worktrees
        : DEFAULT_MAIL_POLICY.worktrees,
    maxParties: bounded(m.maxParties, RANGES.maxParties, DEFAULT_MAIL_POLICY.maxParties),
  };
}

/**
 * Whether a recorded decision counts: a person's always; the validator's when a person was present
 * (no mode: the person was there to object) or, with no person watching, as the policy says; the
 * agent's as the policy says.
 */
export function decisionCounts(
  policy: Policy,
  decision: { by?: DecidedBy; mode?: PermissionMode; persistent?: true },
): boolean {
  // An agent's decision under the Persistent mode counts whatever the policy says (item
  // 2026-12-18-001, D-3): jev cleared it in the owner session, with a person present.
  if (decision.by === "agent" && decision.persistent) return true;
  if (decision.by === "validator")
    return decision.mode === undefined || policy.unattendedDecisions === "validator";
  return decision.by !== "agent" || policy.unattendedDecisions === "count";
}

const RISK_AREAS: RiskArea[] = [
  "auth",
  "payments",
  "personal-data",
  "data-migration",
  "infra",
  "public-api",
  "secrets",
];

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** The design lint's block (SP9 Task 6): `ui.lint.disabled` keeps its strings; anything else, or no block, is the empty list. */
function loadUiPolicy(raw: unknown): UiPolicy {
  const ui = (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<
    string,
    unknown
  >;
  const lint = (
    typeof ui.lint === "object" && ui.lint !== null && !Array.isArray(ui.lint) ? ui.lint : {}
  ) as Record<string, unknown>;
  return { lint: { disabled: strings(lint.disabled) } };
}

/** The design block: the search of the open archives and the image tool are the user's to turn on. */
function loadDesignPolicy(raw: unknown): { pictures: boolean; imageTool: string | null } {
  const d = (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<
    string,
    unknown
  >;
  return {
    pictures: d.pictures === true,
    imageTool: typeof d.imageTool === "string" && d.imageTool.trim() ? d.imageTool : null,
  };
}

/** The teams of the registry, named once (`TEAMS`). */
const TEAM_NAMES = Object.keys(TEAMS) as readonly TeamName[];

/** The team block as written, each value checked: an unknown team dropped, a cap outside its range at its default (SP7 §6.1). */
function loadTeamPolicy(raw: unknown): TeamPolicy {
  const t = (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<
    string,
    unknown
  >;
  return {
    // A lowercase word as written (SP6 Task 2): `core`, or a pack's template checked where it is read.
    template:
      typeof t.template === "string" && LOWERCASE_WORD.test(t.template) ? t.template : "core",
    always: strings(t.always).filter((n): n is TeamName => TEAM_NAMES.includes(n as TeamName)),
    specialists: strings(t.specialists),
    maxExperts: bounded(t.maxExperts, RANGES.maxExperts, DEFAULT_TEAM_POLICY.maxExperts),
    maxValidationRounds: bounded(
      t.maxValidationRounds,
      RANGES.maxValidationRounds,
      DEFAULT_TEAM_POLICY.maxValidationRounds,
    ),
    maxJudgementRounds: bounded(
      t.maxJudgementRounds,
      RANGES.maxJudgementRounds,
      DEFAULT_TEAM_POLICY.maxJudgementRounds,
    ),
    maxGateRounds: bounded(
      t.maxGateRounds,
      RANGES.maxGateRounds,
      DEFAULT_TEAM_POLICY.maxGateRounds,
    ),
    continuations: t.continuations === "granted" ? "granted" : "ask",
    leads: t.leads === "standard" ? "standard" : "risk",
  };
}

/**
 * A policy can only tighten, with three exceptions: `riskPathExclusions` takes paths out of the risk
 * patterns (ADR 0003), `team.continuations: granted` lets every round past a cap run as the user's
 * standing grant, each on record (SP7b decision 15, 2026-10-27-007), and `standingE2eSkip` skips the
 * e2e gate while the project cannot run it, the person's decision, counted by the verdict only
 * while the project is eligible (finding 223, ADR 0022). Anything it does not say falls back to the
 * default.
 */
export function loadPolicy(paths: CrewPaths): { policy: Policy; tampered: boolean } {
  const loaded = loadPolicyFile(paths);
  // A running journey's worktree (ADR 0020): decided from its record, which a session cannot write.
  if (!journeyForRoot(paths.userDir, paths.root)) return loaded;
  return {
    tampered: loaded.tampered,
    policy: {
      ...loaded.policy,
      unattendedDecisions: "validator",
      team: { ...loaded.policy.team, continuations: "granted" },
    },
  };
}

function loadPolicyFile(paths: CrewPaths): { policy: Policy; tampered: boolean } {
  const read = readProtectedJson<Record<string, unknown>>(paths, policyPath(paths));
  const raw = read.data ?? {};
  const riskPaths: Policy["riskPaths"] = {};
  const rawRisk = (raw.riskPaths ?? {}) as Record<string, unknown>;
  for (const area of RISK_AREAS) {
    const patterns = strings(rawRisk[area]);
    if (patterns.length) riskPaths[area] = patterns;
  }
  const minimumRoute = ROUTE_ORDER.includes(raw.minimumRoute as Route)
    ? (raw.minimumRoute as Route)
    : DEFAULT_POLICY.minimumRoute;
  // A copy of the default list: a caller that changes its policy's list leaves the default whole.
  const allowSkips = Array.isArray(raw.allowSkips)
    ? strings(raw.allowSkips)
    : [...DEFAULT_POLICY.allowSkips];
  return {
    policy: {
      requiredGates: strings(raw.requiredGates).filter((g): g is GateName =>
        GATE_NAMES.includes(g as GateName),
      ),
      judgementGates: strings(raw.judgementGates).filter(isJudgementGateName),
      riskPaths,
      riskPathExclusions: strings(raw.riskPathExclusions),
      minimumRoute,
      allowSkips,
      standingE2eSkip: standingE2eSkipOf(raw.standingE2eSkip),
      artifacts: raw.artifacts === "local" ? "local" : "commit",
      unattendedDecisions:
        raw.unattendedDecisions === "count" || raw.unattendedDecisions === "validator"
          ? raw.unattendedDecisions
          : "wait",
      unattendedPolicyChanges: raw.unattendedPolicyChanges === "validator" ? "validator" : "never",
      attendedDecisions: raw.attendedDecisions === "prompt" ? "prompt" : "relay",
      actingCommands: raw.actingCommands === "ask" ? "ask" : "off",
      mail: loadMailPolicy(raw.mail),
      team: loadTeamPolicy(raw.team),
      verify: loadVerifyPolicy(raw.verify),
      ui: loadUiPolicy(raw.ui),
      design: loadDesignPolicy(raw.design),
    },
    tampered: read.tampered,
  };
}

/**
 * `*` any step; `tdd` any test-first step; otherwise the step itself (`gate:lint`) or its bare
 * name (`lint`). A gate skip scoped to one target (item 2026-12-16-003) is decided from the
 * scope as given, its gate and its target's path, never from the step's text: it is allowed by
 * `*`, by its gate, or by the scoped entry for that gate at exactly that path (`test@scripts`),
 * and a scoped entry allows nothing wider.
 */
export function skipAllowed(
  policy: Policy,
  step: string,
  scope?: { gate: string; target: string },
): boolean {
  const bare = step.replace(/^(gate|tdd):/, "");
  const forms = scope
    ? [
        scope.gate,
        `gate:${scope.gate}`,
        `${scope.gate}@${scope.target}`,
        `gate:${scope.gate}@${scope.target}`,
      ]
    : [step, bare];
  return policy.allowSkips.some(
    (s) => s === "*" || forms.includes(s) || (s === "tdd" && step.startsWith("tdd:")),
  );
}

/** The lower bound of the policy's threshold, read as the threshold is (two decimals): 0.2 at 0.8. */
export function lowerBound(policy: Policy): number {
  return Number((1 - policy.verify.threshold).toFixed(2));
}

/** A default Jev marked at or under the lower bound: not the conservative answer (D-3 of 2026-10-28-004). */
export function disputedDefault(marks: DecisionMarks | undefined, policy: Policy): boolean {
  const c = marks?.conservative;
  return typeof c === "number" && c <= lowerBound(policy);
}

/**
 * The one sentence of a disputed default, `what` naming it (`the default`, `the default of D-1`):
 * the command, the report and the validator's refusal print it (the judge's round 2 of 2026-10-28-004).
 */
export function disputedDefaultText(conservative: number, what: string): string {
  return `disputed by jev: ${what} is not the conservative answer (conservative ${two(conservative)})`;
}

/** A standing e2e skip as the loader keeps it: a non-empty reason, a date, the person's; else none. */
export function standingE2eSkipOf(raw: unknown): StandingE2eSkip | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.reason !== "string" || v.reason.trim() === "") return null;
  if (typeof v.at !== "string" || Number.isNaN(Date.parse(v.at))) return null;
  if (v.by !== "user") return null;
  return { reason: v.reason, at: v.at, by: "user" };
}

/** Why a project cannot hold a standing e2e skip, in the order checked (finding 223). */
export type IneligibleReason =
  | "allowSkips does not list e2e"
  | "the policy requires e2e"
  | "the profile has an e2e command";

/** The policy's part of eligibility: allowSkips lists e2e and requiredGates does not. */
function policyIneligible(policy: Policy): IneligibleReason | null {
  if (!skipAllowed(policy, "gate:e2e")) return "allowSkips does not list e2e";
  if (policy.requiredGates.includes("e2e")) return "the policy requires e2e";
  return null;
}

/** Whether a standing e2e skip can apply here: null when it can, else the first reason it cannot. */
export function standingEligible(policy: Policy, profile: Profile): IneligibleReason | null {
  return policyIneligible(policy) ?? (e2eTarget(profile) ? "the profile has an e2e command" : null);
}

/** The standing e2e skip's state for a policy and a profile: held and eligible, eligible and not held, or why not. */
export type StandingState =
  | { holds: StandingE2eSkip }
  | { eligible: true }
  | { eligible: false; why: IneligibleReason };

/** The standing e2e skip's state, decided from the policy and the profile: eligibility first, then whether one is held. */
export function standingState(policy: Policy, profile: Profile): StandingState {
  const why = standingEligible(policy, profile);
  if (why) return { eligible: false, why };
  return policy.standingE2eSkip ? { holds: policy.standingE2eSkip } : { eligible: true };
}

/** Why the standing e2e skip does not hold, in words; empty when it holds. */
export function standingWhy(state: StandingState): string {
  if ("holds" in state) return "";
  return state.eligible ? "no standing e2e skip is held" : state.why;
}

/** One change of the standing e2e skip, decided before anything is recorded or written. */
export type StandingChange = {
  action: "added" | "replaced" | "removed" | "already set";
  raw: Record<string, unknown>;
  /** The entry the file will hold: the new one, the one already set, or null when removed. */
  entry: StandingE2eSkip | null;
};

export type StandingRefusal = {
  refused: "tampered" | "none held" | "ineligible" | "no reason";
  text: string;
};

/**
 * Reads the policy file and decides what `crew policy set standingE2eSkip` would do (finding 223):
 * removing loosens nothing, so it works whatever allowSkips and requiredGates hold; adding needs
 * the policy's part of eligibility and the person's reason. The caller records, then writes.
 */
export function planStandingE2eSkip(
  paths: CrewPaths,
  policy: Policy,
  reason: string | null,
  remove: boolean,
): StandingChange | StandingRefusal {
  const file = readPolicyFile(paths);
  if ("refused" in file) return { refused: "tampered", text: file.refused };
  const held = standingE2eSkipOf(file.raw.standingE2eSkip);
  if (remove) {
    if (!held) return { refused: "none held", text: "no standing e2e skip is held" };
    return { action: "removed", raw: file.raw, entry: null };
  }
  const why = policyIneligible(policy);
  if (why) return { refused: "ineligible", text: `cannot take a standing e2e skip: ${why}` };
  const given = reason?.trim() ?? "";
  if (given === "")
    return {
      refused: "no reason",
      text: `a standing e2e skip needs the person's reason (--reason "<their words>")`,
    };
  if (held && held.reason === given) return { action: "already set", raw: file.raw, entry: held };
  const entry: StandingE2eSkip = { reason: given, at: nowIso(), by: "user" };
  return { action: held ? "replaced" : "added", raw: file.raw, entry };
}

/** Writes what `planStandingE2eSkip` decided, the rest of the file kept as written. */
export function writeStandingE2eSkip(paths: CrewPaths, change: StandingChange): void {
  if (change.action === "already set") return;
  const { standingE2eSkip: _old, ...rest } = change.raw;
  const data = change.action === "removed" ? rest : { ...rest, standingE2eSkip: change.entry };
  writeProtectedJson(paths, policyPath(paths), data);
}

/** The register's and the output's text for a standing e2e skip change. */
export function standingText(change: StandingChange): string {
  const reason = change.entry?.reason ?? "";
  const scope = "the e2e gate is skipped on every item while the project cannot run it";
  if (change.action === "added") return `standingE2eSkip added (${reason}): ${scope}`;
  if (change.action === "replaced") return `standingE2eSkip replaced (${reason}): ${scope}`;
  if (change.action === "removed")
    return "standingE2eSkip removed: the e2e gate runs again on every item";
  return `standingE2eSkip already set (${reason})`;
}

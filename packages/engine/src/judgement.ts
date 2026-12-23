import { copyFileSync, existsSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { HUNK_HEADER, reviewPatch } from "./fingerprint.ts";
import { isRegularFile, nowIso, readJson, readTextQuietly, sha256, writeText } from "./fs.ts";
import { CLARIFICATIONS_HEADING, type CrewPaths, workDir } from "./paths.ts";
import { isDependencyInput, isPhraseInput, type ReviewSignals } from "./review-signals.ts";
import { plannedSeats, TEAMS, type TeamDef, taskSeats } from "./team.ts";
import type {
  Evidence,
  JudgementFinding,
  JudgementGateName,
  JudgementRecord,
  JudgementVerdict,
  PlannedJudgement,
  Policy,
  RiskArea,
  RoleRecord,
  Route,
  Seat,
  TeamName,
  WorkItem,
} from "./types.ts";
import { isJudgementGateName, JUDGEMENT_GATES } from "./types.ts";
import { isSkipped } from "./work.ts";

/**
 * The judgement gates an item needs (SP2 §10), as a view of the seats the registry plans (SP7 §6.2):
 * the `gate` seats, in the order they are planned. A fast item with no interface file plans none, so
 * the fast route costs nothing more.
 */
export function plannedJudgementGates(
  route: Route,
  riskAreas: readonly RiskArea[],
  changed: readonly string[],
  policy: Policy,
  // The registry the seats are planned from: a pack's template seats its teams' reviewers here too.
  registry: Record<TeamName, TeamDef> = TEAMS,
): PlannedJudgement[] {
  return plannedSeats(route, riskAreas, changed, policy, { registry })
    .filter(
      (s): s is Seat & { gate: JudgementGateName } => s.kind === "gate" && s.gate !== undefined,
    )
    .map((s) => ({ gate: s.gate, reason: s.reason }));
}

/** Where the review of an item lives, or of one of its todos under `review/T-n` (SP7b decision 14): the engine's inputs, the roles' answers the hook files beside them and the round copies, all the engine's except `ui/` and `e2e/` (decision 16). */
export function reviewDir(paths: CrewPaths, id: string, task?: string): string {
  const dir = join(workDir(paths, id), "review");
  return task ? join(dir, task) : dir;
}

/**
 * The judgement gates a todo's files ask for (SP7b decision 14): the gate seats the registry plans
 * for the scope alone, as `{ gate, reason }`.
 */
export function plannedTaskJudgement(scope: readonly string[], policy: Policy): PlannedJudgement[] {
  return taskSeats(scope, policy).flatMap((s) =>
    s.kind === "gate" && s.gate ? [{ gate: s.gate, reason: s.reason }] : [],
  );
}

/** The word a record line gives a verdict: proven, not proven, not run (the item's and the todo's lines alike). */
export function verdictWord(verdict: JudgementVerdict): string {
  return verdict === "not-proven" ? "not proven" : verdict === "not-run" ? "not run" : "proven";
}

/** `n finding` or `n findings`, as every line that counts a ruling's findings says it. */
export function findingsText(n: number): string {
  return `${n} finding${n === 1 ? "" : "s"}`;
}

/** The hash of a scope as a set: sorted, deduplicated, one path per line. A todo's ruling carries it. */
export function scopeHash(scope: readonly string[]): string {
  return sha256([...new Set(scope)].sort().join("\n"));
}

/**
 * The round's files, kept by the engine at the record (SP7b decision 16, finding 70): each gate's
 * findings file as `<gate>.round<n>.md` when it exists, and the ruling file as `ruling.round<n>.json`,
 * in the review folder the record belongs to; an earlier copy of the same round is overwritten.
 */
export function keepRound(
  paths: CrewPaths,
  id: string,
  round: number,
  gates: readonly JudgementGateName[],
  rulingFile: string,
  task?: string,
): void {
  const dir = reviewDir(paths, id, task);
  for (const gate of gates) {
    const findings = join(dir, `${gate}.findings.md`);
    if (existsSync(findings)) copyFileSync(findings, join(dir, `${gate}.round${round}.md`));
  }
  if (existsSync(rulingFile)) copyFileSync(rulingFile, join(dir, `ruling.round${round}.json`));
}

/**
 * One capture under `review/ui/` (SP2 §10, SP9 Task 3): a page in a state, the fixture's images per
 * width and scheme (`<page>-<state>@<w>[-dark].png`) or the session's one (`<page>-<state>.png`),
 * the console file saved beside them or null (rule 5), the metadata file when the fixture wrote one,
 * and who took it.
 */
export interface Capture {
  page: string;
  state: string;
  /** The first light image: the narrowest width, or the session's bare file. */
  file: string;
  files: string[];
  widths: number[];
  dark: boolean;
  console: string | null;
  meta: string | null;
  by: "fixture" | "session" | "engine";
}

/** What the review inputs describe: the fingerprint of the code the diff was cut from, when, and the captures. */
export interface ReviewInputs {
  fingerprint: string;
  at: string;
  captures: Capture[];
  /** The code-quality reviewer's inputs (2026-10-29-001, P-6): the dependencies the change adds, the fallback phrases of its added lines. */
  dependencies?: ReviewSignals["dependencies"];
  phrases?: ReviewSignals["phrases"];
  /** What each gate's last review of earlier code found (ADR 0041). */
  earlier?: ReviewOutcomes;
  /** A review of this item found a defect once, so the reviews go in turns. */
  defectFound?: boolean;
}

/** What a gate's last review found; `unread` when its answer cannot be read, absent when it has none. */
export type ReviewOutcome = "defect" | "clean" | "unread";
export type ReviewOutcomes = Partial<Record<JudgementGateName, ReviewOutcome>>;

/** What one line of a findings section says; null for prose, which says nothing. */
function lineOutcome(line: string): ReviewOutcome | null {
  const severity = /·\W*(defect|advisory)\b/i.exec(line)?.[1]?.toLowerCase();
  if (severity) return severity === "defect" ? "defect" : "clean";
  if (/^\s*(?:[-*]\s+)?\(?none(?: found)?\)?\s*\.?\s*$/i.test(line)) return "clean";
  return /^(?:[-*]|\d+[.)])\s/.test(line) ? "unread" : null;
}

/** The worst of several: a defect anywhere, then anything unread, then clean; null of none. */
function worst(outcomes: readonly (ReviewOutcome | null)[]): ReviewOutcome | null {
  return (["defect", "unread", "clean"] as const).find((o) => outcomes.includes(o)) ?? null;
}

/**
 * What a findings file says. A resumed reviewer's answer is joined under "Clarifications", indented
 * (`joinEarlierFile`): the last one that can be read stands, but a defect named anywhere stays one,
 * since the same code read again proves no fix. A list item in a form not known is unread, never clean.
 */
function outcomeOf(text: string): ReviewOutcome {
  const [first = "", ...later] = text.split(`\n${CLARIFICATIONS_HEADING}`);
  const answers = [first, later.join("\n").replace(/^(?:- | {2})/gm, "")];
  let outcome: ReviewOutcome = "unread";
  for (const section of answers.flatMap((answer) => answer.split(/^## /m))) {
    const [title, ...lines] = section.split(/\r?\n/);
    const said = lines.map(lineOutcome);
    if (title?.trim() === "Findings") outcome = worst(said) ?? "unread";
    else if (title?.trim() === "Not answerable" && lines.some((l) => /^[-*]\s+all\b/i.test(l)))
      outcome = "unread";
    else if (title?.trim() === "" && said.includes("defect")) outcome = "defect";
    if (outcome === "defect") return outcome;
  }
  return outcome;
}

/**
 * What the reviews filed in a folder found, gate by gate; a gate with several readings has a
 * defect when one of them has.
 */
export function filedOutcomes(dir: string): ReviewOutcomes {
  const outcomes: ReviewOutcomes = {};
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return outcomes;
  }
  for (const name of names.filter((n) => n.endsWith(".findings.md"))) {
    const gate = name.split(".")[0];
    const found = outcomeOf(readTextQuietly(join(dir, name)) ?? "");
    if (isJudgementGateName(gate)) outcomes[gate] = worst([found, outcomes[gate] ?? null]) ?? found;
  }
  return outcomes;
}

const CAPTURE = /^(?<base>[a-z0-9-]+)(?:@(?<width>\d+))?(?<dark>-dark)?\.(?:png|jpe?g)$/i;

/** The page and the state of a joined name: the metadata's fields when the fixture wrote them, else the last dash splits (a dashless name is a page's default). */
function pageAndState(
  base: string,
  meta: Record<string, unknown> | null,
): { page: string; state: string } {
  if (meta && typeof meta.page === "string" && typeof meta.state === "string") {
    return { page: meta.page, state: meta.state };
  }
  const at = base.lastIndexOf("-");
  return at > 0
    ? { page: base.slice(0, at), state: base.slice(at + 1) }
    : { page: base, state: "default" };
}

/**
 * The captures under `review/ui/` (or `review/T-n/ui/` for a todo), grouped by page and state, sorted
 * by page then state, each with its `console-<page>-<state>.json` when one was saved.
 */
export function listCaptures(paths: CrewPaths, id: string, task?: string): Capture[] {
  const dir = join(reviewDir(paths, id, task), "ui");
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const prefix = task ? `review/${task}/ui/` : "review/ui/";
  const groups = new Map<
    string,
    {
      page: string;
      state: string;
      images: { name: string; width: number | null; dark: boolean }[];
      meta: string | null;
      by: "fixture" | "session" | "engine";
    }
  >();
  for (const name of names) {
    const match = CAPTURE.exec(name);
    const base = match?.groups?.base;
    if (!match || !base) continue;
    let group = groups.get(base);
    if (!group) {
      const metaName = `${base}.json`;
      // A regular file only (the folder is the session's): a link or a FIFO there is no metadata.
      const meta =
        names.includes(metaName) && isRegularFile(join(dir, metaName))
          ? readJson<Record<string, unknown>>(join(dir, metaName))
          : null;
      const { page, state } = pageAndState(base, meta);
      group = {
        page,
        state,
        images: [],
        meta: meta ? metaName : null,
        by: meta?.by === "fixture" ? "fixture" : meta?.by === "engine" ? "engine" : "session",
      };
      groups.set(base, group);
    }
    const width = match.groups?.width ? Number(match.groups.width) : null;
    group.images.push({ name, width, dark: match.groups?.dark !== undefined });
  }
  return [...groups.entries()]
    .map(([base, group]) => {
      const ordered = [...group.images].sort(
        (a, b) =>
          Number(a.dark) - Number(b.dark) ||
          (a.width ?? 0) - (b.width ?? 0) ||
          a.name.localeCompare(b.name),
      );
      const light = ordered.find((i) => !i.dark) ?? ordered[0];
      const consoleFile = `console-${base}.json`;
      return {
        page: group.page,
        state: group.state,
        file: `${prefix}${light?.name ?? ""}`,
        files: ordered.map((i) => `${prefix}${i.name}`),
        widths: [
          ...new Set(ordered.map((i) => i.width).filter((w): w is number => w !== null)),
        ].sort((a, b) => a - b),
        dark: ordered.some((i) => i.dark),
        console: names.includes(consoleFile) ? `${prefix}${consoleFile}` : null,
        meta: group.meta ? `${prefix}${group.meta}` : null,
        by: group.by,
      };
    })
    .sort((a, b) => a.page.localeCompare(b.page) || a.state.localeCompare(b.state));
}

/** A capture as `inputs.json` holds it: the two fields every engine wrote (`file`, `console`), the rest from 0.16.0 on. */
type StoredCapture = Partial<Capture> & { file: string; console: string | null };

function isStoredCapture(raw: unknown): raw is StoredCapture {
  if (!raw || typeof raw !== "object") return false;
  const { file, console: consoleFile } = raw as Record<string, unknown>;
  return typeof file === "string" && (typeof consoleFile === "string" || consoleFile === null);
}

/** The full shape from a stored capture: an older engine's (`file`, `console`) gets the page and the state from its name and the rest defaulted. */
function completeCapture(raw: StoredCapture): Capture {
  const name = raw.file.slice(raw.file.lastIndexOf("/") + 1);
  const match = CAPTURE.exec(name);
  const fallback = pageAndState(match?.groups?.base ?? name.replace(/\.[^.]+$/, ""), null);
  return {
    page: typeof raw.page === "string" ? raw.page : fallback.page,
    state: typeof raw.state === "string" ? raw.state : fallback.state,
    file: raw.file,
    files: Array.isArray(raw.files) ? raw.files : [raw.file],
    widths: Array.isArray(raw.widths) ? raw.widths : [],
    dark: raw.dark === true,
    console: raw.console,
    meta: typeof raw.meta === "string" ? raw.meta : null,
    by: raw.by === "fixture" ? "fixture" : raw.by === "engine" ? "engine" : "session",
  };
}

export function readReviewInputs(paths: CrewPaths, id: string, task?: string): ReviewInputs | null {
  const raw = readJson<Partial<ReviewInputs>>(join(reviewDir(paths, id, task), "inputs.json"));
  if (!raw || typeof raw.fingerprint !== "string" || typeof raw.at !== "string") return null;
  const captures = Array.isArray(raw.captures)
    ? raw.captures.filter(isStoredCapture).map(completeCapture)
    : [];
  return {
    fingerprint: raw.fingerprint,
    at: raw.at,
    captures,
    // The reviewer's inputs, each element checked as the captures are (the architecture advisory at round 2).
    ...(Array.isArray(raw.dependencies)
      ? { dependencies: (raw.dependencies as unknown[]).filter(isDependencyInput) }
      : {}),
    ...(Array.isArray(raw.phrases)
      ? { phrases: (raw.phrases as unknown[]).filter(isPhraseInput) }
      : {}),
    ...(isRecord(raw.earlier) ? { earlier: raw.earlier as ReviewOutcomes } : {}),
    ...(raw.defectFound === true ? { defectFound: true } : {}),
  };
}

/**
 * What a reviewer receives, and nothing else (SP2 §10, finding 20): the diff of the item's change
 * since its base commit, untracked files as additions, and the list of changed watched paths, with
 * `inputs.json` naming the fingerprint they describe. Plain files, rewritten at every gate run; the
 * session writes its findings and its ruling beside them. When the inputs are rewritten for other
 * code, the findings and the ruling written for the old code go with them: a ruling the judge gave
 * on code that no longer exists must not be recorded against the new (review of SP2b, finding 1);
 * their names are returned as `setAside`, for the gate run to say.
 * The captures under `review/ui/` are listed with their console files, so the UI/UX reviewer and
 * the gate run can say which page has no console measurement (SP7 §8.3).
 */
export function writeReviewInputs(
  paths: CrewPaths,
  work: WorkItem,
  changed: readonly string[],
  fingerprint: string,
  /** A todo's review folder, and the code-quality reviewer's inputs when the gate run gives them (2026-10-29-001, P-6); `judged`, the rulings on record. */
  options: { task?: string; signals?: ReviewSignals; judged?: readonly JudgementRecord[] } = {},
): { dir: string; note: string | null; setAside: string[] } {
  const { task, signals } = options;
  const dir = reviewDir(paths, work.id, task);
  const previous = readReviewInputs(paths, work.id, task);
  // What this call removes, by name: the caller says it (finding 261).
  const setAside: string[] = [];
  // Read before the files of the earlier code go: who found nothing waits for the final code.
  const filed = filedOutcomes(dir);
  let defectFound = previous?.defectFound || Object.values(filed).includes("defect");
  // The judge's recorded ruling on that code wins, since a defect the judge lowered is none.
  for (const { gate, verdict, fingerprint: code } of options.judged ?? [])
    if (code === previous?.fingerprint && verdict !== "not-run")
      filed[gate] = verdict === "proven" ? "clean" : "defect";
  defectFound ||= Object.values(filed).includes("defect");
  const earlier =
    previous && previous.fingerprint !== fingerprint
      ? { ...previous.earlier, ...filed }
      : previous?.earlier;
  if (previous && previous.fingerprint !== fingerprint) {
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      names = [];
    }
    for (const name of names) {
      if (name === "ruling.json" || name.endsWith(".findings.md")) {
        unlinkSync(join(dir, name));
        setAside.push(name);
      }
    }
  }
  const cut = reviewPatch(paths.root, work.baseCommit, changed);
  writeText(join(dir, "diff.patch"), cut.patch);
  writeText(join(dir, "files.txt"), changed.length ? `${changed.join("\n")}\n` : "");
  writeText(
    join(dir, "inputs.json"),
    `${JSON.stringify(
      {
        ...(signals ? { dependencies: signals.dependencies, phrases: signals.phrases } : {}),
        fingerprint,
        at: nowIso(),
        captures: listCaptures(paths, work.id, task),
        ...(earlier && Object.keys(earlier).length ? { earlier } : {}),
        ...(defectFound ? { defectFound } : {}),
      },
      null,
      2,
    )}\n`,
  );
  return { dir, note: cut.note, setAside: setAside.sort() };
}

/** A name of the engine's own shape in a review folder: the ruling, or a gate's findings. */
const OWN_REVIEW_NAME = /^[a-z0-9][a-z0-9.-]*\.findings\.md$/;

/**
 * The gate run's line for what `writeReviewInputs` removed (finding 261). The review folder is not
 * the engine's alone, so only a name of the engine's own shape is printed and the others are
 * counted: the line is one line and holds no text a file's name chose.
 */
export function setAsideLine(names: readonly string[]): string {
  const own = names.filter((name) => name === "ruling.json" || OWN_REVIEW_NAME.test(name));
  const others = names.length - own.length;
  const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const list = own.length
    ? `${own.join(", ")}${others ? ` and ${counted(others, "other")}` : ""}`
    : counted(others, "file");
  return `review: written for other code and removed: ${list}; resume each reviewer for its findings on this code, then the judge`;
}

export type JudgementState = "planned" | "proven" | "not-proven" | "not-run" | "stale" | "skipped";
export interface JudgementRow {
  gate: JudgementGateName;
  status: JudgementState;
  /** Why the gate is planned for this item. */
  planned: string;
  findings: number;
  /** For not-run, the reviewer's reason; for skipped, the skip's; for stale, "ruling on earlier code". */
  reason?: string;
}

/** One row per planned judgement gate, as the status and the panel show them; derived, never stored. */
export function judgementRows(
  work: WorkItem,
  evidence: Evidence,
  planned: readonly PlannedJudgement[],
  currentFingerprint: string,
  policy: Policy,
): JudgementRow[] {
  return planned.map((p) => {
    const record = (evidence.judgement ?? []).find((j) => j.gate === p.gate);
    const findings = record?.findings.length ?? 0;
    if (isSkipped(work, `gate:${p.gate}`, policy)) {
      const skip = work.skips.find((s) => s.step === `gate:${p.gate}`);
      return {
        gate: p.gate,
        status: "skipped",
        planned: p.reason,
        findings,
        ...(skip?.reason ? { reason: skip.reason } : {}),
      };
    }
    if (!record) return { gate: p.gate, status: "planned", planned: p.reason, findings: 0 };
    // The reason the panel prints beside "stale" (review of SP2b, finding 13).
    if (record.fingerprint !== currentFingerprint)
      return {
        gate: p.gate,
        status: "stale",
        planned: p.reason,
        findings,
        reason: "ruling on earlier code",
      };
    return {
      gate: p.gate,
      status: record.verdict,
      planned: p.reason,
      findings,
      ...(record.reason ? { reason: record.reason } : {}),
    };
  });
}

type Raw = Record<string, unknown>;
function isRecord(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A ruling as a review file states it: the judge's verdict on a planned gate, with the reviewer's findings. */
export interface Ruling {
  gate: JudgementGateName;
  verdict: "proven" | "not-proven";
  reviewer?: string;
  judge?: string;
  findings: Omit<JudgementFinding, "outside">[];
  tokens?: number;
}

/**
 * The lines of the diff around a finding's line (SP3 decision 10): the hunk of `file` whose new side
 * holds `line`, its lines from five before to five after within the hunk, numbered; null for a
 * file the patch does not touch or a line in no hunk.
 */
export function hunkLines(
  patch: string,
  file: string,
  line: number,
): { from: number; to: number; text: string } | null {
  const lines = patch.split("\n");
  let current: string | null = null;
  let newLine = 0;
  let inHunk = false;
  let hunkRows: { n: number; text: string }[] = [];
  let found: { n: number; text: string }[] | null = null;
  const settle = () => {
    if (current === file && hunkRows.some((r) => r.n === line)) found = hunkRows;
  };
  for (const raw of lines) {
    const header = /^diff --git a\/(.+?) b\/(.+)$/.exec(raw);
    if (header) {
      settle();
      if (found) break;
      current = header[2] ?? null;
      inHunk = false;
      hunkRows = [];
      continue;
    }
    const hunk = HUNK_HEADER.exec(raw);
    if (hunk) {
      settle();
      if (found) break;
      newLine = Number(hunk[1]);
      inHunk = true;
      hunkRows = [];
      continue;
    }
    if (!inHunk || current !== file) continue;
    if (raw.startsWith("+") || raw.startsWith(" ")) {
      hunkRows.push({ n: newLine, text: raw.slice(1) });
      newLine += 1;
    } else if (raw.startsWith("\\")) {
      // "\ No newline at end of file": no line of either side
    }
  }
  settle();
  if (!found) return null;
  const rows = (found as { n: number; text: string }[]).filter(
    (r) => r.n >= line - 5 && r.n <= line + 5,
  );
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (!first || !last) return null;
  return { from: first.n, to: last.n, text: rows.map((r) => `${r.n}: ${r.text}`).join("\n") };
}

/** " (planned: a, b)" or " (none is planned)", for a refusal that names a gate the item does not need. */
export function plannedNote(planned: readonly JudgementGateName[]): string {
  return planned.length ? ` (planned: ${planned.join(", ")})` : " (none is planned)";
}

/**
 * The rulings of a review file, checked before anything is recorded: every gate known and planned
 * for this item, every verdict one the judge may give, every finding tied to a file with a text,
 * and no "not proven" without a defect to show for it (SP2 §10: the judge rules on findings, so a
 * reviewer's volume never becomes a verdict and a bare "no" never does either).
 */
export function parseRulings(
  raw: unknown,
  planned: readonly JudgementGateName[],
  subject = "this item",
): { rulings: Ruling[] } | { refused: string } {
  if (!isRecord(raw) || !Array.isArray(raw.rulings))
    return { refused: 'the ruling file is a JSON object with a "rulings" list' };
  if (raw.rulings.length === 0) return { refused: "the ruling file has no rulings" };
  const rulings: Ruling[] = [];
  for (const [index, entry] of raw.rulings.entries()) {
    const where = `ruling ${index + 1}`;
    if (!isRecord(entry)) return { refused: `${where}: not an object` };
    const gate = entry.gate;
    if (!isJudgementGateName(gate))
      return {
        refused: `${where}: unknown judgement gate: ${String(gate)} (${JUDGEMENT_GATES.join(", ")})`,
      };
    if (!planned.includes(gate))
      return { refused: `${where}: ${gate} is not planned for ${subject}${plannedNote(planned)}` };
    const verdict = entry.verdict;
    if (verdict !== "proven" && verdict !== "not-proven")
      return {
        refused: `${where} (${gate}): verdict is proven or not-proven, not ${String(verdict)}; a gate that could not run is recorded with crew judgement <id> record ${gate} --not-run --reason "<why>"`,
      };
    const rawFindings = entry.findings ?? [];
    if (!Array.isArray(rawFindings)) return { refused: `${where} (${gate}): findings is a list` };
    const findings: Ruling["findings"] = [];
    for (const [n, f] of rawFindings.entries()) {
      const at = `finding ${n + 1} of ${gate}`;
      if (!isRecord(f)) return { refused: `${at}: not an object` };
      if (typeof f.file !== "string" || !f.file.trim()) return { refused: `${at}: needs a file` };
      if (typeof f.text !== "string" || !f.text.trim()) return { refused: `${at}: needs a text` };
      if (f.severity !== "defect" && f.severity !== "advisory")
        return { refused: `${at}: severity is defect or advisory` };
      // A line of 0 is how a judge says "no line" (finding 150): about the file, as an absent line.
      const line = f.line === 0 ? undefined : f.line;
      if (line !== undefined && !(typeof line === "number" && Number.isInteger(line) && line > 0))
        return { refused: `${at}: line is a positive integer` };
      findings.push({
        file: f.file.trim().replace(/^\.\//, ""),
        ...(typeof line === "number" ? { line } : {}),
        text: f.text.trim(),
        severity: f.severity,
      });
    }
    if (verdict === "not-proven" && !findings.some((f) => f.severity === "defect"))
      return {
        refused: `${where} (${gate}): not proven with no defect finding; the judge rules not proven on defects, or rules proven`,
      };
    const tokens = entry.tokens;
    if (
      tokens !== undefined &&
      !(typeof tokens === "number" && Number.isFinite(tokens) && tokens >= 0)
    )
      return { refused: `${where} (${gate}): tokens is a number` };
    if (rulings.some((r) => r.gate === gate))
      return { refused: `two rulings for ${gate} in one file` };
    rulings.push({
      gate,
      verdict,
      ...(typeof entry.reviewer === "string" ? { reviewer: entry.reviewer } : {}),
      ...(typeof entry.judge === "string" ? { judge: entry.judge } : {}),
      findings,
      ...(typeof tokens === "number" ? { tokens } : {}),
    });
  }
  return { rulings };
}

/**
 * The record the engine keeps: the ruling as given, stamped with when and on which code, each
 * finding on a file outside the change marked (ADR 0006: debt is reported, not failed on; the
 * verdict stays the judge's). The item's own documents (`.crew/work/<id>/spec.md`, `plan.md`) are
 * part of the change: a risk finding on them is the item's, never debt.
 */
export function stampRuling(
  ruling: Ruling,
  fingerprint: string,
  changed: readonly string[],
  workId: string,
): JudgementRecord {
  const own = `.crew/work/${workId}/`;
  return {
    gate: ruling.gate,
    verdict: ruling.verdict,
    ...(ruling.reviewer ? { reviewer: ruling.reviewer } : {}),
    ...(ruling.judge ? { judge: ruling.judge } : {}),
    findings: ruling.findings.map((f) =>
      changed.includes(f.file) || f.file.startsWith(own) ? { ...f } : { ...f, outside: true },
    ),
    ...(ruling.tokens !== undefined ? { tokens: ruling.tokens } : {}),
    at: nowIso(),
    fingerprint,
  };
}

/**
 * The engine's own count of what the roles spent, for a ruling the session left at 0 (SP2c §14):
 * the gate's reviewer (its latest record read from a transcript) plus the judge's share across the
 * rulings recorded together that the judge ruled (a not-run gate takes none, and a number the
 * session gave stands but still counts as one of the judge's rulings). Only the records of this
 * round count: those at or after `since`, the moment the gate run cut the diff the judge saw; an
 * earlier round's record never stands in for a role that did not go through the hook, and with no
 * cut known nothing does. Without a record the tokens stay at 0.
 */
export function fillTokens(records: JudgementRecord[], roles: RoleRecord[], since?: string): void {
  const thisRound = since ? roles.filter((r) => r.at >= since) : [];
  const latest = (agent: string) =>
    [...thisRound].reverse().find((r) => r.agent === agent && r.tokensFrom === "transcript");
  const judge = latest("judge");
  const ruled = records.filter((r) => r.verdict !== "not-run");
  for (const record of ruled) {
    if ((record.tokens ?? 0) !== 0) continue;
    const reviewer = latest(`review-${record.gate}`);
    if (reviewer || judge)
      record.tokens = (reviewer?.tokens ?? 0) + Math.round((judge?.tokens ?? 0) / ruled.length);
  }
}

/**
 * A ruling the judge's own rule forbids: proven with a defect on a line of the change (judge.md:
 * "not-proven when at least one finding you uphold is a defect on a line of the diff"). The engine
 * never changes a verdict; it refuses to record a contradictory one, as it refuses "not proven
 * with no defect" (review of SP2b, finding 12). Null when the ruling is consistent.
 */
export function contradiction(record: JudgementRecord): string | null {
  if (record.verdict !== "proven") return null;
  const defect = record.findings.find((f) => f.severity === "defect" && !f.outside);
  if (!defect) return null;
  const where = defect.line ? `${defect.file}:${defect.line}` : defect.file;
  return `${record.gate}: proven with a defect on ${where}; the judge rules not proven on a defect inside the change, or lowers it to advisory`;
}

/** A gate that could not run: not run, with the reason, never passed by default (SP2 §10). */
export function notRunRecord(
  gate: JudgementGateName,
  reason: string,
  fingerprint: string,
): JudgementRecord {
  return {
    gate,
    verdict: "not-run",
    reason: reason.trim(),
    findings: [],
    at: nowIso(),
    fingerprint,
  };
}

/** A later ruling on a gate supersedes the earlier one, as a later gate run does. */
export function recordJudgement(evidence: Evidence, record: JudgementRecord): void {
  evidence.judgement = [
    ...(evidence.judgement ?? []).filter((j) => j.gate !== record.gate),
    record,
  ];
}

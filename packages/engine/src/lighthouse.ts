// The e2e gate's Lighthouse step (item 2026-11-30-004, the user's decision of 2026-11-30): the
// chrome-devtools CLI's audit excludes performance (research item 2026-11-30-002), so the engine
// runs Lighthouse itself, only on a command a person confirmed, five mobile runs per page, and grades
// the median of each metric against the decision's limits: LCP 2500 ms, CLS 0.1, TBT 200 ms. The
// score is advisory. Nothing a page wrote reaches a shell unquoted, a line or the record unstripped,
// and only a report's finite numbers are read.

import { existsSync, lstatSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  AUDIT_DIR,
  type DevtoolsOptions,
  failure,
  quoteFor,
  sweepFiles,
  validUrl,
} from "./devtools.ts";
import { errorText, nowIso, readRegular, writeText } from "./fs.ts";
import { type CrewPaths, workDir } from "./paths.ts";
import { runCommand } from "./run.ts";
import { BUDGET_TYPES, type Budgets, type BudgetType } from "./types.ts";
import { safeText } from "./ui.ts";

export const PERFORMANCE_FILE = `${AUDIT_DIR}/performance.json`;

/** Each run's flags after the url and the output path, in one place a person can read against `lighthouse --help`. */
export const LIGHTHOUSE_FLAGS = [
  "--only-categories=performance",
  "--form-factor=mobile",
  "--chrome-flags=--headless=new",
  "--quiet",
  "--no-enable-error-reporting",
] as const;

export const NO_LIGHTHOUSE_REASON =
  'no lighthouse in the profile: npm i -g lighthouse@13.6.0, then crew detect, or crew profile set browser.lighthouse "<cmd>"';
export const LIGHTHOUSE_PROPOSED_REASON = "lighthouse proposed; crew profile confirm browser";

const RUNS = 5;
const DEFAULT_LIMITS = { commandMs: 90_000, totalMs: 600_000 };
const REPORT_MAX = 8 * 1024 * 1024;
const LIMITS = { lcpMs: 2500, cls: 0.1, tbtMs: 200 };
/** The step's report files, swept before a run so none is read as this run's. */
const REPORT_FILE = /^lighthouse-perf-\d+-\d+\.json$/;

export interface PerformanceValues {
  lcpMs: number;
  cls: number;
  tbtMs: number;
  /** The performance score as a percentage; null where the report had none. */
  score: number | null;
}

/** A run's transfer bytes per type, from the report's `resource-summary`; null where it gave none. */
export type Bytes = Record<BudgetType, number | null>;

export interface PerformancePage {
  url: string;
  runs: PerformanceValues[];
  median: PerformanceValues | null;
  reason: string | null;
  /** The bytes beside the values of item 2026-11-30-004: each run's, each type's median, and each type's first run without them. */
  transfer: {
    runs: Bytes[];
    median: Bytes | null;
    missing: Partial<Record<BudgetType, { run: number; cause: string }>>;
  };
}

export interface PerformanceStep {
  status: "captured" | "not captured";
  reason: string | null;
  offence: string | null;
  lines: string[];
  pages: PerformancePage[];
}

export type LighthouseOptions = Omit<DevtoolsOptions, "fixtureMeasuredCls" | "limits"> & {
  limits?: Partial<typeof DEFAULT_LIMITS>;
};

/**
 * The step once per e2e run: the availability said first (no command, proposed, no url, a failed
 * e2e command), then five runs per page under the per-run cap and the step's budget, read between
 * pages; the record written as `review/ui/audit/performance.json` whatever happened. It never throws
 * out of the run: a failure of its own is its reason.
 */
export async function runLighthouse(options: LighthouseOptions): Promise<PerformanceStep> {
  try {
    return await stepRun(options);
  } catch (error) {
    const reason = safeText(errorText(error));
    try {
      writeRecord(options.paths, options.work.id, {
        command: options.profile.browser?.lighthouse?.command ?? null,
        status: "not captured",
        reason,
        pages: [],
        offences: [],
        advisories: [],
        budgets: options.profile.budgets ?? null,
      });
    } catch {
      // the record's own failure is the reason already
    }
    return notCaptured(reason, options.profile.budgets);
  }
}

const hasBudgets = (budgets: Budgets | null | undefined): budgets is Budgets =>
  !!budgets && BUDGET_TYPES.some((type) => budgets[type] !== undefined);

/** The step's stop; budgets set are said not graded, never passed in silence (AC-18). */
function notCaptured(reason: string, budgets?: Budgets | null): PerformanceStep {
  return {
    status: "not captured",
    reason,
    offence: null,
    lines: [
      `performance: not captured (${reason})`,
      ...(hasBudgets(budgets) ? [`performance: budgets not graded (${reason})`] : []),
    ],
    pages: [],
  };
}

async function stepRun(options: LighthouseOptions): Promise<PerformanceStep> {
  const { paths, work, profile } = options;
  const dir = join(workDir(paths, work.id), AUDIT_DIR);
  const block = profile.browser?.lighthouse;
  const command = block?.command.trim() ?? "";
  const budgets = profile.budgets ?? null;
  const stop = (reason: string): PerformanceStep => {
    writeRecord(paths, work.id, {
      command: command || null,
      status: "not captured",
      reason,
      pages: [],
      offences: [],
      advisories: [],
      budgets,
    });
    return notCaptured(reason, budgets);
  };
  sweepFiles(dir, REPORT_FILE);
  if (!block) return stop(NO_LIGHTHOUSE_REASON);
  if (block.source !== "confirmed" || !command) return stop(LIGHTHOUSE_PROPOSED_REASON);
  if (!profile.environment?.url) return stop("no environment.url");
  if (options.e2eFailed) return stop("e2e command failed");
  const platform = options.platform ?? process.platform;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const logBase = options.log.replace(/\.txt$/, "");
  const deadline = Date.now() + limits.totalMs;
  mkdirSync(dir, { recursive: true });
  const pages: PerformancePage[] = [];
  for (const [index, raw] of options.pages.entries()) {
    const page: PerformancePage = {
      url: safeText(raw),
      runs: [],
      median: null,
      reason: null,
      transfer: { runs: [], median: null, missing: {} },
    };
    pages.push(page);
    // The budget is read between pages: the first page always gets its runs.
    if (index > 0 && Date.now() > deadline) {
      page.reason = "time budget";
      continue;
    }
    const valid = validUrl(raw);
    if ("reason" in valid) {
      page.reason = valid.reason;
      continue;
    }
    const quotedUrl = quoteFor(platform, valid.href);
    if (!quotedUrl.ok) {
      page.reason = "url not shell-safe";
      continue;
    }
    for (let k = 1; k <= RUNS; k++) {
      const name = `lighthouse-perf-${index + 1}-${k}.json`;
      const file = join(dir, name);
      const quotedFile = quoteFor(platform, file);
      if (!quotedFile.ok) {
        page.reason = runReason(page, k, "path not shell-safe");
        break;
      }
      const result = await runCommand(
        [
          command,
          quotedUrl.text,
          "--output=json",
          `--output-path=${quotedFile.text}`,
          ...LIGHTHOUSE_FLAGS,
        ].join(" "),
        {
          cwd: paths.root,
          timeoutMs: limits.commandMs,
          logPath: join(workDir(paths, work.id), `${logBase}-lighthouse-${index + 1}-${k}.txt`),
          env: options.env,
        },
      );
      if (result.exit !== 0 || result.timedOut) {
        page.reason = runReason(page, k, failure("lighthouse", raw, result));
        break;
      }
      const read = readReport(file);
      if (typeof read === "string") {
        page.reason = runReason(page, k, read);
        break;
      }
      page.runs.push(read.values);
      page.transfer.runs.push(read.bytes);
      for (const type of BUDGET_TYPES) {
        const cause = read.causes[type];
        if (cause) page.transfer.missing[type] ??= { run: k, cause };
      }
    }
    if (page.runs.length === RUNS) {
      page.median = medianOf(page.runs);
      page.transfer.median = bytesMedian(page.transfer.runs);
    }
  }
  const { offences, advisories } = grade(pages, budgets);
  writeRecord(paths, work.id, {
    command,
    status: "captured",
    reason: null,
    pages,
    offences,
    advisories,
    budgets,
  });
  const head = `performance: captured (${pages.length} page${pages.length === 1 ? "" : "s"}; ${PERFORMANCE_FILE})`;
  return {
    status: "captured",
    reason: null,
    offence: offences[0] ?? null,
    lines: [head, ...offences, ...advisories],
    pages,
  };
}

const runReason = (page: PerformancePage, k: number, why: string): string =>
  `${page.runs.length} of ${RUNS} runs; run ${k}: ${why}`;

interface CountedRun {
  values: PerformanceValues;
  bytes: Bytes;
  causes: Partial<Record<BudgetType, string>>;
}

/**
 * The transfer bytes per type from `audits["resource-summary"].details.items` (Lighthouse 13.6.0's
 * shape, item 2026-11-30-005): a row's `transferSize` when it is a finite number of 0 or more, null
 * with its cause otherwise; an item that is not an object is skipped. They never decide whether a
 * run counts.
 */
function readBytes(audits: Record<string, unknown>): Pick<CountedRun, "bytes" | "causes"> {
  const summary = audits["resource-summary"] as { details?: { items?: unknown } } | undefined;
  const items = summary?.details?.items;
  const bytes = { script: null, image: null, font: null } as Bytes;
  const causes: CountedRun["causes"] = {};
  for (const type of BUDGET_TYPES) {
    if (!Array.isArray(items)) {
      causes[type] = "no resource-summary";
      continue;
    }
    const row = items.find(
      (item): item is { resourceType?: unknown; transferSize?: unknown } =>
        typeof item === "object" &&
        item !== null &&
        !Array.isArray(item) &&
        (item as { resourceType?: unknown }).resourceType === type,
    );
    const size = row?.transferSize;
    if (typeof size === "number" && Number.isFinite(size) && size >= 0) bytes[type] = size;
    else causes[type] = `no ${type} bytes`;
  }
  return { bytes, causes };
}

/** One report's values and bytes, or why it does not count: only a regular file under the cap, only finite numbers. */
function readReport(file: string): CountedRun | string {
  if (!existsSync(file) && !isLink(file)) return "no report";
  if (isLink(file)) return "report not a regular file";
  const bytes = readRegular(file, REPORT_MAX);
  if (bytes === "over cap") return "report over 8 MiB";
  if (bytes === null) return "report not a regular file";
  let report: Record<string, unknown>;
  try {
    report = JSON.parse(bytes.toString("utf8")) as Record<string, unknown>;
  } catch {
    return "report does not parse";
  }
  const audits = (report?.audits ?? {}) as Record<string, { numericValue?: unknown } | undefined>;
  const value = (id: string): number | null => {
    const v = audits[id]?.numericValue;
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  const lcpMs = value("largest-contentful-paint");
  const cls = value("cumulative-layout-shift");
  const tbtMs = value("total-blocking-time");
  if (lcpMs === null || cls === null || tbtMs === null)
    return "report without the three audits' values";
  const categories = (report.categories ?? {}) as Record<string, { score?: unknown } | undefined>;
  const score = categories.performance?.score;
  return {
    values: {
      lcpMs,
      cls,
      tbtMs,
      score: typeof score === "number" && Number.isFinite(score) ? Math.round(score * 100) : null,
    },
    ...readBytes(audits as Record<string, unknown>),
  };
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** The middle of the sorted values: the one median every figure of the step is graded on. */
const middle = (values: number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] as number;

/** Each type's median over the five runs; null for a type any run lacks. */
function bytesMedian(runs: readonly Bytes[]): Bytes {
  const median = { script: null, image: null, font: null } as Bytes;
  for (const type of BUDGET_TYPES) {
    const values = runs.map((r) => r[type]);
    if (values.every((v) => v !== null)) median[type] = middle(values as number[]);
  }
  return median;
}

/** The median of each value on its own: the middle of the sorted five. */
function medianOf(runs: readonly PerformanceValues[]): PerformanceValues {
  const scores = runs.map((r) => r.score);
  return {
    lcpMs: middle(runs.map((r) => r.lcpMs)),
    cls: middle(runs.map((r) => r.cls)),
    tbtMs: middle(runs.map((r) => r.tbtMs)),
    score: scores.every((s) => s !== null) ? middle(scores as number[]) : null,
  };
}

const ms = (value: number): number => Math.round(value);
const cls3 = (value: number): number => Math.round(value * 1000) / 1000;

/** The offences of each page in the order LCP, CLS, TBT, budgets, and the advisory lines. */
function grade(
  pages: readonly PerformancePage[],
  budgets: Budgets | null,
): { offences: string[]; advisories: string[] } {
  const offences: string[] = [];
  const advisories: string[] = [];
  const budgeted = hasBudgets(budgets);
  for (const page of pages) {
    const m = page.median;
    if (!m) {
      const why = page.reason ?? "no median";
      advisories.push(
        `performance: not captured on ${page.url} (${why}${budgeted ? "; budgets not graded" : ""})`,
      );
      continue;
    }
    if (m.lcpMs > LIMITS.lcpMs)
      offences.push(
        `performance: LCP ${ms(m.lcpMs)} ms on ${page.url} (median of 5, limit ${LIMITS.lcpMs} ms)`,
      );
    if (m.cls > LIMITS.cls)
      offences.push(
        `performance: CLS ${cls3(m.cls)} on ${page.url} (median of 5, limit ${LIMITS.cls})`,
      );
    if (m.tbtMs > LIMITS.tbtMs)
      offences.push(
        `performance: TBT ${ms(m.tbtMs)} ms on ${page.url} (median of 5, limit ${LIMITS.tbtMs} ms)`,
      );
    if (hasBudgets(budgets)) {
      // Compared in bytes; the line prints one decimal of KiB.
      const unmeasured: string[] = [];
      for (const type of BUDGET_TYPES) {
        const budget = budgets[type];
        if (budget === undefined) continue;
        const bytes = page.transfer.median?.[type] ?? null;
        if (bytes === null) {
          const missing = page.transfer.missing[type];
          unmeasured.push(
            `${type}, run ${missing?.run ?? "?"}: ${missing?.cause ?? `no ${type} bytes`}`,
          );
        } else if (bytes > budget * 1024)
          offences.push(
            `performance: ${type} transfer ${(bytes / 1024).toFixed(1)} KiB on ${page.url} (median of 5, budget ${budget} KiB)`,
          );
      }
      if (unmeasured.length)
        advisories.push(
          `performance: transfer not measured on ${page.url} (${unmeasured.join("; ")})`,
        );
    }
    advisories.push(
      `performance: score ${m.score === null ? "n/a" : m.score} on ${page.url} (median of 5)`,
    );
  }
  return { offences, advisories };
}

/** Writes the step's record, never through a link: `writeText` renames a new file over the name, which replaces a link instead of following it. */
function writeRecord(
  paths: CrewPaths,
  id: string,
  record: {
    command: string | null;
    status: "captured" | "not captured";
    reason: string | null;
    pages: PerformancePage[];
    offences: string[];
    advisories: string[];
    /** The budgets applied (item 2026-11-30-005), or null with none; distinct from the step's time limit. */
    budgets?: Budgets | null;
  },
): void {
  const path = join(workDir(paths, id), PERFORMANCE_FILE);
  mkdirSync(join(workDir(paths, id), AUDIT_DIR), { recursive: true });
  writeText(path, `${JSON.stringify({ at: nowIso(), ...record }, null, 2)}\n`);
}

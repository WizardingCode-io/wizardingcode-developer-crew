import {
  constants,
  existsSync,
  lstatSync,
  mkdtempSync,
  promises,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { inputTag } from "./contracts.ts";
import { changedWatchedPaths, computeFingerprint, gitChangedLines } from "./fingerprint.ts";
import { nowIso } from "./fs.ts";
import { matchesAny } from "./glob.ts";
import { type CrewPaths, workDir } from "./paths.ts";
import { runCommand } from "./run.ts";
import { TEST_PATTERNS } from "./tdd.ts";
import type {
  ContractChange,
  ContractRun,
  Criterion,
  Evidence,
  Profile,
  WorkItem,
} from "./types.ts";
import { fileHash } from "./validation.ts";

/** The most changes one break run makes: each is one run of the criterion's test. */
export const MAX_CHANGES = 10;
/** The whole run's bound: past it the record says so and proves nothing. */
export const BREAK_BOUND_MS = 30 * 60_000;
/** The shortest limit of one changed run, whatever the unchanged one took. */
const MIN_RUN_MS = 30_000;

const SOURCE =
  /^\.(?:[cm]?[jt]sx?|php|py|rb|go|rs|java|kt|swift|cs|c|cc|cpp|h|hpp|vue|svelte|dart)$/;
const BUILT = /(?:^|\/)(?:dist|build|vendor|node_modules)\/|\.min\./;

interface Spot {
  file: string;
  line: number;
  before: string;
  after: string;
  /** The whole changed line, indentation included. */
  text: string;
}

const SWAPS: Record<string, string> = {
  "===": "!==",
  "!==": "===",
  "==": "!=",
  "!=": "==",
  "<": "<=",
  "<=": "<",
  ">": ">=",
  ">=": ">",
  "&&": "||",
  "||": "&&",
  true: "false",
  false: "true",
  True: "False",
  False: "True",
};
// `<` and `>` count only between spaces: elsewhere they are a type's brackets or a tag's.
const TOKENS =
  /[!=]==?|&&|\|\||(?<=\s)[<>]=?(?=\s)|\b(?:true|false|True|False)\b|(?<![\w.$#])\d+(?:\.\d+)?(?![\w.])/g;

/** The number plus one with its decimals kept, so a float stays a float where the language tells them apart. */
const oneMore = (n: string): string =>
  (Number(n) + 1).toFixed(n.includes(".") ? n.length - n.indexOf(".") - 1 : 0);

// Languages whose `#` opens a comment (PHP's `#[` is an attribute), and those where `//` does not.
const HASH = /\.(?:py|rb|php)$/;
const NO_SLASHES = /\.(?:py|rb)$/;

/** The line with its strings and its comments blanked, so a change lands on code alone. */
function codeOf(file: string, line: string): string {
  if (/^\s*(?:\/\/|\/?\*|import\b|use\b|from\b)/.test(line)) return "";
  const blank = (part: string): string => " ".repeat(part.length);
  const code = line
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, blank)
    .replace(HASH.test(file) ? /#(?!\[)[^\n]*$/ : /$^/, blank);
  return NO_SLASHES.test(file) ? code : code.replace(/\/\*.*?(?:\*\/|$)|\/\/[^\n]*$/g, blank);
}

/** Every change of one line: a comparison, a logical operator, a boolean or a number. */
export function spotsOf(file: string, line: number, text: string): Spot[] {
  return [...codeOf(file, text).matchAll(TOKENS)].flatMap((match) => {
    const token = match[0];
    const swapped = SWAPS[token] ?? (/^\d/.test(token) ? oneMore(token) : undefined);
    if (swapped === undefined) return [];
    const changed = text.slice(0, match.index) + swapped + text.slice(match.index + token.length);
    return [{ file, line, before: text.trim(), after: changed.trim(), text: changed }];
  });
}

/** At most `max` of a list, spread over all of it, the same ones on every run. */
export function spread<T>(all: readonly T[], max: number): T[] {
  if (all.length <= max) return [...all];
  return Array.from({ length: max }, (_, i) => all[Math.floor((i * all.length) / max)] as T);
}

/** `--scope <path>[:<from>-<to>],…`: the files, each with every range of lines given for it. */
function parseScope(scope: readonly string[]): Map<string, [number, number][]> {
  const files = new Map<string, [number, number][]>();
  for (const part of scope) {
    const lines = /^(.*):(\d+)-(\d+)$/.exec(part);
    const [file, range]: [string, [number, number]] = lines
      ? [lines[1] as string, [Number(lines[2]), Number(lines[3])]]
      : [part, [1, Number.POSITIVE_INFINITY]];
    files.set(file, [...(files.get(file) ?? []), range]);
  }
  return files;
}

/** Whether a path is a file of its own under the root, reached through no link. */
function isOwnFile(root: string, path: string): boolean {
  const file = join(root, path);
  return existsSync(file) && realpathSync(file) === join(realpathSync(root), path);
}

/** The spots of the source lines the item changed, inside the scope when one is given. */
function spotsIn(root: string, work: WorkItem, profile: Profile, scope: readonly string[]): Spot[] {
  const asked = scope.length ? parseScope(scope) : null;
  return (
    changedWatchedPaths(root, profile, work)
      .filter((p) => SOURCE.test(extname(p)) && !BUILT.test(p) && !matchesAny(p, TEST_PATTERNS))
      // A link is left out: a write to it in the copy could land on the person's own file.
      .filter((p) => (!asked || asked.has(p)) && isOwnFile(root, p))
      .flatMap((file) => {
        const ranges = asked?.get(file);
        const changed = gitChangedLines(root, file, work.baseCommit ?? null);
        return readFileSync(join(root, file), "utf8")
          .split("\n")
          .flatMap((text, i) => {
            const line = i + 1;
            if (ranges && !ranges.some(([from, to]) => line >= from && line <= to)) return [];
            if (changed && !changed.has(line)) return [];
            return spotsOf(file, line, text);
          });
      })
  );
}

/**
 * The checkout copied to a folder of its own. The engine's records stay behind, and so does a
 * worktree's `.git` file, which would lead git back to the person's repository.
 */
async function copyOf(root: string): Promise<string> {
  const copy = realpathSync(mkdtempSync(join(tmpdir(), "crew-contract-")));
  try {
    await promises.cp(root, copy, {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
      filter: (from) => {
        if (from === join(root, ".crew")) return false;
        const stat = lstatSync(from);
        if (from === join(root, ".git")) return stat.isDirectory();
        return stat.isDirectory() || stat.isFile() || stat.isSymbolicLink();
      },
    });
  } catch (error) {
    rmSync(copy, { recursive: true, force: true });
    throw error;
  }
  return copy;
}

/**
 * The input a criterion's test named, after its tag at a line's start: the tag keeps another test
 * of the same command from standing in, and the line's start keeps out a runner's frame of the
 * test's source.
 */
const namedInput = (output: string, tag: string): string | undefined =>
  new RegExp(`^[\\s#]*${tag} *(\\S.*)$`, "m").exec(output)?.[1];

/** Whether a command names a folder by its full path, quoted or escaped, and not one whose name only starts the same. */
export function namesPath(command: string, path: string): boolean {
  const plain = (text: string): string => text.replace(/[\\'"]/g, "");
  return plain(command)
    .split(plain(path))
    .slice(1)
    .some((after) => !/^[\w.-]/.test(after));
}

/**
 * Breaks the code a criterion's test covers, one spot at a time in a copy of the checkout, and
 * records which changes its test noticed. The person's checkout is only ever read.
 */
export async function breakContract(input: {
  paths: CrewPaths;
  work: WorkItem;
  evidence: Evidence;
  profile: Profile;
  criterion: Criterion;
  scope: readonly string[];
  boundMs: number;
}): Promise<ContractRun | { refused: string }> {
  const { paths, work, evidence, profile, criterion, scope } = input;
  const tdd = evidence.tdd.find((t) => t.criterion === criterion.id);
  const command = tdd?.green?.command;
  if (!command)
    return {
      refused: `${criterion.id} has no green yet: crew tdd green ${work.id} ${criterion.id}`,
    };
  const root = realpathSync(paths.root);
  const started = Date.now();
  const left = (): number => input.boundMs - (Date.now() - started);
  const record = (rest: Pick<ContractRun, "status" | "changes" | "reason">): ContractRun => ({
    criterion: criterion.id,
    at: nowIso(),
    fingerprint,
    command,
    ...(scope.length ? { scope: [...scope] } : {}),
    ...rest,
  });
  const notRun = (reason: string, changes: ContractChange[] = []): ContractRun =>
    record({ status: "not-run", reason, changes });
  const fingerprint = computeFingerprint(paths.root, profile, work);
  if ([root, paths.root].some((r) => namesPath(command, r)))
    return notRun("the command names the checkout by its full path, so the copy would not be run");
  const spots = spread(spotsIn(paths.root, work, profile, scope), MAX_CHANGES);
  if (!spots.length)
    return notRun(
      "no spot to change on the source lines the item changed (a comparison, a logical operator, a boolean or a number)",
    );
  const run = async (copy: string, name: string, timeoutMs: number) => {
    const log = join(workDir(paths, work.id), `logs/contract-${criterion.id}-${name}.txt`);
    const result = await runCommand(command, { cwd: copy, timeoutMs, logPath: log });
    return { ...result, output: readFileSync(log, "utf8") };
  };
  let copy: string;
  try {
    copy = await copyOf(root);
  } catch (error) {
    return notRun(`the checkout could not be copied: ${(error as Error).message}`);
  }
  try {
    const late = (n: number): string =>
      `the time bound was reached after ${n} of ${spots.length} changes: give the criterion a faster test or a narrower --scope`;
    if (left() <= 0) return notRun(late(0));
    const plain = await run(copy, "unchanged", left());
    if (plain.timedOut) return notRun(late(0));
    if (plain.exit !== 0)
      return notRun(
        `the unchanged test fails in the copy (exit ${plain.exit ?? "none"}; logs/contract-${criterion.id}-unchanged.txt)`,
      );
    const last = evidence.contracts?.find((r) => r.criterion === criterion.id)?.changes ?? [];
    const hashes = new Map(
      [...new Set(spots.map((s) => s.file))].map((f) => [
        f,
        fileHash(readFileSync(join(copy, f), "utf8")),
      ]),
    );
    const changes: ContractChange[] = [];
    for (const [i, spot] of spots.entries()) {
      if (left() <= 0) return notRun(late(i), changes);
      const file = join(copy, spot.file);
      const original = readFileSync(file, "utf8");
      const lines = original.split("\n");
      lines[spot.line - 1] = spot.text;
      writeFileSync(file, lines.join("\n"));
      const limit = Math.max(MIN_RUN_MS, plain.durationMs * 3);
      const result = await run(copy, `M-${i + 1}`, Math.min(limit, left()));
      writeFileSync(file, original);
      // Cut by the run's own bound, not by its limit: nothing is known of this change.
      if (result.timedOut && left() <= 0) return notRun(late(i), changes);
      const { file: path, line, before, after } = spot;
      const hash = hashes.get(path) as string;
      // A reason was given for one spot of one text: it holds while the file is that text.
      const same = last.find(
        (c) => c.hash === hash && c.file === path && c.line === line && c.after === after,
      );
      const input = namedInput(result.output, inputTag(work.id, criterion.id));
      // Only a named input shows that the test ran and failed on a case: a file that no longer
      // parses, a compiler that stops and a run that hangs fail too, and name none.
      const outcome =
        result.exit === 0 && !result.timedOut ? "survived" : input ? "caught" : "unnamed";
      changes.push({
        id: `M-${i + 1}`,
        file: path,
        hash,
        line,
        before,
        after,
        outcome,
        ...(input && outcome === "caught" ? { counterexample: input.trim().slice(0, 300) } : {}),
        ...(outcome === "survived" && same?.reason ? { reason: same.reason } : {}),
      });
    }
    return record({ status: "run", changes });
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

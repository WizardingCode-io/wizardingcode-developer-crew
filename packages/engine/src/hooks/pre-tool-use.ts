import { statSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { type Parsed, parse } from "../argv.ts";
import { isWatched } from "../fingerprint.ts";
import { nowIso, readText } from "../fs.ts";
import { braceExpand, escapeRegExp, normalizePathWord, segmentMatches } from "../glob.ts";
import {
  AUDIT_OPEN_FILES,
  canonical,
  isProtectedPath,
  PROTECTED_WORK_FILES,
  REVIEW_OPEN_SEGMENT,
} from "../paths.ts";
import { notAPersonsTurn, protectedFiles, protectedKeys, readIndex } from "../persistent.ts";
import { loadPolicy, POLICY_CHANGE_RULE, unattendedPolicyChange } from "../policy.ts";
import { joinWords } from "../run.ts";
import { ENGINE_EVENTS, pluginRoot } from "../runtimes.ts";
import {
  type CommandWrapper,
  EXPANSION_CHARS,
  JS_RUNNERS,
  NPX_RUNNERS,
  PATTERN_CHARS,
  quoteWord,
  RUNNER_SUFFIXES,
  type RunnerKind,
  runnerOptions,
  runnerSuffix,
  SHELL_NAMES,
  shellTakesNext,
  takesNext,
  WRAPPERS,
} from "../shell-words.ts";
import { termsRefusal } from "../source-terms.ts";
import { loadState, recordWorking, updateSession } from "../state.ts";
import type { Policy } from "../types.ts";
import { activeWork, isBeforeBuild, kindOfItem, loadWork } from "../work.ts";
import { worktreeRoots } from "../worktree.ts";
import { actingAsk, actingDeny, actingIn, actingList } from "./acting.ts";
import { lane } from "./context.ts";
import { POWERSHELL_HOOK, powershellAsPosix, unreadablePowershell } from "./powershell.ts";
import { researcherCommandRefusal } from "./researcher-bash.ts";
import {
  browserNavigationRefusal,
  browserTool,
  researcherBrowserRefusal,
} from "./researcher-browser.ts";
import { LEADING_KEYWORDS, OPERATOR_PREFIX, type Piece, readCommand, type Token } from "./shell.ts";
import { roleOf, teamOf } from "./subagent-stop.ts";
import type { HookContext, HookPayload, HookResponse } from "./types.ts";

const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
// The Bash rules read one simple command at a time, as the one reader in shell.ts gives them
// (`walk`). A crew command is read from its words, as the CLI's parser reads them
// (`crewCommandsOf`): `crew` or a path ending in `/crew.mjs` (the bundle run through node) as the
// program, after the shell's keywords, the wrappers and the assignments. Quoting a word or calling
// the bundle by path changes nothing; the same words inside another program's argument (`grep 'crew
// accept'`) are text, not the command (finding 16 of the real-use phase).
// The shells are no wrappers: in an opened session a shell with its script on its input (`echo … |
// sh`, `bash -s < f`) is denied, so they stand as the program; a shell given its script with `-c`
// hands it on (`handedOn`), as `eval` and `trap` do (security review of SP2c task 3, round 13).
const SHELLS = `(?:${SHELL_NAMES.join("|")})`;
// The review folder is the engine's except the captures and the e2e folders (SP7b decision 16):
// `ui` or `e2e` as a whole segment right under `review/` or `review/T-n/`, with a tail of segments
// none of which is `..`; anything else under `review` is an engine file.
// Read as: `review`, unless what follows is `/<open segment>` (paths.ts names it) and then only
// segments none of which is `..`, up to a path's end (whitespace, a quote, a separator or the end).
const PATH_END = String.raw`[\s"'\x60;&|)]`;
const NOT_DOTDOT_SEGMENT = String.raw`(?!\.\.(?:\/|${PATH_END}|$))[^\s"'\x60;&|)/]*\/?`;
const REVIEW_OWNED = String.raw`review(?!\/${REVIEW_OPEN_SEGMENT}(?:\/(?:${NOT_DOTDOT_SEGMENT})*)?(?=${PATH_END}|$))`;
// The audit folder is the engine's (the runs, the files, the scope, the report, the roles' findings
// the SubagentStop hook files) except the lead's three files, named one by one (SP8 Task 4): the
// business findings, the summary and the recommendations. Anything else under `audit`, a `..`
// segment included, is an engine file.
const AUDIT_OWNED = String.raw`audit(?=\/|${PATH_END}|$)(?!\/${AUDIT_OPEN_FILES}(?=${PATH_END}|$))`;
// The work files only the engine writes come from the one list the Write rule reads (SP6 Task 1
// AC-9, finding 106: a shell redirect to `knowledge.md` passed while a Write to it was denied).
const WORK_FILES = PROTECTED_WORK_FILES.map(escapeRegExp).join("|");
// The user's crew folder in a command's text, ended by a separator or a word end: `\b` would also
// end it before the `-` of a sibling folder such as `crew-improve` (2026-10-25-005 AC-13).
const USER_CREW = String.raw`\.wizardingcode\/crew(?=\/|${PATH_END}|$)`;
const ENGINE_FILES = new RegExp(
  // The run markers, `running/<pid>.json` and the old `running.json`, never a lead's `running-notes.md` (finding 146).
  String.raw`\.crew\/(?:profile\.json|policy\.json|decisions\.json|design-project\.json|\.gitignore|local\b|work\/[^\s/]+\/(?:${WORK_FILES}|logs\b|spec-review\b|running(?:\.json|\/|(?=${PATH_END})|$)|${REVIEW_OWNED}|${AUDIT_OWNED}))|${USER_CREW}`,
  "i",
);
// The engine's folder itself, its work folder or an item's folder, as a whole path or by its
// contents as a whole (`.crew/*`, `.crew/.`): a remove or a move of it takes every engine file
// at once (finding 114), while a read of it is free. Case is ignored, as on the filesystems the
// runtimes run on (macOS, Windows).
const ENGINE_FOLDER = new RegExp(
  String.raw`(?:^|[\s"'=(:\/\\])\.crew(?:[\/\\]work(?:[\/\\][^\s\/\\"'\x60;&|)*]+)?)?(?:[\/\\](?:\*\*?|\.))*[\/\\]?(?=${PATH_END}|$)`,
  "i",
);
// The POSIX verbs that remove, move or re-permission a folder: a copy of the folder reads it.
const REMOVE_OR_MOVE = /(?:^|[\s;&|("'/])(?:rm|rmdir|mv|chmod|chown)\b/i;
// PowerShell's verbs that remove or move a path, and their aliases, at a command position.
const POWERSHELL_REMOVE_OR_MOVE =
  /(?:^|[\s;&|({])(?:Remove-Item|ri|rm|rmdir|rd|del|erase|Move-Item|mi|mv|move|Rename-Item|rni|ren)(?=\s|$)/i;
const HOOK_VERB_REASON =
  "Crew: crew hook runs from the runtime's hook configuration alone, never from a command";
// A verb may follow a quote (`bash -c "rm ..."`). A redirect is a write only when its target is an
// engine file (the `2>` of `2>/dev/null` after a read is not). `ln` is among the verbs since item
// 2026-11-16-008: a link planted at an engine file's path would have the engine read another file
// as its own record (the security lead's note on the two design records).
const WRITE_SHAPE = new RegExp(
  String.raw`(?:^|[\s;&|("'])(?:rm|mv|cp|ln|tee|truncate|chmod|touch|dd|install)\b|sed\s+-i|>{1,2}\|?\s*["']?\S*(?:\.crew\/|${USER_CREW})`,
  "i",
);
// A redirect whose target cannot be read from the text (`$F`, `$(...)`, a backtick) may reach an
// engine file through a variable set in another simple command: a deny rule fails closed on it
// whenever the whole command names one.
const OPAQUE_REDIRECT = />{1,2}\|?\s*["']?[$`]/;

// Modes that show no prompt a person answers, even with a person present: `dontAsk` auto-denies
// anything that would prompt, and nothing documents that `bypassPermissions` shows a hook's "ask".
// Auto mode is not one of them: a hook's "ask" forces the prompt there and the classifier cannot
// approve the call in silence (finding 3 revisited, finding 19 of the real-use phase).
const PROMPTLESS_MODES = new Set(["bypassPermissions", "dontAsk"]);
// A crew command by name or by the bundle's path (behind node or bun, with their options), and the
// verbs a read-only session opened by mail may run: its mail read, inbox and reply, its status, the
// help. The rest writes, sends, or runs a shell (`tdd … -- <cmd>`), which the opener's allow-list
// cannot tell apart (security review of SP2c task 4).
const CREW_COMMAND = /^(?:.*[/\\])?crew(?:\.mjs)?$/i;
const CREW_BUNDLE = /^(?:.*[/\\])?crew\.mjs$/i;
const JS_RUNNER = new RegExp(
  String.raw`^(?:.*[\/\\])?(?:${JS_RUNNERS.join("|")})${runnerSuffix(RUNNER_SUFFIXES.js)}$`,
  "i",
);
const READ_ONLY_VERBS = new Set(["status", "help"]);
const READ_ONLY_MAIL = new Set(["read", "inbox", "reply", "status"]);
// The opener's variables are the engine's record of what the session is, so no command of the
// session names, sets, unsets or clears them: the name anywhere in the command line; a set, an
// export, a read or an unset of a name the hook cannot read (an expansion, a substitution, a
// pattern, nothing); and a run with the environment cleared (`env -i`, `env -S`, `exec -c`)
// (security review of SP2c task 4, rounds 2 to 4). These shapes are matched on each piece's text
// with its quotes removed, wherever they stand in it; the names `env -u`/`--unset` take come from
// the word reader, as the wrapper table spells env's options (`Command.unsets`).
const OPENER_VAR = /WIZARDINGCODE_\w+|CLAUDE_CODE_SESSION_ATTENDED/;
const UNSET = /(?:^|[\s;&|({])unset(?:\s+-\S+)*((?:\s+[^\s;&|]+)*)/;
const PLUS_X =
  /(?:^|[\s;&|({])(?:declare|typeset|export|readonly|local)\s+(?:[-+]\S+\s+)*\+\S*x\b((?:\s+[^\s;&|]+)*)/;
const SETTER =
  /(?:^|[\s;&|({])(?:(?:export|declare|typeset|readonly|local)(?:\s+-\S+)*|read(?:\s+-\S+)*|printf\s+-v)((?:\s+[^\s;&|]+)*)/;
const UNREADABLE_ASSIGNMENT = /(?:^|[\s;&|({])[^\s=;&|$\x60{*?[]*[$\x60{*?[][^\s=;&|]*=/;
const UNREADABLE_NAME = /^$|[$\x60{(*?[\]]/;
const CLEARED_ENVIRONMENT =
  /(?:^|[\s;&|({])(?:env(?:\s+-\S+)*\s+(?:-[A-Za-z]*[iS][A-Za-z]*|--ignore-environment|--split-string(?:=\S*)?|-)(?=\s|$)|exec\s+(?:-\S+\s+)*-[A-Za-z]*c\b)/;
// A word the hook cannot read as a path: a pattern or an expansion after a lead that may stand for
// the home or anywhere (`/…`, `~`, `$HOME`, `${HOME}`, `$X`), or in a word through a parent
// (`../…`). A plain word under the home or the root is read as it stands.
function unreadablePath(word: string): boolean {
  const lead =
    /^(?:~|\$\w+|\$\{[^}]*\})(?=\/|$)/.exec(word)?.[0] ?? (word.startsWith("/") ? "/" : "");
  if (!lead && !/(?:^|\/)\.\.(?:\/|$)/.test(word)) return false;
  return /[*?[{$\x60]/.test(word.slice(lead.length));
}
/** Whether a word that names variables cannot be read (empty, an expansion, a substitution, a pattern); `NAME=value` is read by its name. */
function unreadableNames(words: string, allowEmpty = false): boolean {
  const names = words
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((n) => n.split("=")[0] ?? "");
  return (!allowEmpty && !names.length) || names.some((n) => UNREADABLE_NAME.test(n));
}
/** What a piece's text does to the opener's variables beyond naming one (the caller reads a name anywhere in the whole line first), or null. */
function variableDenial(cleaned: string): string | null {
  if (CLEARED_ENVIRONMENT.test(cleaned)) return "a cleared environment";
  const unset = UNSET.exec(cleaned);
  if (unset && unreadableNames(unset[1] ?? "")) return "unset";
  const plusX = PLUS_X.exec(cleaned);
  if (plusX && unreadableNames(plusX[1] ?? "")) return "declare +x";
  const setter = SETTER.exec(cleaned);
  if (setter && unreadableNames(setter[1] ?? "", true)) {
    const word = setter[0].trim().split(/\s+/)[0] ?? "";
    return word === "read" ? "read" : word === "printf" ? "printf -v" : "export";
  }
  if (UNREADABLE_ASSIGNMENT.test(cleaned)) return "an assignment";
  return null;
}
// What stands before a program in a simple command and is not it: an assignment, the shell's
// keywords, a wrapper that runs the rest. One table names the wrappers and their options, and one
// reader, `withoutLead`, drops them from the words of a piece the shell reader gave, its redirects
// gone first (an operator that stood outside quotes; a quoted or escaped literal shaped like one is
// a word); every rule that reads a command's program, verb, words or shape reads that one walk of
// the line (`walk`: the crew commands, the opened session's verbs, its cd and folder rules, the
// read-only rule). What still reads a piece's text with its quotes removed is what is matched
// wherever it stands, not at the command position: the opener's variables (`variableDenial`, after
// the name anywhere in the line) and `GIT_CONFIG_*` on the whole line; the folder rule reads a
// piece's every token, the lead's assignments and the redirects' targets included, since a word
// that names the engine's folder is denied wherever it stands; the engine-file write rule alone
// still reads the pieces' raw text, as it did before this item (code-quality review of SP2c task 4,
// rounds 4 to 13). What a wrapper's options take is said at `CommandWrapper` (shell-words.ts).
// The shell's keywords before a command and the ones that close a compound command, which stand
// alone in a piece (`fi`, `done`, `esac`) and run nothing.
const KEYWORDS = [...LEADING_KEYWORDS, "fi", "done", "in", "esac"];
const WRAPPER_BY_NAME = new Map(WRAPPERS.map((w) => [w.name, w]));
/** An assignment word (`NAME=value`, `NAME+=value`): the name, a `+` when it appends, the value. */
const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)(\+?)=(.*)$/s;
// A group's braces stand alone as words (the shell reader separates at parentheses, so none reaches
// a word); a `{` glued to a word is a brace expansion, read with the word.
const BRACKETS = ["{", "}"];
/** A next word no shell line holds: given to `optionValue` to learn whether an option takes the next word at all. */
const NEXT_WORD = "\u0000next";
/** find's action words, each opening a command line that runs per file found. */
const EXEC_ACTION = /^-(?:exec|execdir|ok|okdir)$/;
/**
 * The value one of the named options of a wrapper carries, or null: a long option with its value
 * attached or next (`--split-string="a b"`, `--command "a b"`, `--unset NAME`), a short option on
 * its own or in a cluster with the value attached or next (`-S "a b"`, `-S"a b"`, `-vS "a b"`, `-vu
 * NAME`, `-uNAME`); a letter that takes a value ends the cluster first (`-uS` unsets S).
 */
function optionValue(
  wrapper: CommandWrapper,
  names: string[],
  option: string,
  next: string | undefined,
): string | null {
  if (!names.length || option === "-" || option === "--") return null;
  if (option.startsWith("--")) {
    const [name, attached] = option.split(/=(.*)/s, 2);
    return names.includes(name ?? "") ? (attached ?? next ?? "") : null;
  }
  for (let i = 1; i < option.length; i++) {
    const letter = option.charAt(i);
    if (names.includes(`-${letter}`)) return option.slice(i + 1) || next || "";
    if (wrapper.valued.includes(letter)) return null;
  }
  return null;
}
/** What `withoutLead` reads out of a command's words. */
interface Lead {
  /** The words behind the lead. */
  words: string[];
  /** Whether `xargs` stood in the lead: the command's words then come from its input, which cannot be read. */
  viaXargs: boolean;
  /** The names env's `-u`/`--unset` take in the lead. */
  unsets: string[];
  /** The first wrapper in the lead, by name: what a rule names when nothing stands behind the lead. */
  firstWrapper?: string;
  /** The command line a wrapper was given as one string (`env -S`, `flock -c`), the words after the option appended to it with one space each, each quoted for the re-read (`env -S "a b" c` runs `a b c`). */
  script?: string;
}
/**
 * The words of a command behind its lead: assignments, keywords, a group's brace, and each wrapper
 * with its options, their values, its own positionals (before or after its options) and, for
 * `coproc`, the name before its block.
 */
function withoutLead(words: string[]): Lead {
  let i = 0;
  let viaXargs = false;
  let firstWrapper: string | undefined;
  const unsets: string[] = [];
  while (i < words.length) {
    const w = words[i] ?? "";
    const wrapper = WRAPPER_BY_NAME.get(w.replace(/^.*\//, ""));
    if (ASSIGNMENT.test(w) || KEYWORDS.includes(w) || BRACKETS.includes(w)) i++;
    else if (wrapper) {
      viaXargs ||= wrapper.name === "xargs";
      firstWrapper ??= wrapper.name;
      i++;
      let positionals = wrapper.positionals;
      for (;;) {
        const word = words[i] ?? "";
        if (i < words.length && word.startsWith("-")) {
          const script = optionValue(wrapper, wrapper.scriptOptions ?? [], word, words[i + 1]);
          if (script !== null) {
            // The words after the option belong to the script where the wrapper joins them:
            // `env -S "a b" c` runs `a b c` (SP6 Task 4, judgement round 16); `su -c s user` and
            // `script -c s file` do not (finding 114). The option took the next word when it
            // carries no value of its own.
            const fromNext =
              optionValue(wrapper, wrapper.scriptOptions ?? [], word, NEXT_WORD) === NEXT_WORD;
            const following = words.slice(i + (fromNext ? 2 : 1));
            const after = wrapper.scriptStandsAlone ? [] : following.map(quoteWord);
            // flock's following words are also read as a command of their own (triage 2l).
            return {
              words: wrapper.scriptTrailing ? following : [],
              viaXargs,
              unsets,
              firstWrapper,
              script: [script, ...after].join(" "),
            };
          }
          const unset = optionValue(wrapper, wrapper.unsetOptions ?? [], word, words[i + 1]);
          if (unset !== null) unsets.push(unset);
          i++;
          if (takesNext(wrapper, word)) i++;
        } else if (i < words.length && wrapper.assignments && ASSIGNMENT.test(word)) i++;
        else if (i < words.length && positionals > 0) {
          positionals--;
          i++;
        } else break;
      }
      if (
        wrapper.namedBlock &&
        /^\w+$/.test(words[i] ?? "") &&
        (words[i + 1] ?? "").startsWith("{")
      )
        i++;
    } else break;
  }
  const rest = words.slice(i);
  if (rest.length) {
    const last = rest.length - 1;
    rest[last] = (rest[last] ?? "").replace(/}+$/, "") || (rest[last] ?? "");
  }
  return { words: rest, viaXargs, unsets, firstWrapper };
}
// A redirect's operator at the head of a token as written (`>/dev/null`, `2>&1`, `&>>log`, `>|file`,
// `<file`, `{fd}>file`, `2>&-`; the reader ends a word before an unquoted operator, so `main>x` is
// two tokens): a quote or a backslash before it makes the token a literal the shell hands to the
// program, not a redirect (security review of SP2c task 4, round 10). A bare operator takes the
// next token as its target (`> /dev/null`). A here-string (`<<<word`, `<<< word`, `0<<<word`) is a
// redirect too, dropped the same way, except that `handedOn` reads the one a shell is given; a
// process substitution (`<(…)`) is a word the reader read apart, not a redirect. The shell takes a
// redirect from anywhere in a simple command, so the tokens are dropped before the lead is read and
// a redirect in front of a wrapper, an assignment or a verb hides nothing (code-quality review,
// round 9; test-quality review, round 12).
const REDIRECT_OPERATOR = new RegExp(`^${OPERATOR_PREFIX}[<>]{1,2}(?![<>])[&|]?`);
const HERE_STRING_OPERATOR = new RegExp(`^${OPERATOR_PREFIX}<<<`);
const PROCESS_SUBSTITUTION = /^[<>]\(/;
function redirectOperator(raw: string): string | undefined {
  if (PROCESS_SUBSTITUTION.test(raw)) return undefined;
  return (HERE_STRING_OPERATOR.exec(raw) ?? REDIRECT_OPERATOR.exec(raw))?.[0];
}
function withoutRedirects(tokens: Token[]): string[] {
  const kept: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const { word, raw } = tokens[i] ?? { word: "", raw: "" };
    // An arithmetic compound (`((…))` as written, one word to the reader) runs no program of its
    // own and names nothing the rules read; its substitutions are pieces of the walk already.
    if (raw.startsWith("((")) continue;
    const operator = redirectOperator(raw);
    if (operator === undefined) kept.push(word);
    else if (raw.length <= operator.length) i++;
  }
  return kept;
}
// What npx and bunx take before the package they run (`npx -y crew …`, `bunx --bun crew …`); the
// value of `-c`/`--call` is a command line of its own, read as a wrapper's string option is.
const NPX_RUNNER = new RegExp(
  String.raw`^(?:.*[\/\\])?(?:${NPX_RUNNERS.join("|")})${runnerSuffix(RUNNER_SUFFIXES.npx)}$`,
  "i",
);
/** The JS or npx runner a command starts with and where its target stands among the words (`node [options] <target>`), or null for any other program. */
function runnerTarget(words: string[]): { kind: RunnerKind; at: number } | null {
  const first = words[0] ?? "";
  const kind: RunnerKind | null = JS_RUNNER.test(first)
    ? "js"
    : NPX_RUNNER.test(first)
      ? "npx"
      : null;
  return kind ? { kind, at: runnerOptions(words, kind).end } : null;
}
/** The arguments of a crew command, when the words are one (`crew …`, `/x/crew.mjs …`, `node [options] …/crew.mjs …`, `npx [options] crew …`); null otherwise. */
function crewArgs(words: string[]): string[] | null {
  const [first] = words;
  if (first === undefined) return null;
  if (CREW_COMMAND.test(first)) return words.slice(1);
  const runner = runnerTarget(words);
  if (!runner) return null;
  const target = words[runner.at] ?? "";
  const crew = runner.kind === "js" ? CREW_BUNDLE.test(target) : target === "crew";
  return crew ? words.slice(runner.at + 1) : null;
}
/** One simple command as the hook reads it: its text and tokens as the shell reader gave them (every rule that reads a piece's words reads these), the pieces of its substitutions, the bodies of its here-documents, its program (by name), what `withoutLead` read (the words behind the lead, its redirects gone, whether `xargs` stood in it, env's unset names, a wrapper's string option) and its crew arguments when it is one. */
interface Command extends Lead {
  piece: string;
  tokens: Token[];
  inner: Piece[];
  heredocs: string[];
  program: string;
  args: string[] | null;
}
// A here-document is data only when a known reader takes it (SP7b decision 21, finding 67): a
// program whose stdin can name no path to write, with every piece downstream in its pipe chain on
// the same list and no process substitution anywhere in the chain. Everything else, an interpreter,
// a wrapper with nothing behind it, a group, `xargs`, a program the reader cannot name and any
// piece inside a substitution, keeps its body read as command lines, as before. The list grows by a
// decision, never by inference.
const DATA_READERS = new Set([
  "cat",
  "tee",
  "head",
  "tail",
  "wc",
  "sort",
  "uniq",
  "grep",
  "tr",
  "cut",
  "fold",
  "fmt",
  "diff",
  "cmp",
  "md5sum",
  "shasum",
  "sha256sum",
  "base64",
  "jq",
  "yq",
]);
// git and gh read text on stdin only for these subcommands (a patch or an index listing names the
// files it rewrites; an alias or a config option runs what it names).
const GIT_TEXT = new Set([
  "commit",
  "tag",
  "notes",
  "check-attr",
  "check-ignore",
  "stripspace",
  "interpret-trailers",
]);
const GH_TEXT = new Set(["pr", "issue", "release", "gist"]);
const PROCESS_SUBSTITUTION_ANYWHERE = /[<>]\(/;

/** Whether a piece only reads what it is given: its program, behind its lead, is a listed reader. */
function readsOnly(piece: Piece): boolean {
  if (PROCESS_SUBSTITUTION_ANYWHERE.test(piece.text)) return false;
  const { program, words } = commandOf(piece);
  if (program === "git") return GIT_TEXT.has(words[1] ?? "");
  if (program === "gh") return GH_TEXT.has(words[1] ?? "");
  return DATA_READERS.has(program);
}

/** The texts the write rules judge: every piece's text, its here-document bodies unless a known reader takes them, and the same inside its substitutions, whose bodies are always judged. */
function judgedTexts(pieces: Piece[], inner = false): string[] {
  const texts: string[] = [];
  pieces.forEach((piece, i) => {
    texts.push(piece.text);
    let data = !inner && readsOnly(piece);
    for (let j = i + 1; data && j < pieces.length && pieces[j]?.piped; j++)
      data = readsOnly(pieces[j] as Piece);
    if (!data)
      texts.push(...piece.heredocs.flatMap((body) => body.split("\n").filter((l) => l !== "")));
    texts.push(...judgedTexts(piece.inner, true));
  });
  return texts;
}

function commandOf({ text, tokens, inner, heredocs }: Piece): Command {
  const lead = withoutLead(withoutRedirects(tokens));
  const args = crewArgs(lead.words);
  return {
    ...lead,
    piece: text,
    tokens,
    inner,
    heredocs,
    program: (lead.words[0] ?? "").replace(/^.*\//, ""),
    args: args ? args.flatMap(splitFlagValue) : null,
  };
}
/** A crew command found in a command line: its arguments, and whether its words come from `xargs`' input. */
interface CrewCommand {
  args: string[];
  viaXargs: boolean;
}
/**
 * The script a shell is given with `-c` (in an option cluster too), or null: the first word after
 * its options, which take a value as `run.ts` reads them (`-o pipefail`, `-eo pipefail`, `+O
 * extglob`, `--rcfile x`: finding 98's drift, closed by one table); `--` ends its options.
 */
function shellScript(program: string, words: string[]): string | null {
  if (!SHELL_NAMES.includes(program) || !words.some((w) => /^-[A-Za-z]*c[A-Za-z]*$/.test(w)))
    return null;
  for (let i = 1; i < words.length; i++) {
    const w = words[i] ?? "";
    if (w === "--") return words[i + 1] ?? "";
    if (!/^[-+]/.test(w)) return w;
    if (shellTakesNext(w)) i++;
  }
  return "";
}
// What `watch` takes a value for before the command it runs, which it joins and gives to a shell.
const WATCH_VALUED = new Set(["-n", "--interval"]);
/**
 * The command line a simple command hands on to be run, or null: a wrapper's string option (`env -S
 * "…"`, `flock f -c "…"`, `script -c "…"`, `su -c "…"`), a shell's `-c` script, a here-string or a
 * here-document a shell reads, `eval`'s words, `trap`'s first word (run when the signal comes), the
 * words of every `find -exec` group, each up to its `;` or its `{} +`, quoted for the re-read and
 * joined by ` ; `, npx's `-c`, `watch`'s words; where `crewGiven` asks, a crew command's own after
 * `--`.
 */
function handedOn(
  { program, words, script, tokens, heredocs }: Command,
  crewGiven: boolean,
): string | null {
  if (script !== undefined) return script;
  // What the crew is given to run after `--` (`crew tdd … -- <cmd>`): the engine runs it, and no
  // hook sees it there. Read while a Persistent mode is on alone.
  const crew = crewGiven ? crewArgs(words) : null;
  const own = crew?.indexOf("--") ?? -1;
  if (crew && own !== -1) return joinWords(crew.slice(own + 1));
  const shell = shellScript(program, words);
  if (shell !== null) return shell;
  // A here-string or a here-document is a command line only when a shell reads it (`bash <<< "…"`,
  // `bash <<EOF`); to any other program (`cat <<< "…"`) it is text. The here-string stands among the
  // tokens, dropped from the words as the redirect it is; its text is what follows the operator, in
  // its own token or the next. The here-document's body is the piece's, as the reader gave it.
  if (SHELL_NAMES.includes(program)) {
    const here = tokens.findIndex((t) => HERE_STRING_OPERATOR.test(t.raw));
    const operator = HERE_STRING_OPERATOR.exec(tokens[here]?.raw ?? "")?.[0];
    if (operator !== undefined)
      return tokens
        .slice(here)
        .map((t) => t.word)
        .join(" ")
        .slice(operator.length)
        .trim();
    if (heredocs.length) return heredocs.join("\n");
  }
  if (program === "eval") return words.slice(1).join(" ");
  if (program === "trap") return words.slice(1).find((w) => !w.startsWith("-")) ?? "";
  const exec = words.findIndex((w) => EXEC_ACTION.test(w));
  if (program === "find" && exec !== -1) {
    // Every -exec group under each of find's two readings, each up to its own terminator, as one
    // command line: a group opens at an action word when none is open (inside a group such a word
    // is the command's own) and closes at the reading's terminator; the predicates between a
    // terminator and the next action are find's own. GNU reads `;` exactly and, for -exec and
    // -execdir alone, `+` exactly after a word holding `{}` (-ok never ends at `+`); BSD reads a
    // word that starts with `;` and, for every action, a word that starts with `+` after `{}`
    // exactly. The groups of both readings are handed on, each once, so a group's own trailing
    // words are never dropped under either find, and where the real find reads a later group as
    // the first command's words nothing of it runs.
    const readings: ((w: string, last: string, plusEnds: boolean) => boolean)[] = [
      (w, last, plusEnds) => w === ";" || (plusEnds && w === "+" && last.includes("{}")),
      (w, last) => w.startsWith(";") || (w.startsWith("+") && last === "{}"),
    ];
    const groups = new Set<string>();
    for (const ends of readings) {
      let group: string[] | null = null;
      let plusEnds = false;
      let last = "";
      for (const w of words.slice(exec)) {
        if (group === null) {
          if (EXEC_ACTION.test(w)) {
            group = [];
            plusEnds = !/^-ok/.test(w);
            last = "";
          }
        } else if (ends(w, last, plusEnds)) {
          if (group.length) groups.add(group.join(" "));
          group = null;
        } else {
          group.push(quoteWord(w));
          last = w;
        }
      }
      if (group?.length) groups.add(group.join(" "));
    }
    return [...groups].join(" ; ");
  }
  if (NPX_RUNNER.test(program)) return runnerOptions(words, "npx").call;
  if (program === "watch") {
    let i = 1;
    for (; i < words.length && (words[i] ?? "").startsWith("-"); i++)
      if (WATCH_VALUED.has(words[i] ?? "")) i++;
    return words.slice(i).join(" ");
  }
  return null;
}
/** A simple command found in a command line, with the command line it hands on, if any. */
interface Found extends Command {
  handed: string | null;
}
/** What the walk of a command line found, and what the shell reader could not close (a quote, a substitution), which the shell would refuse to run. */
interface Walk {
  found: Found[];
  unreadable: string | null;
}
/** The variable a program word names alone (`$X`, `${X}`), or null. */
function programVariable(word: string): string | null {
  return /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})$/.exec(word)?.slice(1).find(Boolean) ?? null;
}

/**
 * Records the `NAME=value` words of a plain piece (`noteSetting` lets no expansion reach here). A
 * `+=`, or a second value for a name already set on the line, leaves the name unread for the rest
 * of the line: the hook keeps one value per name and takes the conservative side.
 */
function noteAssignments(words: string[], assigned: Map<string, string | null>): void {
  for (const word of words) {
    const match = ASSIGNMENT.exec(word);
    if (!match) continue;
    const [, name = "", append, value = ""] = match;
    const known = assigned.has(name);
    if (append || (known && assigned.get(name) !== value)) assigned.set(name, null);
    else if (!known) assigned.set(name, value);
  }
}

/** The name an assignment word sets, or null. */
function assignedName(word: string): string | null {
  return ASSIGNMENT.exec(word)?.[1] ?? null;
}

/**
 * Whether a piece stands where the shell keeps what it assigns: at the start of the line or of a
 * substitution, or after `;` or a newline, and followed by `;` or a newline (or by nothing). An
 * assignment after `&&` or `||`, inside `( … )`, piped, put in the background, or in a branch of
 * `if`, `case` or a loop may not hold when the next piece runs (security lead, spec R-1).
 */
function keptWhere(text: string, read: Piece[], at: number): boolean {
  const piece = read[at];
  const first = piece?.tokens[0];
  const last = piece?.tokens[piece.tokens.length - 1];
  if (!first || !last) return false;
  const before = read[at - 1]?.tokens.at(-1);
  if (before) {
    if (!/^[ \t]*[;\n][\s;]*$/.test(text.slice(before.to, first.from))) return false;
  } else {
    const lead = text.slice(0, first.from).replace(/\s+$/, "");
    if (lead !== "" && !lead.endsWith("$(") && !lead.endsWith("`")) return false;
  }
  const after = read[at + 1]?.tokens[0];
  return after === undefined || /^[ \t]*[;\n][\s;]*$/.test(text.slice(last.to, after.from));
}

/**
 * What a piece does to the line's variables (D-12 of item 2026-12-18-001, security lead's spec
 * returns). The hook trusts a value only while the line, up to the command that uses it, is a run of
 * pieces of assignments alone at its top level (`keptWhere`), each value free of any expansion and
 * none of them `IFS`. Any other piece may set a name the hook cannot follow (a builtin such as
 * `export`, `declare -n`, `read` or `print -v`, a function, `${X::=…}`, a trap, a branch, a group),
 * so it leaves every name unread for the rest of the line, as release 1.0.5 read `$X`. Returns
 * whether the line is still trusted after the piece.
 */
function noteSetting(
  text: string,
  read: Piece[],
  at: number,
  trusted: boolean,
  assigned: Map<string, string | null>,
): boolean {
  const piece = read[at];
  const words = withoutRedirects(piece?.tokens ?? []);
  const names = words.map(assignedName);
  const plain =
    trusted &&
    words.length > 0 &&
    names.every((name) => name !== null && name !== "IFS") &&
    !(piece?.tokens ?? []).some((t) => t.expands || /[$`]/.test(t.raw)) &&
    keptWhere(text, read, at);
  if (plain) {
    noteAssignments(words, assigned);
    return true;
  }
  for (const name of assigned.keys()) assigned.set(name, null);
  for (const name of names) if (name !== null) assigned.set(name, null);
  return false;
}

/** The words that name what a command runs: its program, and a runner's target. */
function programWords(words: string[]): number[] {
  const runner = runnerTarget(words);
  return runner ? [0, runner.at] : [0];
}

/** An expansion, a substitution or a pattern anywhere in a word: the shell, not the hook, decides what it names. */
const UNREAD_PROGRAM = new RegExp(`[${EXPANSION_CHARS}${PATTERN_CHARS.replace("[", "\\[")}]`);

/**
 * The program, or the runner's target, that the hook cannot read: a word holding an expansion, a
 * substitution or a pattern anywhere (`$X`, `cr${E}w`, `/bin/$C`, `cr[e]w`, `node /p/$N.mjs`), once
 * `withAssigned` has put a value it could read in its place. Null when both read plainly.
 */
function unreadProgram(words: string[]): string | null {
  for (const at of programWords(words)) {
    const word = words[at] ?? "";
    // `[` and `[[` are the shell's own tests, and no pattern.
    if (UNREAD_PROGRAM.test(word) && !/^\[\[?$/.test(word)) return word;
  }
  return null;
}

/**
 * A command whose program, or whose runner's target, is a variable the line assigned before it,
 * read with the value in its place (D-12 of item 2026-12-18-001): `CREW=crew; $CREW approve …` and
 * `X=/p/crew.mjs; node $X approve …` are crew commands to every rule. A value of several words, or
 * one that is itself a lead (`env`, an assignment), is left unread: the shell would split or run it
 * as more than one word. Any other command is returned as it is.
 */
function withAssigned(command: Command, assigned: Map<string, string | null>): Command {
  const words = [...command.words];
  let changed = false;
  for (const at of programWords(words)) {
    const name = programVariable(words[at] ?? "");
    const value = name === null ? undefined : assigned.get(name);
    if (value === undefined || value === null || value === "" || /\s/.test(value)) continue;
    if (at === 0 && withoutLead([value]).words[0] !== value) continue;
    words[at] = value;
    changed = true;
  }
  if (!changed) return command;
  const args = crewArgs(words);
  return {
    ...command,
    words,
    program: (words[0] ?? "").replace(/^.*\//, ""),
    args: args ? args.flatMap(splitFlagValue) : null,
  };
}

/**
 * The one walk of a command line every rule of the hook reads (`crewGiven`: what a crew command is
 * given after `--` too, for the Persistent mode's rule alone): every simple command in it, at any
 * depth, each before those inside it (in each simple command, inside its substitutions as the shell
 * reader read them apart, inside what a wrapper, a shell, `eval`, `trap`, `find -exec`, npx or
 * `watch` is given to run). Each knows whether `xargs` stood in a lead above it (its words then
 * come from xargs' input, which cannot be read). The hook's rules read these, so a flag that takes a
 * value never passes as the verb and a script never hides a command (security review, rounds 3, 4,
 * 7, 12 and 13).
 */
function walk(command: string, crewGiven = false): Walk {
  const found: Found[] = [];
  let unreadable: string | null = null;
  const pieces = (text: string): Piece[] => {
    const reading = readCommand(text);
    unreadable ??= reading.unclosed;
    return reading.pieces;
  };
  // `assigned` holds the variables the line set before a piece, by name (`CREW=…; $CREW …`, D-12
  // of item 2026-12-18-001), in the line's order: a piece of assignments alone records them. A
  // substitution inherits them and sets nothing outside itself; a string handed to a shell or a
  // wrapper starts with none, as a child shell does with variables not exported.
  const visit = (
    text: string,
    read: Piece[],
    inherited: boolean,
    assigned: Map<string, string | null>,
  ): void => {
    let trusted = true;
    for (const [at, piece] of read.entries()) {
      const command = withAssigned(commandOf(piece), assigned);
      trusted = noteSetting(text, read, at, trusted, assigned);
      const viaXargs = inherited || command.viaXargs;
      const handed = handedOn(command, crewGiven);
      found.push({ ...command, viaXargs, handed });
      visit(text, piece.inner, viaXargs, new Map(assigned));
      if (handed !== null) visit(handed, pieces(handed), viaXargs, new Map());
    }
  };
  visit(command, pieces(command), false, new Map());
  return { found, unreadable };
}
/**
 * The crew commands among the simple commands found, as the CLI will parse them. `--key=value` is
 * read as `--key value`: the CLI refuses the first, and the hook errs on the side of reading it.
 */
function crewCommandsOf(found: Found[]): CrewCommand[] {
  return found.flatMap((c) => (c.args ? [{ args: c.args, viaXargs: c.viaXargs }] : []));
}
function splitFlagValue(word: string): string[] {
  const match = /^(--[\w-]+)=(.*)$/.exec(word);
  return match ? [match[1] ?? "", match[2] ?? ""] : [word];
}
// A verb the hook cannot read: an expansion or a pattern (security review of SP2c task 4, round 7),
// or a word carrying a space or a comma, which a shell never hands crew as one verb unless quoted
// or, on PowerShell, as a list it splits (SP6 Task 4, judgement round 16).
const UNREADABLE_VERB = /[$\x60*?[{,\s]/;
// What stands for a word the hook cannot read when a command is judged without it: no shell can
// hand crew a NUL, so no written word is taken for it.
const PLAIN_WORD = "\0";
// The two words after `knowledge` that change who reads an entry.
const MARK_WORDS: readonly string[] = ["unmark", "mark"];
/** A command judged as the user's, with what the judging reads. */
interface UserOnly {
  parsed: Parsed;
  policyCommand: boolean;
  presence: boolean;
}
/**
 * The user-only command among crew's, read from its parsed words (SP2a review, finding C1: the id
 * and the flags in any order): skip, approve, accept, decide, an objection's waive, profile confirm
 * or set, policy accept or set, a task's merge with --force, a task's drop (finding 30). A help
 * lookup records nothing, so it is none (finding 22), unless `helpExempts` is false: most of these
 * commands read no help word and run. `policyCommand` names the two that change or accept the policy (and an
 * unreadable word after `policy`, taken for one on the conservative side), asked even where the
 * policy relays the rest, since the policy that governs signatures is itself signed by a prompt
 * (ADR 0005). A verb the hook cannot read may be any of these, so it is one.
 */
function userOnlyCommand(parsed: Parsed, helpExempts = true): UserOnly | null {
  const [verb, second, third] = parsed.positional;
  // A help lookup records nothing and is not asked (finding 22), but for a mark's removal or its
  // return: `crew knowledge` reads no help flag, so those are judged with it as without (finding 259).
  const aMark =
    verb === "knowledge" &&
    second !== undefined &&
    (MARK_WORDS.includes(second) || UNREADABLE_VERB.test(second));
  const help = parsed.flags.help === true || parsed.positional.includes("-h");
  if (helpExempts && help && !aMark) return null;
  // A doubt's record says whether a person was there to answer (SP3 Task 4): never asked, but
  // where nobody watches the command must say so with --mode, as a decision must.
  const presence = verb === "question" && third === "add";
  const unreadable = (word: string | undefined) => word !== undefined && UNREADABLE_VERB.test(word);
  // A flag name the hook cannot read (finding 258): before the verb it takes the verb as its value
  // in this parse, and the shell may turn it into any flag at run time, so the command is the
  // user's wherever it stands. A value the hook cannot read changes no verb and is not by itself one.
  const unreadableFlag = Object.keys(parsed.flags).some(unreadable);
  // The commands that write into every registered project (finding 223's standing skip; item
  // 2026-11-08-002's adapter update): asked as a policy command unless it is a dry run, and any
  // word the hook cannot read after `projects` takes the conservative form.
  const bulkPolicy =
    verb === "projects" &&
    (parsed.positional.slice(1).some(unreadable) ||
      ((second === "standingE2eSkip" || second === "update") && parsed.flags["dry-run"] !== true));
  const userOnly =
    bulkPolicy ||
    unreadableFlag ||
    unreadable(verb) ||
    ((verb === "profile" || verb === "policy") && unreadable(second)) ||
    verb === "skip" ||
    // A collect that sends words beyond the request goes on the user's yes (item 2026-12-03-001).
    (verb === "research" && third === "collect" && parsed.flags.agreed !== undefined) ||
    // A person's yes or no to an install is recorded by a person alone (ADR 0025).
    (verb === "sources" && recordsSources(parsed)) ||
    verb === "approve" ||
    // The Persistent mode's switch is a person's (item 2026-12-18-001).
    verb === "persistent" ||
    verb === "accept" ||
    verb === "decide" ||
    // One more round past a cap is the user's to grant (SP7 §6.1).
    verb === "continue" ||
    // An item is dropped on the user's word alone (finding 124).
    verb === "abandon" ||
    // A verb the hook cannot read after the id (finding 86) takes the deciding form: asked, or
    // --mode demanded, never let through on the words around it.
    (verb === "objection" && (parsed.positional.includes("waive") || unreadable(third))) ||
    // A mission is begun by a person's word, so a journey cannot start a journey (ADR 0020).
    (verb === "journey" && (second === "start" || unreadable(second))) ||
    // A person's answer to a reviewer, and their acceptance of a review that stopped (ADR 0019).
    (verb === "spec-review" && (third === "accept" || third === "answer" || unreadable(third))) ||
    // A research depth other than the route's is the user's (item 2026-11-30-009): the hook does not
    // read the route, so any --depth is asked, and an unreadable word after the id takes that form.
    (verb === "research" &&
      (unreadable(third) ||
        (third === "plan" && parsed.flags.depth !== undefined) ||
        // A fact read by hand is a person's word (item 2026-12-02-007, finding 256).
        third === "read-by-hand")) ||
    (verb === "profile" && (second === "confirm" || second === "set" || second === "unset")) ||
    (verb === "policy" && (second === "accept" || second === "set")) ||
    // The business priorities are signed by the user once (SP7 §10.2).
    (verb === "workspace" &&
      (unreadable(second) ||
        (second === "priorities" &&
          (parsed.positional.includes("accept") || unreadable(third))))) ||
    // A doubt is answered by a person (SP7 §10.3, rule 7).
    (verb === "question" && (third === "answer" || unreadable(third))) ||
    // Where Jev is reached is the user's to set (SP3 Task 6); reading it is free.
    (verb === "config" &&
      typeof second === "string" &&
      second.startsWith("jev.") &&
      third !== undefined) ||
    // A mark is removed or put back by a person alone (rule 13, ADR 0009): `unmark`, `mark` or an
    // unreadable word after `knowledge`.
    aMark ||
    (verb === "task" &&
      ((parsed.positional.includes("merge") && parsed.flags.force === true) ||
        parsed.positional.includes("drop") ||
        unreadable(third)));
  if (!userOnly && !presence) return null;
  return {
    presence,
    parsed,
    // A verb or an accept's word the text cannot read may be a policy command (finding 114).
    policyCommand:
      bulkPolicy ||
      unreadable(verb) ||
      verb === "policy" ||
      (verb === "accept" && (second === "policy" || unreadable(second))),
  };
}
/**
 * `crew resume <id> --clear-dispute` is the user's: it clears a held jev dispute (findings 94 and
 * 254). So is a resume with a word after the verb the hook cannot read, a positional, a flag's name
 * or a flag's value, which the shell may turn into the flag at run time (the precedent of finding
 * 86), and one whose id or record cannot be read: the conservative form. A bare resume of a
 * readable item clears the wait alone and is free, a dispute held or not.
 */
function resumeDecision(ctx: Pick<HookContext, "paths">, parsed: Parsed): UserOnly | null {
  const [verb, id] = parsed.positional;
  if (verb !== "resume") return null;
  const deciding = { parsed, policyCommand: false, presence: false };
  const words = [
    ...parsed.positional.slice(1),
    ...Object.entries(parsed.flags).flatMap(([name, value]) =>
      typeof value === "string" ? [name, value] : [name],
    ),
  ];
  if (words.some((word) => UNREADABLE_VERB.test(word))) return deciding;
  if (parsed.flags["clear-dispute"] !== undefined) return deciding;
  if (id === PLAIN_WORD) return null;
  const work = id !== undefined ? loadWork(ctx.paths, id).work : null;
  return work ? null : deciding;
}
/**
 * The command with a plain word where the hook read none, so its decision can be told from the one
 * the unread word brought: `crew approve $ID spec` is a person's either way, `crew sources $t` only
 * for the word's sake. A resume has no such word to stand for its id, and is free without the flag.
 */
function readPlainly(parsed: Parsed): Parsed {
  const plain = (word: string) => (UNREADABLE_VERB.test(word) ? PLAIN_WORD : word);
  return {
    ...parsed,
    positional: parsed.positional.map(plain),
    flags: Object.fromEntries(
      Object.entries(parsed.flags).map(([name, value]) => [
        plain(name),
        typeof value === "string" ? plain(value) : value,
      ]),
    ),
  };
}

/** What the agent is told of a crew command it must write out: the words not read, and the way. */
function unreadCrewLine(args: string[], parsed: Parsed): string {
  // As it was written, near enough to find it: the reader leaves `${…}` for a substitution, and
  // drops the brace that ends a word.
  const shown = (word: string) => {
    const whole = word.replace(/\$\{…\}?/g, "$(…)").replace(/\{[^{}]*$/, "$&}");
    return /\s/.test(whole) ? JSON.stringify(whole) : whole;
  };
  const words = [
    ...parsed.positional,
    ...Object.entries(parsed.flags).flatMap(([name, value]) =>
      typeof value === "string" ? [`--${name}`, value] : [`--${name}`],
    ),
  ];
  // A text with a space is most often an answer: named only where no other word was unread.
  const changed = words.filter((word) => UNREADABLE_VERB.test(word) && !/\s/.test(word));
  const named = changed.length ? changed : words.filter((word) => UNREADABLE_VERB.test(word));
  return `Crew: the hook cannot read ${named.map(shown).join(" and ")} in crew ${args.map(shown).join(" ")}, so the line does not run and nobody is asked: write the command out, one per value, with the plain word in its place`;
}

/**
 * `crew approve <id> audit`, or an unreadable word where `audit` would be, has no unattended form
 * (SP7 §7.5, SP8 decision 9): where nobody watches it is denied whatever the flags, a matching
 * `--mode` included; with a person present the attended policy decides as for any decision
 * (ADR 0005), `--validator` exempting nothing. Null for every other command.
 */
function auditApproval(
  parsed: Parsed,
  permissionMode: string | undefined,
  headless: boolean,
  policy: Policy,
): Decision | null {
  const [verb, , what] = parsed.positional;
  if (verb !== "approve" || what === undefined) return null;
  const approved = what === "plan" ? "a plan is" : what === "contracts" ? "contracts are" : null;
  if (what !== "audit" && !approved && !UNREADABLE_VERB.test(what)) return null;
  // A plan's approval is a person's alone, as an audit's signature (item 2026-12-18-001, D-4), and
  // so is the contracts' (ADR 0039).
  const thing = approved ? `${approved} approved` : "an audit's report is signed";
  return personOnly(parsed, permissionMode, headless, policy, {
    unwatched: (where) =>
      `Crew: ${thing} by a person and no person is watching this session (${where}): run crew await <id> user and end the turn`,
    withMode: (mode) =>
      `Crew: a person is present (${mode} mode); run the command without --mode so they are asked`,
    ask: approved
      ? `Crew: ${thing} by a person: this command records their approval`
      : "Crew: an audit's report is signed by a person: this command records their signature",
  });
}

/**
 * `crew persistent <id> on|off|bounds` (item 2026-12-18-001): a person's, with no unattended form.
 * `on` is let through under the `auto` permission mode alone where the runtime names one, so the
 * person's word is recorded in a watched session (spec, "Turning the mode on", check 1).
 */
function persistentSwitch(
  parsed: Parsed,
  permissionMode: string | undefined,
  headless: boolean,
  policy: Policy,
): Decision | null {
  const [verb, , sub] = parsed.positional;
  if (verb !== "persistent") return null;
  const on = sub === "on" || sub === undefined || UNREADABLE_VERB.test(sub);
  if (on && permissionMode !== undefined && permissionMode !== "auto")
    return [
      "deny",
      `Crew: the Persistent mode is turned on in a watched session, under the auto permission mode (this session runs under ${permissionMode}): switch to auto and run it again`,
    ];
  return personOnly(parsed, permissionMode, headless, policy, {
    unwatched: (where) =>
      `Crew: the Persistent mode is a person's switch and no person is watching this session (${where}): run crew await <id> user and end the turn`,
    withMode: (mode) =>
      `Crew: a person is present (${mode} mode); run the command without --mode so they are asked`,
    ask: "Crew: the Persistent mode is a person's switch: this command records their word",
  });
}

/**
 * `crew spec-review <id> accept|answer`, or an unreadable word in that place, has no unattended form
 * (ADR 0019): where nobody watches it is denied whatever the flags, so a journey leaves the item
 * waiting; with a person present the attended policy decides. Null for every other command.
 */
function specReviewSigned(
  parsed: Parsed,
  permissionMode: string | undefined,
  headless: boolean,
  policy: Policy,
): Decision | null {
  const [verb, , what] = parsed.positional;
  if (verb !== "spec-review" || what === undefined) return null;
  if (what !== "accept" && what !== "answer" && !UNREADABLE_VERB.test(what)) return null;
  return personOnly(parsed, permissionMode, headless, policy, {
    unwatched: (where) =>
      `Crew: this is a person's decision on a document review and no person is watching this session (${where}): the item waits (crew await <id> user)`,
    withMode: (mode) =>
      `Crew: a person is present (${mode} mode); run the command without --mode so they are asked`,
    ask: "Crew: this command records a person's decision on a document review",
  });
}

/** `crew journey start` has no unattended form: a person begins a mission (ADR 0020). */
function journeySigned(
  parsed: Parsed,
  permissionMode: string | undefined,
  headless: boolean,
  policy: Policy,
): Decision | null {
  const [verb, what] = parsed.positional;
  if (verb !== "journey" || what === undefined) return null;
  if (what !== "start" && !UNREADABLE_VERB.test(what)) return null;
  return personOnly(parsed, permissionMode, headless, policy, {
    unwatched: (where) =>
      `Crew: a person begins a journey and no person is watching this session (${where})`,
    withMode: (mode) =>
      `Crew: a person is present (${mode} mode); run the command without --mode so they are asked`,
    ask: "Crew: this command begins a mission that runs with nobody present",
  });
}

/**
 * `crew knowledge unmark K-n`, `crew knowledge mark K-n`, or an unreadable word where either would
 * be, has no unattended form (rule 13, ADR 0009): a removed mark leaves a client's entry readable in
 * every workspace and a mark put back takes it from the others, so where nobody watches it is denied
 * whatever the flags, a matching `--mode` and a help flag included; with a person present the
 * attended policy decides as for any decision (ADR 0005), `--validator` exempting nothing.
 */
function knowledgeUnmark(
  parsed: Parsed,
  permissionMode: string | undefined,
  headless: boolean,
  policy: Policy,
): Decision | null {
  const [verb, what] = parsed.positional;
  if (verb !== "knowledge" || what === undefined) return null;
  if (!MARK_WORDS.includes(what) && !UNREADABLE_VERB.test(what)) return null;
  // A word the hook cannot read may expand to a removal, whatever follows it (`{unmark,K-4} lookup`), so it
  // stays denied; the denial says how a read goes through, since a session reads the base by a variable too.
  const wayOut = MARK_WORDS.includes(what) ? "" : "; write the id out: crew knowledge <id> lookup";
  const done = what === "mark" ? "put back" : "removed";
  return personOnly(parsed, permissionMode, headless, policy, {
    unwatched: (where) =>
      `Crew: a mark is ${done} by a person and no person is watching this session (${where}): run crew await <id> user and end the turn${wayOut}`,
    withMode: (mode) =>
      `Crew: a mark is ${done} by a person (${mode} mode); run the command without --mode so they are asked`,
    ask: `Crew: a mark is ${done} by a person: this command records their decision`,
  });
}

/**
 * What a `sources` command records of a person's (ADR 0025), null where it only prints: a consent
 * that a hosted server may receive what a session asks, or a yes or no to an install. A word after
 * the verb the hook cannot read (a positional, a flag's name or a flag's value) may be the consent's
 * flag, so the command is read as a consent, save where the one such word is the value of a
 * readable `--installed` or `--declined`.
 */
function sourcesRecording(parsed: Parsed): "consent" | "install" | null {
  const { installed, declined, consented } = parsed.flags;
  if (consented !== undefined) return "consent";
  const unreadable = (word: unknown) => typeof word === "string" && UNREADABLE_VERB.test(word);
  const flags = Object.entries(parsed.flags);
  const unread =
    parsed.positional.slice(1).filter(unreadable).length +
    flags.filter(([name]) => unreadable(name)).length +
    flags.filter(([, value]) => unreadable(value)).length;
  if (unread === 0) return installed !== undefined || declined !== undefined ? "install" : null;
  return unread === 1 && [installed, declined].some(unreadable) ? "install" : "consent";
}

/** Whether a `sources` command records a person's decision, of either kind. */
const recordsSources = (parsed: Parsed) => sourcesRecording(parsed) !== null;

/**
 * `crew sources … --installed|--declined <page>` has no unattended form (ADR 0025: with nobody
 * present nothing is installed, so nothing is recorded): where nobody watches it is denied whatever
 * the flags, and with a person present the attended policy decides, `--validator` exempting
 * nothing. `--consented <page>`, and a command that may hold it, is the person's in every
 * policy, `relay` included (one that only may, for an unread word, goes back to the agent, ADR 0040): the prompt is where their own word is taken that a project's data may
 * leave the machine. Null for every other command.
 */
function sourcesRecorded(
  parsed: Parsed,
  permissionMode: string | undefined,
  headless: boolean,
  policy: Policy,
): Decision | null {
  const recording = parsed.positional[0] === "sources" ? sourcesRecording(parsed) : null;
  if (recording === null) return null;
  if (recording === "consent") {
    const ask =
      "Crew: this command records the person's own consent that a hosted server may receive what a session asks in this project";
    return (
      personOnly(parsed, permissionMode, headless, policy, {
        unwatched: (where) =>
          `Crew: no person is watching this session (${where}) and a hosted server receives a project's data on a person's own consent: run it in a session a person watches; nothing is recorded until then.`,
        withMode: (mode) =>
          `Crew: a person is present (${mode} mode) and a hosted server receives a project's data on their own consent: run the command without --mode`,
        ask,
      }) ?? ["ask", ask]
    );
  }
  return personOnly(parsed, permissionMode, headless, policy, {
    unwatched: (where) =>
      `Crew: no person is watching this session (${where}) and an install is recorded on a person's own yes or no: run it in a session a person watches; nothing is recorded until then.`,
    withMode: (mode) =>
      `Crew: a person is present (${mode} mode) and an install is recorded on their own yes or no: run the command without --mode`,
    ask: "Crew: this command records the person's own yes or no to an install",
  });
}

/**
 * The one sequence of a command only a person signs (an audit's approval, a mark's removal; SP6
 * Task 1 AC-5): denied where nobody watches, denied with `--mode` while a person is present, run
 * with no prompt under `relay`, asked otherwise. The three texts are the caller's.
 */
function personOnly(
  parsed: Parsed,
  permissionMode: string | undefined,
  headless: boolean,
  policy: Policy,
  texts: { unwatched: (where: string) => string; withMode: (mode: string) => string; ask: string },
): Decision | null {
  const where = unwatched(headless, permissionMode);
  if (where) return ["deny", texts.unwatched(where)];
  if (typeof parsed.flags.mode === "string")
    return ["deny", texts.withMode(permissionMode ?? "default")];
  if (policy.attendedDecisions === "relay") return null;
  return ["ask", texts.ask];
}

/** The quotes and the backslashes of a command, removed for the rules that read a cleaned text. */
const QUOTES = /["'\\]/g;

// What a session opened by mail may never run (vision §10, SP2c §10): a merge, a push to any branch
// but its own, a release, a deploy. A fixed list the hook can read, not a rule a prompt asks for
// (plan decision 8). Each pattern is matched on the words behind the lead, as `walk` reads them,
// the tool by name or by path (`/opt/homebrew/bin/gh`).
const BIN = String.raw`^(?:\S*/)?`;
const verbEntry = (re: string, what: string): { re: RegExp; what: string } => ({
  re: new RegExp(`${BIN}${re}`),
  what,
});
// What the guard cannot read in a word: an expansion (`$`, a backtick) or a pattern the shell
// expands (a brace, a bracket, a paren, `*`, `?`). One set for the command word, the verbs and a
// push's remote (security review, rounds 13 and 14).
const UNREADABLE_WORD = String.raw`\S*[${EXPANSION_CHARS}${PATTERN_CHARS}]`;
// `git` by name or by path, then its `-c k=v` style options before the verb.
const GIT_CMD = String.raw`${BIN}git\s+`;
const GIT_OPTS = String.raw`(?:-\S+(?:\s+\S+)?\s+)`;
const GIT = `${GIT_CMD}${GIT_OPTS}*`;
// Settings that change what a later verb does: an alias names any verb, push.followTags adds the
// tags to a push, remote.<name>.push maps the own branch onto another and remote.<name>.mirror
// pushes everything (a remote's name may carry dots: the key is what follows the last one). None
// is set in an opened session, on the command line (`-c`, `git config`, or `--config-env`, which
// takes any key from a variable and is denied outright) or in the environment (`GIT_CONFIG_COUNT`/
// `_KEY_n`/`_VALUE_n`, `GIT_CONFIG_PARAMETERS`); git's keys are case-insensitive, so the patterns
// are too (security review of SP2c task 3).
const SETTING = String.raw`(?:alias\.|push\.followTags|remote\.[^\s=]+\.(?:push|mirror)|url\.[^\s=]+\.(?:push)?insteadOf)`;
const SHARED_SETTING = String.raw`(?:core\.|credential\.|include(?:if)?\.|remote\.[^\s=]+\.(?:url|pushurl)\b)`;
// A read of a setting, decided from the words right after `config`: a flag later on the line may be
// a value's text, since the quotes are gone by here (security review of ADR 0020).
const CONFIG_READ = String.raw`(?:--(?:local|worktree|show-origin|show-scope|name-only)\s+)*(?:--get|--get-all|--get-regexp|--get-urlmatch|--list|-l|get|list)(?:\s|$)`;
const GIT_CONFIG_ENV = /(?:^|\s)GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)=/;
const OPENED_VERBS: { re: RegExp; what: string }[] = [
  // Another repository by path, before any verb: the session works in its own checkout and nowhere else.
  { re: new RegExp(`${GIT_CMD}${GIT_OPTS}*?-C\\s`), what: "git -C" },
  { re: new RegExp(`${GIT_CMD}${GIT_OPTS}*?--git-dir(?:=|\\s)`), what: "git --git-dir" },
  { re: new RegExp(`${GIT_CMD}${GIT_OPTS}*?--work-tree(?:=|\\s)`), what: "git --work-tree" },
  // `merge` the verb, not `merge-base` or `merge-file`, which read; `pull` is a fetch and a merge;
  // `clean` removes what git does not track, the engine's local records among it.
  { re: new RegExp(`${GIT}merge(?![\\w-])`), what: "git merge" },
  { re: new RegExp(`${GIT}pull\\b`), what: "git pull" },
  { re: new RegExp(`${GIT}clean\\b`), what: "git clean" },
  // A verb that is an expansion or a pattern (`$V`, `{merge,}`, `mer[g]e`): what it expands to
  // cannot be read here. The same for the other tools named below, whose verbs the list reads.
  {
    re: new RegExp(`${GIT_CMD}${GIT_OPTS}*?${UNREADABLE_WORD}`),
    what: "git with an expansion or a pattern as its verb",
  },
  verbEntry(
    String.raw`(?:gh|npm|docker|netlify|fly|kubectl|terraform|aws|gcloud|serverless|sam|cap|crew(?:\.mjs)?)\s+(?:-\S+\s+)*${UNREADABLE_WORD}`,
    "a verb that is an expansion or a pattern",
  ),
  { re: new RegExp(`${GIT_CMD}${GIT_OPTS}*?-c\\s*${SETTING}`, "i"), what: "git -c" },
  { re: new RegExp(`${GIT_CMD}${GIT_OPTS}*?--config-env\\b`), what: "git --config-env" },
  { re: new RegExp(`${GIT}config\\b.*\\b${SETTING}`, "i"), what: "git config" },
  // What would outlive the session in the shared repository's config, or run code at the person's
  // next command: the remote it points at, and a hook, a command or an included file (security
  // review of ADR 0020). A read of the same key passes.
  {
    re: new RegExp(`${GIT_CMD}${GIT_OPTS}*?-c\\s*${SHARED_SETTING}`, "i"),
    what: "git -c",
  },
  {
    re: new RegExp(`${GIT}config\\s+(?!${CONFIG_READ})(?:.*\\s)?${SHARED_SETTING}`, "i"),
    what: "git config",
  },
  {
    re: new RegExp(`${GIT}config\\b.*\\s(?:--global|--system|--file|-f|--edit|-e)(?:[\\s=]|$)`),
    what: "git config outside this checkout",
  },
  {
    re: new RegExp(
      `${GIT}remote\\s+(?:-\\S+\\s+)*(?:add|set-url|rename|remove|rm|set-head|prune)\\b`,
    ),
    what: "git remote",
  },
  // Git's other verbs that update a remote ref (security review, rounds 2 and 3).
  { re: new RegExp(`${GIT}subtree\\s+push\\b`), what: "git subtree push" },
  { re: new RegExp(`${GIT}send-pack\\b`), what: "git send-pack" },
  { re: new RegExp(`${GIT}http-push\\b`), what: "git http-push" },
  { re: new RegExp(`${GIT}svn\\s+dcommit\\b`), what: "git svn dcommit" },
  { re: new RegExp(`${GIT}p4\\s+submit\\b`), what: "git p4 submit" },
  verbEntry(String.raw`gh\s+release\b`, "gh release"),
  // The remote merge, by the verb; a fork synced to another branch; an alias, which could name any
  // verb; and any write through the API: a method other than GET, or a body (`-f`, `-F`, `--field`,
  // `--raw-field`, `--input` make the request a POST; pflag takes the value attached to a short
  // flag), which can merge, move a ref, cut a release or dispatch a workflow. A read passes.
  verbEntry(String.raw`gh\s+pr\s+merge\b`, "gh pr merge"),
  verbEntry(String.raw`gh\s+repo\s+sync\b`, "gh repo sync"),
  verbEntry(String.raw`gh\s+alias\s+(?:set|import|delete)\b`, "gh alias"),
  verbEntry(
    String.raw`gh\s+api\s(?:.*\s)?(?:(?:-X\s*|--method(?:=|\s+))(?!GET\b)\S|-[fF]|--(?:field|raw-field|input)(?:=|\s))`,
    "gh api write",
  ),
  verbEntry(String.raw`gh\s+workflow\s+run\b`, "gh workflow run"),
  verbEntry(String.raw`npm\s+publish\b`, "npm publish"),
  verbEntry(String.raw`docker\s+push\b`, "docker push"),
  verbEntry(String.raw`vercel\b`, "vercel"),
  verbEntry(String.raw`netlify\s+deploy\b`, "netlify deploy"),
  verbEntry(String.raw`fly\s+deploy\b`, "fly deploy"),
  verbEntry(String.raw`kubectl\s+(?:apply|rollout)\b`, "kubectl"),
  verbEntry(String.raw`terraform\s+apply\b`, "terraform apply"),
  verbEntry(String.raw`aws\s+deploy\b`, "aws deploy"),
  verbEntry(String.raw`gcloud\s+.*\bdeploy\b`, "gcloud deploy"),
  verbEntry(String.raw`heroku\b`, "heroku"),
  verbEntry(String.raw`ansible-playbook\b`, "ansible-playbook"),
  verbEntry(String.raw`cap\s+\S+\s+deploy\b`, "cap deploy"),
  verbEntry(String.raw`serverless\s+deploy\b`, "serverless deploy"),
  verbEntry(String.raw`sam\s+deploy\b`, "sam deploy"),
];
const PUSH = new RegExp(`${GIT}push\\b(.*)$`);
// Push options that reach more than the branch named: every branch, the mirror, a deletion, a
// prune, the tags, the submodules' remotes. Git takes any unique prefix of a long option (`--tag`,
// `--follow`, `--del`), so a prefix of one of these widens the push too, as does `-d` bundled with
// other short flags (`-fd`).
const PUSH_WIDE = [
  "--all",
  "--mirror",
  "--delete",
  "--prune",
  "--branches",
  "--tags",
  "--follow-tags",
  "--recurse-submodules",
];
function widensPush(word: string): boolean {
  if (!word.startsWith("--")) return /^-[A-Za-z]*d/.test(word);
  // The option's name, as a unique prefix or whole, with its `=value` set aside.
  const [name, value] = word.split("=", 2);
  if (!name || name.length <= 2 || !PUSH_WIDE.some((o) => o.startsWith(name))) return false;
  // `--recurse-submodules=no`, under any prefix of the name, is the one value that does not widen.
  return !("--recurse-submodules".startsWith(name) && value === "no");
}
// The shape of a shell with its script on its input: alone, or with options only (`sh`, `bash -s`,
// `zsh -`), the words behind the lead.
const INTERPRETER_STDIN = new RegExp(String.raw`^(?:\S*/)?${SHELLS}(?:\s+-{1,2}[A-Za-z]*)*$`);
// What the shell reader could not close (a quote, a substitution) the shell would refuse to run;
// the hook denies it as such, since what the line would do cannot be read (security review, rounds
// 12 and 13).
const UNREADABLE = "the guard cannot read";
// The command word must be readable: a tool's name or path. One holding an expansion (`${X}git`,
// `gi$X`, the `${…}` the reader leaves where a substitution stood) or a pattern the shell expands
// (`{git,merge}`, `gi[t]`, `gi?`) is denied as such, since what runs cannot be read here; a path
// whose root is a variable or a substitution (`$HOME/.bun/bin/bun`, `${…}/git-push`) is read by the
// name at its end. `[` and `[[` are the test builtins (security review, rounds 8 and 13).
const VAR_ROOT_PATH = new RegExp(
  String.raw`^(?:\$\{[^}]*\}|\$\w+)(?:/[^\s${EXPANSION_CHARS}${PATTERN_CHARS}}\])]+)+$`,
);
const EXPANSION = new RegExp(`[${EXPANSION_CHARS}]`);
const PATTERN = new RegExp(`[${PATTERN_CHARS}]`);
function commandWordDenial(head: string): string | null {
  const word = /^\S*/.exec(head)?.[0] ?? "";
  if (!word || VAR_ROOT_PATH.test(word) || /^\[\[?$/.test(word)) return null;
  if (EXPANSION.test(word)) return "an expansion in the command position";
  if (PATTERN.test(word)) return "a pattern in the command position";
  return null;
}
// A remote that is not a plain name: a URL, a user@host, a folder, an expansion or a pattern.
const REMOTE_PATH = new RegExp(String.raw`[:/@${EXPANSION_CHARS}${PATTERN_CHARS}}\]]|^\.\.?$`);

/**
 * The tool's name as the patterns spell it: in lower case, since the platform's file system ignores
 * case, and git's dashed form by path (`…/git-core/git-merge`) as `git merge`.
 */
function normalizeTool(command: string): string {
  return command
    .replace(/^\S+/, (word) => word.toLowerCase())
    .replace(/^(\S*\/)?git-(?=[a-z])/, "$1git ");
}

// What a read-only session's piece holds that is not a plain crew command: a substitution (read
// apart by the shell reader into pieces of the walk, `${…}` standing in the word), a here-string, a
// redirect (a token whose text as written starts with an unquoted operator) and, when asked, an
// expansion (an unquoted `$` in a word: its text cannot be read, so it does not run). A piece with
// no command of its own is asked about the first three only: an assignment holding an expansion
// runs nothing, a redirect alone still writes.
function readOnlyShapeDenial({ inner, tokens }: Found, withExpansions = true): string | null {
  if (inner.length) return "a substitution";
  if (tokens.some((t) => HERE_STRING_OPERATOR.test(t.raw))) return "a here-string";
  if (tokens.some((t) => redirectOperator(t.raw) !== undefined)) return "a redirect";
  if (withExpansions && tokens.some((t) => t.expands)) return "an expansion";
  return null;
}

/** The opened-session policy on one command with no shell syntax left in front of it. */
function judgeCommand(command: string, branch: string | null): string | null {
  for (const { re, what } of OPENED_VERBS) if (re.test(command)) return what;
  const push = PUSH.exec(command);
  if (!push) return null;
  if (!branch) return "git push";
  const words = (push[1] ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.some(widensPush)) return "git push";
  const [remote, ...refspecs] = words.filter((w) => !w.startsWith("-"));
  if (!remote || REMOTE_PATH.test(remote)) return "git push";
  const own = new Set([branch, `HEAD:${branch}`, `${branch}:${branch}`]);
  if (refspecs.length === 0 || refspecs.some((r) => !own.has(r))) return "git push";
  return null;
}

/**
 * The verb a session opened by mail may not run, or null. `branch` is the session's own, the one
 * branch it may push: `git push <remote> <own>` (or `HEAD:<own>`), the remote by name (a URL or a
 * path is a repository the opener did not choose), every refspec named being its own, with no
 * option that widens the push. The command line is read as written, through the one walk every
 * rule of the hook reads (`walk`, over the pieces the shell reader gives, the case arms' heads
 * dropped by the reader): each simple command at any depth, behind its lead and without its
 * redirects, with a command or process substitution, a script a runner carries in its quotes
 * (`bash -c "a; b"`), in a here-string (`bash <<< "a"`) or in a here-document a shell reads, a
 * wrapper's string option and `eval`'s, `trap`'s, `find -exec`'s and `watch`'s
 * words judged as commands of their own (security review of SP2c task 3; code-quality review of
 * SP2c task 4, rounds 8 and 9). What cannot be read is denied as such: a quote or a substitution
 * the reader could not close, a command word or a verb that is an expansion or a pattern, a shell
 * with its script on its input. Git's configuration in the environment is read on the whole line's
 * text with its quotes removed, since it belongs to no one piece.
 */
export function openedSessionDenial(
  command: string,
  branch: string | null,
  walked: Walk = walk(command),
): string | null {
  if (walked.unreadable) return `${walked.unreadable} ${UNREADABLE}`;
  if (GIT_CONFIG_ENV.test(command.replace(QUOTES, ""))) return "GIT_CONFIG_* in the environment";
  const pieces = walked.found.map(({ words, handed }) => ({
    text: normalizeTool(words.join(" ")),
    handed,
  }));
  // The verbs first, in every piece (a substitution's inside names the verb that runs: `out=$(git
  // push …)`), then the command words: one that is an expansion or a pattern cannot be read.
  for (const { text, handed } of pieces) {
    if (!text) continue;
    // A shell with its script on its input (`echo … | sh`, `A=x env | sh`, `bash -s < f`): the
    // script cannot be read. One given its script (a here-string, `-c`) hands it on, and the
    // script's own commands are judged as pieces of the walk.
    if (handed === null && INTERPRETER_STDIN.test(text))
      return "an interpreter reading its script from its input";
    const denied = judgeCommand(text, branch);
    if (denied) return denied;
  }
  for (const { text } of pieces) {
    const unreadableWord = text ? commandWordDenial(text) : null;
    if (unreadableWord) return unreadableWord;
  }
  return null;
}

type Decision = ["deny" | "ask", string];

/**
 * The decision on a PowerShell line the hook cannot read: denied where nobody watches, asked otherwise
 * in every policy. Copilot alone has that tool and its adapter answers an ask with a denial, so no
 * person is kept waiting there (ADR 0040).
 */
function unreadableDecision(
  line: { reason: string; asked: string; wayOut: string },
  headless: boolean,
  permissionMode: string | undefined,
): Decision {
  const where = unwatched(headless, permissionMode);
  return where
    ? [
        "deny",
        `Crew: ${line.reason} and no person is watching this session (${where}): ${line.wayOut}`,
      ]
    : ["ask", line.asked];
}
/**
 * Where no person watches the session, named for a reason (`a headless session in default mode`,
 * `bypassPermissions mode`), or null where a person is there to answer a prompt: the one rule the
 * user-only decision and the unreadable line read.
 */
export function unwatched(headless: boolean, permissionMode: string | undefined): string | null {
  const mode = permissionMode ?? "default";
  if (headless) return `a headless session in ${mode} mode`;
  return PROMPTLESS_MODES.has(mode) ? `${mode} mode` : null;
}
/**
 * A user-only command in a session with no person watching (a headless session in any mode, or a
 * mode that shows no prompt) must say so with `--mode <mode>`, so the engine records the agent's
 * decision as the agent's. The flag is read from the same crew command as the verb, never from
 * another. Null means the command may go on to the write rule and, with a person present, to the
 * prompt, which is the user's signature; or, under the policy's `attendedDecisions: relay`, to run
 * with no prompt, the agent relaying the user's yes (ADR 0005). A decision the validator takes
 * under a rule (`--validator`) is checked by the engine, so with a person present there is nothing
 * for them to sign (0.3.0).
 */
function userOnlyDecision(
  command: UserOnly,
  permissionMode: string | undefined,
  headless: boolean,
  policy: Policy,
  line: { text: string; policyTampered: boolean },
): Decision | null {
  const { parsed, policyCommand, presence } = command;
  const flagged = typeof parsed.flags.mode === "string" ? parsed.flags.mode : undefined;
  const mode = permissionMode ?? "default";
  const where = unwatched(headless, permissionMode);
  if (where) {
    // The validator's lowering of a cap, when the policy lets it (finding 122, ADR 0012).
    const [verb, second] = parsed.positional;
    if (verb === "policy" && second === "set" && policy.unattendedPolicyChanges === "validator")
      return unattendedLowering({ parsed, policy, where, mode, flagged, line });
    // A policy command has no unattended form (finding 122): the command refuses --mode by design
    // (ADR 0005), so the answer names the person's way instead of a flag the command refuses.
    if (
      policyCommand &&
      verb === "projects" &&
      (second === "standingE2eSkip" || second === "update")
    )
      return [
        "deny",
        `Crew: no person is watching this session (${where}) and crew projects ${second} writes ${second === "update" ? "the adapters" : "the person's decision"} into every registered project: run it in a session a person watches`,
      ];
    if (policyCommand)
      return [
        "deny",
        `Crew: no person is watching this session (${where}) and the policy is changed by a person alone: edit .crew/policy.json by hand and run crew policy accept in a session a person watches (crew policy set takes no --mode)`,
      ];
    // Files changed outside the engine are accepted by a person alone (item 2026-11-18-013): the
    // command refuses --mode, so the answer names the person's way and no flag to add, as for a
    // policy command (finding 122).
    if (verb === "accept")
      return [
        "deny",
        `Crew: no person is watching this session (${where}) and files changed outside the engine are accepted by a person alone: run crew accept in a session a person watches; nothing is accepted until then.`,
      ];
    if (flagged === mode) return null;
    if (flagged === undefined) {
      return [
        "deny",
        presence
          ? `Crew: no person is watching this session (${where}) and this command records whether a person can answer. Run it again with --mode ${mode}, so the record says nobody was present.`
          : `Crew: no person is watching this session (${where}) and this command records a decision that only the user can take. Run it again with --mode ${mode}, so the record says the agent decided and in which mode.`,
      ];
    }
    return [
      "deny",
      `Crew: this session is ${where}, not ${flagged}; run the command with --mode ${mode}`,
    ];
  }
  if (flagged !== undefined) {
    return [
      "deny",
      `Crew: a person is present (${mode} mode); run the command without --mode so they are asked`,
    ];
  }
  // A presence command decides nothing: with a person there it runs, and the record says so.
  if (presence) return null;
  // A validator's decision is checked by the engine, so a person has nothing to sign; the policy's
  // own commands are never the validator's (finding 128): asked, flag or no flag.
  if (typeof parsed.flags.validator === "string" && !policyCommand) return null;
  if (policy.attendedDecisions === "relay" && !policyCommand) return null;
  return ["ask", "Crew: this command records a decision that only the user can take"];
}

// The one form the validator's policy change takes where nobody watches (ADR 0012): one plain
// command, the key and the value first, then the mode and the rule, nothing around it.
const PLAIN_LOWERING = new RegExp(
  `^crew policy set [\\w.]+ \\d+ --mode (?:dontAsk|bypassPermissions) --validator ${POLICY_CHANGE_RULE}$`,
);

/**
 * `crew policy set` where nobody watches under `unattendedPolicyChanges: validator` (finding 122,
 * ADR 0012). This branch fails closed: letting through is the unsafe answer, so a policy file
 * changed outside the engine, a change `unattendedPolicyChange` refuses, a line that is not the one
 * plain form, or a mode that is not the session's is denied, naming why.
 */
function unattendedLowering(asked: {
  parsed: Parsed;
  policy: Policy;
  /** Why nobody watches: `dontAsk mode`, `a headless session in default mode`. */
  where: string;
  /** The session's permission mode, and the `--mode` the command names. */
  mode: string;
  flagged: string | undefined;
  /** The whole Bash line, and whether the policy file changed outside the engine. */
  line: { text: string; policyTampered: boolean };
}): Decision | null {
  const { parsed, policy, where, mode, flagged, line } = asked;
  const deny = (why: string): Decision => [
    "deny",
    `Crew: no person is watching this session (${where}): ${why}`,
  ];
  if (line.policyTampered)
    return deny(
      "the policy file changed outside the engine; a person accepts it first (crew policy accept)",
    );
  const [, , key, value] = parsed.positional;
  const change = unattendedPolicyChange(policy, key ?? "", value ?? "", {
    rule: parsed.flags.validator,
    remove: parsed.flags.remove === true,
  });
  if ("refused" in change) return deny(change.refused);
  if (!PLAIN_LOWERING.test(line.text.trim()))
    return deny(
      "the validator changes the policy only by one plain crew policy set <cap> <value> --mode <mode> --validator policy-change, nothing before or after it",
    );
  if (flagged !== mode)
    return [
      "deny",
      `Crew: this session is ${where}, not ${flagged}; run the command with --mode ${mode}`,
    ];
  return null;
}

function answer(permissionDecision: "deny" | "ask", reason: string): HookResponse {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision,
      permissionDecisionReason: reason,
    },
  };
}

// The engine's folder, its work folder and an item's folder, as segments (`*`: any item's name).
const ENGINE_FOLDER_FORMS: readonly (readonly string[])[] = [
  [".crew"],
  [".crew", "work"],
  [".crew", "work", "*"],
  // The user's home of every WizardingCode tool and the crew's folder in it: removed or moved, the
  // engine's records go with them (2026-10-25-005 AC-13); a sibling folder is not the engine's.
  [".wizardingcode"],
  [".wizardingcode", "crew"],
];
/**
 * Whether a path word names the engine's folder, its work folder or an item's folder (triage 2j):
 * brace-expanded first, each expansion normalised lexically and read as a glob, its contents as a
 * whole (`/*`, `/**`) read as the folder. A glob names the folder when it can match it, a leading
 * wildcard never matching the leading dot (`.c*` and `.cr?w` do, `*` and `.cache*` do not).
 */
function namesEngineFolder(word: string): boolean {
  return braceExpand(word).some((expanded) => {
    const segments = normalizePathWord(expanded).split("/").filter(Boolean);
    while (segments.length && /^\*\*?$/.test(segments[segments.length - 1] ?? "")) segments.pop();
    return ENGINE_FOLDER_FORMS.some(
      (form) =>
        segments.length >= form.length &&
        form.every((name, k) => {
          const segment = segments[segments.length - form.length + k] ?? "";
          return name === "*" ? segment !== ".." : segmentMatches(segment, name);
        }),
    );
  });
}
/** Whether a word names a path anywhere inside the engine's folder or the user's crew folder (an option's value: a batch file, a log, a backup or partial folder there writes in it). */
function namesInsideEngine(word: string): boolean {
  return (
    namesEngineTarget(word) ||
    braceExpand(word).some((w) =>
      /(?:^|\/)(?:\.crew|\.wizardingcode\/crew)(?:\/|$)/i.test(normalizePathWord(w)),
    )
  );
}
/** Whether a written path word is the engine's folder or one of its files (a copy's or an extraction's destination). */
function namesEngineTarget(word: string): boolean {
  return (
    namesEngineFolder(word) ||
    braceExpand(word).some((w) => ENGINE_FILES.test(normalizePathWord(w)))
  );
}
/**
 * Every option a copying writer is known to take, GNU's and BSD's common ones (judgement round 2):
 * the short letters that take a value and those that do not, the long names that take a value and
 * those that do not. An option outside its writer's table makes the piece read strictly.
 */
interface WriterOptions {
  valued: string;
  flags: string;
  longValued: readonly string[];
  longFlags: readonly string[];
  /** The flags are not listed (a plain writer's table): no option word is checked, so `strict` stays false. */
  unlisted?: true;
}
const CP_OPTIONS: WriterOptions = {
  valued: "tS",
  flags: "abcdfHiIlLnNpPrRsTuvxXZ",
  longValued: ["--target-directory", "--suffix"],
  longFlags: [
    "--archive",
    "--attributes-only",
    "--backup",
    "--copy-contents",
    "--context",
    "--debug",
    "--dereference",
    "--force",
    "--interactive",
    "--keep-directory-symlink",
    "--link",
    "--no-clobber",
    "--no-dereference",
    "--no-preserve",
    "--no-target-directory",
    "--one-file-system",
    "--parents",
    "--preserve",
    "--recursive",
    "--reflink",
    "--remove-destination",
    "--sparse",
    "--strip-trailing-slashes",
    "--symbolic-link",
    "--update",
    "--verbose",
  ],
};
const WRITER_OPTIONS: Record<string, WriterOptions> = {
  cp: CP_OPTIONS,
  mv: {
    valued: "tS",
    flags: "bfhinTuvZ",
    longValued: ["--target-directory", "--suffix"],
    longFlags: [
      "--backup",
      "--context",
      "--debug",
      "--exchange",
      "--force",
      "--interactive",
      "--no-clobber",
      "--no-copy",
      "--no-target-directory",
      "--strip-trailing-slashes",
      "--update",
      "--verbose",
    ],
  },
  install: {
    valued: "BfgmotS",
    flags: "bcCdDMpsTUvZ",
    longValued: [
      "--group",
      "--mode",
      "--owner",
      "--strip-program",
      "--suffix",
      "--target-directory",
    ],
    longFlags: [
      "--backup",
      "--compare",
      "--context",
      "--debug",
      "--directory",
      "--no-target-directory",
      "--preserve-context",
      "--preserve-timestamps",
      "--strip",
      "--verbose",
    ],
  },
  rsync: {
    valued: "@BefMT",
    flags: "0468aAbcCdDEFghHiIJkKlLmnNoOpPqrRsStuUvWxXyz",
    longValued: [
      "--address",
      "--backup-dir",
      "--block-size",
      "--bwlimit",
      "--checksum-choice",
      "--checksum-seed",
      "--chmod",
      "--chown",
      "--compare-dest",
      "--compress-choice",
      "--compress-level",
      "--contimeout",
      "--copy-dest",
      "--debug",
      "--exclude",
      "--exclude-from",
      "--files-from",
      "--filter",
      "--groupmap",
      "--iconv",
      "--include",
      "--include-from",
      "--info",
      "--link-dest",
      "--log-file",
      "--log-file-format",
      "--max-alloc",
      "--max-delete",
      "--max-size",
      "--min-size",
      "--modify-window",
      "--only-write-batch",
      "--out-format",
      "--partial-dir",
      "--password-file",
      "--port",
      "--protocol",
      "--read-batch",
      "--remote-option",
      "--rsh",
      "--rsync-path",
      "--skip-compress",
      "--sockopts",
      "--stop-after",
      "--stop-at",
      "--suffix",
      "--temp-dir",
      "--timeout",
      "--usermap",
      "--write-batch",
    ],
    longFlags: [
      "--8-bit-output",
      "--acls",
      "--append",
      "--append-verify",
      "--archive",
      "--atimes",
      "--backup",
      "--blocking-io",
      "--checksum",
      "--compress",
      "--copy-dirlinks",
      "--copy-links",
      "--copy-unsafe-links",
      "--crtimes",
      "--cvs-exclude",
      "--delay-updates",
      "--delete",
      "--delete-after",
      "--delete-before",
      "--delete-delay",
      "--delete-during",
      "--delete-excluded",
      "--delete-missing-args",
      "--devices",
      "--dirs",
      "--dry-run",
      "--executability",
      "--existing",
      "--fake-super",
      "--force",
      "--from0",
      "--fuzzy",
      "--group",
      "--hard-links",
      "--human-readable",
      "--ignore-errors",
      "--ignore-existing",
      "--ignore-missing-args",
      "--ignore-times",
      "--inplace",
      "--ipv4",
      "--ipv6",
      "--itemize-changes",
      "--keep-dirlinks",
      "--links",
      "--list-only",
      "--mkpath",
      "--no-implied-dirs",
      "--no-motd",
      "--numeric-ids",
      "--old-args",
      "--omit-dir-times",
      "--omit-link-times",
      "--one-file-system",
      "--open-noatime",
      "--owner",
      "--partial",
      "--perms",
      "--preallocate",
      "--progress",
      "--protect-args",
      "--prune-empty-dirs",
      "--quiet",
      "--recursive",
      "--relative",
      "--remove-source-files",
      "--safe-links",
      "--secluded-args",
      "--size-only",
      "--sparse",
      "--specials",
      "--stats",
      "--super",
      "--times",
      "--trust-sender",
      "--update",
      "--verbose",
      "--whole-file",
      "--xattrs",
    ],
  },
};
/** tar's options (GNU's and BSD's common ones); BSD's `-s` takes a pattern, by getopt's rule in a dash cluster. */
const TAR_OPTIONS: WriterOptions = {
  valued: "bCfFgHIKLNsTVX",
  flags: "AacdhijJklmMnoOpPqrRStuUvwWxzZ",
  longValued: [
    "--after-date",
    "--blocking-factor",
    "--checkpoint-action",
    "--directory",
    "--exclude",
    "--exclude-from",
    "--exclude-tag",
    "--exclude-tag-all",
    "--exclude-tag-under",
    "--file",
    "--files-from",
    "--format",
    "--group",
    "--index-file",
    "--info-script",
    "--label",
    "--level",
    "--listed-incremental",
    "--mode",
    "--mtime",
    "--new-volume-script",
    "--newer",
    "--newer-mtime",
    "--owner",
    "--quoting-style",
    "--record-size",
    "--rmt-command",
    "--rsh-command",
    "--strip-components",
    "--suffix",
    "--tape-length",
    "--to-command",
    "--transform",
    "--use-compress-program",
    "--volno-file",
    "--warning",
    "--xform",
  ],
  longFlags: [
    "--absolute-names",
    "--acls",
    "--anchored",
    "--append",
    "--auto-compress",
    "--backup",
    "--block-number",
    "--bzip2",
    "--catenate",
    "--check-links",
    "--checkpoint",
    "--compare",
    "--compress",
    "--concatenate",
    "--confirmation",
    "--create",
    "--delay-directory-restore",
    "--delete",
    "--dereference",
    "--diff",
    "--exclude-backups",
    "--exclude-caches",
    "--exclude-caches-all",
    "--exclude-caches-under",
    "--exclude-vcs",
    "--exclude-vcs-ignores",
    "--extract",
    "--force-local",
    "--full-time",
    "--get",
    "--gunzip",
    "--gzip",
    "--hard-dereference",
    "--ignore-case",
    "--ignore-failed-read",
    "--ignore-zeros",
    "--interactive",
    "--keep-directory-symlink",
    "--keep-newer-files",
    "--keep-old-files",
    "--list",
    "--lzip",
    "--lzma",
    "--lzop",
    "--multi-volume",
    "--no-acls",
    "--no-anchored",
    "--no-delay-directory-restore",
    "--no-ignore-case",
    "--no-null",
    "--no-recursion",
    "--no-same-owner",
    "--no-same-permissions",
    "--no-seek",
    "--no-selinux",
    "--no-unquote",
    "--no-wildcards",
    "--no-xattrs",
    "--null",
    "--numeric-owner",
    "--old-archive",
    "--one-file-system",
    "--overwrite",
    "--overwrite-dir",
    "--portability",
    "--posix",
    "--preserve-order",
    "--preserve-permissions",
    "--recursion",
    "--recursive-unlink",
    "--remove-files",
    "--same-order",
    "--same-owner",
    "--same-permissions",
    "--seek",
    "--selinux",
    "--show-stored-names",
    "--show-transformed-names",
    "--skip-old-files",
    "--sparse",
    "--to-stdout",
    "--totals",
    "--touch",
    "--uncompress",
    "--ungzip",
    "--unlink-first",
    "--unquote",
    "--update",
    "--utc",
    "--verbose",
    "--verify",
    "--wildcards",
    "--xattrs",
    "--xz",
    "--zstd",
  ],
};
/** A long option's full name, by exact name or by a unique prefix (GNU's abbreviations, `--target` for `--target-directory`); null when no name or more than one matches. */
function longName(given: string, options: WriterOptions): string | null {
  const names = [...options.longValued, ...options.longFlags];
  if (names.includes(given)) return given;
  const matches = names.filter((n) => n.startsWith(given));
  return matches.length === 1 ? (matches[0] ?? null) : null;
}
/**
 * A writer's words as its table reads them, the one argument reader of the write rules: its
 * operands (its non-option words, every word after `--`), the values its valued options take (by
 * full name or `-letter`, the last of each), every option value in order, spaced or attached
 * (`--x=value`, whatever the option), and whether any option word stood outside the table
 * (`strict`: the caller that needs it reads the piece with every word as a possible destination).
 */
function readWriter(
  words: string[],
  options: WriterOptions,
): {
  operands: string[];
  values: Map<string, string>;
  optionValues: [string, string][];
  strict: boolean;
} {
  const operands: string[] = [];
  const values = new Map<string, string>();
  const optionValues: [string, string][] = [];
  let strict = false;
  let ended = false;
  const take = (name: string, value: string) => {
    values.set(name, value);
    optionValues.push([name, value]);
  };
  for (let i = 1; i < words.length; i++) {
    const w = words[i] ?? "";
    if (ended || !w.startsWith("-") || w === "-") operands.push(w);
    else if (w === "--") ended = true;
    else if (w.startsWith("--")) {
      const [given = "", value] = w.split(/=(.*)/s, 2);
      const name = longName(given, options);
      if (name === null && !options.unlisted) strict = true;
      if (name !== null && options.longValued.includes(name)) take(name, value ?? words[++i] ?? "");
      else if (value !== undefined) optionValues.push([given, value]);
    } else
      for (let k = 1; k < w.length; k++) {
        const letter = w.charAt(k);
        if (options.valued.includes(letter)) {
          take(`-${letter}`, w.slice(k + 1) || (words[++i] ?? ""));
          break;
        }
        if (!options.flags.includes(letter) && !options.unlisted) strict = true;
      }
  }
  return { operands, values, optionValues, strict };
}
/** The folder `-t` or `--target-directory` names, if either is given. */
function targetDirectory(values: Map<string, string>): string | undefined {
  return values.get("-t") ?? values.get("--target-directory");
}
/** The options that take a value, for the writers whose operands are all written or removed (their flags are not listed, so no `strict` is computed for them). */
const plainWriter = (valued: string, longValued: string[] = []): WriterOptions => ({
  valued,
  flags: "",
  longValued,
  longFlags: [],
  unlisted: true,
});
const PLAIN_WRITERS: Record<string, WriterOptions> = {
  touch: plainWriter("tdr", ["--date", "--reference"]),
  truncate: plainWriter("sr", ["--size", "--reference"]),
  tee: plainWriter(""),
  rm: plainWriter(""),
  rmdir: plainWriter(""),
  chmod: plainWriter("", ["--reference"]),
  chown: plainWriter("", ["--reference"]),
};
/**
 * A command's words for a path test: `withoutLead` drops a trailing `}` from the last word as a
 * group's closing brace, which a brace expansion's own closing (`.{crew,x}`) is not.
 */
function pathWords({ words, tokens }: Found): string[] {
  const last = words.length - 1;
  const kept = withoutRedirects(tokens);
  const written = kept[kept.length - 1];
  const word = words[last];
  if (word === undefined || written === undefined || written === word || !written.startsWith(word))
    return words;
  const count = (c: string) => written.split(c).length - 1;
  return count("{") >= count("}") ? [...words.slice(0, last), written] : words;
}
/** How a simple command reaches a path: removing or moving it, copying or extracting into it, writing it, or naming it as an option's value (a possible destination for the engine's rule, not a write the lane rule reads). */
type WriteKind = "remove" | "copy" | "write" | "value";
/**
 * The paths a simple command writes, removes or moves, as the reader reads its words (triage 2j,
 * 2k, L1): a `>`, `>>`, `&>` redirect's target, tee's files, sed -i's files, the operands of rm,
 * rmdir, mv (both words), chmod and chown, the destination of cp, mv, rsync and install (`-t` or
 * the last operand), touch's and truncate's operands, dd's `of=`, and tar's `-C`/`--directory`
 * when it extracts; for cp, mv, rsync, install and tar, every option value too (judgement round
 * 3), and every word when an option stands outside the writer's table. Nothing is resolved here; a
 * word may be a pattern or an expansion.
 */
function writtenPaths(found: Found): { word: string; kind: WriteKind }[] {
  const { tokens, program } = found;
  const words = pathWords(found);
  const out: { word: string; kind: WriteKind }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const { word, raw } = tokens[i] ?? { word: "", raw: "" };
    const operator = redirectOperator(raw);
    if (operator === undefined || operator.includes("<")) continue;
    const target = raw.length > operator.length ? word.slice(operator.length) : tokens[++i]?.word;
    if (target === undefined || (operator.endsWith("&") && /^(?:\d+|-)$/.test(target))) continue;
    out.push({ word: target, kind: "write" });
  }
  const name = program.toLowerCase();
  const options = WRITER_OPTIONS[name];
  if (options) {
    const { operands, values, optionValues, strict } = readWriter(words, options);
    const target = targetDirectory(values);
    // mv removes both its words; each copying writer writes its destination. An option outside
    // the table reads the piece strictly: every word may be the destination.
    if (name === "mv")
      for (const w of [...operands, ...(target === undefined ? [] : [target])])
        out.push({ word: w, kind: "remove" });
    const destinations = strict
      ? operands
      : [target ?? (operands.length > 1 ? operands[operands.length - 1] : undefined)];
    for (const destination of new Set(destinations))
      if (destination !== undefined) out.push({ word: destination, kind: "copy" });
    for (const [, value] of optionValues) out.push({ word: value, kind: "value" });
  }
  const plain = PLAIN_WRITERS[name];
  if (plain) {
    const { operands } = readWriter(words, plain);
    const kind: WriteKind =
      name === "touch" || name === "truncate" || name === "tee" ? "write" : "remove";
    for (const w of operands) out.push({ word: w, kind });
  }
  if (name === "dd")
    for (const w of words) if (w.startsWith("of=")) out.push({ word: w.slice(3), kind: "write" });
  if (name === "sed")
    out.push(...sedInPlaceFiles(words).map((w) => ({ word: w, kind: "write" as const })));
  if (name === "tar") out.push(...tarExtractPaths(words));
  return out;
}
/** The files `sed -i` edits in place (none without `-i`): its operands after the script, which is the first operand unless `-e` or `-f` gave one; BSD's `-i ''` and `-i .bak` take their suffix. */
function sedInPlaceFiles(words: string[]): string[] {
  const inPlace = words.some((w) => /^-[A-Za-z]*i/.test(w) || w.startsWith("--in-place"));
  if (!inPlace) return [];
  const operands: string[] = [];
  let scripted = false;
  for (let i = 1; i < words.length; i++) {
    const w = words[i] ?? "";
    if (w === "-e" || w === "-f" || w === "--expression" || w === "--file") {
      scripted = true;
      i++;
    } else if (/^--(?:expression|file)=/.test(w) || /^-[A-Za-z]*[ef]./.test(w)) scripted = true;
    else if (w === "-i" && /^(?:$|\.)/.test(words[i + 1] ?? "x")) i++;
    else if (!w.startsWith("-")) operands.push(w);
  }
  return scripted ? operands : operands.slice(1);
}
/**
 * The folders tar extracts into, when it extracts (`-x`, `--extract`, `--get` or a unique prefix of
 * them, or `x` in an old-style first word); none when it creates or lists: `-C dir`, `-Cdir`, `C`
 * in a dash cluster by getopt's rule (`-xC dir`), `--directory[=]dir` or its prefix (`--dir`), and
 * in an old-style first word with no dash (`xfC a.tar dir`) the next free word for each valued
 * letter in the letters' order; every option value besides, but the archive's (`-f`, `--file`), as
 * a possible destination. An option outside tar's table reads the piece strictly: every word may
 * be the folder.
 */
function tarExtractPaths(words: string[]): { word: string; kind: WriteKind }[] {
  const first = words[1] ?? "";
  const oldStyle = /^[A-Za-z]+$/.test(first);
  const extracts =
    (oldStyle && first.includes("x")) ||
    words.some((w) => {
      const name = w.startsWith("--") ? longName(w.split("=")[0] ?? "", TAR_OPTIONS) : null;
      return name === "--extract" || name === "--get" || /^-[A-Za-z]*x/.test(w);
    });
  if (!extracts) return [];
  let rest = words;
  const dirs: string[] = [];
  const oldValues: [string, string][] = [];
  let strict = false;
  if (oldStyle) {
    // The old style's letters take their values from the words after it, in order.
    let next = 2;
    for (const letter of first) {
      if (TAR_OPTIONS.valued.includes(letter)) {
        const value = words[next++];
        if (value === undefined) continue;
        oldValues.push([`-${letter}`, value]);
        if (letter === "C") dirs.push(value);
      } else if (!TAR_OPTIONS.flags.includes(letter)) strict = true;
    }
    rest = [words[0] ?? "", ...words.slice(next)];
  }
  const read = readWriter(rest, TAR_OPTIONS);
  for (const [name, value] of read.values)
    if (name === "-C" || name === "--directory") dirs.push(value);
  const folders = read.strict || strict ? [...dirs, ...read.operands] : dirs;
  return [
    ...folders.map((word) => ({ word, kind: "copy" as const })),
    // The archive an extraction reads is no destination (`tar -xf .crew/a.tar -C /tmp/out`).
    ...[...oldValues, ...read.optionValues]
      .filter(([name]) => name !== "-f" && name !== "--file")
      .map(([, word]) => ({ word, kind: "value" as const })),
  ];
}
/** The names find's patterns are tested against: the engine's folder and its files. */
const ENGINE_NAMES = [
  ".crew",
  "profile.json",
  "policy.json",
  "decisions.json",
  // `.gitignore` is left out (item 2026-12-02-006): as a name it would deny a find of any project's
  // .gitignore; the item's own file is held by its path, as `.crew/.gitignore` is.
  ...PROTECTED_WORK_FILES.map((f) => f.replace(/^.*\//, "")).filter((n) => n !== ".gitignore"),
];
const FIND_PATTERNS = new Set(["-name", "-iname", "-path", "-ipath", "-wholename", "-iwholename"]);
/**
 * Whether a find removes the engine's folder or its files (triage 2k): it holds `-delete`, or an
 * `-exec`, `-execdir`, `-ok` or `-okdir` running rm, mv or cp, and a start path names the folder or
 * a path in it, or a `-name`, `-path` or `-wholename` pattern can name the folder or one of its
 * files (a pattern holding `crew` does), read as find reads it, with no rule for a leading dot.
 */
function findRemovesEngine(words: string[]): boolean {
  const removes =
    words.includes("-delete") ||
    words.some(
      (w, i) =>
        EXEC_ACTION.test(w) &&
        ["rm", "mv", "cp"].includes((words[i + 1] ?? "").replace(/^.*\//, "")),
    );
  if (!removes) return false;
  let i = 1;
  for (; i < words.length && /^-[HLP]$|^-O\d*$|^-D$/.test(words[i] ?? ""); i++)
    if (words[i] === "-D") i++;
  for (; i < words.length && !/^[-(!)]/.test(words[i] ?? ""); i++) {
    const start = words[i] ?? "";
    if (namesEngineTarget(start) || /(?:^|\/)\.crew(?:\/|$)/i.test(normalizePathWord(start)))
      return true;
  }
  return words.some(
    (w, k) =>
      FIND_PATTERNS.has(w) &&
      braceExpand(words[k + 1] ?? "").some(
        (pattern) =>
          /crew/i.test(pattern) || ENGINE_NAMES.some((n) => segmentMatches(pattern, n, false)),
      ),
  );
}
/** Whether a simple command removes or moves the engine's folder, copies or extracts into it or onto one of its files, or finds and removes in it (triage 2j, 2k). */
function writesEngine(found: Found): boolean {
  if (found.program.toLowerCase() === "find" && findRemovesEngine(pathWords(found))) return true;
  // Each word normalised before it is read (AC-13): a segment that climbs back into the engine's
  // folder (`crew-improve/../crew/profile.json`) names the file the text rule does not see.
  return writtenPaths(found).some(({ word, kind }) =>
    kind === "remove"
      ? namesEngineFolder(word) || namesEngineTarget(word)
      : kind === "value"
        ? namesInsideEngine(word)
        : (kind === "copy" || kind === "write") && namesEngineTarget(word),
  );
}
/** A plain cp, rsync or install with no redirect whose destination is not the engine's: an engine file among its sources is read, not written (the source of a copy out of `.crew` stays a read). */
function copiesOut(found: Found): boolean {
  if (!["cp", "rsync", "install"].includes(found.program.toLowerCase())) return false;
  if (found.tokens.some((t) => redirectOperator(t.raw) !== undefined)) return false;
  const targets = writtenPaths(found);
  return targets.length > 0 && !targets.some(({ word }) => namesEngineTarget(word));
}
/** The phase rule on a watched file, for an Edit and for a Bash write alike: on the standard and full routes source files change in the build phase, and in a research item never. */
function beforeBuildDenial(ctx: HookContext): HookResponse | null {
  const work = activeWork(ctx.paths)?.work;
  if (!work) return null;
  // A research item writes no watched file, on any route and in any phase (item 2026-11-29-001):
  // its proof is its answer, and a code change is an item of its own.
  if (kindOfItem(work) === "research")
    return answer(
      "deny",
      `Crew: work ${work.id} is a research item, and a research item changes no code: its answer is .crew/work/${work.id}/answer.md (a change to the code is an item of its own)`,
    );
  if (work.route === "fast" || !isBeforeBuild(work)) return null;
  return answer(
    "deny",
    `Crew: work ${work.id} is in phase ${work.phase} on the ${work.route} route; source files change in the build phase (crew phase ${work.id} next)`,
  );
}
/**
 * Whether a command writes or removes a watched file of this checkout (triage L1, the user's
 * decision of 2026-10-23): a path `writtenPaths` reads (chmod and chown aside), resolved against
 * the session's cwd and watched by the fingerprint's own rule. A word the reader cannot read (a
 * variable, a substitution, find's `{}`, the home) is none, as the cooperative rule covers it.
 */
function writesWatched(ctx: HookContext, cwd: string, found: Found[]): boolean {
  for (const f of found) {
    if (["chmod", "chown"].includes(f.program.toLowerCase())) continue;
    for (const { word, kind } of writtenPaths(f)) {
      if (kind === "value" || !word || /[$`~]|\{\}/.test(word)) continue;
      const abs = canonical(isAbsolute(word) ? word : join(cwd, word));
      const rel = relative(ctx.paths.root, abs).replace(/\\/g, "/");
      if (!rel.startsWith("..") && !isAbsolute(rel) && (rel === "" || isWatched(rel, ctx.profile)))
        return true;
    }
  }
  return false;
}
/**
 * Whether a command line is one crew start and nothing else (triage L2, the security lead's R-4):
 * no `;`, `&&`, `||`, pipe, redirect, substitution or here-document beside it, a `cd <dir> &&`
 * before it excepted. The PostToolUse claims the printed id of such a line only.
 */
export function startsItemAlone(command: string): boolean {
  const rest = command.replace(/^\s*cd\s+(?:"[^"$`\\]*"|'[^']*'|[^\s;&|<>()`$"'\\]+)\s*&&\s*/, "");
  const reading = readCommand(rest);
  const [piece] = reading.pieces;
  if (reading.unclosed || reading.pieces.length !== 1 || !piece) return false;
  if (piece.inner.length || piece.heredocs.length) return false;
  if (piece.tokens.some((t) => redirectOperator(t.raw) !== undefined)) return false;
  const { found } = walk(rest);
  const [crew] = crewCommandsOf(found);
  return (
    found.length === 1 && !!crew && !crew.viaXargs && parse(crew.args).positional[0] === "start"
  );
}

/** Whether a command line holds a crew start, in any spelling the reader reads as crew (session lanes, AC-2 and AC-3). */
export function startsItem(command: string): boolean {
  return crewCommandsOf(walk(command).found).some((c) => parse(c.args).positional[0] === "start");
}

/**
 * The refusal beside a live neighbour (session lanes, AC-3), after every other rule: a check that
 * fails is no neighbour and never skips another rule (the security lead's R-2).
 */
function laneDenial(ctx: HookContext, kind: "edit" | "start" | "bash"): HookResponse | null {
  let first: { id: string; item: string } | undefined;
  try {
    // A session working on an open item of its own is never refused its edits or its Bash writes
    // (its neighbours are named in its context only); a second crew start beside a neighbour is
    // still refused.
    const scan = lane(ctx);
    first = scan.neighbours[0];
    if (first && kind !== "start" && scan.holdsOpenItem) return null;
  } catch {
    return null;
  }
  if (!first) return null;
  return answer(
    "deny",
    `Crew: session ${first.id.slice(0, 8)} is working on ${first.item} in this checkout; start yours in a worktree of your own: call EnterWorktree (Claude Code) or run git worktree add ../<name> -b <branch> and continue there, then crew start`,
  );
}

function pathFromInput(input: Record<string, unknown>): string | null {
  for (const key of ["file_path", "notebook_path", "path"]) {
    const value = input[key];
    if (typeof value === "string" && value) return value;
  }
  return null;
}
/** The single path a Write tool names and every path of `paths` (a runtime adapter's patch), once each. */
function pathsFromInput(input: Record<string, unknown>): string[] {
  const single = pathFromInput(input);
  const listed = Array.isArray(input.paths)
    ? input.paths.filter((p): p is string => typeof p === "string" && p !== "")
    : [];
  return [...new Set([...(single ? [single] : []), ...listed])];
}
/**
 * Whether a PowerShell line names an engine file, read as written, without its quotes and as a
 * POSIX shell reads it, or removes or moves the engine's folder as written or without its quotes
 * (triage 2d): the POSIX write shape knows nothing of Set-Content or Remove-Item.
 */
function namesEngineFile(written: string, unquoted: string, command: string): boolean {
  return (
    ENGINE_FILES.test(written) ||
    ENGINE_FILES.test(unquoted) ||
    ENGINE_FILES.test(command) ||
    (POWERSHELL_REMOVE_OR_MOVE.test(written) &&
      (ENGINE_FOLDER.test(written) || ENGINE_FOLDER.test(unquoted)))
  );
}

/** The git verbs a neighbour may not run while a mode is on (spec, "A neighbour is read-only", E-3). */
const NEIGHBOUR_GIT = new Set([
  "commit",
  "checkout",
  "switch",
  "reset",
  "stash",
  "rebase",
  "cherry-pick",
  "revert",
]);
const GIT_VALUED_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);

/** The git verb and its words in a simple command, or null when it is not git. */
function gitVerb(found: Found): { verb: string; rest: string[] } | null {
  if (basename(found.program) !== "git") return null;
  const words = found.words.slice(1);
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string;
    if (GIT_VALUED_OPTIONS.has(w)) {
      i++;
      continue;
    }
    if (w.startsWith("-")) continue;
    return { verb: w, rest: words.slice(i + 1) };
  }
  return null;
}

/** The neighbour's git command the mode denies, named, or null. */
function neighbourGit(found: Found): string | null {
  const git = gitVerb(found);
  if (!git) return null;
  if (NEIGHBOUR_GIT.has(git.verb)) return `git ${git.verb}`;
  if (
    git.verb === "branch" &&
    git.rest.some((w) => /^-[a-zA-Z]*[fDmM]|^--(force|delete|move)\b/.test(w))
  )
    return `git branch ${git.rest.find((w) => w.startsWith("-"))}`;
  if (git.verb === "worktree" && git.rest[0] === "add") return "git worktree add";
  return null;
}

/** The text of a keyed file after a write tool's call, or null when it cannot be told. */
function writtenText(tool: string, input: Record<string, unknown>, current: string): string | null {
  if (tool === "Write") return typeof input.content === "string" ? input.content : null;
  const apply = (text: string, edit: Record<string, unknown>): string | null => {
    const from = edit.old_string;
    const to = edit.new_string;
    if (typeof from !== "string" || typeof to !== "string") return null;
    return edit.replace_all === true ? text.split(from).join(to) : text.replace(from, () => to);
  };
  if (tool === "Edit") return apply(current, input);
  if (tool === "MultiEdit" && Array.isArray(input.edits)) {
    let text: string | null = current;
    for (const edit of input.edits as Record<string, unknown>[]) {
      if (text === null) return null;
      text = apply(text, edit);
    }
    return text;
  }
  return null;
}

/**
 * The commands a person runs that a turn no person opened may not (spec, "Denials while the mode is
 * on", widened by the person on 2026-12-20 after the security gate's finding): every command the
 * hook reads as the person's (`userOnlyCommand`, a resume that clears a dispute) and `await <id>
 * user`, but `crew decide … --reason`, the agent's own decision under the mode, and a question's
 * record, which says only who was there to answer.
 */
export function heldTurnCommand(ctx: Pick<HookContext, "paths">, args: string[]): string | null {
  const parsed = parse(args);
  const [verb, , sub] = parsed.positional;
  if (verb === "await" && sub === "user") return "crew await <id> user";
  if (verb === "decide" && typeof parsed.flags.reason === "string") return null;
  // Asking for help exempts nothing here: most of these commands read no help word and run.
  const person = userOnlyCommand(parsed, false);
  if ((person && !person.presence) || resumeDecision(ctx, parsed))
    return `crew ${typeof verb === "string" ? verb : "(unreadable)"}`;
  return null;
}

/**
 * A written path that names the home folder the way a shell command does (`~/`, `$HOME/`,
 * `${HOME}/`) read under HOME, so a write to a home file that runs the hook is compared with the
 * protected files like any other; any other `$` or backtick word is left as it is and skipped.
 */
function homeWord(word: string, home: string | undefined): string {
  if (!home) return word;
  const m = /^(?:~|\$HOME|\$\{HOME\})\//.exec(word);
  return m ? join(home, word.slice(m[0].length)) : word;
}

/** What an agent's command does without a session, by its first words; any other call of it starts or continues one. */
const UPKEEP = {
  claude: /^(?:--version|-v|--help|-h|mcp|doctor|logs|plugin (?:list|validate))(?= |$)/,
  opencode: /^(?:--version|-v|--help|-h|mcp|models|stats)(?= |$)/,
  other: /^(?:--version|--help|-h)(?= |$)/,
};
/** The commands that start an agent, of the runtimes the crew installs in and others a machine often has, by command and by package. */
const AGENTS = new Map<string, RegExp>([
  ["claude", UPKEEP.claude],
  ["claude-code", UPKEEP.claude],
  ["opencode", UPKEEP.opencode],
  ["opencode-ai", UPKEEP.opencode],
  ["copilot", UPKEEP.other],
  ["codex", UPKEEP.other],
  ["gemini", UPKEEP.other],
  ["gemini-cli", UPKEEP.other],
  ["cursor-agent", UPKEEP.other],
]);
/** Beside the readers above, programs that search, list, move or name what they are given and run none of it. */
const NAMES_ONLY = new Set(
  "rg egrep fgrep ag ls bat less more file stat echo printf cd mkdir rmdir touch cp mv rm ln chmod sed tree du df find test [ [[ for export which type whereis man ps pgrep pkill kill killall brew".split(
    " ",
  ),
);
/** The package managers, and what each does with a package without running it. */
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn"]);
const INSTALLS = /^(?:i|install|add|remove|rm|uninstall|update|upgrade|up|view|info|why|ls|list)$/;
/** An interpreter's words are a script's own arguments. */
const INTERPRETERS = /^(?:python[\d.]*|ruby|php|perl|pytest|awk)$/;
/** git's commands that run a command they are given or keep one to run later. */
const GIT_RUNS = new Set(["bisect", "rebase", "submodule", "config"]);
/** What parts the words of a text that may hold a command of its own. */
const WORD_BREAK = /[\s;&|()'"`=!\\]+/;
/** Whether a word of a text names an agent, by command, path or package with its version, and starts or continues its session; an address and a folder name none. */
function startsAgent(text: string, cwd: string): boolean {
  const words = text.split(WORD_BREAK).filter((word) => word && !word.includes("://"));
  return words.some((word, i) => {
    const upkeep = AGENTS.get(basename(word).replace(/@[^@]*$/, ""));
    if (!upkeep || upkeep.test(words.slice(i + 1).join(" "))) return false;
    return !(i > 0 && word.includes("/") && isFolder(isAbsolute(word) ? word : join(cwd, word)));
  });
}
function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
/** A shell that takes its commands from its input (`… | sh`), which the hook cannot read. */
const shellFromInput = ({ words, handed }: Found): boolean =>
  handed === null &&
  INTERPRETER_STDIN.test(words.join(" ")) &&
  !words.some((word) => /^--(?:version|help)$/.test(word));
/** Whether a command only reads, names or records its words, and runs none of them. */
function runsNoWord({ piece, program, words }: Found): boolean {
  if (/^\s*command\s+-[vV]/.test(piece)) return true;
  if (program === "gh") return words.find((w, i) => i > 0 && !w.startsWith("-")) !== "copilot";
  if (program === "fd") return !words.some((w) => /^(?:-x|-X|--exec|--exec-batch)$/.test(w));
  if (program === "git")
    return !words.some((w) => GIT_RUNS.has(w) || w === "-c" || w === "--config-env");
  return DATA_READERS.has(program) || NAMES_ONLY.has(program);
}
/** The runtime's hook run by a session (`crew hook prompt`), whatever program is given it. */
const HOOK_RUN = new RegExp(
  `(?:^|[\\s'"])hook\\s(?:.*\\s)?(?:${ENGINE_EVENTS.join("|")})(?![\\w-])`,
);
function runsHook(found: Found): boolean {
  const crew = crewArgs(found.words);
  if (crew) return crew[0] === "hook";
  return !runsNoWord(found) && HOOK_RUN.test(found.words.join(" "));
}
/**
 * Whether a command starts or continues an agent's session. The agent is looked for in every word
 * and text of every program, so a launcher nobody listed is read too, but for what is known not to
 * run it: a reader's words, a package installed, a script's own arguments, the crew's own words.
 */
function runsAgent(found: Found, cwd: string): boolean {
  const { program, words } = found;
  if (runsNoWord(found) || crewArgs(words) || INTERPRETERS.test(program)) return false;
  const [, first = ""] = words.filter((w, i) => i === 0 || !w.startsWith("-"));
  if (PACKAGE_MANAGERS.has(program) && INSTALLS.test(first)) return false;
  // git with a configuration of its own, whose value may be an alias that runs a command.
  if (program === "git" && !words.some((w) => GIT_RUNS.has(w)))
    return words.some(
      (w, i) => /^(?:-c|--config-env)$/.test(words[i - 1] ?? "") && startsAgent(w, cwd),
    );
  const runner = runnerTarget(words);
  // `bun x` and `bun exec` are given a command, `bun run` a script's name or a program's; any other
  // form of a JavaScript runner is given a script, whose words are its own.
  if (runner?.kind === "js") {
    const verb = words[runner.at] ?? "";
    const target =
      verb === "run" ? (words[runnerOptions(words, "js", runner.at + 1).end] ?? "") : verb;
    if (verb !== "x" && verb !== "exec" && !AGENTS.has(basename(target))) return false;
  }
  return startsAgent(words.join(" "), cwd);
}

/** Claude Code's tools that schedule a prompt of the session's own. */
const SCHEDULERS = new Set(["CronCreate", "ScheduleWakeup"]);
/** Code for OpenCode 2's `execute` tool that can reach its session tools or its schedules: the two names they hang from, however the code takes them apart. */
const SESSIONS_IN_CODE = /\b(?:opencode|automation)\b/;

/**
 * The Persistent mode's denials (item 2026-12-18-001), in every session of the checkout while the
 * index names a mode on: publishing, writes to the files that run the hook, the neighbour's writes
 * and branch commands, a person's commands in any turn that is not a person's, what would open a
 * person's turn elsewhere (a scheduled prompt, an agent's session from the shell, `execute` code
 * that names one, the runtime's own hook), and the block round's commands outside the owner. Read by the payload's session id alone. Null when nothing is denied.
 */
function persistentDenial(
  ctx: HookContext,
  tool: string,
  input: Record<string, unknown>,
  cwd: string,
): HookResponse | null {
  const index = readIndex(ctx.paths);
  if (!index?.on) return null;
  const owner = index.owner === ctx.sessionId;
  const mode = `Crew: the Persistent mode of ${index.item} is on`;
  const off = `a person runs it once the mode is off (crew persistent ${index.item} off)`;
  const files = protectedFiles({
    root: ctx.paths.root,
    home: ctx.env.HOME,
    plugin: pluginRoot(),
    pathEnv: ctx.env.PATH,
  });
  const byPath = new Map(files.map((f) => [f.path, f]));
  const hookFile = (path: string) =>
    `${mode}: ${path} decides whether the crew's hook runs, so it is not written while the mode is on; ${off}`;
  // The owner is out of a person's turn once a hold opened it; any other session is in one only
  // after a person's prompt, which a child session of OpenCode 2 never gets (AC-43).
  const unattended = notAPersonsTurn(ctx.paths, index, ctx.sessionId);
  // What would open a person's turn with nobody there: denied to the owner in any turn, and to any
  // other session in a turn that is not a person's.
  const opensNoTurn = owner || unattended;
  const who = owner ? "its owner" : "a session with no person's prompt";
  // A scheduled prompt fires with nothing that tells it from the person's (measured on Claude Code
  // 2.1.354).
  if (opensNoTurn && SCHEDULERS.has(tool))
    return answer(
      "deny",
      `${mode}: ${who} schedules no prompt, since a scheduled prompt would read as the person's; go on with the item in this turn`,
    );
  if (opensNoTurn && tool === "execute" && SESSIONS_IN_CODE.test(String(input.code ?? "")))
    return answer(
      "deny",
      `${mode}: ${who} starts, prompts and schedules no session from code, since what that session is told would pass for the person's word; go on with the item in this turn`,
    );
  // A write tool alone: every runtime's patch tool reaches here as Write or Edit, and reading,
  // a search or a listing stays allowed in every session (spec, "Denials while the mode is on").
  if (WRITE_TOOLS.has(tool)) {
    for (const path of pathsFromInput(input)) {
      const abs = canonical(isAbsolute(path) ? path : join(cwd, path));
      const file = byPath.get(abs);
      if (file) {
        if (!file.keys) return answer("deny", hookFile(path));
        const current = readText(abs);
        const after = writtenText(tool, input, current ?? "");
        if (
          after === null ||
          protectedKeys(after, file.keys) !== protectedKeys(current ?? "{}", file.keys)
        )
          return answer("deny", hookFile(path));
      }
      if (!owner) {
        const rel = relative(ctx.paths.root, abs).replace(/\\/g, "/");
        if (rel !== "" && !rel.startsWith("..") && !isAbsolute(rel) && isWatched(rel, ctx.profile))
          return answer(
            "deny",
            `${mode} in session ${index.owner ?? "(not bound yet)"}; this session is read-only while it is on: ${path} is a watched file`,
          );
      }
    }
    return null;
  }
  if (tool !== "Bash") return null;
  const command = typeof input.command === "string" ? input.command : "";
  const walked = walk(command, true);
  // A session continued from the owner's shell takes a prompt under the owner's id, and a fresh
  // one reads what it is told as a person's prompt (AC-43).
  if (
    opensNoTurn &&
    (walked.found.some((f) => runsAgent(f, cwd)) ||
      (walked.found.some((f) => unreadProgram(f.words) !== null || shellFromInput(f)) &&
        startsAgent(command, cwd)))
  )
    return answer(
      "deny",
      `${mode}: ${who} starts and continues no agent session from its shell, since what that session is told would pass for the person's word; go on with the item in this turn, its roles through the runtime's own tool`,
    );
  for (const { words } of walked.found) {
    const text = normalizeTool(words.join(" "));
    const what = text ? judgeCommand(text, null) : null;
    if (what) return answer("deny", `${mode}: ${what} is denied; ${off}`);
  }
  for (const f of walked.found)
    for (const { word, kind } of writtenPaths(f)) {
      if (kind === "value" || !word) continue;
      const path = homeWord(word, ctx.env.HOME);
      if (/[$`~]|\{\}/.test(path)) continue;
      const abs = canonical(isAbsolute(path) ? path : join(cwd, path));
      if (byPath.has(abs)) return answer("deny", hookFile(word));
    }
  if (!owner) {
    const neighbour = `${mode} in session ${index.owner ?? "(not bound yet)"}; this session is read-only while it is on`;
    if (writesWatched(ctx, cwd, walked.found))
      return answer("deny", `${neighbour}: the command writes a watched file`);
    for (const f of walked.found) {
      const git = neighbourGit(f);
      if (git) return answer("deny", `${neighbour}: ${git} is denied`);
    }
  }
  // Run by a session, the runtime's hook could mark its turn as a person's.
  if (walked.found.some(runsHook)) return answer("deny", HOOK_VERB_REASON);
  const crew = crewCommandsOf(walked.found);
  for (const { args } of crew) {
    const parsed = parse(args);
    const [verb, , sub] = parsed.positional;
    if (
      !owner &&
      verb === "debate" &&
      ((sub === "open" && parsed.flags.block !== undefined) ||
        (sub === "close" && parsed.flags.ruling !== undefined))
    )
      return answer(
        "deny",
        `${mode}: a block round is run by the mode's owner session (${index.owner ?? "not bound yet"}) alone`,
      );
  }
  if (unattended) {
    const here = owner ? "this is a held turn, not a person's" : "this is no person's turn";
    // A program the hook cannot read could be any command, a person's among them: with nobody
    // watching it is denied (D-12).
    const unread = walked.found
      .map((f) => unreadProgram(f.words) ?? (shellFromInput(f) ? `${f.program} is given` : null))
      .find((w) => w !== null);
    if (unread)
      return answer(
        "deny",
        `${mode} and ${here}: the hook cannot read the program ${unread}; run the command by its name`,
      );
    for (const { args } of crew) {
      const held = heldTurnCommand(ctx, args);
      if (held)
        return answer(
          "deny",
          `${mode} and ${here}: ${held} is a person's command; go on with the item, and say what needs the person in the account`,
        );
    }
  }
  return null;
}

/**
 * `crew decide … --reason` (item 2026-12-18-001): let through for the Persistent mode's owner, by
 * the payload's session id, never by the command line's variables; denied in any other session and
 * with the mode off. Null for any other command.
 */
function persistentDecision(ctx: HookContext, args: string[]): Decision | "allow" | null {
  const parsed = parse(args);
  if (parsed.positional[0] !== "decide" || parsed.flags.reason === undefined) return null;
  let index: ReturnType<typeof readIndex> = null;
  try {
    index = readIndex(ctx.paths);
  } catch {
    index = null;
  }
  if (index?.on && index.owner === ctx.sessionId && parsed.positional[1] === index.item)
    return "allow";
  return [
    "deny",
    "Crew: crew decide --reason records an agent's decision under the Persistent mode, from its owner session alone: relay the person's answer without --reason",
  ];
}

/**
 * The permission mode the call carried, kept on the session when it changed (item 2026-12-18-001):
 * the owner's Stop reads it when the Stop's own payload names none. A write only on a change.
 */
function notePermissionMode(ctx: HookContext, mode: string | undefined): void {
  if (mode === undefined) return;
  try {
    if (loadState(ctx.paths).sessions[ctx.sessionId]?.permissionMode === mode) return;
    updateSession(ctx.paths, ctx.sessionId, (session) => {
      session.permissionMode = mode;
    });
  } catch {
    // no mode recorded: the Stop reads its own payload's
  }
}

/** The decision on one crew command, from its parsed words: a person's, by the policy, or null. */
function crewDecision(
  ctx: HookContext,
  payload: HookPayload,
  text: string,
  parsed: Parsed,
): Decision | null {
  const userOnly = userOnlyCommand(parsed) ?? resumeDecision(ctx, parsed);
  if (!userOnly) return null;
  const mode = payload.permission_mode;
  return (
    auditApproval(parsed, mode, ctx.headless, ctx.policy) ??
    persistentSwitch(parsed, mode, ctx.headless, ctx.policy) ??
    knowledgeUnmark(parsed, mode, ctx.headless, ctx.policy) ??
    specReviewSigned(parsed, mode, ctx.headless, ctx.policy) ??
    journeySigned(parsed, mode, ctx.headless, ctx.policy) ??
    sourcesRecorded(parsed, mode, ctx.headless, ctx.policy) ??
    userOnlyDecision(userOnly, mode, ctx.headless, ctx.policy, {
      text,
      policyTampered: loadPolicy(ctx.paths).tampered,
    })
  );
}

export function onPreToolUse(ctx: HookContext, payload: HookPayload): HookResponse {
  notePermissionMode(ctx, payload.permission_mode);
  const tool = payload.tool_name ?? "";
  const input = payload.tool_input ?? {};
  // The Persistent mode's index, read first on every call: the read rewrites an index left on
  // beside its ended item (item 2026-12-18-001), so no failed write keeps the denials on; a mode
  // on denies what its rules deny, before any other rule lets the call through.
  try {
    const denied = persistentDenial(ctx, tool, input, payload.cwd ?? ctx.paths.root);
    if (denied) return denied;
  } catch {
    // no index read: no mode applies to this call
  }
  // A Playwright MCP server's tool (item 2026-12-03-002): the sources' terms for every caller, and the
  // researcher's allowlist; any other caller's browser call is no concern of the hook's.
  const browser = browserTool(tool);
  if (browser !== null) {
    const refused =
      browserNavigationRefusal(browser, input) ??
      (roleOf(payload.agent_type) === "researcher"
        ? researcherBrowserRefusal(browser, input)
        : null);
    return refused ? answer("deny", refused) : {};
  }
  if (tool === "Agent") {
    // A role of this plugin launched: recorded as working until its SubagentStop (SP7 §14). Nothing
    // is ever denied here; a record that fails leaves the hook open like every other.
    const role = roleOf(typeof input.subagent_type === "string" ? input.subagent_type : undefined);
    if (!role) return {};
    const description = typeof input.description === "string" ? input.description : undefined;
    recordWorking(ctx.paths, {
      agent: role,
      team: teamOf(role),
      since: nowIso(),
      sessionId: ctx.sessionId,
      ...(description === undefined ? {} : { description }),
    });
    return {};
  }
  if (WRITE_TOOLS.has(tool)) {
    // Every path the call names (a runtime's patch carries several, SP6 Task 4): one engine-owned
    // path denies the call naming it; one watched path before build is the phase rule's.
    const paths = pathsFromInput(input);
    if (!paths.length) return {};
    let watched = false;
    // The repository's other worktrees, read once for the call (triage L3).
    const worktrees = worktreeRoots(ctx.paths.root);
    for (const filePath of paths) {
      const abs = canonical(isAbsolute(filePath) ? filePath : join(ctx.paths.root, filePath));
      // A journey's session writes in its worktree alone: the crew's protection would leave the home
      // and the main repository's hooks open to a session nobody watches (ADR 0020).
      if (ctx.journeyId) {
        const inside = relative(canonical(ctx.paths.root), abs);
        if (inside.startsWith("..") || isAbsolute(inside))
          return answer(
            "deny",
            `Crew: this session works on ${ctx.openedBy} and writes in its worktree alone: ${filePath} is denied`,
          );
      }
      if (isProtectedPath(ctx.paths, abs, worktrees)) {
        return answer(
          "deny",
          `Crew: ${filePath} is maintained by the engine and is changed through the crew command`,
        );
      }
      const rel = relative(ctx.paths.root, abs).replace(/\\/g, "/");
      if (rel !== "" && !rel.startsWith("..") && isWatched(rel, ctx.profile)) watched = true;
    }
    if (!watched) return {};
    return beforeBuildDenial(ctx) ?? laneDenial(ctx, "edit") ?? {};
  }
  // A site whose terms forbid automated reading (item 2026-12-02-004): no WebFetch reads it, whoever
  // calls it; a session that read it for a role would reach what the terms forbid.
  if (tool === "WebFetch") {
    const refused = termsRefusal(typeof input.url === "string" ? input.url : "");
    return refused ? answer("deny", refused) : {};
  }
  // The researcher's Bash (item 2026-12-01-005): one read-only command of its allowlist, or a deny;
  // an allowed command then meets the session's rules like any other.
  if (tool === "Bash" && roleOf(payload.agent_type) === "researcher") {
    const command = typeof input.command === "string" ? input.command : "";
    const refused = researcherCommandRefusal(command);
    if (refused) return answer("deny", refused);
  }
  if (tool === "Bash") {
    const written = typeof input.command === "string" ? input.command : "";
    // A PowerShell command (Copilot's `powershell`, read by the runtime adapter with `shell`): the
    // POSIX write shape knows nothing of Set-Content, Out-File or Remove-Item, so a command that
    // names an engine file at all, with either separator, is denied (SP6 Task 4, the security
    // lead's return), and the hook verb in PowerShell's own shapes with it. Then the line goes on
    // to the command rules as a POSIX shell would read it (judgement round 2): a person's decision
    // or an opened session's merge through powershell is read as through bash.
    const powershell = input.shell === "powershell";
    const command = powershell ? powershellAsPosix(written) : written;
    if (powershell) {
      // The written line is read with its quotes gone too, so a protected path glued to a closing
      // quote (`"C:/repo/.crew"/work/x`) is denied whatever PowerShell makes of the glue.
      const unquoted = written.replace(/["']/g, "");
      if (namesEngineFile(written, unquoted, command))
        return answer(
          "deny",
          "Crew: files under .crew/ and ~/.wizardingcode/crew that the engine owns are written only by the crew command",
        );
      if (POWERSHELL_HOOK.test(written)) return answer("deny", HOOK_VERB_REASON);
    }
    // A session opened by mail never merges or deploys (SP2c §10): the rule holds from the first
    // command, before any item exists, since the opener sets the variables. The branch it may
    // push is the one the opener pinned, never whatever HEAD says now (a checkout would choose
    // it); with none pinned, no push passes (security review, round 2). The command line goes
    // whole, its substitutions read before its cut (security review, round 12).
    // One walk of the line serves every rule below.
    const walked = walk(command);
    const { found } = walked;
    const crewCommands = crewCommandsOf(found);
    // The PowerShell line the hook cannot read (judgement rounds 5 onwards, hooks/powershell.ts), in
    // its order: a mark that hides the text, a crew program at a command position the walker did
    // not read, a comma in a crew command's word, an evaluator the rewrite did not fold, a crew
    // word inside a string of a piece the walker neither read as crew nor handed on, a hand-on the
    // rewrite did not fold, and the crew word anywhere else in such a piece. Denied in an opened
    // session; a hidden line is denied where nobody watches before the walker's words are trusted;
    // the ask, and the crew case, come at the end after every deny, in every policy.
    const unreadable = powershell ? unreadablePowershell(written, command, found) : null;
    // The hook verb runs from a runtime's hook configuration alone (SP6 Task 4): a session that ran
    // it by hand could declare the runtime its item was observed under.
    if (crewCommands.some((c) => c.args[0] === "hook")) return answer("deny", HOOK_VERB_REASON);
    if (ctx.openedBy) {
      const cleanedCommand = command.replace(QUOTES, "");
      const opened = ctx.journeyId
        ? `Crew: this session works on ${ctx.openedBy}`
        : `Crew: this session was opened by mail (${ctx.openedBy})`;
      const never = `${opened} and never merges, pushes to another branch, releases or deploys`;
      const ending = ctx.journeyId
        ? 'what it cannot do waits for the person: crew journey part <id> wait P-n --reason "<why>"'
        : `it ends with crew mail reply ${ctx.openedBy} --branch ${ctx.openedBranch ?? "<branch>"} --item <child id>`;
      if (unreadable)
        return answer("deny", `${opened} and ${unreadable.reason} is denied: ${unreadable.wayOut}`);
      const variables = `${opened} and the opener's variables are not its to change`;
      // The opener's variables first: the rules below read them from the hook's environment. A
      // name anywhere in the line; then each piece the walk found, its text with the quotes gone,
      // and the names env unsets in its lead as the word reader took them.
      const named = OPENER_VAR.exec(cleanedCommand)?.[0];
      if (named) return answer("deny", `${variables}: ${named} is denied`);
      for (const { piece, unsets } of found) {
        const what =
          variableDenial(piece.replace(QUOTES, "")) ??
          (unsets.length && unreadableNames(unsets.join(" ")) ? "env -u" : null);
        if (what) return answer("deny", `${variables}: ${what} is denied`);
      }
      const denied = openedSessionDenial(command, ctx.openedBranch, walked);
      if (denied) return answer("deny", `${never}: ${denied} is denied; ${ending}`);
      // Every command of the table of acting commands, whatever the policy's key (ADR 0026); a tool
      // of a database's data only where the project turned the key on (item 2026-11-27-002).
      const [acting] = actingIn(found, ctx.policy.actingCommands === "ask");
      if (acting) return answer("deny", `${never}: ${acting} is denied; ${ending}`);
      // The session stays in its checkout: a change of directory that leaves it (an absolute path,
      // the home, a parent, a target the hook cannot read, no target at all; through `eval`, a
      // shell's script or a `CDPATH` too) and any word that names the engine's folder (the user's
      // crew folder, `~/.wizardingcode`, by its name, an assignment's value included) are denied,
      // since the engine's records there are not its to reach; so is a word the hook cannot read
      // as a path (a pattern or an expansion under an absolute path, the home, a parent or an
      // expansion), which may reach that folder. The words are read as the shell hands them, quotes
      // and escapes gone, in every simple command at any depth; a command line handed on (a shell's
      // script, a here-string a shell reads) is read as its own simple commands, not as one word.
      const stays = `${opened} and stays in its checkout`;
      for (const { program, words, handed, tokens } of found) {
        if (program === "cd" || program === "pushd") {
          const target = words.slice(1).find((w) => !w.startsWith("-")) ?? "";
          if (!target || /^[/~$`-]|^\.\.(?:\/|$)|\.\.\//.test(target) || /[*?[{(]/.test(target))
            return answer("deny", `${stays}: ${[program, ...words.slice(1)].join(" ")} is denied`);
        }
        if (tokens.some((t) => /^CDPATH\+?=/.test(t.word)))
          return answer("deny", `${stays}: CDPATH is denied`);
        const named = tokens
          .filter(
            (t) => handed === null || (t.word !== handed && !HERE_STRING_OPERATOR.test(t.raw)),
          )
          .map((t) => t.word)
          .flatMap((w) => (ASSIGNMENT.test(w) ? [w, w.slice(w.indexOf("=") + 1)] : [w]));
        for (const w of named) {
          // The engine's folder as the paths give it, ended by a separator or the word's end (a
          // sibling such as `<home>/crew-improve` is another tool's, AC-13), and the WizardingCode
          // home by its name, whole: an opened session stays in its checkout and reaches none of it.
          const path = normalizePathWord(w);
          const at = path.indexOf(ctx.paths.userDir);
          const namesUserDir =
            at >= 0 &&
            (path.length === at + ctx.paths.userDir.length ||
              path[at + ctx.paths.userDir.length] === "/");
          if (namesUserDir || /(?:^|\/)\.wizardingcode(?:\/|$)/.test(path))
            return answer("deny", `${stays}: the engine's folder ${w} is denied`);
          if (unreadablePath(w))
            return answer(
              "deny",
              `${stays}: ${w} cannot be read and may reach the engine's folder; it is denied`,
            );
        }
      }
      // Crew's verbs no opened session runs, read as the CLI parses them (a flag that takes a value
      // takes the next word), in every crew command the line holds: a merge of a task, a task of
      // its own or its drop (finding 30), a stop of the project's sessions, the approval of a
      // full-route spec, which waits for a person (AC-5).
      for (const { args } of crewCommands) {
        const { positional } = parse(args);
        const verb = positional[0];
        if (verb === "task" && positional.includes("merge"))
          return answer("deny", `${never}: crew task merge is denied; ${ending}`);
        if (verb === "task" && positional.includes("open"))
          return answer(
            "deny",
            `${opened} and opens no tasks of its own: crew task open is denied`,
          );
        if (verb === "task" && positional.includes("drop"))
          return answer("deny", `${opened} and drops no tasks: crew task drop is denied`);
        if (verb === "mail" && positional[1] === "stop")
          return answer("deny", `${opened} and stops no sessions: crew mail stop is denied`);
        if (verb === "approve") {
          const id = positional[1];
          // An id the text cannot read, or one naming no item, may be a full-route item's: the
          // decision waits for a person as a full-route spec's does (finding 30); a read-only session
          // denies every approve below, with its own reason.
          const work =
            id === undefined || UNREADABLE_VERB.test(id) ? null : loadWork(ctx.paths, id).work;
          if (!work && ctx.openedMode !== "read-only")
            return answer(
              "deny",
              `${opened} and a spec it cannot read waits for a person: crew approve ${id ?? ""} is denied; run crew await ${id ?? "<id>"} user and end the turn`,
            );
          if (work?.route === "full")
            return answer(
              "deny",
              `${opened} and a full-route spec waits for a person: crew approve ${id} is denied; run crew await ${id} user and end the turn`,
            );
        }
      }
      // A read-only session reads with its tools and replies, nothing else (SP2c §10): the opener's
      // allow-list keeps every Bash command but crew out, and the hook holds the same line, since
      // the destination's settings may allow more. Each simple command is a plain crew command
      // (no shell given a script, no substitution, no redirect, no expansion) with a reading verb.
      if (ctx.openedMode === "read-only") {
        const readOnly = `Crew: this read-only session was opened by mail (${ctx.openedBy})`;
        const reads = `it reads with the Read, Grep and Glob tools and ends with crew mail reply ${ctx.openedBy} "<text>"`;
        const runsNo = `${readOnly} and runs no shell command but crew`;
        for (const current of found) {
          const { program, args, firstWrapper } = current;
          if (!args) {
            // A program that is not crew; a lead with nothing behind it (`env`, `timeout 5`) or a
            // wrapper given its command as a string (`flock f -c "…"`), named by the lead's first
            // wrapper; a piece of assignments, keywords or brackets alone runs nothing, unless it
            // carries a redirect, a here-string or a substitution, which write or run on their own.
            const lead = program || firstWrapper;
            const bare = lead ? null : readOnlyShapeDenial(current, false);
            if (bare) return answer("deny", `${runsNo}: ${bare} is denied; ${reads}`);
            if (!lead) continue;
            return answer("deny", `${runsNo}: ${lead} is denied; ${reads}`);
          }
          // The shape of the crew command, read from the same piece the walk judged: a substitution
          // it read apart, a here-string, a redirect, an expansion.
          const shape = readOnlyShapeDenial(current);
          if (shape) return answer("deny", `${runsNo}: ${shape} is denied; ${reads}`);
          const [verb, second] = parse(args).positional;
          const allowed =
            !verb ||
            READ_ONLY_VERBS.has(verb) ||
            (verb === "mail" && (!second || READ_ONLY_MAIL.has(second)));
          if (!allowed)
            return answer(
              "deny",
              `${readOnly} and may only read and reply: crew ${verb}${verb === "mail" && second ? ` ${second}` : ""} is denied; it ends with crew mail reply ${ctx.openedBy} "<text>"`,
            );
        }
      }
    }
    // A user-only crew command, wherever it stands in the line (behind a wrapper, in a shell's
    // script, in a substitution), is judged from its own words. Crew with its words on xargs'
    // input cannot be read, in any session. A deny anywhere wins over an ask.
    // A PowerShell line whose text is hidden from the reader (judgement rounds 9 and 10) is denied
    // here where nobody watches, before the commands the walker could read are trusted, since its
    // words may be anything; its ask comes at the end, after every deny the read commands earn.
    if (unreadable?.hidden) {
      const decided = unreadableDecision(unreadable, ctx.headless, payload.permission_mode);
      if (decided[0] === "deny") return answer(...decided);
    }
    let asked: Decision | null = null;
    let unread: string | null = null;
    for (const { args, viaXargs } of crewCommands) {
      if (viaXargs)
        return answer(
          "deny",
          "Crew: a crew command whose words come from xargs' input cannot be read; write the command out",
        );
      // An agent's decision under the Persistent mode (item 2026-12-18-001): the owner's, by the
      // payload's session id, under any policy and permission mode; anyone else's is denied.
      const agentDecision = persistentDecision(ctx, args);
      if (agentDecision === "allow") continue;
      if (agentDecision) return answer(...agentDecision);
      const parsed = parse(args);
      const decided = crewDecision(ctx, payload, command, parsed);
      if (decided?.[0] === "deny") return answer(...decided);
      // Asked only because a word was not read: the person would read the same word, so the line
      // goes back to the agent, after every deny the line earns.
      if (decided && !crewDecision(ctx, payload, command, readPlainly(parsed)))
        unread ??= unreadCrewLine(args, parsed);
      asked ??= decided;
    }
    // A command that can deploy, apply, destroy or publish is a person's decision where the
    // project's policy says so (ADR 0026): denied at once where nobody is present, asked at the end
    // where a person is, after every deny the line earns. A line the hook could not read is
    // answered by its own rule below, the table not consulted.
    if (ctx.policy.actingCommands === "ask" && !ctx.openedBy && !unreadable && !walked.unreadable) {
      const acting = actingIn(found);
      if (acting.length) {
        const list = actingList(acting);
        const nobody = unwatched(ctx.headless, payload.permission_mode);
        if (nobody) return answer("deny", actingDeny(list, nobody));
        asked = ["ask", asked ? `${asked[1]} ${actingAsk(list)}` : actingAsk(list)];
      }
    }
    // Each simple command is judged on its own: an engine file named in one and a write verb in
    // another are not a write (finding 2 of the real-use phase). A plain copy whose destination is
    // not the engine's reads its sources (triage 2k).
    const readCopies = new Set(found.filter(copiesOut).map((f) => f.piece));
    for (const piece of judgedTexts(readCommand(command).pieces)) {
      // No exemption for crew command lines: `crew x; echo > .crew/...` is two simple commands, and no crew command names a protected path.
      if (
        (ENGINE_FILES.test(piece) && WRITE_SHAPE.test(piece) && !readCopies.has(piece)) ||
        (ENGINE_FOLDER.test(piece) && REMOVE_OR_MOVE.test(piece)) ||
        (OPAQUE_REDIRECT.test(piece) && ENGINE_FILES.test(command))
      ) {
        return answer(
          "deny",
          "Crew: files under .crew/ and ~/.wizardingcode/crew that the engine owns are written only by the crew command",
        );
      }
    }
    // The words of every simple command, read as the shell reads them: the engine's folder in its
    // lexical forms (a doubled separator, a `.` or `seg/..` segment, a brace expansion, a glob)
    // removed or moved, a copy or an extraction into it, a find that removes in it (triage 2j, 2k).
    if (found.some(writesEngine))
      return answer(
        "deny",
        "Crew: files under .crew/ and ~/.wizardingcode/crew that the engine owns are written only by the crew command",
      );
    // The PowerShell line the hook cannot read (judgement rounds 6 onwards): asked after every
    // deny above, in every policy, which Copilot's adapter answers as a deny (ADR 0040); no `--mode` can be read from
    // it, so where nobody watches it is denied until written plainly.
    if (unreadable)
      return answer(...unreadableDecision(unreadable, ctx.headless, payload.permission_mode));
    // A line the reader could not close (a quote, a substitution, an expansion, or one nested past
    // what it reads) goes back to the agent in any session, whatever its text says: the shell
    // refuses such a line or runs what the hook could not see, and the user-only rule above only
    // reads what was. Where no person watches (a headless session, a promptless mode) it is denied,
    // as a user-only decision is; a deny above still wins (risk and security reviews, rounds 15 and
    // 16).
    if (walked.unreadable) {
      const what = `${walked.unreadable} ${UNREADABLE}: the shell refuses such a line or runs what the hook could not see`;
      const where = unwatched(ctx.headless, payload.permission_mode);
      if (where)
        return answer(
          "deny",
          `Crew: ${what}, and no person is watching this session (${where}); write the command so that the hook can read it`,
        );
      return answer(
        "deny",
        `Crew: ${what}. It does not run and nobody is asked: write it out plainly, with every quote and substitution closed`,
      );
    }
    // A Bash write to a watched file beside a live neighbour holding an open item is refused as an
    // edit is (triage L1); a check that fails is no write.
    let writes = false;
    try {
      writes = writesWatched(ctx, payload.cwd ?? ctx.paths.root, found);
    } catch {
      // no write read: the cooperative rule covers it
    }
    if (writes) {
      // The phase rule first, as for an Edit (finding 202: the same write through Bash went through). Only
      // what the line writes before a cd: the reader resolves a word against the session's cwd, so after a
      // cd it would deny a spike elsewhere; the cooperative rule covers the rest, as for a variable.
      const moved = found.findIndex((f) => f.program.toLowerCase() === "cd");
      const here = moved < 0 ? found : found.slice(0, moved);
      const phase = writesWatched(ctx, payload.cwd ?? ctx.paths.root, here)
        ? beforeBuildDenial(ctx)
        : null;
      if (phase) return phase;
      const lane = laneDenial(ctx, "bash");
      if (lane) return lane;
    }
    // A crew start beside a live neighbour is refused; one let through records its time, which
    // the PostToolUse reads the new item's creation against (AC-2).
    if (crewCommands.some((c) => parse(c.args).positional[0] === "start")) {
      const lane = laneDenial(ctx, "start");
      if (lane) return lane;
      try {
        const active = loadState(ctx.paths).active;
        updateSession(ctx.paths, ctx.sessionId, (session) => {
          session.startAt = nowIso();
          if (active) session.startActive = active;
          else delete session.startActive;
        });
      } catch {
        // no time recorded: the start claims no item
      }
    }
    if (unread) return answer("deny", unread);
    // A crew persistent on let through records its time, which the PostToolUse reads the mode's
    // start against before it binds the owner (item 2026-12-18-001).
    if (
      crewCommands.some((c) => {
        const [verb, , sub] = parse(c.args).positional;
        return verb === "persistent" && sub === "on";
      })
    ) {
      try {
        updateSession(ctx.paths, ctx.sessionId, (session) => {
          session.persistentAt = nowIso();
        });
      } catch {
        // no time recorded: the command binds no owner
      }
    }
    if (asked) return answer(...asked);
  }
  return {};
}

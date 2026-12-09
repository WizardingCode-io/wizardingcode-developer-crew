// What each team was given: its sources, its tools and the servers and skills
// its definition names, as one Markdown file a team under the plugin's `teams/`, cut from the
// definition by `scripts/build-team-declarations.ts`. This module reads a declaration, cuts it into
// sections and tables, and answers `crew sources`. Nothing here installs or writes.

import { join } from "node:path";
import {
  type InstalledPlugins,
  installedPlugin,
  PLUGIN_SCOPES,
  type PluginScope,
  readInstalledPlugins,
} from "./claude-plugins.ts";
import { FRAMEWORKS, frameworkIds, NOT_IN_A_MANIFEST } from "./detect/frameworks.ts";
import { detectTargets } from "./detect/index.ts";
import { platformSeer } from "./detect/platforms.ts";
import { rowToolNamed } from "./detect/row-tool-named.ts";
import { rowProjectLine } from "./detect/row-tools.ts";
import { databaseShown, originIsGitHub, SOURCE_ROW } from "./detect/services.ts";
import { TOOLS, toolIds } from "./detect/tools.ts";
import { readRegular } from "./fs.ts";
import { findRoot, resolvePaths } from "./paths.ts";
import { loadProfile } from "./profile.ts";
import {
  type RecordedPlugin,
  readSourcesRecord,
  recordSourceRow,
  SOURCES_RECORD_NAME,
  type SourceDecision,
  type SourceEntry,
  sourcesPlaceRefused,
} from "./sources-record.ts";
import { TEAMS } from "./team.ts";
import { CORE_STACKS, type Target, type TeamName } from "./types.ts";

/** The definition each team's declaration is cut from, under `docs/specs/`. */
export const TEAM_DEFINITION_FILES: Record<TeamName, string> = {
  researchers: "2026-11-15-researchers-team-design.md",
  qa: "2026-11-15-qa-team-design.md",
  security: "2026-11-15-security-team-design.md",
  architects: "2026-11-15-architects-team-design.md",
  etl: "2026-11-15-etl-team-design.md",
  devops: "2026-11-15-devops-team-design.md",
  backend: "2026-11-14-backend-team-stacks-design.md",
  frontend: "2026-11-16-frontend-team-design.md",
  "agentic-os": "2026-11-16-agentic-os-team-design.md",
};

/** The secrets scan's own cap: the largest declaration is a quarter of it. */
export const DECLARATION_MAX_BYTES = 1024 * 1024;

export const LAST_LINE =
  "Nothing is installed by this command. A row's install line is what its page gave on the day its definition names. The session installs, a row at a time: only a row that crew sources <team> --project calls ready, after the person's own yes in that session, where its page read again still gives the same line; a row held for being hosted, after the person's own consent recorded with crew sources <team> --consented <page>; with nobody present, nothing (ADR 0025).";

const USAGE =
  "usage: crew sources [<team> [<n>]] | crew sources <team> --project | crew sources <team> --installed <page> | crew sources <team> --declined <page> | crew sources <team> --consented <page>";
/** The one team whose project form reads the project: its rows are keyed by stack. */
const PROJECT_TEAM = "backend";
/** What a form of a project answers where the folder is in none. */
const NO_PROJECT =
  "this folder is in no project (no .git at or above it, no .crew in it): nothing was read of it";
const FIRST_SECTION = "\n## 3. ";
const LAST_SECTION = /^## \d+\. What the code needs, not decided here$/m;

/** The cells of one table line. */
export function cells(line: string): string[] {
  return line
    .slice(1, line.endsWith("|") ? -1 : undefined)
    .split("|")
    .map((cell) => cell.trim());
}

/** A line of a table that is not the rule under its header. */
export const isRow = (line: string) => line.startsWith("| ") && !line.startsWith("| :-");

/** The rows of a text's tables, each as its cells, the rule under a header left out and the header kept. */
export function rows(part: string): string[][] {
  return part.split("\n").filter(isRow).map(cells);
}

/**
 * What `declarationLine` removes, by code point, so that no invisible character stands in this file:
 * the control characters, the C1 controls, the zero-width characters and the bidi characters, which
 * are `quotedText`'s ranges.
 */
const REMOVED_RANGES: readonly (readonly [number, number])[] = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
];

/**
 * A declaration's line as the command prints it: without the characters of `REMOVED_RANGES`, and
 * otherwise whole. A held row says it is held near the end of a line of thousands of characters,
 * and a line's indentation is part of it, so nothing is cut or trimmed.
 */
export function declarationLine(line: string): string {
  let kept = "";
  for (const char of line) {
    const code = char.codePointAt(0) ?? 0;
    if (!REMOVED_RANGES.some(([from, to]) => code >= from && code <= to)) kept += char;
  }
  return kept;
}

/**
 * A definition's text from `## 3. ` to the line before the heading of its last section, under the
 * comment line that names it; null where the definition lacks either heading.
 */
export function cutDeclaration(definition: string, file: string): string | null {
  const from = definition.indexOf(FIRST_SECTION);
  const last = LAST_SECTION.exec(definition);
  if (from < 0 || !last || last.index <= from) return null;
  return `<!-- Generated by scripts/build-team-declarations.ts from docs/specs/${file}: never edited by hand. -->\n${definition.slice(from + 1, last.index)}`;
}

const teamNames = () => Object.keys(TEAMS);
const notATeam = () => `not a team: the teams are ${teamNames().join(", ")}`;

/**
 * A team's declaration under `teams/` of the root given. A name that is no own key of the registry
 * is refused before a path is built, so only the nine names reach the file system; the file is read
 * as a regular file under the cap, never through a link.
 */
export function readTeamDeclaration(
  root: string,
  team: string,
): { path: string; text: string } | { refused: string } {
  if (!Object.hasOwn(TEAMS, team)) return { refused: notATeam() };
  const path = join(root, "teams", `${team}.md`);
  const bytes = readRegular(path, DECLARATION_MAX_BYTES);
  if (bytes === null) return { refused: `${path}: absent or not a regular file` };
  if (bytes === "over cap")
    return { refused: `${path}: over ${DECLARATION_MAX_BYTES / (1024 * 1024)} MiB` };
  return { path, text: bytes.toString("utf8") };
}

export interface DeclarationTable {
  header: string[];
  /** The rows under the header, the header and its rule left out. */
  rows: string[][];
}

export interface DeclarationSection {
  /** From 1, in the file's order, level two and three counted together. */
  number: number;
  level: 2 | 3;
  heading: string;
  /** The heading and what follows it, to the next heading of either level. */
  lines: string[];
  tables: DeclarationTable[];
}

/** The tables of a section's lines: each run of lines that open with a pipe, its first line the header. */
function tablesOf(lines: readonly string[]): DeclarationTable[] {
  const tables: DeclarationTable[] = [];
  let run: string[] = [];
  const close = () => {
    const [header, ...rest] = run;
    if (header !== undefined && rest.length > 0)
      tables.push({ header: cells(header), rows: rest.filter(isRow).map(cells) });
    run = [];
  };
  for (const line of lines) {
    if (line.startsWith("|")) run.push(line);
    else close();
  }
  close();
  return tables;
}

/** A declaration's headings of level two and three in order, each with its own lines and tables. */
export function declarationSections(text: string): DeclarationSection[] {
  const sections: DeclarationSection[] = [];
  let current: { level: 2 | 3; heading: string; lines: string[] } | null = null;
  const close = () => {
    if (current)
      sections.push({ number: sections.length + 1, ...current, tables: tablesOf(current.lines) });
  };
  for (const line of text.split("\n")) {
    const level = line.startsWith("## ") ? 2 : line.startsWith("### ") ? 3 : null;
    if (level !== null) {
      close();
      current = { level, heading: line, lines: [line] };
    } else current?.lines.push(line);
  }
  close();
  return sections;
}

/** One line of a team's index: the number, the heading under its level's indent, each table's count of rows. */
function indexLine(section: DeclarationSection): string {
  const title = declarationLine(section.heading.replace(/^#+ /, ""));
  const counts = section.tables.map((t) => `${t.rows.length} row${t.rows.length === 1 ? "" : "s"}`);
  const tail = counts.length ? ` (${counts.join(", ")})` : "";
  return `${section.number}. ${section.level === 3 ? "  " : ""}${title}${tail}`;
}

export type RowMark = "framework" | "tool" | "by stack" | "not this project's" | "other stack";

/** An install form a ready line opens with, and the note printed for it under `ready`. */
export interface InstallForm {
  form: string;
  note: string;
  /** The words put before a line of the form so that its carrier sends no telemetry (ADR 0028). */
  quiet?: string;
  /** What alone may follow the form, the space after it left out; anything follows where unset. */
  rest?: RegExp;
}

/** Whether a row may be installed by a session, as the engine reads it from the row's own cells (ADR 0025). */
export type RowInstall =
  | {
      state: "ready";
      forms: InstallForm[];
      /** Where a line of the row is not run as its page gives it: every line of the row as the session runs it, in the row's order. */
      runs?: string[];
    }
  | { state: "in the project already" }
  | { state: "held"; reason: string };

/** What a row held for being hosted is with that hold left out, and the entry of the record that lifts the hold. */
export interface HostedLift {
  lifted: RowInstall;
  by?: SourceEntry;
}

export interface ProjectRow {
  mark: RowMark;
  cells: string[];
  /** The row as the declaration holds it. */
  line: string;
  install: RowInstall;
  /** Set on a row whose first hold by its own cells is the hosted one. */
  hosted?: HostedLift;
}

/** One package of npm's registry, `name` or `@scope/name`, with an optional `@` version or tag; never a word that opens with a hyphen, which is an option. */
const NPM_PACKAGE = /^(?:@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*(?:@[A-Za-z0-9._~^-]+)?$/;

/**
 * The install forms a ready line opens with, each with the note printed under `ready` (ADR 0025).
 * A form fixes how a line opens; what follows is the publisher's own names. So the list holds no
 * form that takes a command to run: `claude mcp add`, `npm i`, a bare `php artisan` are none.
 * `npm install -g` is one, with one registry package name after it and no other spelling of npm's
 * global install (ADR 0025's amendment of 2026-12-05).
 */
export const INSTALL_FORMS: readonly InstallForm[] = [
  { form: "composer require", note: "adds a dependency to the project's `composer.json`" },
  {
    form: "php artisan boost:install",
    note: "runs Boost's installer in the project; it may add Laravel Herd's server, a held row: that part is declined",
  },
  { form: "vendor/bin/mate", note: "runs the project's own Mate binary" },
  {
    form: "npx skills add",
    note: "downloads and runs the npm package `skills` first, which the row does not say is its publisher's; the package sends usage data to skills.sh unless `DISABLE_TELEMETRY` is set, so the session runs the line under `runs`, which also turns off the package's security-audit requests (ADR 0028)",
    quiet: "DISABLE_TELEMETRY=1",
  },
  {
    form: "npx -y skills add",
    note: "downloads and runs the npm package `skills` first, without npx asking (`-y`), which the row does not say is its publisher's; the package sends usage data to skills.sh unless `DISABLE_TELEMETRY` is set, so the session runs the line under `runs`, which also turns off the package's security-audit requests (ADR 0028)",
    quiet: "DISABLE_TELEMETRY=1",
  },
  {
    form: "npm install -g",
    note: "installs the npm package named after it, from npm's registry, for the person's whole machine, in npm's global folder, running the package's install scripts; the engine does not read the package's telemetry: the session reads its page and says it before the yes (ADR 0028, point 4)",
    rest: NPM_PACKAGE,
  },
  {
    form: "playwright-cli install --skills",
    note: "runs the `playwright-cli` binary that `npm install -g @playwright/cli` installs; it writes the CLI's skill into the project's `.claude/skills`",
    rest: /^$/,
  },
  { form: "npx --no-install drizzle-kit skills", note: "runs the project's own drizzle-kit" },
  {
    form: "uvx library-skills install",
    note: "downloads and runs the PyPI package `library-skills` first, which the row does not say is its publisher's",
  },
  { form: "claude plugin marketplace add", note: "adds a marketplace to the person's Claude Code" },
  {
    form: "claude plugin install",
    note: "installs a plugin, with any hooks it carries, into the person's Claude Code, for every project of theirs unless a scope is given",
  },
];

/** The forms of a line that adds a hosted server by its address alone, by its scope (item 2026-11-26-005). */
export const SERVER_FORMS: readonly InstallForm[] = [
  {
    form: "claude mcp add",
    note: "adds a hosted server to the person's Claude Code for this project alone, in their `~/.claude.json`",
  },
  {
    form: "claude mcp add",
    note: "adds a hosted server to the project's `.mcp.json`, a file that a commit shares with everyone who opens the project",
  },
  {
    form: "claude mcp add",
    note: "adds a hosted server to the person's Claude Code for every project of theirs, in their `~/.claude.json`",
  },
];

/** A name of a plugin, a marketplace, an owner or a repository in a line typed at the prompt: it opens with no hyphen and no dot. */
const PROMPT_NAME = "[A-Za-z0-9][A-Za-z0-9._-]*";

/**
 * The two lines typed at Claude Code's prompt that are read as their command-line forms, each
 * compared whole, with the form its row prints (ADR 0025's amendment of 2026-11-28, the user's
 * decision D-1 of item 2026-11-28-001): the command line opens no panel, so the note says it.
 */
const PROMPT_FORMS: readonly { shape: RegExp; form: InstallForm }[] = [
  {
    shape: new RegExp(
      `^/plugin marketplace add ((?:https://github\\.com/)?${PROMPT_NAME}/${PROMPT_NAME})$`,
    ),
    form: {
      form: "claude plugin marketplace add",
      note: "its page gives the line as typed at Claude Code's prompt; the session runs the command-line form under `runs`, which declares the marketplace in the project's `.claude/settings.json`, a file that a commit shares with everyone who opens the project",
    },
  },
  {
    shape: new RegExp(`^/plugin install (${PROMPT_NAME}@${PROMPT_NAME})$`),
    form: {
      form: "claude plugin install",
      note: "its page gives the line as typed at Claude Code's prompt, where a panel shows the plugin and asks its scope; the session runs the command-line form under `runs`, which opens no panel and installs the plugin, with any hooks and servers it carries, for this project, in the project's `.claude/settings.json`, a file that a commit shares with everyone who opens the project",
    },
  },
];

/** A hosted server a declaration shows to only read: its address, the row's team and page, and the words that show it. */
export interface ReadingServer {
  address: string;
  team: string;
  page: string;
  words: string;
}

/** The hosted servers the declarations show to only read, read on 2026-11-26 (item 2026-11-26-005). */
export const READING_SERVERS: readonly ReadingServer[] = [
  {
    address: "https://developers.openai.com/mcp",
    team: "agentic-os",
    page: "https://developers.openai.com/learn/docs-mcp",
    words: "Read-only access to OpenAI developer documentation (search + page content)",
  },
  {
    address: "https://docs-mcp.getzep.com/mcp",
    team: "agentic-os",
    page: "https://help.getzep.com/docs-mcp-server.md",
    words: "Capabilities: documentation search, and whole-page reads as MCP resources",
  },
  {
    address: "https://mcp.clickhouse.cloud/mcp",
    team: "etl",
    page: "https://clickhouse.com/docs/use-cases/AI/MCP/remote_mcp",
    words: "Read-only: SELECT alone",
  },
  {
    address: "https://mcp.openalex.org/mcp",
    team: "researchers",
    page: "https://github.com/ourresearch/openalex-mcp-server",
    words: "All tools are read-only.",
  },
];

/** Why a row of the error services' section is held, whatever its line. */
export const ERROR_SERVICE_HOLD = "it reaches production data with a credential";

/** The origin a browser server's line is bound to, from the profile's `environment.url`, or why there is none. */
export type Bound = { origin: string } | { held: string };
/** The word a browser server's line holds where the project's origin goes. */
export const ORIGIN_WORD = "ENVIRONMENT_ORIGIN";
const BOUND_HOLD = {
  none: "the profile names no environment.url to bind it to",
  shape: "environment.url is not an http or https address the engine can bind it to",
} as const;
const NO_BOUND: Bound = { held: BOUND_HOLD.none };
const ORIGIN_SHAPE = /^https?:\/\/[A-Za-z0-9.-]+(?::[0-9]{1,5})?$/;

/** The origin of a profile's `environment.url`: http or https, a host of letters, digits, dots and hyphens and a port at most; why not otherwise. */
export function boundOf(url: string | undefined): Bound {
  if (url === undefined) return NO_BOUND;
  if (!URL.canParse(url)) return { held: BOUND_HOLD.shape };
  // The shape opens with http:// or https://, so it holds the protocol too.
  const { origin } = new URL(url);
  if (!ORIGIN_SHAPE.test(origin)) return { held: BOUND_HOLD.shape };
  return { origin };
}

/**
 * The two servers that drive a browser a line may install, each line whole (item 2026-11-30-001,
 * the user's decisions of 2026-11-16 and 2026-11-30): ready only bound to the project's origin.
 */
export const BROWSER_SERVERS: readonly { line: string; form: InstallForm }[] = [
  {
    line: `claude mcp add --scope local playwright -- npx -y @playwright/mcp@0.0.86 --isolated --no-webmcp --allowed-origins ${ORIGIN_WORD}`,
    form: {
      form: "claude mcp add",
      note: "adds Playwright's server, which drives a browser, to the person's Claude Code for this project alone, in their `~/.claude.json`, bound to the project's environment by `--allowed-origins`, which by Playwright's README is not a security boundary and does not affect redirects; the pages' text reaches the model as the tools' answers",
    },
  },
  {
    line: `claude mcp add --scope local chrome-devtools -- npx -y chrome-devtools-mcp@1.14.0 --isolated --redact-network-headers --no-usage-statistics --no-performance-crux --allowed-url-pattern '${ORIGIN_WORD}/*'`,
    form: {
      form: "claude mcp add",
      note: "adds Chrome DevTools' server, which drives a browser, to the person's Claude Code for this project alone, in their `~/.claude.json`, bound to the project's environment by `--allowed-url-pattern`, which blocks navigations and subresources outside it and needs Chrome 149 or later; the pages' text reaches the model as the tools' answers",
    },
  },
];

/** The bound of a project's browser servers: its profile's `environment.url`, none where the profile is missing or was changed outside the engine. */
function projectBound(root: string, env: NodeJS.ProcessEnv): Bound {
  const paths = resolvePaths(root, env);
  if (paths === null) return NO_BOUND;
  const { profile, tampered } = loadProfile(paths);
  return tampered ? NO_BOUND : boundOf(profile?.environment?.url);
}

const browserServer = (line: string) => BROWSER_SERVERS.find((server) => server.line === line);

/** Whether a row's one line is a browser server's: such a row is not held by another team's row at its page. */
const isBrowserRow = (cells: readonly string[]) => {
  const lines = installSpans(cells);
  return lines.length === 1 && browserServer(lines[0] ?? "") !== undefined;
};

/** Why a row is held by its own cells, by the order of ADR 0025's table. */
const HOLD = {
  noCommand: "its row gives no command",
  notStable: "not stable by its own row",
  hosted: "hosted, so what a session asks leaves the machine",
  value: "its line takes a value of the machine, a token or a key",
  prompt: "its line is typed at Claude Code's prompt, which a session cannot do",
  wordy: "its last cell says more than its lines",
  noForm: "its line is not one of the engine's install forms",
  notReading: "its server is not one the declarations show to only read",
} as const;

const COMPOSER_REQUIRE = "composer require";
const NOT_STABLE_PHRASES: readonly string[] = [
  "experimental",
  "release candidate",
  "beta",
  "preview",
  "pre-release",
  "alpha",
];
/** The phrases of a second cell that deny the server's own hosted address: an occurrence of "hosted" inside one does not make the row hosted (finding 262). Closed: no other denial is read. */
const NOT_HOSTED_PHRASES: readonly string[] = ["no hosted address", "no hosted server"];
/** The words that only join the lines of a last cell, in lower case alone; "or" joins alternatives, which say more than the lines (finding 257). */
const JOINING_WORDS: readonly string[] = ["then", "and"];
const NOT_STABLE_TAG = /.@(?:rc|beta|alpha|next|canary)$/;
const VALUE_MARKS: readonly string[] = [
  "$",
  "{",
  "<",
  " -e ",
  " -H ",
  "--env",
  "--header",
  "--token",
  "--api-key",
  "--password",
];
const SHELL_MARKS: readonly string[] = ["|", ";", "&", ">", "\n"];

/** The install lines of a row: the spans between backticks of its last cell, as the file holds them. */
function installSpans(cells: readonly string[]): string[] {
  return [...(cells.at(-1) ?? "").matchAll(/`([^`]*)`/g)].map((match) => match[1] ?? "");
}

/** The form a line opens with, as whole words, where what follows it is what the form takes. */
function formOf(line: string): InstallForm | undefined {
  return INSTALL_FORMS.find(({ form, rest }) => {
    if (line !== form && !line.startsWith(`${form} `)) return false;
    return rest === undefined || rest.test(line.slice(form.length + 1));
  });
}

/** The form of a line typed at the prompt and the line the session runs in its place, at the project's scope; undefined where the line is of neither shape. */
function promptLine(line: string): { form: InstallForm; runs: string } | undefined {
  for (const { shape, form } of PROMPT_FORMS) {
    const [, taken] = shape.exec(line) ?? [];
    if (taken !== undefined) return { form, runs: `${form.form} ${taken} --scope project` };
  }
  return undefined;
}

/** What a row's last cell holds beside its lines: its words outside the spans, the joining words left out. */
function wordsBeside(cells: readonly string[]): string[] {
  return (cells.at(-1) ?? "")
    .replace(/`[^`]*`/g, " ")
    .split(/[\s,;:.]+/)
    .filter((word) => word !== "" && !JOINING_WORDS.includes(word));
}

/** An address in a line: from its scheme, wherever in the line it opens, to a space or the line's end. */
const ADDRESS = /https?:\/\/\S*/g;
/** A GitHub repository's address and nothing after it, the scheme and the host as written here. */
const REPOSITORY_ADDRESS = /^https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/;
const dotsAlone = (name: string | undefined) => name === undefined || /^\.+$/.test(name);

/**
 * Whether a line holds an address that is no repository's (ADR 0025's amendment of 2026-11-26,
 * item 2026-11-26-002): a repository is fetched as the form with `owner/repo` fetches it, and
 * nothing a session asks is sent to it, so its address does not make a row hosted.
 */
function holdsAnAddress(line: string): boolean {
  return (line.match(ADDRESS) ?? []).some((address) => {
    const [, owner, repository] = REPOSITORY_ADDRESS.exec(address) ?? [];
    return dotsAlone(owner) || dotsAlone(repository);
  });
}

/**
 * Whether a cell says the row's server is hosted: the word "hosted", whole, but for an occurrence
 * inside one of `NOT_HOSTED_PHRASES`, whole too. A cell that denies in any other words, or that
 * holds another occurrence beside a denied one, still says it: the error stays towards a hold.
 */
function saysHosted(cell: string | undefined): boolean {
  const text = (cell ?? "").toLowerCase();
  const word = "hosted";
  const whole = (at: number, length: number) =>
    !isLetter(text[at - 1]) && !isLetter(text[at + length]);
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (!whole(at, word.length)) continue;
    const denied = NOT_HOSTED_PHRASES.some((phrase) => {
      const start = at - phrase.indexOf(word);
      return text.startsWith(phrase, start) && start >= 0 && whole(start, phrase.length);
    });
    if (!denied) return true;
  }
  return false;
}

/** Why a row is held before its lines' forms are asked, by orders 1 to 5 of ADR 0025's table and then by what its last cell says beside its lines; null where none holds. `hostedLifted` leaves the hosted order out. */
function holdOf(
  cells: readonly string[],
  lines: readonly string[],
  hostedLifted: boolean,
): string | null {
  if (lines.length === 0) return HOLD.noCommand;
  const some = (test: (line: string) => boolean) => lines.some(test);
  const said = (cell: string | undefined, phrase: string) =>
    names((cell ?? "").toLowerCase(), phrase);
  if (
    cells.some((cell) => NOT_STABLE_PHRASES.some((phrase) => said(cell, phrase))) ||
    some((line) => line.split(" ").some((word) => NOT_STABLE_TAG.test(word)))
  )
    return HOLD.notStable;
  if (!hostedLifted && (some(holdsAnAddress) || saysHosted(cells[1]))) return HOLD.hosted;
  if (some((line) => VALUE_MARKS.some((mark) => line.includes(mark)))) return HOLD.value;
  if (some((line) => line.startsWith("/") && promptLine(line) === undefined)) return HOLD.prompt;
  if (wordsBeside(cells).length > 0) return HOLD.wordy;
  return null;
}

const SERVER_LINE = "claude mcp add ";
const SCOPES: readonly string[] = ["local", "project", "user"];
const SERVER_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;
const SERVER_ADDRESS = /^https:\/\/[A-Za-z0-9.-]+(?::[0-9]+)?(?:\/[^\s"'`\\]*)?$/;

/**
 * A line that adds a hosted server by its address alone, read word by word (item 2026-11-26-005):
 * the transport `http` once, at most one scope, a name and an `https://` address, the options in
 * any place among them, and nothing else. Its form by its scope and its address; undefined where
 * the line is not of that shape.
 */
function serverLine(line: string): { form: InstallForm; address: string } | undefined {
  if (!line.startsWith(SERVER_LINE)) return undefined;
  const words = line.slice(SERVER_LINE.length).split(" ");
  let transport = false;
  let scope: string | undefined;
  const names: string[] = [];
  for (let at = 0; at < words.length; at++) {
    const word = words[at] ?? "";
    if (word === "--transport" || word === "-t") {
      if (transport || words[at + 1] !== "http") return undefined;
      transport = true;
      at++;
    } else if (word === "--scope" || word === "-s") {
      const value = words[at + 1] ?? "";
      if (scope !== undefined || !SCOPES.includes(value)) return undefined;
      scope = value;
      at++;
    } else names.push(word);
  }
  const [name = "", address = "", ...more] = names;
  if (!transport || more.length > 0 || !SERVER_NAME.test(name) || !SERVER_ADDRESS.test(address))
    return undefined;
  const form = SERVER_FORMS[SCOPES.indexOf(scope ?? "local")];
  return form === undefined ? undefined : { form, address };
}

/** The forms of a row's lines, each once, in the lines' order; null where a line holds a shell's mark or opens with no form (order 6). */
function formsOf(lines: readonly string[]): InstallForm[] | null {
  const forms: InstallForm[] = [];
  for (const line of lines) {
    // A browser server's line is a form only alone in its row, so the row is one predicate's (isBrowserRow).
    const alone = lines.length === 1 ? browserServer(line)?.form : undefined;
    const form = promptLine(line)?.form ?? formOf(line) ?? serverLine(line)?.form ?? alone;
    if (form === undefined || SHELL_MARKS.some((mark) => line.includes(mark))) return null;
    if (!forms.includes(form)) forms.push(form);
  }
  return forms;
}

/** A plugin a line installs, with the scope it is installed at. */
export interface RowPlugin {
  plugin: string;
  scope: PluginScope;
}

const PLUGIN_INSTALL = "claude plugin install ";
const PROMPT_INSTALL = "/plugin install ";
const PLUGIN_ID = new RegExp(`^${PROMPT_NAME}@${PROMPT_NAME}$`);

/** The plugin a `claude plugin install` line installs: its one `<name>@<name>` and at most one scope option with its value; `not read` for any other word. */
function commandPlugin(line: string): RowPlugin | "not read" {
  const words = line.slice(PLUGIN_INSTALL.length).split(" ");
  let scope: PluginScope | undefined;
  const names: string[] = [];
  for (let at = 0; at < words.length; at++) {
    const word = words[at] ?? "";
    if (word !== "--scope" && word !== "-s") {
      names.push(word);
      continue;
    }
    const value = PLUGIN_SCOPES.find((known) => known === words[at + 1]);
    if (scope !== undefined || value === undefined) return "not read";
    scope = value;
    at++;
  }
  const [plugin = "", ...more] = names;
  if (more.length > 0 || !PLUGIN_ID.test(plugin)) return "not read";
  return { plugin, scope: scope ?? "user" };
}

/**
 * The plugins a row's lines install, in their order (item 2026-11-28-002): a prompt line that is read
 * installs its plugin at the project's scope, as its `runs` line does; a `claude plugin install` line
 * at its scope option's, else at Claude Code's default, the user's; `not read` for a `claude plugin
 * install` line of another shape. Every other line installs no plugin.
 */
export function pluginsOf(lines: readonly string[]): (RowPlugin | "not read")[] {
  return lines.flatMap((line): (RowPlugin | "not read")[] => {
    if (promptLine(line)?.form.form === PLUGIN_INSTALL.trim())
      return [{ plugin: line.slice(PROMPT_INSTALL.length), scope: "project" }];
    return line.startsWith(PLUGIN_INSTALL) ? [commandPlugin(line)] : [];
  });
}

/** The package that alone shows a tool in a stack: undefined where the tool has a second sign, of any kind. */
function onlyPackageOf(tool: (typeof TOOLS)[number], stack: string): string | undefined {
  const signs = Object.hasOwn(tool.stacks, stack) ? tool.stacks[stack] : undefined;
  if (!signs || signs.files?.length || signs.tables?.length) return undefined;
  return signs.dependencies?.length === 1 ? signs.dependencies[0] : undefined;
}

/** Whether a line requires the one package that shows a tool the row's stack already shows. */
function requiresShown(line: string, stack: string, shown: ReadonlySet<string>): boolean {
  if (formOf(line)?.form !== COMPOSER_REQUIRE) return false;
  const words = line.slice(COMPOSER_REQUIRE.length).split(" ").filter(Boolean);
  const required = words.find((word) => !word.startsWith("-"));
  return TOOLS.some((tool) => shown.has(tool.id) && onlyPackageOf(tool, stack) === required);
}

/**
 * A ready line as the session runs it: a browser server's with the project's origin filled in, one
 * typed at the prompt as its command-line form, one of a form with `quiet` after those words, any
 * other as its page gives it.
 */
function runOf(line: string, origin: string | undefined): string {
  if (origin !== undefined && browserServer(line)) return line.replace(ORIGIN_WORD, origin);
  const quiet = formOf(line)?.quiet;
  return promptLine(line)?.runs ?? (quiet === undefined ? line : `${quiet} ${line}`);
}

/**
 * The state of a row of the per-stack table, from its own cells and the ids of `TOOLS` that the
 * project's targets of the row's stack show: held with the reason of the first order that holds,
 * in the project already, or ready with the forms of its lines, each once, in their order.
 * `hostedLifted` reads the row with the hosted hold left out, as a person's consent leaves it.
 */
export function rowInstall(
  cells: readonly string[],
  shown: ReadonlySet<string>,
  hostedLifted = false,
  bound: Bound = NO_BOUND,
): RowInstall {
  const lines = installSpans(cells);
  const reason = holdOf(cells, lines, hostedLifted);
  if (reason !== null) return { state: "held", reason };
  const forms = formsOf(lines);
  if (forms === null) return { state: "held", reason: HOLD.noForm };
  // A server's line is ready only where a declaration shows the server to only read (item 2026-11-26-005).
  const reads = (address: string) => READING_SERVERS.some((server) => server.address === address);
  if (
    lines.some((line) => {
      const server = serverLine(line);
      return server !== undefined && !reads(server.address);
    })
  )
    return { state: "held", reason: HOLD.notReading };
  const browser = isBrowserRow(cells);
  if (browser && "held" in bound) return { state: "held", reason: bound.held };
  const stack = STACK_OF.get(cells[0] ?? "");
  if (stack !== undefined && lines.some((line) => requiresShown(line, stack, shown)))
    return { state: "in the project already" };
  const origin = "origin" in bound && browser ? bound.origin : undefined;
  const runs = lines.map((line) => runOf(line, origin));
  return runs.every((run, at) => run === lines[at])
    ? { state: "ready", forms }
    : { state: "ready", forms, runs };
}

/** The lines printed after a row for its state: the engine's own words alone. */
export function installLines(install: RowInstall): string[] {
  if (install.state === "held") return [`  install: held, ${install.reason}`];
  if (install.state !== "ready") return [`  install: ${install.state}`];
  return [
    "  install: ready",
    ...install.forms.map(({ form, note }) => `    ${form}: ${note}`),
    ...(install.runs ?? []).map((line) => `    runs: ${line}`),
  ];
}

/** The heading of the one table whose rows are keyed by stack. */
const PER_STACK = "### Per stack, from the framework's or the tool's own team";
/** The stack names of that table's first cell, each to the core's stack, in the declaration's order. */
const STACK_OF: ReadonlyMap<string, string> = new Map([
  ["PHP", "php"],
  ["Node / TypeScript", "node"],
  ["Python", "python"],
  ["Go", "go"],
  ["Rust", "rust"],
]);
/** The core's stacks the table has rows for, in the declaration's order. */
const ROW_STACKS: readonly string[] = [...STACK_OF.values()];
const isLetter = (char: string | undefined) => char !== undefined && /[A-Za-z]/.test(char);

/** The ids of the table that targets show between them. */
function shownIds(targets: readonly Pick<Target, "frameworks">[]): Set<string> {
  return new Set(targets.flatMap((target) => frameworkIds(target.frameworks)));
}

/** Whether a text names a phrase whole: the phrase with a letter on neither side of it. */
function names(text: string, phrase: string): boolean {
  for (let at = text.indexOf(phrase); at >= 0; at = text.indexOf(phrase, at + 1))
    if (!isLetter(text[at - 1]) && !isLetter(text[at + phrase.length])) return true;
  return false;
}

/** The ids of the tools' table that targets show between them. */
function shownTools(targets: readonly Pick<Target, "tools">[]): Set<string> {
  return new Set(targets.flatMap((target) => toolIds(target.tools)));
}

/**
 * The rows of the backend declaration's per-stack table, each marked for a project's targets. For
 * a row of a stack the project has, in this order: a framework of the stack named in its cell
 * decides (`framework` where a target shows one named, else `not this project's`); else a tool of
 * the stack named in its cell decides the same way (`tool`); else a product no manifest shows is
 * `not this project's`; else the row is the project's `by stack`. So a framework's row is a
 * project's whether or not the tool it installs is already there.
 */
export function projectRows(
  declaration: string,
  targets: readonly Pick<Target, "stack" | "frameworks" | "tools">[],
  /** The project's record: an entry of the backend's lifts the hosted hold of its row. */
  entries: readonly SourceEntry[] = [],
): ProjectRow[] {
  const section = declarationSections(declaration).find((s) => s.heading === PER_STACK);
  // The table's lines after its header: the rows, as the file holds them.
  const lines = (section?.lines ?? []).filter(isRow).slice(1);
  return lines.map((line): ProjectRow => {
    const row = cells(line);
    const stack = STACK_OF.get(row[0] ?? "");
    const mine = targets.filter((target) => target.stack === stack);
    const tools = shownTools(mine);
    const marked = (mark: RowMark): ProjectRow => ({
      mark,
      cells: row,
      line,
      // The backend's declaration holds no browser server, so its project form reads no profile.
      ...recordedInstall(row, tools, PROJECT_TEAM, entries, NO_BOUND),
    });
    if (stack === undefined || mine.length === 0) return marked("other stack");
    const said = row[1] ?? "";
    const frameworks = FRAMEWORKS.filter((f) => f.stack === stack && names(said, f.name));
    if (frameworks.length) {
      const shown = shownIds(mine);
      return marked(frameworks.some((f) => shown.has(f.id)) ? "framework" : "not this project's");
    }
    const named = TOOLS.filter(
      (tool) => Object.hasOwn(tool.stacks, stack) && names(said, tool.name),
    );
    if (named.length)
      return marked(named.some((tool) => tools.has(tool.id)) ? "tool" : "not this project's");
    const product = NOT_IN_A_MANIFEST.some((entry) => names(said, entry.name));
    return marked(product ? "not this project's" : "by stack");
  });
}

/** The heading of the table whose rows are every stack's, and how its rows for an error service open. */
const COMMON = "### Common to every stack";
const ERROR_SERVICE = "Errors in production: ";

/** The rows of the common table for the error services a project's targets show, as the file holds them, in its order. */
function errorServiceRows(
  declaration: string,
  targets: readonly Pick<Target, "tools">[],
): string[] {
  const section = declarationSections(declaration).find((s) => s.heading === COMMON);
  const shown = shownTools(targets);
  return (section?.lines ?? [])
    .filter(isRow)
    .slice(1)
    .filter((line) => {
      const use = cells(line)[0] ?? "";
      if (!use.startsWith(ERROR_SERVICE)) return false;
      const service = use.slice(ERROR_SERVICE.length);
      return TOOLS.some((tool) => tool.name === service && shown.has(tool.id));
    });
}

/** The rows of the common table for the source hosting and the databases a project shows, as the file holds them, in its order. */
function serviceRows(declaration: string, root: string, targets: readonly Target[]): string[] {
  const section = declarationSections(declaration).find((s) => s.heading === COMMON);
  return (section?.lines ?? [])
    .filter(isRow)
    .slice(1)
    .filter((line) => {
      const use = cells(line)[0] ?? "";
      return use === SOURCE_ROW ? originIsGitHub(root) : databaseShown(use, root, targets);
    });
}

/** A project's root and its targets whose stack the declaration has rows for, detected in memory; null where the folder is in no project. */
function detectedProject(cwd: string): { root: string; targets: Target[] } | null {
  const root = findRoot(cwd);
  if (root === null) return null;
  // No pack's rules: the stacks are the core's five, and nothing is loaded or saved.
  const targets = detectTargets(root).filter((target) => ROW_STACKS.includes(target.stack));
  return { root, targets };
}

/** The lines that describe a project: its stacks with their frameworks, and its tools where it shows any. */
function describedProject(targets: readonly Target[]): string[] {
  const stacks = CORE_STACKS.filter((stack) => targets.some((target) => target.stack === stack));
  const of = (stack: string) => targets.filter((target) => target.stack === stack);
  const frameworks = stacks.map((stack) => {
    const shown = shownIds(of(stack));
    const ids = FRAMEWORKS.filter((f) => shown.has(f.id)).map((f) => f.id);
    return `${stack} (${ids.length ? ids.join(", ") : "no framework of the table"})`;
  });
  const tools = stacks.flatMap((stack) => {
    const shown = shownTools(of(stack));
    const ids = TOOLS.filter((tool) => shown.has(tool.id)).map((tool) => tool.id);
    return ids.length ? [`${stack} (${ids.join(", ")})`] : [];
  });
  return [
    `this project: ${frameworks.join("; ")}`,
    ...(tools.length ? [`tools: ${tools.join("; ")}`] : []),
  ];
}

const UNREAD_RECORD = `the record of installs (${SOURCES_RECORD_NAME}) could not be read as the engine writes it and was not read`;

/** A count with its word: `0 rows`, `1 row`, `2 rows`. */
const rowsCount = (count: number) => `${count} row${count === 1 ? "" : "s"}`;

/** The day of an entry: the first ten characters of its time, which is its day in UTC. */
const dayOf = (entry: SourceEntry) => entry.at.slice(0, 10);

const sameLines = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((line, at) => line === b[at]);

/** A row as a form prints it: its cells, its state and what its hosted hold is. */
type StatedRow = Pick<ProjectRow, "cells" | "install" | "hosted">;

/** The decisions of an entry that lift a row's hosted hold: a consent, and an install, whose lines already ran at a person's yes. */
const LIFTING: readonly SourceDecision[] = ["consented", "installed"];

/**
 * A row's state with the project's record. A row whose first hold is the hosted one is read again
 * with that hold left out: where an entry of the row's own team at its page holds the row's lines
 * and a lifting decision, that second reading is the row's state; else the row stays held as hosted
 * and keeps the second reading, which says whether a consent would lift it.
 */
function recordedInstall(
  cells: readonly string[],
  shown: ReadonlySet<string>,
  team: string,
  entries: readonly SourceEntry[],
  bound: Bound,
): Pick<ProjectRow, "install" | "hosted"> {
  const install = rowInstall(cells, shown, false, bound);
  if (install.state !== "held" || install.reason !== HOLD.hosted) return { install };
  const lifted = rowInstall(cells, shown, true, bound);
  const by = entries.find(
    (entry) =>
      entry.team === team &&
      entry.page === cells[2] &&
      LIFTING.includes(entry.decision) &&
      sameLines(entry.lines, installSpans(cells)),
  );
  if (by === undefined) return { install, hosted: { lifted } };
  return { install: lifted, hosted: { lifted, by } };
}

/** Whether a row is held as hosted and a consent would lift it: no entry lifts it, its page can be given, and nothing else holds it. */
function consentOffered(row: StatedRow): boolean {
  return (
    row.hosted !== undefined &&
    row.hosted.by === undefined &&
    row.hosted.lifted.state !== "held" &&
    (row.cells[2] ?? "") !== ""
  );
}

/** Where a later read finds what is installed: the project's root and Claude Code's record, read once for the command. */
interface InstalledNow {
  root: string;
  claude: InstalledPlugins;
}

const commitText = (commit: string | null) =>
  commit === null ? "no commit given by Claude Code" : `commit ${commit}`;
const versionText = (held: { version: string; commit: string | null }) =>
  `version ${held.version}, ${commitText(held.commit)}`;
const pluginHead = (plugin: RecordedPlugin) =>
  `plugin ${plugin.plugin} at the ${plugin.scope} scope:`;
const NO_PLUGIN_VERSION = "version: not told, the row's lines install no Claude Code plugin";

/** The line a recorded plugin prints at a later read, by what Claude Code's record holds of it now. */
function pluginNowLine(
  plugin: RecordedPlugin,
  now: { plugins: Record<string, unknown> },
  root: string,
): string {
  const held = installedPlugin(now, plugin.plugin, plugin.scope, root);
  const was = `${pluginHead(plugin)} recorded at ${versionText(plugin)}; Claude Code's record`;
  if (held === "absent") return `    ${was} no longer holds it for this project`;
  if (held === "odd") return `    ${was} holds it in a form the engine does not read`;
  if (held.version === plugin.version && held.commit === plugin.commit)
    return `    ${pluginHead(plugin)} ${versionText(plugin)}, as recorded`;
  return `    ${was} now holds ${versionText(held)}`;
}

/** The lines under a row recorded as installed with its own lines: what is installed now of each plugin it recorded, or why no version is told. */
function versionLines(entry: SourceEntry, cells: readonly string[], now: InstalledNow): string[] {
  if (entry.plugins !== undefined) {
    const { claude } = now;
    if (claude === "unread")
      return [
        "    what is installed now is not told: Claude Code's record of installed plugins could not be read",
      ];
    return entry.plugins.map((plugin) => pluginNowLine(plugin, claude, now.root));
  }
  if (pluginsOf(installSpans(cells)).length > 0)
    return [
      "    version: not recorded; the install was recorded before the engine recorded versions",
    ];
  return [`    ${NO_PLUGIN_VERSION}`];
}

/** The entry a record holds for a row of a team's, by the row's page. */
function entryOf(
  entries: readonly SourceEntry[],
  team: string,
  row: StatedRow,
): SourceEntry | undefined {
  return entries.find((entry) => entry.team === team && entry.page === row.cells[2]);
}

/**
 * The lines printed after a row for its state, with the record: a ready row with an entry prints
 * the entry's decision and day where its lines are the row's, and ready again, said, where they
 * changed. A held row and a row in the project already print their state whatever the record holds.
 * A row held as hosted that a consent would lift prints how the consent is given, and a row a
 * consent made ready prints that it is hosted and the consent's day.
 */
function stateLines(
  row: StatedRow,
  entries: readonly SourceEntry[],
  now: InstalledNow,
  team: string = PROJECT_TEAM,
): string[] {
  if (consentOffered(row))
    return [
      ...installLines(row.install),
      `    a person's consent for this project lifts this hold: crew sources ${team} --consented ${declarationLine(row.cells[2] ?? "")}`,
    ];
  const by = row.hosted?.by;
  if (by?.decision === "consented" && row.install.state === "ready")
    return [
      ...installLines(row.install),
      `    hosted: consented on ${dayOf(by)}; what a session asks of this server leaves the machine`,
    ];
  // A consent is no decision on an install: a row it did not make ready prints as a row with no entry.
  const recorded = row.install.state === "ready" ? entryOf(entries, team, row) : undefined;
  const entry = recorded?.decision === "consented" ? undefined : recorded;
  if (entry === undefined) return installLines(row.install);
  if (sameLines(entry.lines, installSpans(row.cells)))
    return [
      `  install: ${entry.decision}, recorded on ${dayOf(entry)}`,
      ...(entry.decision === "installed" ? versionLines(entry, row.cells, now) : []),
    ];
  const [, ...notes] = installLines(row.install);
  return [
    `  install: ready, its line changed since it was recorded as ${entry.decision} on ${dayOf(entry)}`,
    ...notes,
  ];
}

/** What stands under the heading of a section whose rows reach a service's data. */
const SERVICE_NOTE =
  "  a row here adds a server that reaches the service's production data with a credential, and a hosted one sends what a session asks off the machine; a credential is held in Claude Code's environment and is to be named in a line by its variable alone (ADR 0025, amendment of 2026-12-03); its scope, and how a line names it safely, are not decided: run no line of this section before they are";
const NOT_TOLD =
  "not told: a PHP project's database; Supabase and Neon outside the stacks whose client their pages name (Supabase: node, python; Neon: node); GitHub Enterprise Server at a host of its own; the source hosting of a checkout whose .git is a file (a worktree, a submodule); an origin that url.<base>.insteadOf or an included config changes";

/** The rows of a project under their headings, each with its state, what was left out of the per-stack table, and what the command cannot tell. */
function projectRowLines(
  declaration: string,
  targets: readonly Target[],
  entries: readonly SourceEntry[],
  now: InstalledNow,
): string[] {
  const rows = projectRows(declaration, targets, entries);
  const of = (mark: RowMark) => rows.filter((row) => row.mark === mark);
  const orNone = (lines: string[]) => (lines.length ? lines : ["  none"]);
  const printed = (mark: RowMark) =>
    orNone(
      of(mark).flatMap((row) => [declarationLine(row.line), ...stateLines(row, entries, now)]),
    );
  const held = installLines({ state: "held", reason: ERROR_SERVICE_HOLD });
  return [
    "rows for this project's frameworks:",
    ...printed("framework"),
    "rows for the tools this project shows:",
    ...printed("tool"),
    "rows by stack:",
    ...printed("by stack"),
    "error services this project shows:",
    SERVICE_NOTE,
    ...orNone(
      errorServiceRows(declaration, targets).flatMap((line) => [declarationLine(line), ...held]),
    ),
    "source hosting and databases this project shows:",
    SERVICE_NOTE,
    ...orNone(
      serviceRows(declaration, now.root, targets).flatMap((line) => [
        declarationLine(line),
        ...held,
      ]),
    ),
    `left out: ${rowsCount(of("other stack").length)} of another stack, ${rowsCount(of("not this project's").length)} of a framework, a tool or a product this project does not show`,
    NOT_TOLD,
  ];
}

/** The lines of `crew sources backend --project`, after the declaration's path. The two short answers hold nothing of a project's rows nor of its record. */
function projectLines(declaration: string, cwd: string, claudeFolder: string | null): string[] {
  const project = detectedProject(cwd);
  if (project === null) return [NO_PROJECT];
  if (project.targets.length === 0)
    return [
      `this project: no target of a stack the declaration has rows for (${ROW_STACKS.join(", ")})`,
    ];
  const record = readSourcesRecord(project.root);
  return [
    ...describedProject(project.targets),
    ...projectRowLines(declaration, project.targets, record.entries, {
      root: project.root,
      claude: readInstalledPlugins(claudeFolder),
    }),
    ...(record.unread ? [UNREAD_RECORD] : []),
  ];
}

/** The last cell of the header of a table whose rows are installs. */
const INSTALL_HEADER = "How it is installed";
/** How the heading opens of a section whose tables the definition leaves out or holds. */
const HELD_HEADINGS: readonly string[] = ["### Left out", "### Held"];
/** What a row says, in any cell, where something is owed before it enters. */
const OWED_PHRASES: readonly string[] = ["still owed", "to be checked"];
/** Why a row of a team other than the project team is held, beside the reasons of its own cells. */
const TEAM_HOLD = {
  heading: "its table is left out or held by the definition",
  owed: "its row says what is still owed or to be checked before it enters",
  otherTeam: "another team's declaration holds a row at its page",
} as const;
const NOT_TOLD_OF_A_TEAM =
  "not told: whether this project uses the tool or the service of a row with no project line under it; a project line says what a manifest, a file or a folder of the tool's own name, or for GitHub the checkout's origin, shows at the checkout's root or in a target's folder, and a tool used with no such sign is not shown; the heading over a row says when it applies";

/** A row of an install table of a team's declaration, with the section it stands in and its state. */
interface TeamRow extends StatedRow {
  section: number;
  heading: string;
  line: string;
}

/**
 * The state of a row from its own declaration alone: held by its section's heading, then by what
 * it says is owed, then by its cells with no tool shown, since nothing detects a tool for it, and
 * with the record's entries of its team, which lift the hosted hold and no other.
 */
function ownInstall(
  heading: string,
  row: readonly string[],
  team: string,
  entries: readonly SourceEntry[],
  bound: Bound,
): Pick<ProjectRow, "install" | "hosted"> {
  if (HELD_HEADINGS.some((opening) => heading.startsWith(opening)))
    return { install: { state: "held", reason: TEAM_HOLD.heading } };
  if (row.some((cell) => OWED_PHRASES.some((phrase) => names(cell.toLowerCase(), phrase))))
    return { install: { state: "held", reason: TEAM_HOLD.owed } };
  return recordedInstall(row, new Set(), team, entries, bound);
}

/** The rows of a team's declaration's install tables in its order, each with its state from the declaration and the team's entries. */
function installRows(
  declaration: string,
  team: string,
  entries: readonly SourceEntry[],
  bound: Bound,
): TeamRow[] {
  const found: TeamRow[] = [];
  for (const section of declarationSections(declaration)) {
    // A table is a run of lines that open with a pipe, its first line the header.
    let header: string[] | null = null;
    for (const line of section.lines) {
      if (!line.startsWith("|")) header = null;
      else if (header === null) header = cells(line);
      else if (isRow(line) && header.at(-1) === INSTALL_HEADER) {
        const row = cells(line);
        found.push({
          section: section.number,
          heading: section.heading,
          line,
          cells: row,
          ...ownInstall(section.heading, row, team, entries, bound),
        });
      }
    }
  }
  return found;
}

/**
 * The rows of a team's install tables with their states, for a team other than the project team: a
 * row ready by its own declaration is held where another of those teams' declarations holds a row
 * at its page, since an install is the project's and not a team's. A declaration that cannot be
 * read refuses: the hold does not pass over it. An empty page is no page, and equals no other.
 * Each team's rows are read with its own entries first, so a hosted row a consent lifted holds no
 * other team's row, and a row lifted in one team is still held by another team's row at its page.
 */
function teamRows(
  root: string,
  team: string,
  declaration: string,
  entries: readonly SourceEntry[],
  bound: Bound,
): TeamRow[] | { refused: string } {
  const heldPages = new Set<string>();
  for (const other of teamNames()) {
    if (other === team || other === PROJECT_TEAM) continue;
    const read = readTeamDeclaration(root, other);
    if ("refused" in read) return read;
    for (const row of installRows(read.text, other, entries, bound)) {
      const page = row.cells[2] ?? "";
      if (row.install.state === "held" && page !== "") heldPages.add(page);
    }
  }
  // A browser server's pinned and bound line is held by no other row at its page (item 2026-11-30-001).
  return installRows(declaration, team, entries, bound).map(
    (row): TeamRow =>
      row.install.state === "ready" && heldPages.has(row.cells[2] ?? "") && !isBrowserRow(row.cells)
        ? { ...row, install: { state: "held", reason: TEAM_HOLD.otherTeam } }
        : row,
  );
}

/** The lines of `crew sources <team> --project` for a team other than the project team, after the declaration's path. */
function teamProjectLines(
  root: string,
  team: string,
  declaration: string,
  cwd: string,
  claudeFolder: string | null,
  env: NodeJS.ProcessEnv,
): string[] | { refused: string } {
  const project = detectedProject(cwd);
  if (project === null) return [NO_PROJECT];
  const record = readSourcesRecord(project.root);
  const rows = teamRows(root, team, declaration, record.entries, projectBound(project.root, env));
  if ("refused" in rows) return rows;
  const now = { root: project.root, claude: readInstalledPlugins(claudeFolder) };
  const lines: string[] = [];
  const platformLine = platformSeer(project.root, project.targets);
  let section = 0;
  for (const row of rows) {
    if (row.section !== section) lines.push(`${declarationLine(row.heading.replace(/^#+ /, ""))}:`);
    section = row.section;
    lines.push(declarationLine(row.line), ...stateLines(row, record.entries, now, team));
    // A row at a page a table names is told of whatever its state, and the line is no input of
    // that state; a row at no table's page only where a session may install it.
    const page = row.cells[2] ?? "";
    const platform = platformLine(page);
    const tool = rowToolNamed(page);
    if (platform !== null) lines.push(platform);
    else if (tool !== undefined || row.install.state === "ready")
      lines.push(rowProjectLine(tool, project.root, project.targets));
  }
  const ready = rows.filter((row) => row.install.state === "ready").length;
  return [
    ...lines,
    `ready: ${rowsCount(ready)}; held: ${rowsCount(rows.length - ready)}`,
    NOT_TOLD_OF_A_TEAM,
    ...(record.unread ? [UNREAD_RECORD] : []),
  ];
}

/** The marks of the rows a project may record: its own, by a framework, a tool or its stack. */
const OWN_MARKS: readonly RowMark[] = ["framework", "tool", "by stack"];
const NOT_RECORDED = {
  place: ".crew/local is not a folder of this project",
  bounds: "the row does not fit the record's bounds",
} as const;

/**
 * The one row of a team's form that is read at a page, with its line and the state the form prints
 * for it: the project team's among the rows that are the project's, another team's among the rows
 * of its install tables, where two rows at one page refuse since a record by its page would not
 * say which. `entries` are the record's, or none where the row is judged by the declaration alone.
 */
function recordedRow(
  root: string,
  team: string,
  declaration: string,
  targets: readonly Target[],
  page: string,
  entries: readonly SourceEntry[],
  bound: Bound,
): (StatedRow & { line: string }) | { refused: string } {
  const noRow = {
    refused: `no row of this project is read at that page: crew sources ${team} --project prints the rows and their pages`,
  };
  if (team === PROJECT_TEAM)
    return (
      projectRows(declaration, targets, entries).find(
        (candidate) => OWN_MARKS.includes(candidate.mark) && candidate.cells[2] === page,
      ) ?? noRow
    );
  const rows = teamRows(root, team, declaration, entries, bound);
  if ("refused" in rows) return rows;
  const [row, second] = rows.filter((candidate) => candidate.cells[2] === page);
  if (row === undefined) return noRow;
  if (second !== undefined)
    return {
      refused:
        "more than one row of this team is read at that page, so a record by its page would not say which",
    };
  return row;
}

/**
 * What Claude Code's record holds of each plugin a row's lines install, for an install's record
 * (item 2026-11-28-002): none where the lines install no plugin; refused, by the first plugin in the
 * lines' order it does not show, where a plugin line is of a shape the engine does not read or the
 * record cannot be read.
 */
function shownPlugins(
  lines: readonly string[],
  root: string,
  claudeFolder: string | null,
): { plugins?: RecordedPlugin[] } | { refused: string } {
  const found = pluginsOf(lines);
  if (found.length === 0) return {};
  const wanted = found.filter((plugin): plugin is RowPlugin => plugin !== "not read");
  if (wanted.length < found.length)
    return {
      refused:
        "not recorded: a line of the row installs a plugin in a form the engine does not read",
    };
  const claude = readInstalledPlugins(claudeFolder);
  if (claude === "unread")
    return {
      refused:
        "not recorded: Claude Code's record of installed plugins (plugins/installed_plugins.json in its configuration folder) could not be read",
    };
  const plugins: RecordedPlugin[] = [];
  for (const want of wanted) {
    const held = installedPlugin(claude, want.plugin, want.scope, root);
    const where = `${want.plugin} at the ${want.scope} scope for this project`;
    if (held === "absent")
      return {
        refused: `not recorded: Claude Code's record of installed plugins shows no ${where}; the row's lines run first`,
      };
    if (held === "odd")
      return {
        refused: `not recorded: Claude Code's record holds ${where} in a form the engine does not read`,
      };
    plugins.push({ ...want, ...held });
  }
  return { plugins };
}

/** The flags that record a row, each named after the decision it records. */
const RECORDING: readonly SourceDecision[] = ["installed", "declined", "consented"];

/**
 * `crew sources <team> --installed <page> | --declined <page> | --consented <page>`: one row of the
 * project's recorded by its page, at the time given. A consent is recorded for a row the
 * declaration alone holds as hosted and nothing else holds, whatever the record says of it; an
 * install and a refusal for a row the form calls ready, a hosted row a consent lifted among them. It refuses by the first case of the spec's table that holds, and
 * a refusal prints no row and no character of the page given. `root` is the plugin's folder and
 * `cwd` a folder of the project.
 */
export function recordSourcesCommand(
  root: string,
  args: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
  cwd: string,
  at: string,
  /** Claude Code's configuration folder, where its record of installed plugins is; null where none is named. */
  claudeFolder: string | null,
  /** The environment the command runs with: where the profile's integrity record is read. */
  env: NodeJS.ProcessEnv,
): { code: number; text: string } {
  const refuse = (text: string) => ({ code: 1, text });
  // One of the three flags, and no more: which one is the decision, and its value the page.
  const given = RECORDING.filter((flag) => flags[flag] !== undefined);
  const [decision] = given;
  if (decision === undefined || given.length !== 1) return refuse(USAGE);
  const page = flags[decision];
  if (typeof page !== "string" || page === "") return refuse(USAGE);
  if (args.length !== 1 || flags.project !== undefined) return refuse(USAGE);
  const team = args[0] ?? "";
  const read = readTeamDeclaration(root, team);
  if ("refused" in read) return refuse(read.refused);
  const project = detectedProject(cwd);
  // The command reaches here in a project; a caller with a folder in none is told so.
  if (project === null) return refuse(NO_PROJECT);
  if (sourcesPlaceRefused(project.root)) return refuse(`not recorded: ${NOT_RECORDED.place}`);
  // A consent is judged with no entry read, so one that stands does not hide the hold it answers.
  const entries = decision === "consented" ? [] : readSourcesRecord(project.root).entries;
  const found = recordedRow(
    root,
    team,
    read.text,
    project.targets,
    page,
    entries,
    projectBound(project.root, env),
  );
  if ("refused" in found) return refuse(found.refused);
  const row = found;
  if (decision === "consented") {
    if (row.hosted === undefined)
      return refuse("not recorded: the row is not held for being hosted");
    if (row.hosted.lifted.state === "held")
      return refuse(
        `not recorded: with the hosted hold lifted the row is still held, ${row.hosted.lifted.reason}`,
      );
  } else if (row.install.state === "held")
    return refuse(`not recorded: the row is held, ${row.install.reason}`);
  else if (row.install.state === "in the project already")
    return refuse("not recorded: the row is in the project already");
  const lines = installSpans(row.cells);
  const shown = decision === "installed" ? shownPlugins(lines, project.root, claudeFolder) : {};
  if ("refused" in shown) return refuse(shown.refused);
  const recorded = recordSourceRow(project.root, { team, page, decision, lines, ...shown }, at);
  if (!recorded.ok) return refuse(`not recorded: ${NOT_RECORDED[recorded.why]}`);
  return {
    code: 0,
    text: [
      declarationLine(row.line),
      `recorded: ${recorded.entry.decision} on ${dayOf(recorded.entry)}`,
      ...(recorded.replaced
        ? [`it replaces: ${recorded.replaced.decision} on ${dayOf(recorded.replaced)}`]
        : []),
      ...(decision !== "installed"
        ? []
        : (shown.plugins?.map((plugin) => `  ${pluginHead(plugin)} ${versionText(plugin)}`) ?? [
            `  ${NO_PLUGIN_VERSION}`,
          ])),
      ...(recorded.notKept
        ? [
            `the record that stood (${SOURCES_RECORD_NAME}) could not be read as the engine writes it and was not kept`,
          ]
        : []),
      LAST_LINE,
    ].join("\n"),
  };
}

/**
 * `crew sources [<team> [<n>]]`: the teams with their files, a team's index, or one section's own
 * lines; `crew sources <team> --project`: for the backend, the rows of its per-stack table that are
 * the project's at `cwd`; for another team, every row of its install tables with its state. Each ends with the fixed last line. A refusal carries no line of a declaration.
 */
export function sourcesCommand(
  root: string,
  args: readonly string[],
  /** `project`: the folder whose project's rows are asked for, with `--project`. */
  options: { project?: { cwd: string; claudeFolder: string | null; env: NodeJS.ProcessEnv } } = {},
): { code: number; text: string } {
  const refuse = (text: string) => ({ code: 1, text });
  const done = (lines: string[]) => ({ code: 0, text: [...lines, LAST_LINE].join("\n") });
  if (args.length > 2) return refuse(USAGE);
  const [team, n] = args;
  // The project's rows are one team's and no section's.
  if (options.project && (team === undefined || n !== undefined)) return refuse(USAGE);
  if (team === undefined) {
    const lines: string[] = [];
    for (const name of teamNames()) {
      const read = readTeamDeclaration(root, name);
      if ("refused" in read) return refuse(read.refused);
      lines.push(`${name}: ${declarationSections(read.text).length} sections, ${read.path}`);
    }
    return done(lines);
  }
  const read = readTeamDeclaration(root, team);
  if ("refused" in read) return refuse(read.refused);
  if (options.project) {
    if (team === PROJECT_TEAM)
      return done([
        read.path,
        ...projectLines(read.text, options.project.cwd, options.project.claudeFolder),
      ]);
    const lines = teamProjectLines(
      root,
      team,
      read.text,
      options.project.cwd,
      options.project.claudeFolder,
      options.project.env,
    );
    return "refused" in lines ? refuse(lines.refused) : done([read.path, ...lines]);
  }
  const sections = declarationSections(read.text);
  if (n === undefined) return done([read.path, ...sections.map(indexLine)]);
  const section = /^[1-9]\d*$/.test(n) ? sections[Number(n) - 1] : undefined;
  if (!section)
    return refuse(
      `${team} has ${sections.length} sections: give a number from 1 to ${sections.length}`,
    );
  return done(section.lines.map(declarationLine));
}

// Item 2026-12-01-005: the researcher's read-only commands (the researchers' definition,
// docs/specs/2026-11-15-researchers-team-design.md, section 6 and the open item at line 425). The
// researcher runs one simple command of the definition's list, every option read from that command's
// own allowlist: a denylist would miss gh's attached and grouped short flags (`-XPOST`, `-iXPOST`)
// and git's abbreviated long options (`--outp=x`). The reading is strict: any shell metacharacter,
// escape or line break denies, so no second program is reached.

export const RESEARCHER_REFUSAL =
  "the researcher runs one read-only command: git log, gh release list|view, gh issue list|view, gh search code|issues, gh api <path> (GET), or crew research <id> collect <source> <query> with no option; a command that writes is not run";

/** Characters that would make the line more than one simple command, or escape a word. */
const UNSAFE = /[;&|<>`$(){}\\\n\r]/;
/** The NUL byte, tested apart: a control character in a pattern is the lint's concern. */
const NUL = String.fromCharCode(0);

/** An allowlist: the options that take no value, and those that take the next word as their value. */
interface Options {
  flags: readonly string[];
  valued: readonly string[];
}

const GH_READ: Options = {
  flags: [],
  valued: ["-R", "--repo", "-L", "--limit", "--json", "-q", "--jq", "-t", "--template"],
};
const ISSUE_FILTERS = [
  "-s",
  "--state",
  "-l",
  "--label",
  "-a",
  "--assignee",
  "-A",
  "--author",
  "-S",
  "--search",
];

const SHAPES: { words: readonly string[]; options: Options; graphqlRefused?: true }[] = [
  {
    words: ["git", "log"],
    options: {
      flags: [
        "--oneline",
        "--stat",
        "--name-only",
        "--name-status",
        "--no-merges",
        "--reverse",
        "--all",
        "--decorate",
        "--graph",
        "--follow",
        "-p",
        "--patch",
      ],
      valued: [
        "-n",
        "--max-count",
        "--since",
        "--until",
        "--after",
        "--before",
        "--author",
        "--grep",
        "--format",
        "--pretty",
        "--date",
        "-S",
        "-G",
      ],
    },
  },
  { words: ["gh", "release", "list"], options: GH_READ },
  { words: ["gh", "release", "view"], options: GH_READ },
  {
    words: ["gh", "issue", "list"],
    options: { flags: [], valued: [...GH_READ.valued, ...ISSUE_FILTERS] },
  },
  {
    words: ["gh", "issue", "view"],
    options: { flags: ["-c", "--comments"], valued: GH_READ.valued },
  },
  {
    words: ["gh", "search", "code"],
    options: {
      flags: [],
      valued: [...GH_READ.valued, "--language", "--owner", "--extension", "--filename", "--match"],
    },
  },
  {
    words: ["gh", "search", "issues"],
    options: { flags: [], valued: [...GH_READ.valued, ...ISSUE_FILTERS] },
  },
  {
    words: ["gh", "api"],
    options: {
      flags: ["--paginate", "--slurp", "-i", "--include", "--silent", "--verbose"],
      // No --hostname (item 2026-12-02-004): it would send a GET to any host.
      valued: ["-q", "--jq", "-t", "--template", "--cache", "-p", "--preview"],
    },
    graphqlRefused: true,
  },
];

/** The words of a line with no metacharacter: whitespace splits, single and double quotes keep a word whole. */
function wordsOf(line: string): string[] | null {
  const words: string[] = [];
  let word = "";
  let quote: string | null = null;
  let inWord = false;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else word += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      inWord = true;
    } else if (/\s/.test(ch)) {
      if (inWord) words.push(word);
      word = "";
      inWord = false;
    } else {
      word += ch;
      inWord = true;
    }
  }
  if (quote) return null;
  if (inWord) words.push(word);
  return words;
}

/** Whether the words after a shape's own are all allowed: options from its list, any other word an operand. */
function optionsAllowed(rest: readonly string[], options: Options): boolean {
  let afterSeparator = false;
  for (let i = 0; i < rest.length; i++) {
    const w = rest[i] ?? "";
    if (afterSeparator || !w.startsWith("-")) continue;
    if (w === "--") {
      afterSeparator = true;
      continue;
    }
    if (/^-\d+$/.test(w)) continue; // git log -20
    if (options.flags.includes(w)) continue;
    const eq = w.indexOf("=");
    if (eq > 0 && w.startsWith("--") && options.valued.includes(w.slice(0, eq))) continue;
    if (options.valued.includes(w)) {
      if (i + 1 >= rest.length) return false;
      i++; // the next word is this option's value, whatever it holds
      continue;
    }
    return false;
  }
  return true;
}

/** Why the researcher may not run this command; null where it is one of the allowed shapes. */
export function researcherCommandRefusal(command: string): string | null {
  if (UNSAFE.test(command) || command.includes(NUL)) return RESEARCHER_REFUSAL;
  const words = wordsOf(command.trim());
  if (!words || !words.length) return RESEARCHER_REFUSAL;
  // A collect (item 2026-12-03-001): the engine sends the query, confined to the source's host and the
  // request's words. Only the plugin's `crew` on PATH, never `node <path>/crew.mjs`, which a repository
  // could hold; and no option at all, so `--agreed` (the user's) and `--mode` never pass.
  if (words[0] === "crew" && words[1] === "research" && words[3] === "collect")
    return words.length === 6 && words.every((w) => !w.startsWith("-")) ? null : RESEARCHER_REFUSAL;
  for (const shape of SHAPES) {
    if (!shape.words.every((w, i) => words[i] === w)) continue;
    const rest = words.slice(shape.words.length);
    if (shape.graphqlRefused) {
      const path = rest.find((w) => !w.startsWith("-"));
      if (path === undefined || path.replace(/^\/+/, "") === "graphql") return RESEARCHER_REFUSAL;
    }
    return optionsAllowed(rest, shape.options) ? null : RESEARCHER_REFUSAL;
  }
  return RESEARCHER_REFUSAL;
}

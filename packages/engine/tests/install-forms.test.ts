// Item 2026-12-05-006: the engine reads `npm install -g` of one registry package,
// `playwright-cli install --skills` alone and `npx -y skills add` as install forms (ADR 0025's
// amendment of 2026-12-05), and holds a last cell whose lines are joined by "or" (finding 257).

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { rowInstall } from "../src/team-sources.ts";
import { makeRepo, testEnv } from "./helpers.ts";

const ITEM = "2026-12-05-006";
const state = (last: string) =>
  rowInstall(["A tool", "its skills", "https://a.test/p", last], new Set());
const NO_FORM = {
  state: "held",
  reason: "its line is not one of the engine's install forms",
} as const;
const WORDY = { state: "held", reason: "its last cell says more than its lines" } as const;
const formsOf = (last: string) => {
  const read = state(last);
  return read.state === "ready" ? read.forms.map(({ form }) => form) : read;
};
/** A read with each form as printed, its label and its note. */
const printed = (last: string) => {
  const read = state(last);
  return read.state === "ready"
    ? { ...read, forms: read.forms.map(({ form, note }) => ({ form, note })) }
    : read;
};
const runsOf = (last: string) => {
  const read = state(last);
  return read.state === "ready" ? (read.runs ?? null) : read;
};
const NPM_NOTE =
  "installs the npm package named after it, from npm's registry, for the person's whole machine, in npm's global folder, running the package's install scripts; the engine does not read the package's telemetry: the session reads its page and says it before the yes (ADR 0028, point 4)";
const PLAYWRIGHT_NOTE =
  "runs the `playwright-cli` binary that `npm install -g @playwright/cli` installs; it writes the CLI's skill into the project's `.claude/skills`";
const ALLURE =
  "npx -y skills add allure-framework/skills --agent claude-code --skill '*' --yes --full-depth";

test(`${ITEM} AC-1: npm install -g of a package, then playwright-cli install --skills, is ready with the two notes in the row's order and no runs lines; npm install -g alone with its one note`, () => {
  const playwright = printed(
    "`npm install -g @playwright/cli@latest`, then `playwright-cli install --skills`",
  );
  expect(playwright).toEqual({
    state: "ready",
    forms: [
      { form: "npm install -g", note: NPM_NOTE },
      { form: "playwright-cli install --skills", note: PLAYWRIGHT_NOTE },
    ],
  });
  expect(printed("`npm install -g @letta-ai/letta-code`")).toEqual({
    state: "ready",
    forms: [{ form: "npm install -g", note: NPM_NOTE }],
  });
});

test(`${ITEM} AC-2: npx -y skills add with its options is ready with its note and the one runs line with telemetry off`, () => {
  const read = state(`\`${ALLURE}\``);
  expect(read.state).toBe("ready");
  if (read.state !== "ready") return;
  expect(read.forms.map(({ form }) => form)).toEqual(["npx -y skills add"]);
  expect(read.forms[0]?.note).toStartWith(
    "downloads and runs the npm package `skills` first, without npx asking (`-y`),",
  );
  expect(read.forms[0]?.note).toContain("DISABLE_TELEMETRY");
  expect(read.runs).toEqual([`DISABLE_TELEMETRY=1 ${ALLURE}`]);
});

test(`${ITEM} AC-3: a last cell whose lines are joined by "or" is held as saying more than its lines`, () => {
  expect(state("`npx skills add a/b`, or `npx skills add c/d`")).toEqual(WORDY);
  expect(state("`npx skills add a/b`; or `/plugin install c@d`")).toEqual(WORDY);
});

test(`${ITEM} AC-4: the lines that are no form stay held as no install form`, () => {
  for (const line of [
    "npm i -g a",
    "npm install a",
    "npm install --global a",
    "playwright-cli install",
    "npx -y a",
    "npx -y skills list",
  ])
    expect({ line, read: state(`\`${line}\``) }).toEqual({ line, read: NO_FORM });
});

test(`${ITEM} AC-5: a last cell joined by "then" or "and" reads as before`, () => {
  expect(runsOf("`npx skills add c/d`, then `npx skills add e/f --skill g`")).toEqual([
    "DISABLE_TELEMETRY=1 npx skills add c/d",
    "DISABLE_TELEMETRY=1 npx skills add e/f --skill g",
  ]);
  expect(runsOf("`npx skills add c/d` and `npx skills add e/f`")).toEqual([
    "DISABLE_TELEMETRY=1 npx skills add c/d",
    "DISABLE_TELEMETRY=1 npx skills add e/f",
  ]);
});

test(`${ITEM} AC-8: npm install -g is read only with one registry package name, and playwright-cli install --skills only alone`, () => {
  for (const line of [
    "npm install -g github:a/b",
    "npm install -g git+ssh://git@x/a.git",
    "npm install -g file:./a",
    "npm install -g ./a.tgz",
    "npm install -g a --registry r",
    "npm install -g --force",
    "npm install -g -f",
    "npm install -g --registry",
    "npm install -g --ignore-scripts",
    "npm install -g @-a/b",
    "npm install -g a b",
    "npm install -g",
    "playwright-cli install --skills x",
  ])
    expect({ line, read: state(`\`${line}\``) }).toEqual({ line, read: NO_FORM });
  expect(formsOf("`npm install -g a@1.2.3`")).toEqual(["npm install -g"]);
  expect(formsOf("`npm install -g @s/a`")).toEqual(["npm install -g"]);
});

const ROOT = join(import.meta.dir, "..", "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

test(`${ITEM} AC-10: ADR 0025's amendment, understand.md and finding 257 say what the item did`, () => {
  const adr = read("docs/adr/0025-the-session-installs-a-row-at-the-persons-yes.md");
  const heading = "## Amendment of 2026-12-05 (item 2026-12-05-006)";
  expect(adr).toContain(heading);
  // 2026-12-08-003: a later amendment follows, so this one runs to the next heading and no further.
  const fromHeading = adr.slice(adr.indexOf(heading));
  const nextHeading = fromHeading.indexOf("\n## ");
  const amendment = nextHeading === -1 ? fromHeading : fromHeading.slice(0, nextHeading);
  expect(amendment.startsWith(heading)).toBe(true);
  expect(amendment).not.toContain("## Amendment of 2026-12-08");
  for (const phrase of [
    "`npm install -g`",
    "`playwright-cli install --skills`",
    "`npx -y skills add`",
    "`npm i -g`",
    "`npm install --global`",
    "`github:a/b`",
    "`--registry`",
    "`LETTA_CODE_TELEM=0`",
    "`DO_NOT_TRACK=1`",
    "finding 257",
    '"or"',
    "5 ready and 22 held",
  ])
    expect({ phrase, found: amendment.includes(phrase) }).toEqual({ phrase, found: true });
  const understand = read("plugins/core/skills/crew/references/understand.md");
  expect(understand).toContain("`npx skills add` or `npx -y skills add`");
  const findings = read("docs/real-use/findings.md");
  const start = findings.indexOf("### 257.");
  const next = findings.indexOf("\n### ", start + 1);
  const finding = findings.slice(start, next < 0 ? undefined : next);
  expect(finding).toContain("- Outcome: closed by item `2026-12-05-006`");
});

/** What `crew sources <team> --project` prints, line by line, in a project that shows no stack. */
async function sources(team: string): Promise<string[]> {
  const root = makeRepo({ "package.json": "{}" });
  const out: string[] = [];
  const io: CliIo = {
    stdout: (text) => out.push(text),
    stderr: () => {},
    stdin: async () => "",
    env: testEnv(),
    cwd: root,
  };
  expect(await main(["sources", team, "--project"], io)).toBe(0);
  return out.join("").split("\n");
}

/** The lines printed under the one row that opens with `prefix`, up to the next row or heading. */
function under(lines: readonly string[], prefix: string): string[] {
  const at = lines.findIndex((line) => line.startsWith(prefix));
  expect(at, prefix).toBeGreaterThan(-1);
  const after = lines.slice(at + 1);
  const end = after.findIndex((line) => !line.startsWith("  "));
  return after
    .slice(0, end < 0 ? undefined : end)
    .filter((line) => !line.startsWith("  project: "));
}

test(`${ITEM} AC-9: crew sources prints Playwright's skill row and Allure ready with their notes and runs line, and Letta held by another team's row at its page`, async () => {
  const qa = await sources("qa");
  expect(under(qa, "| Playwright | The skill `playwright-cli`")).toEqual([
    "  install: ready",
    `    npm install -g: ${NPM_NOTE}`,
    `    playwright-cli install --skills: ${PLAYWRIGHT_NOTE}`,
  ]);
  const allure = under(qa, "| Allure | Allure's skills");
  expect(allure[0]).toBe("  install: ready");
  expect(allure[1]).toStartWith(
    "    npx -y skills add: downloads and runs the npm package `skills` first, without npx asking (`-y`),",
  );
  expect(allure.slice(2)).toEqual([`    runs: DISABLE_TELEMETRY=1 ${ALLURE}`]);
  const researchers = await sources("researchers");
  expect(under(researchers, "| Letta |")).toEqual([
    "  install: held, another team's declaration holds a row at its page",
  ]);
});

import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MANIFEST_MAX_BYTES } from "../src/detect/frameworks.ts";
import { isGitHubUrl, originIsGitHub } from "../src/detect/services.ts";
import { pluginRoot } from "../src/runtimes.ts";
import { LAST_LINE, sourcesCommand } from "../src/team-sources.ts";
import { cliIo, makeRepo, tempDir, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-08-003";
const REPO = join(import.meta.dir, "..", "..", "..");
const BACKEND = join(pluginRoot(), "teams", "backend.md");
const ERRORS = "error services this project shows:";
const SERVICES = "source hosting and databases this project shows:";
const HELD = "  install: held, it reaches production data with a credential";
const NOT_TOLD =
  "not told: a PHP project's database; Supabase and Neon outside the stacks whose client their pages name (Supabase: node, python; Neon: node); GitHub Enterprise Server at a host of its own; the source hosting of a checkout whose .git is a file (a worktree, a submodule); an origin that url.<base>.insteadOf or an included config changes";

const rowLine = (opens: string) => {
  const line = readFileSync(BACKEND, "utf8")
    .split("\n")
    .find((l) => l.startsWith(`| ${opens}`));
  if (!line) throw new Error(`no row opens with ${opens}`);
  return line;
};
const SOURCE = rowLine("Source, releases and issues");
const SQL = rowLine("Database: PostgreSQL and MySQL");
const SUPABASE = rowLine("Database: a project hosted on Supabase");
const NEON = rowLine("Database: a project hosted on Neon");

/** The lines of the form's section for source hosting and databases, without its heading and note. */
async function shown(root: string): Promise<{ rows: string[]; out: string; err: string }> {
  const run = await cliIo(root, testEnv())("sources", "backend", "--project");
  expect(run.code).toBe(0);
  const lines = run.out.trimEnd().split("\n");
  const from = lines.indexOf(SERVICES);
  const to = lines.findIndex((l) => l.startsWith("left out: "));
  expect(from).toBeGreaterThan(0);
  expect(to).toBeGreaterThan(from);
  return { rows: lines.slice(from + 2, to), out: run.out, err: run.err };
}

const node = (dependencies: Record<string, string>) =>
  makeRepo({ "package.json": JSON.stringify({ dependencies }) });

/** A checkout whose origin is written in its own config, as `git remote add` writes it. */
function withOrigin(url: string, files?: Record<string, string>): string {
  const root = makeRepo(files ?? { "package.json": JSON.stringify({ dependencies: { x: "1" } }) });
  execFileSync("git", ["-C", root, "remote", "add", "origin", url]);
  return root;
}

/** A checkout whose config is this text after what `git init` wrote. */
function withConfig(text: string): string {
  const root = makeRepo({ "package.json": JSON.stringify({ dependencies: { x: "1" } }) });
  const file = join(root, ".git", "config");
  writeFileSync(file, `${readFileSync(file, "utf8")}${text}`);
  return root;
}

test(`${ITEM} AC-1: the form prints the section between the error services' last row and the left-out line, with the error services' note word for word and each row held`, async () => {
  const run = await cliIo(node({ pg: "^8" }), testEnv())("sources", "backend", "--project");
  const lines = run.out.trimEnd().split("\n");
  const errors = lines.indexOf(ERRORS);
  const note = lines[errors + 1] ?? "";
  expect(note).toContain("a credential is held in Claude Code's environment");
  expect(lines.slice(errors)).toEqual([
    ERRORS,
    note,
    "  none",
    SERVICES,
    note,
    SQL,
    HELD,
    lines.at(-3) ?? "",
    NOT_TOLD,
    LAST_LINE,
  ]);
  expect(lines.at(-3)).toStartWith("left out: ");
});

test(`${ITEM} AC-1: each stack's own names show its database row, and a project that shows none prints none`, async () => {
  const cases: [string, Record<string, string>, string[]][] = [
    ["node pg", { "package.json": JSON.stringify({ dependencies: { pg: "1" } }) }, [SQL, HELD]],
    [
      "node mysql2",
      { "package.json": JSON.stringify({ dependencies: { mysql2: "1" } }) },
      [SQL, HELD],
    ],
    ["python psycopg", { "requirements.txt": "psycopg\n", "app.py": "x = 1\n" }, [SQL, HELD]],
    [
      "go pgx",
      {
        "go.mod": "module example.test/a\n\ngo 1.22\n\nrequire github.com/jackc/pgx/v5 v5.6.0\n",
        "main.go": "package main\n",
      },
      [SQL, HELD],
    ],
    [
      "rust tokio-postgres",
      {
        "Cargo.toml":
          '[package]\nname = "a"\nversion = "0.1.0"\n\n[dependencies]\ntokio-postgres = "0.7"\n',
      },
      [SQL, HELD],
    ],
    [
      "node supabase-js",
      { "package.json": JSON.stringify({ dependencies: { "@supabase/supabase-js": "2" } }) },
      [SUPABASE, HELD],
    ],
    [
      "node supabase ssr",
      { "package.json": JSON.stringify({ dependencies: { "@supabase/ssr": "1" } }) },
      [SUPABASE, HELD],
    ],
    [
      "python supabase",
      { "requirements.txt": "supabase\n", "app.py": "x = 1\n" },
      [SUPABASE, HELD],
    ],
    [
      "node neon",
      { "package.json": JSON.stringify({ dependencies: { "@neondatabase/serverless": "1" } }) },
      [NEON, HELD],
    ],
    [
      "node prisma's neon adapter",
      { "package.json": JSON.stringify({ dependencies: { "@prisma/adapter-neon": "1" } }) },
      [NEON, HELD],
    ],
    [
      "node, a driver and Neon's: both, in the declaration's order",
      {
        "package.json": JSON.stringify({
          dependencies: { "@neondatabase/serverless": "1", pg: "8" },
        }),
      },
      [SQL, HELD, NEON, HELD],
    ],
    ["node, nothing", { "package.json": JSON.stringify({ dependencies: { x: "1" } }) }, ["  none"]],
    [
      "php, any package",
      { "composer.json": JSON.stringify({ require: { "doctrine/dbal": "^4", "ext-pdo": "*" } }) },
      ["  none"],
    ],
    [
      "a name that only contains a sign's",
      { "package.json": JSON.stringify({ dependencies: { "pg-promise": "1" } }) },
      ["  none"],
    ],
    [
      "python's name in a node project",
      { "package.json": JSON.stringify({ dependencies: { supabase: "1" } }) },
      ["  none"],
    ],
    [
      "rust's name in a node project",
      { "package.json": JSON.stringify({ dependencies: { mysql: "1" } }) },
      ["  none"],
    ],
  ];
  for (const [name, files, rows] of cases)
    expect((await shown(makeRepo(files))).rows, name).toEqual(rows);
});

test(`${ITEM} AC-1: a row of a declaration whose first cell is no key of the table is not shown`, () => {
  const root = tempDir("crew-made-");
  write(
    root,
    "teams/backend.md",
    [
      "# Backend",
      "",
      "## Servers",
      "",
      "### Common to every stack",
      "",
      "| Use | Server | Read at | How it is added |",
      "| :- | :- | :- | :- |",
      "| Database: a | x | | |",
      "| Database: PostgreSQL and MySQL | y | | |",
      "",
    ].join("\n"),
  );
  const cwd = node({ pg: "1" });
  const lines = sourcesCommand(root, ["backend"], {
    project: { cwd, claudeFolder: null, env: testEnv() },
  }).text.split("\n");
  const from = lines.indexOf(SERVICES);
  expect(lines.slice(from + 2, from + 4)).toEqual([
    "| Database: PostgreSQL and MySQL | y | | |",
    HELD,
  ]);
  expect(lines.join("\n")).not.toContain("| Database: a |");
});

test(`${ITEM} AC-2: isGitHubUrl answers by the host alone, compared whole, and never for a value that only looks like GitHub's`, () => {
  for (const yes of [
    "https://github.com/o/r.git",
    "https://user:secret@github.com/o/r.git",
    "ssh://git@github.com:22/o/r.git",
    "git@github.com:o/r.git",
    "github.com:o/r.git",
    "https://GitHub.COM/o/r",
    "https://octocorp.ghe.com/o/r",
  ])
    expect(isGitHubUrl(yes), yes).toBe(true);
  for (const no of [
    "https://gitlab.com/o/r",
    "https://github.com.evil.example/x",
    "https://github.com@evil.example/x",
    "https://github.com:x@evil.example/x",
    "https://evil.example/github.com/x",
    "evil.example:github.com/x",
    "https://notgithub.com/x",
    "https://xghe.com/x",
    "https://evilghe.com/x",
    "https://ghe.com/x",
    "/srv/git/github.com/r.git",
    "file:///srv/github.com/r.git",
    "a/b:github.com",
    "https://user:secret@[bad/x",
    "https://github.com/o/r.git # mine",
    "https://github.com\\o/r.git",
    "https://evil.example#@github.com/x",
    "https://evil.example?@github.com/x",
    "ftp://github.com/o/r.git",
    "https://github.com\u0000/o/r",
    "",
  ])
    expect(isGitHubUrl(no), JSON.stringify(no)).toBe(false);
});

test(`${ITEM} AC-2: originIsGitHub reads the first url of the remote origin in the checkout's own config, and nothing through a link, a gitfile or past the cap`, () => {
  expect(originIsGitHub(withOrigin("https://github.com/o/r.git"))).toBe(true);
  expect(originIsGitHub(withOrigin("git@github.com:o/r.git"))).toBe(true);
  expect(originIsGitHub(withOrigin("https://gitlab.com/o/r.git"))).toBe(false);
  // No origin: what `git init` writes.
  expect(originIsGitHub(makeRepo())).toBe(false);
  // A remote of another name that points at GitHub is not the origin.
  const other = makeRepo();
  execFileSync("git", ["-C", other, "remote", "add", "upstream", "https://github.com/o/r.git"]);
  expect(originIsGitHub(other)).toBe(false);
  // Two urls: the first is taken, whichever it is.
  expect(
    originIsGitHub(
      withConfig(
        '[remote "origin"]\n\turl = https://gitlab.com/o/r\n\turl = https://github.com/o/r\n',
      ),
    ),
  ).toBe(false);
  expect(
    originIsGitHub(
      withConfig(
        '[remote "origin"]\n\turl = https://github.com/o/r\n\turl = https://gitlab.com/o/r\n',
      ),
    ),
  ).toBe(true);
  // A later section's url is not the origin's.
  expect(
    originIsGitHub(
      withConfig(
        '[remote "origin"]\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[remote "x"]\n\turl = https://github.com/o/r\n',
      ),
    ),
  ).toBe(false);
  // No spaces round the sign, a header in another case, a quoted value.
  expect(originIsGitHub(withConfig('[Remote "origin"]\nurl=https://github.com/o/r\n'))).toBe(true);
  expect(originIsGitHub(withConfig('[remote "origin"]\n\turl = "https://github.com/o/r"\n'))).toBe(
    true,
  );
  // A subsection of another case is another remote.
  expect(originIsGitHub(withConfig('[remote "Origin"]\n\turl = https://github.com/o/r\n'))).toBe(
    false,
  );

  // A config that is a link to one naming GitHub.
  const linked = withOrigin("https://github.com/o/r.git");
  renameSync(join(linked, ".git", "config"), join(linked, ".git", "config.real"));
  symlinkSync(join(linked, ".git", "config.real"), join(linked, ".git", "config"));
  expect(originIsGitHub(linked)).toBe(false);

  // A .git that is a file: a linked worktree of a checkout whose origin is GitHub's.
  const main = withOrigin("https://github.com/o/r.git");
  const worktree = join(tempDir("crew-wt-"), "wt");
  execFileSync("git", ["-C", main, "worktree", "add", "-q", worktree, "-b", "side"]);
  expect(originIsGitHub(main)).toBe(true);
  expect(originIsGitHub(worktree)).toBe(false);

  // Over the cap.
  const big = withOrigin("https://github.com/o/r.git");
  const file = join(big, ".git", "config");
  writeFileSync(file, `${readFileSync(file, "utf8")}#${"x".repeat(MANIFEST_MAX_BYTES)}\n`);
  expect(originIsGitHub(big)).toBe(false);
});

test(`${ITEM} AC-2: a config just under the cap whose one url line is crafted filler is answered in linear time`, () => {
  const head = '[remote "origin"]\n\turl = ';
  const room = MANIFEST_MAX_BYTES - 2048;
  for (const unit of [" ", '"', "@", ":", "a@", '" "', ": @", "=", "[", "\t"]) {
    const root = makeRepo();
    const file = join(root, ".git", "config");
    const filler = unit.repeat(Math.floor(room / unit.length));
    writeFileSync(file, `${readFileSync(file, "utf8")}${head}${filler}github.com/o/r\n`);
    const started = performance.now();
    originIsGitHub(root);
    expect(performance.now() - started, JSON.stringify(unit)).toBeLessThan(5000);
  }
});

test(`${ITEM} AC-2: through the command the Source row is printed for an origin at a tenant's host, and nothing of the url stands in either stream`, async () => {
  const tenant = await shown(
    withOrigin("https://zq7user:zq7pass@octocorp.ghe.com/zq7team/zq7repo.git"),
  );
  expect(tenant.rows).toEqual([SOURCE, HELD]);
  for (const part of ["octocorp", "zq7user", "zq7pass", "zq7team/zq7repo"]) {
    expect(tenant.out, part).not.toContain(part);
    expect(tenant.err, part).not.toContain(part);
  }
  // With a database too: the Source row first, as the declaration has them.
  const both = await shown(
    withOrigin("git@github.com:o/r.git", {
      "package.json": JSON.stringify({ dependencies: { pg: "1" } }),
    }),
  );
  expect(both.rows).toEqual([SOURCE, HELD, SQL, HELD]);
  // A malformed value that carries a password: no row, the command ends as with no origin.
  const bad = await shown(
    withConfig('[remote "origin"]\n\turl = https://zq7user:zq7pass@[zq7bad/x\n'),
  );
  expect(bad.rows).toEqual(["  none"]);
  for (const part of ["zq7user", "zq7pass", "zq7bad"]) {
    expect(bad.out, part).not.toContain(part);
    expect(bad.err, part).not.toContain(part);
  }
  expect((await shown(withOrigin("https://gitlab.com/o/r.git"))).rows).toEqual(["  none"]);
});

test(`${ITEM} AC-3: the form's closing not-told line names what nothing detects`, async () => {
  const run = await cliIo(node({ x: "1" }), testEnv())("sources", "backend", "--project");
  expect(run.out.trimEnd().split("\n").slice(-2)).toEqual([NOT_TOLD, LAST_LINE]);
  expect(run.out).not.toContain("which depend on a service nothing detects");
});

test(`${ITEM} AC-6: ADR 0025 carries the amendment on the source and database rows and the read of .git/config, and the method's understand reference says the form gives those rows, still held`, () => {
  const adrs = join(REPO, "docs", "adr");
  const name = readdirSync(adrs).find((f) => f.startsWith("0025-"));
  const adr = readFileSync(join(adrs, name ?? ""), "utf8");
  // 2026-12-08-004: a later amendment follows, so this one runs to the next heading and no further.
  const fromHeading = adr.slice(adr.indexOf("## Amendment of 2026-12-08 (item 2026-12-08-003)"));
  const nextHeading = fromHeading.indexOf("\n## ");
  const amendment = nextHeading === -1 ? fromHeading : fromHeading.slice(0, nextHeading);
  expect(amendment).toStartWith("## Amendment of 2026-12-08 (item 2026-12-08-003)");
  for (const sentence of [
    "`.git/config` is the one file the detectors open that is not a manifest",
    "It can hold a credential in plain text",
    "read as a regular file under 1 MiB, never through a link nor a gitfile",
    'Only the first url of `[remote "origin"]` is looked at',
    "One boolean leaves the function",
    "nothing of the file is printed, logged, recorded or stored in the profile",
    "Point 6's hold for a row of an error service holds a source row and a database row of the table Common to every stack the same way",
    "a PHP project's database",
    "GitHub Enterprise Server at a host of its own",
    "a checkout whose `.git` is a file",
    "`url.<base>.insteadOf` or an included config",
  ])
    expect(amendment, sentence).toContain(sentence);
  const understand = readFileSync(
    join(pluginRoot(), "skills", "crew", "references", "understand.md"),
    "utf8",
  );
  expect(understand).toContain(
    "by the frameworks and the tools its manifests show, and the source hosting and the databases it shows, each of those still held",
  );
});

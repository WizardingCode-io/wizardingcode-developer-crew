import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  claudeConfigFolder,
  installedPlugin,
  type PluginScope,
  readInstalledPlugins,
} from "../src/claude-plugins.ts";
import { pluginRoot } from "../src/runtimes.ts";
import { readSourcesRecord, recordSourceRow, sourcesRecordFile } from "../src/sources-record.ts";
import { LAST_LINE, pluginsOf, recordSourcesCommand } from "../src/team-sources.ts";
import { cliIo, makeRepo, tempDir, testEnv } from "./helpers.ts";

const ITEM = "2026-11-28-002";
const SHA = "e3ce007d86159e75ead5763fccbfb807b6cec10b";
const SHA2 = "8e4cab3499d100b9926ad2f5399e97f21817771a";
const SHA64 = "a".repeat(64);
const AT = "2026-11-28T10:00:00.000Z";
const DAY = "2026-11-28";
const TEAMS = [
  "security",
  "etl",
  "researchers",
  "qa",
  "architects",
  "devops",
  "agentic-os",
  "frontend",
] as const;
const HEADER = "| Tool or service | Server or skills | Read at | How it is installed |";
const RULE = "| :- | :- | :- | :- |";

const UNREAD_CLAUDE =
  "not recorded: Claude Code's record of installed plugins (plugins/installed_plugins.json in its configuration folder) could not be read";
const shows = (plugin: string, scope: string) =>
  `not recorded: Claude Code's record of installed plugins shows no ${plugin} at the ${scope} scope for this project; the row's lines run first`;
const oddForm = (plugin: string, scope: string) =>
  `not recorded: Claude Code's record holds ${plugin} at the ${scope} scope for this project in a form the engine does not read`;
const NOT_READ_LINE =
  "not recorded: a line of the row installs a plugin in a form the engine does not read";
const NOT_TOLD = "  version: not told, the row's lines install no Claude Code plugin";
const pluginLine = (plugin: string, scope: string, version: string, commit: string | null) =>
  `  plugin ${plugin} at the ${scope} scope: version ${version}, ${commit === null ? "no commit given by Claude Code" : `commit ${commit}`}`;

// Claude Code's record, as its version 2 holds it.
type Entry = Record<string, unknown>;
const claudeEntry = (scope: string, more: Entry = {}): Entry => ({
  scope,
  installPath: "/x/cache/p/1.2.3",
  version: "1.2.3",
  installedAt: AT,
  lastUpdated: AT,
  gitCommitSha: SHA,
  ...more,
});
/** A configuration folder whose record file holds a text, or the record of the plugins given. */
function claudeFolder(plugins: Record<string, unknown>, text?: string): string {
  const folder = tempDir("crew-claude-");
  mkdirSync(join(folder, "plugins"));
  writeFileSync(
    join(folder, "plugins", "installed_plugins.json"),
    text ?? JSON.stringify({ version: 2, plugins }),
  );
  return folder;
}
const read = (folder: string | null) => {
  const record = readInstalledPlugins(folder);
  if (record === "unread") throw new Error("the record was not read");
  return record;
};
const holds = (plugins: Record<string, unknown>, scope: PluginScope, root: string) =>
  installedPlugin(read(claudeFolder(plugins)), "a@b", scope, root);

test(`${ITEM} AC-9: Claude Code's configuration folder, its record of installed plugins and one plugin's entry are read only where each has its shape`, () => {
  // The folder: an absolute CLAUDE_CONFIG_DIR, else an absolute HOME's .claude, else none.
  expect(claudeConfigFolder({ CLAUDE_CONFIG_DIR: "/c", HOME: "/h" })).toBe("/c");
  expect(claudeConfigFolder({ CLAUDE_CONFIG_DIR: "cfg", HOME: "/h" })).toBeNull();
  expect(claudeConfigFolder({ CLAUDE_CONFIG_DIR: "./cfg", HOME: "/h" })).toBeNull();
  expect(claudeConfigFolder({ CLAUDE_CONFIG_DIR: "", HOME: "/h" })).toBe(join("/h", ".claude"));
  expect(claudeConfigFolder({ HOME: "/h" })).toBe(join("/h", ".claude"));
  expect(claudeConfigFolder({})).toBeNull();
  expect(claudeConfigFolder({ HOME: "" })).toBeNull();
  expect(claudeConfigFolder({ HOME: "h" })).toBeNull();
  // The record: version 2 and a plugins object, nothing else.
  expect(readInstalledPlugins(claudeFolder({ "a@b": [] }))).toEqual({ plugins: { "a@b": [] } });
  const unread = (text: string) => readInstalledPlugins(claudeFolder({}, text));
  expect(readInstalledPlugins(null)).toBe("unread");
  expect(readInstalledPlugins(tempDir("crew-claude-none-"))).toBe("unread");
  const good = claudeFolder({});
  const linked = tempDir("crew-claude-link-");
  mkdirSync(join(linked, "plugins"));
  symlinkSync(
    join(good, "plugins", "installed_plugins.json"),
    join(linked, "plugins", "installed_plugins.json"),
  );
  expect(readInstalledPlugins(linked)).toBe("unread");
  const folderAtName = tempDir("crew-claude-dir-");
  mkdirSync(join(folderAtName, "plugins", "installed_plugins.json"), { recursive: true });
  expect(readInstalledPlugins(folderAtName)).toBe("unread");
  expect(unread(JSON.stringify({ version: 2, plugins: {}, pad: "x".repeat(1024 * 1024) }))).toBe(
    "unread",
  );
  expect(unread("{")).toBe("unread");
  expect(unread("[]")).toBe("unread");
  for (const version of [1, 3, "2"])
    expect(unread(JSON.stringify({ version, plugins: {} }))).toBe("unread");
  expect(unread(JSON.stringify({ version: 2 }))).toBe("unread");
  expect(unread(JSON.stringify({ version: 2, plugins: null }))).toBe("unread");
  expect(unread(JSON.stringify({ version: 2, plugins: [] }))).toBe("unread");
  // One plugin's entry, by its scope and, at the project's scopes, its folder.
  const root = makeRepo();
  const found = { version: "1.2.3", commit: SHA };
  expect(holds({ "a@b": [claudeEntry("user")] }, "user", root)).toEqual(found);
  expect(
    holds({ "a@b": [claudeEntry("project", { projectPath: root })] }, "project", root),
  ).toEqual(found);
  const link = join(tempDir("crew-root-link-"), "here");
  symlinkSync(root, link);
  expect(
    holds({ "a@b": [claudeEntry("project", { projectPath: link })] }, "project", root),
  ).toEqual(found);
  expect(holds({ "a@b": [claudeEntry("local", { projectPath: root })] }, "local", root)).toEqual(
    found,
  );
  const other = makeRepo();
  for (const first of [null, "x", claudeEntry("project", { projectPath: other })])
    expect(
      holds({ "a@b": [first, claudeEntry("project", { projectPath: root })] }, "project", root),
    ).toEqual(found);
  expect(holds({ "a@b": [claudeEntry("user", { gitCommitSha: SHA64 })] }, "user", root)).toEqual({
    version: "1.2.3",
    commit: SHA64,
  });
  for (const version of ["v".repeat(64), "1.0.0+b_c-d"])
    expect(holds({ "a@b": [claudeEntry("user", { version })] }, "user", root)).toEqual({
      version,
      commit: SHA,
    });
  const { gitCommitSha: _left, ...noSha } = claudeEntry("user");
  expect(holds({ "a@b": [noSha] }, "user", root)).toEqual({ version: "1.2.3", commit: null });
  // Absent.
  expect(holds({}, "user", root)).toBe("absent");
  expect(holds({ "a@b": claudeEntry("user") }, "user", root)).toBe("absent");
  expect(holds({ "a@b": [claudeEntry("project", { projectPath: other })] }, "project", root)).toBe(
    "absent",
  );
  expect(
    holds(
      { "a@b": [claudeEntry("project", { projectPath: join(root, "gone") })] },
      "project",
      root,
    ),
  ).toBe("absent");
  expect(holds({ "a@b": [claudeEntry("project", { projectPath: 7 })] }, "project", root)).toBe(
    "absent",
  );
  expect(holds({ "a@b": [claudeEntry("user")] }, "project", root)).toBe("absent");
  // The scope is asked whatever the folder: a project entry of this folder is no user entry, and a
  // user entry that names this folder is no project entry.
  expect(holds({ "a@b": [claudeEntry("project", { projectPath: root })] }, "user", root)).toBe(
    "absent",
  );
  expect(holds({ "a@b": [claudeEntry("user", { projectPath: root })] }, "project", root)).toBe(
    "absent",
  );
  // A local entry is of its folder, as a project entry is.
  expect(holds({ "a@b": [claudeEntry("local", { projectPath: other })] }, "local", root)).toBe(
    "absent",
  );
  expect(installedPlugin(read(claudeFolder({})), "constructor", "user", root)).toBe("absent");
  // Odd: a matching entry whose version or commit has another shape.
  for (const version of ["1 2", "1\n2", "v".repeat(65), "", 7])
    expect(holds({ "a@b": [claudeEntry("user", { version })] }, "user", root)).toBe("odd");
  for (const gitCommitSha of ["a".repeat(39), "a".repeat(41), SHA.toUpperCase(), 7])
    expect(holds({ "a@b": [claudeEntry("user", { gitCommitSha })] }, "user", root)).toBe("odd");
});

test(`${ITEM} AC-10: the plugins a row's lines install, each at its line's scope, and the plugin lines the engine does not read`, () => {
  const of = (line: string) => pluginsOf([line]);
  expect(of("/plugin install a@b")).toEqual([{ plugin: "a@b", scope: "project" }]);
  expect(of("claude plugin install a@b")).toEqual([{ plugin: "a@b", scope: "user" }]);
  expect(of("claude plugin install a@b --scope project")).toEqual([
    { plugin: "a@b", scope: "project" },
  ]);
  expect(of("claude plugin install -s local a@b")).toEqual([{ plugin: "a@b", scope: "local" }]);
  expect(of("claude plugin install a@b --scope user")).toEqual([{ plugin: "a@b", scope: "user" }]);
  expect(of("claude plugin install --scope project a@b")).toEqual([
    { plugin: "a@b", scope: "project" },
  ]);
  for (const none of [
    "npx skills add x",
    "composer require a/b",
    "claude plugin marketplace add a/b",
  ])
    expect(of(none)).toEqual([]);
  for (const notRead of [
    "claude plugin install a@b --config k=v",
    "claude plugin install a",
    "claude plugin install a@b --scope project --scope user",
    "claude plugin install a@b -s project -s user",
    "claude plugin install a@b --scope global",
    "claude plugin install a@b --scope",
    "claude plugin install a@b -s",
    "claude plugin install a@b --scope=project",
    "claude plugin install a@b c@d",
  ])
    expect(of(notRead)).toEqual(["not read"]);
  expect(
    pluginsOf(["/plugin marketplace add a/m", "/plugin install a@b", "claude plugin install c@d"]),
  ).toEqual([
    { plugin: "a@b", scope: "project" },
    { plugin: "c@d", scope: "user" },
  ]);
});

const declaration = (...rows: string[]) =>
  ["### Installed", "", HEADER, RULE, ...rows, ""].join("\n");
const row = (name: string, page: string, last: string) =>
  `| ${name} | its skills | ${page} | ${last} |`;
function ownRoot(qa: string): string {
  const root = tempDir("crew-version-root-");
  mkdirSync(join(root, "teams"));
  for (const team of TEAMS)
    writeFileSync(join(root, "teams", `${team}.md`), team === "qa" ? qa : "## 3. Nothing\n");
  return root;
}
const ONE = "https://a.test/one";
const TWO = "https://a.test/two";
const OPTION = "https://a.test/option";
const SKILLS = "https://a.test/skills";
const NONE = "https://a.test/none";
const HOSTED = "https://a.test/hosted";
const QA = declaration(
  row("One", ONE, "`/plugin install a@b`"),
  row("Two", TWO, "`/plugin install a@b`, then `/plugin install c@d`"),
  row("Option", OPTION, "`claude plugin install a@b --config k=v`"),
  row("Skills", SKILLS, "`npx skills add a/b`"),
  row("No commit", NONE, "`/plugin install a@b`"),
  "| Hosted | a server, hosted | https://a.test/hosted | `/plugin install a@b` |",
);
const refused = (text: string) => ({ code: 1, text });

test(`${ITEM} AC-11: an install of a plugin row records what Claude Code's record holds of each plugin, and refuses, writing nothing, where it shows none`, () => {
  const cwd = makeRepo();
  const root = ownRoot(QA);
  const at = (folder: string | null, page: string, decision = "installed") =>
    recordSourcesCommand(root, ["qa"], { [decision]: page }, cwd, AT, folder, testEnv());
  const here = (more: Entry = {}) => [claudeEntry("project", { projectPath: cwd, ...more })];
  const entries = () => readSourcesRecord(cwd).entries;
  // Refusals first: nothing is written by any of them.
  expect(at(null, ONE)).toEqual(refused(UNREAD_CLAUDE));
  expect(at(claudeFolder({}, "{"), ONE)).toEqual(refused(UNREAD_CLAUDE));
  expect(at(claudeFolder({ "a@b": [claudeEntry("user")] }), ONE)).toEqual(
    refused(shows("a@b", "project")),
  );
  expect(
    at(claudeFolder({ "a@b": [claudeEntry("project", { projectPath: makeRepo() })] }), ONE),
  ).toEqual(refused(shows("a@b", "project")));
  expect(at(claudeFolder({ "a@b": here({ version: "1 2" }) }), ONE)).toEqual(
    refused(oddForm("a@b", "project")),
  );
  expect(at(claudeFolder({ "a@b": here() }), TWO)).toEqual(refused(shows("c@d", "project")));
  expect(at(claudeFolder({ "c@d": here() }), TWO)).toEqual(refused(shows("a@b", "project")));
  expect(at(claudeFolder({ "a@b": [claudeEntry("user")] }), OPTION)).toEqual(
    refused(NOT_READ_LINE),
  );
  expect(entries()).toEqual([]);
  // A recorded row: its plugins with the version and the commit Claude Code holds.
  const one = at(claudeFolder({ "a@b": here() }), ONE);
  expect(one).toEqual({
    code: 0,
    text: [
      row("One", ONE, "`/plugin install a@b`"),
      `recorded: installed on ${DAY}`,
      pluginLine("a@b", "project", "1.2.3", SHA),
      LAST_LINE,
    ].join("\n"),
  });
  expect(entries()).toEqual([
    {
      team: "qa",
      page: ONE,
      decision: "installed",
      at: AT,
      lines: ["/plugin install a@b"],
      plugins: [{ plugin: "a@b", scope: "project", version: "1.2.3", commit: SHA }],
    },
  ]);
  // A refusal leaves the record that stood as it was.
  const before = readFileSync(sourcesRecordFile(cwd), "utf8");
  expect(at(claudeFolder({ "a@b": here() }), TWO)).toEqual(refused(shows("c@d", "project")));
  expect(readFileSync(sourcesRecordFile(cwd), "utf8")).toBe(before);
  const two = at(
    claudeFolder({ "a@b": here(), "c@d": here({ version: "2.0.0", gitCommitSha: SHA2 }) }),
    TWO,
  );
  expect(two.text.split("\n").slice(2, 4)).toEqual([
    pluginLine("a@b", "project", "1.2.3", SHA),
    pluginLine("c@d", "project", "2.0.0", SHA2),
  ]);
  expect(entries().find((e) => e.page === TWO)?.plugins).toEqual([
    { plugin: "a@b", scope: "project", version: "1.2.3", commit: SHA },
    { plugin: "c@d", scope: "project", version: "2.0.0", commit: SHA2 },
  ]);
  const { gitCommitSha: _left, projectPath: _path, ...noSha } = here()[0] ?? {};
  const nocommit = at(claudeFolder({ "a@b": [{ ...noSha, projectPath: cwd }] }), NONE);
  expect(nocommit.text.split("\n")[2]).toBe(pluginLine("a@b", "project", "1.2.3", null));
  expect(entries().find((e) => e.page === NONE)?.plugins).toEqual([
    { plugin: "a@b", scope: "project", version: "1.2.3", commit: null },
  ]);
  // A row of no plugin is recorded as before, and says no version is told.
  const skills = at(null, SKILLS);
  expect(skills.text.split("\n").slice(1, 3)).toEqual([`recorded: installed on ${DAY}`, NOT_TOLD]);
  expect(Object.keys(entries().find((e) => e.page === SKILLS) ?? {})).not.toContain("plugins");
  // A refusal and a consent read no Claude Code record: a null folder does not refuse them.
  const consented = at(null, HOSTED, "consented");
  expect(consented.code).toBe(0);
  expect(consented.text.split("\n").slice(1)).toEqual([`recorded: consented on ${DAY}`, LAST_LINE]);
  expect(Object.keys(entries().find((e) => e.page === HOSTED) ?? {})).not.toContain("plugins");
  const declined = at(null, ONE, "declined");
  expect(declined.code).toBe(0);
  expect(declined.text.split("\n").slice(1)).toEqual([
    `recorded: declined on ${DAY}`,
    `it replaces: installed on ${DAY}`,
    LAST_LINE,
  ]);
  expect(Object.keys(entries().find((e) => e.page === ONE) ?? {})).not.toContain("plugins");
});

const recordText = (rows: unknown[]) => JSON.stringify({ version: 1, rows });
const baseEntry = (more: Entry = {}): Entry => ({
  team: "qa",
  page: ONE,
  decision: "installed",
  at: AT,
  lines: ["/plugin install a@b"],
  ...more,
});
const recorded = (more: Entry = {}) => ({
  plugin: "a@b",
  scope: "project",
  version: "1.2.3",
  commit: SHA,
  ...more,
});
function readsAs(rows: unknown[]): number | "none" {
  const cwd = makeRepo();
  mkdirSync(join(cwd, ".crew", "local"), { recursive: true });
  writeFileSync(sourcesRecordFile(cwd), recordText(rows));
  const read = readSourcesRecord(cwd);
  return read.unread ? "none" : read.entries.length;
}

test(`${ITEM} AC-12: the record of installs reads an entry's plugins only in the shape the recorder writes`, () => {
  expect(readsAs([baseEntry()])).toBe(1);
  expect(readsAs([baseEntry({ plugins: [recorded()] })])).toBe(1);
  expect(readsAs([baseEntry({ plugins: Array.from({ length: 20 }, () => recorded()) })])).toBe(1);
  const long = `${"a".repeat(100)}@${"b".repeat(99)}`;
  expect(long.length).toBe(200);
  expect(readsAs([baseEntry({ plugins: [recorded({ plugin: long })] })])).toBe(1);
  expect(readsAs([baseEntry({ plugins: [recorded({ commit: SHA64 })] })])).toBe(1);
  expect(readsAs([baseEntry({ plugins: [recorded({ commit: null })] })])).toBe(1);
  // What the recorder writes reads back.
  const cwd = makeRepo();
  const written = recordSourceRow(
    cwd,
    {
      team: "qa",
      page: ONE,
      decision: "installed",
      lines: ["/plugin install a@b"],
      plugins: [{ plugin: "a@b", scope: "project", version: "1.2.3", commit: SHA }],
    },
    AT,
  );
  expect(written.ok).toBe(true);
  const back: unknown = readSourcesRecord(cwd);
  expect(back).toEqual({ entries: [baseEntry({ plugins: [recorded()] })], unread: false });
  // Misfits: the whole file reads as no record.
  for (const misfit of [
    baseEntry({ decision: "declined", plugins: [recorded()] }),
    baseEntry({ decision: "consented", plugins: [recorded()] }),
    baseEntry({ plugins: [] }),
    baseEntry({ plugins: Array.from({ length: 21 }, () => recorded()) }),
    baseEntry({ plugins: [{ ...recorded(), more: 1 }] }),
    baseEntry({ plugins: [{ plugin: "a@b", scope: "project", version: "1.2.3" }] }),
    baseEntry({ plugins: [recorded({ plugin: "ab" })] }),
    baseEntry({ plugins: [recorded({ plugin: `${long}x` })] }),
    baseEntry({ plugins: [recorded({ scope: "global" })] }),
    baseEntry({ plugins: [recorded({ version: "1 2" })] }),
    baseEntry({ plugins: [recorded({ commit: "x" })] }),
    baseEntry({ plugins: recorded() }),
  ])
    expect(readsAs([baseEntry({ page: TWO }), misfit])).toBe("none");
});

// The real declarations: the security team's security-guidance row, the backend's Astral row in a
// FastAPI project with uv, and the QA team's Cypress row, which installs no Claude Code plugin.
const GUIDANCE = "https://code.claude.com/docs/en/security-guidance";
const GUIDANCE_LINE = "/plugin install security-guidance@claude-plugins-official";
const GUIDANCE_ID = "security-guidance@claude-plugins-official";
const ASTRAL = "https://github.com/astral-sh/agent-plugins";
const CYPRESS = "https://github.com/cypress-io/ai-toolkit";
const linesOfRow = (team: string, page: string) => {
  const line = readFileSync(join(pluginRoot(), "teams", `${team}.md`), "utf8")
    .split("\n")
    .find((l) => l.startsWith("| ") && l.split(" | ")[2] === page);
  if (!line) throw new Error(`no row of ${team} at ${page}`);
  return [...(line.split(" | ").at(-1) ?? "").matchAll(/`([^`]*)`/g)].map((m) => m[1] ?? "");
};
/** The lines printed under the row read at a page, to the next row, heading or count. */
function under(text: string, page: string): string[] {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.startsWith("| ") && l.split(" | ")[2] === page);
  if (at < 0) throw new Error(`no row at ${page}`);
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith("  ")) break;
    out.push(line);
  }
  return out;
}
const fastapiProject = () =>
  makeRepo({
    "pyproject.toml": '[project]\nname = "x"\nversion = "0"\ndependencies = ["fastapi"]\n',
    "uv.lock": "version = 1\n",
  });
const plantInstalled = (
  cwd: string,
  team: string,
  page: string,
  plugins?: { plugin: string; scope: PluginScope; version: string; commit: string | null }[],
  lines = linesOfRow(team, page),
) =>
  expect(
    recordSourceRow(
      cwd,
      { team, page, decision: "installed", lines, ...(plugins ? { plugins } : {}) },
      AT,
    ).ok,
  ).toBe(true);
const later = (plugin: string, scope: string, version: string, commit: string | null) =>
  `    plugin ${plugin} at the ${scope} scope: ${version === "" ? "" : `version ${version}, `}${commit === null ? "no commit given by Claude Code" : `commit ${commit}`}`;

test(`${ITEM} AC-13: a project's form says under a recorded plugin row whether Claude Code still holds what was recorded`, async () => {
  const cwd = fastapiProject();
  const folder = claudeFolder({});
  const env = { ...testEnv(), CLAUDE_CONFIG_DIR: folder };
  const run = cliIo(cwd, env);
  const write = (plugins: Record<string, unknown>) =>
    writeFileSync(
      join(folder, "plugins", "installed_plugins.json"),
      JSON.stringify({ version: 2, plugins }),
    );
  const at = (more: Entry = {}) => [claudeEntry("project", { projectPath: cwd, ...more })];
  const INSTALLED = `  install: installed, recorded on ${DAY}`;
  plantInstalled(cwd, "security", GUIDANCE, [
    { plugin: GUIDANCE_ID, scope: "project", version: "1.2.3", commit: SHA },
  ]);
  const security = async () => under((await run("sources", "security", "--project")).out, GUIDANCE);
  write({ [GUIDANCE_ID]: at() });
  expect((await security()).slice(0, 2)).toEqual([
    INSTALLED,
    `${later(GUIDANCE_ID, "project", "1.2.3", SHA)}, as recorded`,
  ]);
  write({ [GUIDANCE_ID]: at({ version: "1.2.4", gitCommitSha: SHA2 }) });
  expect((await security())[1]).toBe(
    `    plugin ${GUIDANCE_ID} at the project scope: recorded at version 1.2.3, commit ${SHA}; Claude Code's record now holds version 1.2.4, commit ${SHA2}`,
  );
  // Another version at the same commit is another install.
  write({ [GUIDANCE_ID]: at({ version: "1.2.4" }) });
  expect((await security())[1]).toBe(
    `    plugin ${GUIDANCE_ID} at the project scope: recorded at version 1.2.3, commit ${SHA}; Claude Code's record now holds version 1.2.4, commit ${SHA}`,
  );
  const { gitCommitSha: _left, ...noSha } = at()[0] ?? {};
  write({ [GUIDANCE_ID]: [noSha] });
  expect((await security())[1]).toBe(
    `    plugin ${GUIDANCE_ID} at the project scope: recorded at version 1.2.3, commit ${SHA}; Claude Code's record now holds version 1.2.3, no commit given by Claude Code`,
  );
  write({});
  expect((await security())[1]).toBe(
    `    plugin ${GUIDANCE_ID} at the project scope: recorded at version 1.2.3, commit ${SHA}; Claude Code's record no longer holds it for this project`,
  );
  write({ [GUIDANCE_ID]: at({ version: "1 2" }) });
  expect((await security())[1]).toBe(
    `    plugin ${GUIDANCE_ID} at the project scope: recorded at version 1.2.3, commit ${SHA}; Claude Code's record holds it in a form the engine does not read`,
  );
  writeFileSync(join(folder, "plugins", "installed_plugins.json"), "{");
  expect((await security())[1]).toBe(
    "    what is installed now is not told: Claude Code's record of installed plugins could not be read",
  );
  // A commit recorded null, then read null.
  plantInstalled(cwd, "security", GUIDANCE, [
    { plugin: GUIDANCE_ID, scope: "project", version: "1.2.3", commit: null },
  ]);
  write({ [GUIDANCE_ID]: [noSha] });
  expect((await security())[1]).toBe(
    `${later(GUIDANCE_ID, "project", "1.2.3", null)}, as recorded`,
  );
  // An entry recorded before the engine recorded versions, and a row of no plugin.
  plantInstalled(cwd, "security", GUIDANCE);
  expect((await security()).slice(0, 2)).toEqual([
    INSTALLED,
    "    version: not recorded; the install was recorded before the engine recorded versions",
  ]);
  plantInstalled(cwd, "qa", CYPRESS);
  const qa = under((await run("sources", "qa", "--project")).out, CYPRESS);
  expect(qa.slice(0, 2)).toEqual([INSTALLED, `  ${NOT_TOLD}`]);
  // A declined row and a row whose lines changed print none of these lines.
  expect(
    recordSourceRow(
      cwd,
      { team: "qa", page: CYPRESS, decision: "declined", lines: linesOfRow("qa", CYPRESS) },
      AT,
    ).ok,
  ).toBe(true);
  const declined = under((await run("sources", "qa", "--project")).out, CYPRESS);
  expect(declined.some((l) => l.includes("version") || l.includes("plugin "))).toBe(false);
  plantInstalled(
    cwd,
    "security",
    GUIDANCE,
    [{ plugin: GUIDANCE_ID, scope: "project", version: "1.2.3", commit: SHA }],
    ["/plugin install other@claude-plugins-official"],
  );
  const changed = await security();
  expect(changed[0]).toBe(
    `  install: ready, its line changed since it was recorded as installed on ${DAY}`,
  );
  expect(
    changed.some((l) => l.includes("recorded at version") || l.endsWith(", as recorded")),
  ).toBe(false);
  // The backend's form: Astral's row, its two plugin-free and plugin lines.
  const astral = linesOfRow("backend", ASTRAL);
  const astralId = (astral.find((l) => l.startsWith("/plugin install ")) ?? "").slice(16);
  plantInstalled(cwd, "backend", ASTRAL, [
    { plugin: astralId, scope: "project", version: "0.4.0", commit: SHA },
  ]);
  write({ [astralId]: at({ version: "0.4.0" }) });
  const backend = under((await run("sources", "backend", "--project")).out, ASTRAL);
  expect(backend.slice(0, 2)).toEqual([
    INSTALLED,
    `${later(astralId, "project", "0.4.0", SHA)}, as recorded`,
  ]);
});

test(`${ITEM} AC-14: on the real declarations, from the bundle under Node, the security-guidance row records its version and commit and a later read says when the commit changed`, () => {
  const cwd = makeRepo({ "README.md": "x\n" });
  const folder = claudeFolder({ [GUIDANCE_ID]: [claudeEntry("project", { projectPath: cwd })] });
  const env = { ...testEnv(), CLAUDE_CONFIG_DIR: folder };
  const bundle = join(pluginRoot(), "dist", "crew.mjs");
  const crew = (...args: string[]) =>
    spawnSync("node", [bundle, ...args], { cwd, env, encoding: "utf8" });
  expect(linesOfRow("security", GUIDANCE)).toEqual([GUIDANCE_LINE]);
  const recordedRun = crew("sources", "security", "--installed", GUIDANCE);
  expect({ status: recordedRun.status, err: recordedRun.stderr }).toEqual({ status: 0, err: "" });
  expect(recordedRun.stdout).toContain(`\n${pluginLine(GUIDANCE_ID, "project", "1.2.3", SHA)}\n`);
  const first = crew("sources", "security", "--project");
  expect(under(first.stdout, GUIDANCE)[1]).toBe(
    `${later(GUIDANCE_ID, "project", "1.2.3", SHA)}, as recorded`,
  );
  writeFileSync(
    join(folder, "plugins", "installed_plugins.json"),
    JSON.stringify({
      version: 2,
      plugins: {
        [GUIDANCE_ID]: [claudeEntry("project", { projectPath: cwd, gitCommitSha: SHA2 })],
      },
    }),
  );
  expect(under(crew("sources", "security", "--project").stdout, GUIDANCE)[1]).toBe(
    `    plugin ${GUIDANCE_ID} at the project scope: recorded at version 1.2.3, commit ${SHA}; Claude Code's record now holds version 1.2.3, commit ${SHA2}`,
  );
});

test(`${ITEM} AC-15: the reference tells the session what --installed records for a plugin row, and ADR 0025's amendment says the rest`, () => {
  const understand = readFileSync(
    join(pluginRoot(), "skills", "crew", "references", "understand.md"),
    "utf8",
  );
  const sentence =
    "For a row that installs Claude Code plugins, `--installed` records the version and the commit Claude Code's own record holds for each plugin at the line's scope, and refuses where it shows none: run the row's lines first, and never record an install that did not happen; a later `--project` says whether what is installed is still that.";
  const recording =
    "Once a row's lines ran, record it with crew sources backend --installed <page>";
  expect(understand).toContain(sentence);
  expect(understand.indexOf(sentence)).toBeGreaterThan(understand.indexOf(recording));
  const adr = readFileSync(
    join(
      pluginRoot(),
      "..",
      "..",
      "docs",
      "adr",
      "0025-the-session-installs-a-row-at-the-persons-yes.md",
    ),
    "utf8",
  );
  const heading = "## Amendment of 2026-11-28 (item 2026-11-28-002)";
  // 2026-11-30-001: this amendment runs to the browser servers' heading and to no other.
  const [amendment = "", ...later] = adr.slice(adr.indexOf(heading)).split("\n## ");
  expect(adr.indexOf(heading)).toBeGreaterThan(
    adr.indexOf("## Amendment of 2026-11-28 (item 2026-11-28-001)"),
  );
  expect(later.map((part) => part.split("\n")[0])).toEqual([
    "Amendment of 2026-11-30 (item 2026-11-30-001)",
    "Amendment of 2026-12-03 (item 2026-12-03-003)",
    "Amendment of 2026-12-05 (item 2026-12-05-006)",
    "Amendment of 2026-12-08 (item 2026-12-08-003)",
    "Amendment of 2026-12-08 (item 2026-12-08-004)",
    "Amendment of 2026-12-08 (item 2026-12-08-005)",
    "Amendment of 2026-12-08 (item 2026-12-08-006)",
    "Amendment of 2026-12-08 (item 2026-12-08-007)",
    "Amendment of 2026-12-09 (item 2026-12-09-001)",
    "Amendment of 2026-12-09 (item 2026-12-09-006)",
  ]);
  for (const words of [
    "installed_plugins.json",
    "CLAUDE_CONFIG_DIR",
    "gitCommitSha",
    "release-stable",
    "D-1",
    "2026-11-28",
    "as recorded",
    "now holds",
    "no longer holds",
    "in a form the engine does not read",
    "points `CLAUDE_CONFIG_DIR` at another",
    "a relative `CLAUDE_CONFIG_DIR` is not read",
    "reads as no record",
  ])
    expect(amendment).toContain(words);
});

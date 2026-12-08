import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  endingsIn,
  LISTING_BOUND,
  type OpenDir,
  PLATFORMS,
  type Platform,
  platformSeer,
} from "../src/detect/platforms.ts";
import { ROW_TOOLS } from "../src/detect/row-tools.ts";
import { rowToolNamed } from "../src/detect/row-tools-tests.ts";
import { pluginRoot } from "../src/runtimes.ts";
import { cells, LAST_LINE, recordSourcesCommand, sourcesCommand } from "../src/team-sources.ts";
import { cliIo, makeRepo, tempDir, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-08-004";
const REPO = join(import.meta.dir, "..", "..", "..");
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
type Team = (typeof TEAMS)[number];
const NOT_TOLD =
  "not told: whether this project uses the tool or the service of a row with no project line under it; a project line says what a manifest, a file or a folder of the tool's own name, or for GitHub the checkout's origin, shows at the checkout's root or in a target's folder, and a tool used with no such sign is not shown; the heading over a row says when it applies";

const GITHUB = "https://github.com/github/github-mcp-server";
const BUILDKITE = "https://buildkite.com/docs/apis/mcp-server";
const BUILDKITE_SKILLS = "https://github.com/buildkite/skills";
const AZURE =
  "https://learn.microsoft.com/en-us/azure/devops/mcp-server/remote-mcp-server?view=azure-devops";
const OPENTOFU = "https://github.com/opentofu/opentofu-mcp-server";
const TERRAFORM = "https://github.com/hashicorp/terraform-mcp-server";
const HASHICORP = "https://github.com/hashicorp/agent-skills";
const PULUMI = "https://github.com/pulumi/agent-skills";
const INFRACOST = "https://github.com/infracost/agent-skills";
const RENDER = "https://github.com/render-oss/skills";
const FLY = "https://github.com/superfly/skills";
const RAILWAY = "https://github.com/railwayapp/railway-skills";
const NETLIFY = "https://github.com/netlify/context-and-tools";
const CLOUDFLARE = "https://github.com/cloudflare/skills";
const CLOUDFLARE_DOCS =
  "https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/";
const VERCEL = "https://github.com/vercel/vercel-plugin";
const AWS_KNOWLEDGE = "https://github.com/awslabs/mcp/tree/main/src/aws-knowledge-mcp-server";
const AWS_TOOLKIT = "https://github.com/aws/agent-toolkit-for-aws";

// The Design's table, as the spec's section 1 holds it: the test's own copy, not read from the code.
const TABLE: readonly Platform[] = [
  {
    name: "GitHub",
    pages: [GITHUB],
    where: "root",
    folders: [[".github", "workflows"]],
    origin: true,
  },
  {
    name: "Buildkite",
    pages: [BUILDKITE, BUILDKITE_SKILLS],
    where: "root",
    folders: [[".buildkite"]],
  },
  { name: "Azure Pipelines", pages: [AZURE], where: "root", files: ["azure-pipelines.yml"] },
  { name: "OpenTofu", pages: [OPENTOFU], where: "root and targets", extensions: [".tofu", ".tf"] },
  {
    name: "Terraform",
    pages: [TERRAFORM, HASHICORP],
    where: "root and targets",
    extensions: [".tf"],
  },
  {
    name: "Pulumi",
    pages: [PULUMI],
    where: "root and targets",
    files: ["Pulumi.yaml", "Pulumi.yml"],
  },
  {
    name: "Infracost",
    pages: [INFRACOST],
    where: "root and targets",
    files: ["infracost.yml", "infracost.yml.tmpl"],
  },
  { name: "Render", pages: [RENDER], where: "root and targets", files: ["render.yaml"] },
  { name: "Fly.io", pages: [FLY], where: "root and targets", files: ["fly.toml"] },
  {
    name: "Railway",
    pages: [RAILWAY],
    where: "root and targets",
    files: ["railway.toml", "railway.json"],
  },
  { name: "Netlify", pages: [NETLIFY], where: "root and targets", files: ["netlify.toml"] },
  {
    name: "Cloudflare Workers",
    pages: [CLOUDFLARE, CLOUDFLARE_DOCS],
    where: "root and targets",
    files: ["wrangler.jsonc", "wrangler.json", "wrangler.toml"],
  },
  {
    name: "Vercel",
    pages: [VERCEL],
    where: "root and targets",
    files: ["vercel.json", "vercel.toml", "vercel.ts"],
  },
  {
    name: "the AWS CDK",
    pages: [AWS_KNOWLEDGE, AWS_TOOLKIT],
    where: "root and targets",
    files: ["cdk.json"],
  },
];
const PAGES = TABLE.flatMap((entry) => entry.pages);
const nameOf = (page: string) => TABLE.find((entry) => entry.pages.includes(page))?.name ?? "";
const shows = (page: string) => `  project: shows ${nameOf(page)}`;
const showsNot = (page: string) => `  project: does not show ${nameOf(page)}`;

const form = (root: string, team: string, cwd: string) =>
  sourcesCommand(root, [team], {
    project: { cwd, claudeFolder: null, env: testEnv() },
  }).text.split("\n");
/** The lines printed under the one row read at a page, to the next line that is not indented. */
function under(lines: readonly string[], page: string): string[] {
  const at = lines.findIndex((line) => line.startsWith("| ") && cells(line)[2] === page);
  if (at < 0) throw new Error(`no row at ${page}`);
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => !line.startsWith("  "));
  return end < 0 ? rest : rest.slice(0, end);
}
/** What the seer says of a page for a folder with no target: the line's words after `project: `. */
const said = (root: string, page: string) => platformSeer(root, [])(page);
const folder = (files: Record<string, string> = {}) => {
  const dir = tempDir("crew-platforms-");
  for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
  return dir;
};

// A project with a sign of every entry, and one with none: `makeRepo` gives no origin and no workflows folder.
const EVERY = {
  ".github/workflows/ci.yml": "x\n",
  ".buildkite/pipeline.yml": "x\n",
  "azure-pipelines.yml": "x\n",
  "main.tf": "x\n",
  "Pulumi.yaml": "x\n",
  "infracost.yml": "x\n",
  "render.yaml": "x\n",
  "fly.toml": "x\n",
  "railway.toml": "x\n",
  "netlify.toml": "x\n",
  "wrangler.jsonc": "{}\n",
  "vercel.json": "{}\n",
  "cdk.json": "{}\n",
};

test(`${ITEM} AC-1: the table is the Design's fourteen entries at eighteen pages, none of them a page of the row tools' table`, () => {
  expect(PLATFORMS).toEqual(TABLE);
  expect(PAGES).toHaveLength(18);
  expect(new Set(PAGES).size).toBe(18);
  const rowTools = new Set(ROW_TOOLS.map((entry) => entry.page));
  expect(PAGES.filter((page) => rowTools.has(page))).toEqual([]);
});

test(`${ITEM} AC-1 and AC-3: over the eight real declarations a row at a page of the table says shows or does not show, last under its row, and nothing else of a form differs between a project that shows every entry and one that shows none`, () => {
  const every = makeRepo(EVERY);
  const none = makeRepo();
  const seen = new Set<string>();
  for (const team of TEAMS) {
    const all = form(pluginRoot(), team, every);
    const nothing = form(pluginRoot(), team, none);
    const rows = all.filter((line) => line.startsWith("| "));
    for (const line of rows) {
      const page = cells(line)[2] ?? "";
      if (!PAGES.includes(page)) continue;
      seen.add(page);
      expect(under(all, page).at(-1), `${team} ${page}`).toBe(shows(page));
      expect(under(nothing, page).at(-1), `${team} ${page}`).toBe(showsNot(page));
      expect(under(all, page).filter((l) => l.startsWith("  project: "))).toHaveLength(1);
    }
    // AC-3: the state is the line right after a row, and it and the count are what the other project has.
    const plain = (lines: readonly string[]) => lines.filter((l) => !l.startsWith("  project: "));
    expect(plain(all)).toEqual(plain(nothing));
    for (const lines of [all, nothing])
      lines.forEach((line, at) => {
        if (line.startsWith("| ")) expect(lines[at + 1]?.startsWith("  install: ")).toBe(true);
      });
    expect(all.at(-3)).toBe(nothing.at(-3));
    expect(all.at(-3)).toMatch(/^ready: \d+ rows?; held: \d+ rows?$/);
    // A row whose page the table does not name has a project line only where it is ready or where
    // the row tools' tables name its page (2026-12-08-005).
    for (const lines of [all, nothing])
      lines.forEach((line, at) => {
        if (!line.startsWith("| ") || PAGES.includes(cells(line)[2] ?? "")) return;
        const below = under(lines.slice(at), cells(line)[2] ?? "");
        const ready = below[0] !== undefined && !below[0].startsWith("  install: held, ");
        const named = rowToolNamed(cells(line)[2] ?? "") !== undefined;
        expect(below.some((l) => l.startsWith("  project: "))).toBe(ready || named);
      });
  }
  // Every page of the table is the page of a row of a declaration.
  expect([...seen].sort()).toEqual([...PAGES].sort());
});

test(`${ITEM} AC-1: each name of an entry shows it, a .tf file shows Terraform and OpenTofu, and a .tofu file OpenTofu alone`, () => {
  const alternatives: [string, string][] = [
    ["Pulumi.yml", PULUMI],
    ["wrangler.toml", CLOUDFLARE],
    ["wrangler.json", CLOUDFLARE_DOCS],
    ["vercel.ts", VERCEL],
    ["vercel.toml", VERCEL],
    ["railway.json", RAILWAY],
    ["infracost.yml.tmpl", INFRACOST],
    ["azure-pipelines.yml", AZURE],
    ["cdk.json", AWS_TOOLKIT],
  ];
  for (const [file, page] of alternatives) {
    expect(said(folder({ [file]: "x\n" }), page), file).toBe(shows(page));
    expect(said(folder({ [`${file}.bak`]: "x\n" }), page), file).toBe(showsNot(page));
  }
  const tf = folder({ "main.tf": "x\n" });
  expect(said(tf, TERRAFORM)).toBe(shows(TERRAFORM));
  expect(said(tf, HASHICORP)).toBe(shows(HASHICORP));
  expect(said(tf, OPENTOFU)).toBe(shows(OPENTOFU));
  const tofu = folder({ "main.tofu": "x\n" });
  expect(said(tofu, OPENTOFU)).toBe(shows(OPENTOFU));
  expect(said(tofu, TERRAFORM)).toBe(showsNot(TERRAFORM));
  // A page the table does not name has no line.
  expect(said(tf, "https://a.test/not-in-the-table")).toBeNull();
});

test(`${ITEM} AC-1: GitHub is shown by the workflows folder alone, by the origin alone, and by neither it is not`, () => {
  const byFolder = makeRepo({ ".github/workflows/ci.yml": "x\n" });
  expect(said(byFolder, GITHUB)).toBe(shows(GITHUB));
  const byOrigin = makeRepo();
  execFileSync("git", ["-C", byOrigin, "remote", "add", "origin", "git@github.com:o/r.git"]);
  expect(said(byOrigin, GITHUB)).toBe(shows(GITHUB));
  expect(said(makeRepo(), GITHUB)).toBe(showsNot(GITHUB));
  const elsewhere = makeRepo();
  execFileSync("git", ["-C", elsewhere, "remote", "add", "origin", "https://gitlab.com/o/r.git"]);
  expect(said(elsewhere, GITHUB)).toBe(showsNot(GITHUB));
});

test(`${ITEM} AC-1: a platform's file in a target's folder shows it, a CI's folder there does not, and a file in a folder that is no target does not`, () => {
  const mono = makeRepo({
    "apps/web/package.json": JSON.stringify({ name: "web", dependencies: { x: "1" } }),
    "apps/web/wrangler.jsonc": "{}\n",
    "apps/web/.buildkite/pipeline.yml": "x\n",
    "infra/main.tf": "x\n",
  });
  const lines = form(pluginRoot(), "devops", mono);
  expect(under(lines, CLOUDFLARE).at(-1)).toBe(shows(CLOUDFLARE));
  expect(under(lines, BUILDKITE).at(-1)).toBe(showsNot(BUILDKITE));
  expect(under(lines, TERRAFORM).at(-1)).toBe(showsNot(TERRAFORM));
  expect(under(lines, OPENTOFU).at(-1)).toBe(showsNot(OPENTOFU));
});

const HEADER = "| Tool or service | Server or skills | Read at | How it is installed |";
const RULE = "| :- | :- | :- | :- |";
/** A plugin root of the test's own, whose DevOps declaration has a ready row and a hosted held row at pages of the table. */
function ownRoot(): string {
  const root = tempDir("crew-own-platforms-");
  mkdirSync(join(root, "teams"));
  for (const team of TEAMS) writeFileSync(join(root, "teams", `${team}.md`), "## 3. Nothing\n");
  writeFileSync(
    join(root, "teams", "devops.md"),
    [
      "### Installed",
      "",
      HEADER,
      RULE,
      `| Fly.io | its skills | ${FLY} | \`npx skills add a/b\` |`,
      `| Render | a server, hosted | ${RENDER} | \`npx skills add a/b\` |`,
      `| Nothing shows it | its skills | https://a.test/no-entry | \`npx skills add a/b\` |`,
      "",
    ].join("\n"),
  );
  return root;
}

test(`${ITEM} AC-1: a ready row at a page of the table has one project line, the platform's, last under it, also under a recorded decision; a hosted held row prints install, consent, project in that order`, () => {
  const root = ownRoot();
  const cwd = makeRepo({ "fly.toml": "x\n", "render.yaml": "x\n" });
  const lines = form(root, "devops", cwd);
  const fly = under(lines, FLY);
  expect(fly[0]).toBe("  install: ready");
  expect(fly.at(-1)).toBe(shows(FLY));
  expect(fly.at(-2)?.startsWith("    runs: ")).toBe(true);
  expect(fly.filter((line) => line.startsWith("  project: "))).toEqual([shows(FLY)]);
  expect(under(lines, RENDER)).toEqual([
    "  install: held, hosted, so what a session asks leaves the machine",
    `    a person's consent for this project lifts this hold: crew sources devops --consented ${RENDER}`,
    shows(RENDER),
  ]);
  // A ready row the table does not name keeps the row tools' line.
  expect(under(lines, "https://a.test/no-entry").at(-1)).toBe(
    "  project: not told, nothing in a manifest or a file shows what this row is for",
  );
  expect(lines.at(-3)).toBe("ready: 2 rows; held: 1 row");
  expect(
    recordSourcesCommand(
      root,
      ["devops"],
      { declined: FLY },
      cwd,
      "2026-12-08T12:00:00.000Z",
      null,
      testEnv(),
    ).code,
  ).toBe(0);
  expect(under(form(root, "devops", cwd), FLY)).toEqual([
    "  install: declined, recorded on 2026-12-08",
    shows(FLY),
  ]);
});

test(`${ITEM} AC-2: a link named as a sign is no sign, in the last part or before it, and neither is a folder for a file, a file for a folder or a name that only holds an ending`, () => {
  const real = folder({
    "real/fly.toml": "x\n",
    "real/main.tf": "x\n",
    "real/workflows/ci.yml": "x\n",
  });
  const linked = folder();
  symlinkSync(join(real, "real", "fly.toml"), join(linked, "fly.toml"));
  symlinkSync(join(real, "real", "main.tf"), join(linked, "main.tf"));
  symlinkSync(join(real, "real"), join(linked, ".buildkite"));
  symlinkSync(join(real, "real"), join(linked, ".github"));
  expect(said(linked, FLY)).toBe(showsNot(FLY));
  expect(said(linked, TERRAFORM)).toBe(showsNot(TERRAFORM));
  expect(said(linked, OPENTOFU)).toBe(showsNot(OPENTOFU));
  expect(said(linked, BUILDKITE)).toBe(showsNot(BUILDKITE));
  expect(said(linked, GITHUB)).toBe(showsNot(GITHUB));
  // A link as the last part under a real folder.
  const half = folder();
  mkdirSync(join(half, ".github"));
  symlinkSync(join(real, "real", "workflows"), join(half, ".github", "workflows"));
  expect(said(half, GITHUB)).toBe(showsNot(GITHUB));
  // The wrong kind of thing at a sign's name, and names that only hold an ending.
  const kinds = folder({
    "fly.toml/x": "x\n",
    ".buildkite": "x\n",
    "modules.tf/x": "x\n",
    "main.tfvars": "x\n",
    "main.tf.bak": "x\n",
    ".github/workflows": "x\n",
  });
  expect(said(kinds, FLY)).toBe(showsNot(FLY));
  expect(said(kinds, BUILDKITE)).toBe(showsNot(BUILDKITE));
  expect(said(kinds, TERRAFORM)).toBe(showsNot(TERRAFORM));
  expect(said(kinds, OPENTOFU)).toBe(showsNot(OPENTOFU));
  expect(said(kinds, GITHUB)).toBe(showsNot(GITHUB));
});

test(`${ITEM} AC-2: a target's folder that is a link out of the checkout shows nothing of the folder it points at`, () => {
  const outside = folder({
    "package.json": JSON.stringify({ name: "web", dependencies: { x: "1" } }),
    "wrangler.jsonc": "{}\n",
    "main.tf": "x\n",
  });
  const cwd = makeRepo({ "apps/README.md": "x\n" });
  symlinkSync(outside, join(cwd, "apps", "web"));
  const lines = form(pluginRoot(), "devops", cwd);
  expect(under(lines, CLOUDFLARE).at(-1)).toBe(showsNot(CLOUDFLARE));
  expect(under(lines, TERRAFORM).at(-1)).toBe(showsNot(TERRAFORM));
  expect(under(lines, OPENTOFU).at(-1)).toBe(showsNot(OPENTOFU));
});

test.skipIf(process.getuid?.() === 0)(
  `${ITEM} AC-2: a sign is seen and never opened: a file and a folder nobody may read still show`,
  () => {
    const dir = folder({ "fly.toml": "x\n", ".buildkite/pipeline.yml": "x\n" });
    chmodSync(join(dir, "fly.toml"), 0o000);
    chmodSync(join(dir, ".buildkite"), 0o000);
    try {
      expect(() => readFileSync(join(dir, "fly.toml"))).toThrow();
      expect(() => readdirSync(join(dir, ".buildkite"))).toThrow();
      expect(said(dir, FLY)).toBe(shows(FLY));
      expect(said(dir, BUILDKITE)).toBe(shows(BUILDKITE));
    } finally {
      chmodSync(join(dir, "fly.toml"), 0o644);
      chmodSync(join(dir, ".buildkite"), 0o755);
    }
  },
);

/** A directory opener of the test's own: it yields the entries given and counts what is asked of it. */
function fakeOpener(entries: readonly string[], throwsAt = -1) {
  const counts = { opened: 0, read: 0, closed: 0 };
  const open: OpenDir = () => {
    counts.opened++;
    let at = 0;
    return {
      readSync: () => {
        if (at === throwsAt) throw new Error("a read that fails");
        const name = entries[at];
        if (name === undefined) return null;
        at++;
        counts.read++;
        return { name, isFile: () => true };
      },
      closeSync: () => {
        counts.closed++;
      },
    };
  };
  return { open, counts };
}
const filler = (count: number) => Array.from({ length: count }, (_, at) => `f${at}.txt`);

test(`${ITEM} AC-2: a folder is listed up to the bound and no further, and its handle is closed whatever the outcome`, () => {
  expect(LISTING_BOUND).toBe(4096);
  // Past the bound: not reached, so not seen.
  const past = fakeOpener([...filler(LISTING_BOUND), "main.tf"]);
  expect([...endingsIn("/x", [".tf"], past.open)]).toEqual([]);
  expect(past.counts).toEqual({ opened: 1, read: LISTING_BOUND, closed: 1 });
  // The last entry inside the bound is seen.
  const last = fakeOpener([...filler(LISTING_BOUND - 1), "main.tf", "later.tofu"]);
  expect([...endingsIn("/x", [".tf", ".tofu"], last.open)]).toEqual([".tf"]);
  expect(last.counts).toEqual({ opened: 1, read: LISTING_BOUND, closed: 1 });
  // Every ending found: nothing more is read.
  const early = fakeOpener(["a.tf", "b.txt", "c.txt"]);
  expect([...endingsIn("/x", [".tf"], early.open)]).toEqual([".tf"]);
  expect(early.counts).toEqual({ opened: 1, read: 1, closed: 1 });
  // A read that throws: what was seen before it, and the handle closed.
  const broken = fakeOpener(["a.txt", "b.tf"], 1);
  expect([...endingsIn("/x", [".tf"], broken.open)]).toEqual([]);
  expect(broken.counts).toEqual({ opened: 1, read: 1, closed: 1 });
  // An opener that throws gives nothing and throws nothing.
  expect([
    ...endingsIn("/x", [".tf"], () => {
      throw new Error("no such folder");
    }),
  ]).toEqual([]);
  // An entry that is no regular file is no sign.
  const notFile: OpenDir = () => {
    let done = false;
    return {
      readSync: () => {
        if (done) return null;
        done = true;
        return { name: "main.tf", isFile: () => false };
      },
      closeSync: () => {},
    };
  };
  expect([...endingsIn("/x", [".tf"], notFile)]).toEqual([]);
});

test(`${ITEM} AC-2: a form lists a folder once, whatever the number of rows that ask for an ending, and a real folder past the bound throws nothing`, () => {
  const root = folder();
  const fake = fakeOpener(["main.tf"]);
  const seer = platformSeer(root, [], fake.open);
  expect(seer(TERRAFORM)).toBe(shows(TERRAFORM));
  expect(seer(HASHICORP)).toBe(shows(HASHICORP));
  expect(seer(OPENTOFU)).toBe(shows(OPENTOFU));
  expect(seer(FLY)).toBe(showsNot(FLY));
  expect(fake.counts.opened).toBe(1);
  expect(fake.counts.closed).toBe(1);
  const big = folder();
  for (const name of filler(LISTING_BOUND + 4)) writeFileSync(join(big, name), "");
  writeFileSync(join(big, "main.tf"), "");
  expect(typeof said(big, TERRAFORM)).toBe("string");
});

test(`${ITEM} AC-2: no name of the project's and no part of its origin is printed through a team's form`, async () => {
  const cwd = makeRepo({ "zq7secret.tf": "x\n" });
  execFileSync("git", [
    "-C",
    cwd,
    "remote",
    "add",
    "origin",
    "https://zq7user:zq7pass@github.com/zq7org/zq7repo.git",
  ]);
  const run = await cliIo(cwd, testEnv())("sources", "devops", "--project");
  expect(run.code).toBe(0);
  const lines = run.out.trimEnd().split("\n");
  expect(under(lines, TERRAFORM).at(-1)).toBe(shows(TERRAFORM));
  expect(under(lines, GITHUB).at(-1)).toBe(shows(GITHUB));
  expect(run.out).not.toContain("zq7");
  expect(run.err).not.toContain("zq7");
});

test(`${ITEM} AC-4: the form's closing not-told line says a row is told of only where a line under it says`, () => {
  for (const team of TEAMS) {
    const lines = form(pluginRoot(), team, makeRepo());
    expect(lines.slice(-2)).toEqual([NOT_TOLD, LAST_LINE]);
    expect(lines.join("\n")).not.toContain("of a held row, and of a ready row save where");
  }
});

test(`${ITEM} AC-6: ADR 0025's amendment says a held row's tool is told of where a fixed sign shows it, how the signs are seen and what stays not told, and the reference says the same of the form`, () => {
  const adr = readFileSync(
    join(REPO, "docs", "adr", "0025-the-session-installs-a-row-at-the-persons-yes.md"),
    "utf8",
  );
  const heading = "## Amendment of 2026-12-08 (item 2026-12-08-004)";
  const from = adr.slice(adr.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n## ");
  const amendment = next === -1 ? from : from.slice(0, next);
  for (const sentence of [
    "A held row is now told of where the table names its page",
    "the line was said of a ready row and of no other",
    "The line is no input of a row's state: a row shown is not ready by it, and a row not shown is not held by it",
    "a file or a folder of a fixed name, or a file's ending",
    "seen and never opened",
    "No link is followed",
    "at most 4096 entries",
    "The one file opened is `.git/config`, for the GitHub rows",
    "now serves the other teams' forms as well as the backend's",
    "Kubernetes, Argo CD, Flux, Helm, Harness, Kubecost and OpenCost",
    "AWS beyond the CDK, Google Cloud and Azure",
    "A tool used with no file of its own is not shown",
  ])
    expect(amendment, sentence).toContain(sentence);
  const understand = readFileSync(
    join(pluginRoot(), "skills", "crew", "references", "understand.md"),
    "utf8",
  );
  expect(understand).toContain(
    "and whether the project's manifests and files show its tool, under a ready row and under a held row of a tool the engine knows a sign of;",
  );
  expect(understand).toContain(
    "A row held for being hosted is presented with the consent line the form prints under it",
  );
});

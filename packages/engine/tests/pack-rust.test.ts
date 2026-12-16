import { expect, test } from "bun:test";
import { cpSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { detectProfile } from "../src/detect/index.ts";
import { runOneGate } from "../src/gates.ts";
import {
  checkPack,
  knowledgeFilesFor,
  listPacks,
  type PackManifest,
  packFiles,
  packRules,
  packTemplates,
  readManifest,
  registerPack,
} from "../src/packs.ts";
import { DEFAULT_POLICY } from "../src/policy.ts";
import type { Target } from "../src/types.ts";
import { VERSION } from "../src/version.ts";
import { addCriterion, createWork } from "../src/work.ts";
import { makeRepo, repoPaths, tempDir, testEnv, write } from "./helpers.ts";

// Item 2026-12-16-002: the Rust stack pack is data in this repository; these rows read the real folder.

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const ROOT = join(REPO, "packs", "rust");
const RUST = "wizardingcode-pack-rust";
const LINT = "CARGO_BUILD_WARNINGS=deny cargo clippy --all-targets";
const RULE: PackManifest["detectors"][number] = {
  stack: "laravel-rust",
  extends: "rust",
  markers: ["Cargo.toml", "build.rs", "vite.config.ts", "src/app.rs", "src/routes/web.rs"],
  packageManager: "cargo",
  gates: { lint: LINT },
};
/** Each knowledge key with its file's first line. */
const PAGES: Record<string, string> = {
  rust: "# Rust 1.100.x",
  "laravel-rust": "# Laravel for Rust 0.3.x",
  axum: "# Axum 0.8.x",
  "actix-web": "# Actix Web 4.x",
  rocket: "# Rocket 0.5.x",
  tokio: "# Tokio 1.x",
};
const CHECKLISTS = [
  "rust-public-api",
  "rust-async-handler",
  "rust-unsafe",
  "laravel-rust-migration",
];
const KNOWLEDGE_HEADINGS = [
  "What the model gets wrong",
  "How work is verified",
  "Where the documentation is",
];
const CHECKLIST_HEADINGS = [
  "Assumed by good practice",
  "Decisions only the user can make",
  "Proposals",
  "Warnings",
];

const read = (path: string) => readFileSync(path, "utf8");
const real = (path: string) => realpathSync(path);
const h2 = (text: string) =>
  text
    .split("\n")
    .filter((l) => l.startsWith("## "))
    .map((l) => l.slice(3).trim());
const bodies = (text: string) => text.split(/^## .*$/m).slice(1);
const urlsIn = (text: string) =>
  [...text.matchAll(/https?:\/\/[^\s)\]>"'`]+/g)].map((m) => m[0].replace(/[.,;:]+$/, ""));
const manifest = (): PackManifest => {
  const out = readManifest(ROOT);
  if ("refused" in out) throw new Error(out.refused);
  return out.manifest;
};
/** The README's sources: the text under its one dated heading, and the URLs it lists. */
function sources(): { date: string; urls: Set<string> } {
  const readme = read(join(ROOT, "README.md"));
  const found = [...readme.matchAll(/^## Sources read on (\d{4}-\d{2}-\d{2})$/gm)];
  expect(found).toHaveLength(1);
  const heading = found[0] as RegExpMatchArray;
  const rest = readme.slice((heading.index ?? 0) + heading[0].length);
  const end = rest.search(/^## /m);
  return {
    date: heading[1] as string,
    urls: new Set(urlsIn(end === -1 ? rest : rest.slice(0, end))),
  };
}
/** A registered copy of the pack whose `core` is the engine's version, as the release writes it. */
function registered(userDir: string): string {
  const copy = tempDir("pack-rust-");
  cpSync(ROOT, copy, { recursive: true });
  const m = JSON.parse(read(join(copy, "pack.json")));
  m.core = `>=${VERSION}`;
  writeFileSync(join(copy, "pack.json"), `${JSON.stringify(m, null, 2)}\n`);
  const out = registerPack(userDir, copy, "command");
  if ("refused" in out) throw new Error(out.refused);
  return copy;
}
const CARGO_TOML = '[package]\nname = "app"\nversion = "0.1.0"\nedition = "2024"\n';
/** A new Laravel for Rust application's shape: the five files the rule reads, a handler and a test. */
const laravelRustTree = () =>
  makeRepo({
    "Cargo.toml": `${CARGO_TOML}\n[lib]\nname = "app"\n\n[dependencies]\nlaravel-rust = { version = "0.3", features = ["database-postgres"] }\n`,
    "build.rs": "fn main() {}\n",
    "vite.config.ts": "export default {};\n",
    "package.json": JSON.stringify({ name: "app", private: true }),
    "src/app.rs": "pub fn configure() {}\n",
    "src/lib.rs": "pub mod app;\n",
    "src/main.rs": "fn main() {}\n",
    "src/routes/web.rs": "pub fn routes() {}\n",
    "tests/welcome.rs": "#[test]\nfn welcome() {}\n",
  });
/** A plain crate: a manifest and a library, none of the application's other files. */
const plainCrate = () =>
  makeRepo({ "Cargo.toml": CARGO_TOML, "src/lib.rs": "pub fn one() -> u8 { 1 }\n" });

/** The Rust target of a profile: an application has a Node target beside it. */
const rustOf = (profile: { targets: Target[] }): Target =>
  profile.targets.find((t) => t.stack === "rust") as Target;

test("2026-12-16-002 AC-1: the rust pack is accepted whole: its manifest, its plugin manifest and its README", () => {
  const m = manifest();
  expect(m.name).toBe(RUST);
  expect(m.kind).toBe("stack");
  expect(m.detectors).toEqual([RULE]);
  expect(m.checklists).toEqual(CHECKLISTS.map((name) => `checklists/${name}.md`));
  expect(m.knowledge).toEqual(
    Object.fromEntries(Object.keys(PAGES).map((key) => [key, `knowledge/${key}.md`])),
  );
  expect(m.team).toBeNull();
  expect(m.provenance).toEqual([]);
  const v = m.verifiedAgainst;
  expect(v).toEqual({
    rust: "1.100.x",
    "laravel-rust": "0.3.x",
    axum: "0.8.x",
    "actix-web": "4.x",
    rocket: "0.5.x",
    tokio: "1.x",
    "cargo-audit": "0.23.0",
  });
  expect(checkPack(ROOT, m, m.version)).toBeNull();
  const plugin = JSON.parse(read(join(ROOT, ".claude-plugin", "plugin.json")));
  expect(plugin.name).toBe(RUST);
  expect(plugin.version).toBe(m.version);
  expect(plugin.license).toBe("MIT");
  expect(plugin.author?.name).toBe("WizardingCode");
  expect(plugin.keywords).toContain("pack");
  const readme = read(join(ROOT, "README.md"));
  expect(readme).toContain(
    `Verified against: Rust ${v.rust}, Laravel for Rust ${v["laravel-rust"]}, Axum ${v.axum}, Actix Web ${v["actix-web"]}, Rocket ${v.rocket}, Tokio ${v.tokio}, cargo-audit ${v["cargo-audit"]}`,
  );
  for (const words of ["crew profile confirm", LINT, "crew pack files knowledge", ...m.evals])
    expect(readme).toContain(words);
  expect(sources().date).toBe("2026-12-16");
  const dir = tempDir("pack-rust-user-");
  registered(dir);
  expect(listPacks(dir).map((p) => [p.name, p.state.kind])).toEqual([[RUST, "ok"]]);
  expect(packRules(dir)).toEqual([{ pack: RUST, rule: RULE }]);
  expect(packTemplates(dir)).toEqual([]);
});

test("2026-12-16-002 AC-2: each of the six knowledge pages opens with its title, holds the three headings with a body each, and is facts and URLs only", () => {
  const listed = sources().urls;
  const command =
    /^(?:[-*]\s+)?(?:You |Ignore|Run |Execute|Install |\$ |npm |npx |bun |pnpm |yarn )/;
  for (const [key, title] of Object.entries(PAGES)) {
    const text = read(join(ROOT, "knowledge", `${key}.md`));
    const lines = text.split("\n");
    expect(lines[0], key).toBe(title);
    expect(h2(text), key).toEqual(KNOWLEDGE_HEADINGS);
    for (const body of bodies(text)) expect(body.trim().length, key).toBeGreaterThan(0);
    expect(
      lines.filter((l) => l.startsWith("```") || command.test(l)),
      key,
    ).toEqual([]);
    // Every URL sits in the last section, is https and is one the README lists with its claim.
    const last = text.indexOf("## Where the documentation is");
    expect(urlsIn(text.slice(0, last)), key).toEqual([]);
    const urls = urlsIn(text.slice(last));
    expect(urls.length, key).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url, key).toMatch(/^https:\/\//);
      expect(listed.has(url), `${key}: ${url} is not in the README's sources`).toBe(true);
    }
    // A page says what it was read against and when.
    expect(text, key).toContain("2026-12-16");
  }
});

test("2026-12-16-002 AC-3: each of the four checklists has a title, a paragraph and the four headings with an item each, and no URL", () => {
  for (const name of CHECKLISTS) {
    const text = read(join(ROOT, "checklists", `${name}.md`));
    const lines = text.split("\n");
    expect(lines[0], name).toMatch(/^# \S/);
    const firstH2 = lines.findIndex((l) => l.startsWith("## "));
    expect(firstH2, name).toBeGreaterThan(1);
    expect(
      lines.slice(1, firstH2).some((l) => l.trim() && !l.startsWith("#")),
      name,
    ).toBe(true);
    expect(h2(text), name).toEqual(CHECKLIST_HEADINGS);
    for (const body of bodies(text))
      expect(
        body.split("\n").some((l) => /^- /.test(l)),
        name,
      ).toBe(true);
    expect(urlsIn(text), name).toEqual([]);
    expect(text, name).not.toContain("```");
  }
});

test("2026-12-16-002 AC-4: the rule refines a Laravel for Rust shaped tree (the tag and the lint proposed with the pack, the other gates the core's), leaves a plain crate alone, and its command is held until confirmed", async () => {
  const env = testEnv();
  const root = laravelRustTree();
  const paths = repoPaths(root, env);
  registered(paths.userDir);
  const rules = packRules(paths.userDir);
  const profile = detectProfile(root, null, rules);
  // An application holds a package.json for its frontend, so the core reads a Node target beside the Rust one.
  expect(profile.targets.map((x) => [x.path, x.stack, x.tags])).toEqual([
    [".", "node", undefined],
    [".", "rust", ["laravel-rust"]],
  ]);
  const t = rustOf(profile);
  expect(t.packageManager).toBe("cargo");
  expect(t.tags).toEqual(["laravel-rust"]);
  expect(t.gates.lint).toEqual({ command: LINT, source: "proposed", pack: RUST });
  expect(t.testScoped).toBeUndefined();
  // The core's own gates on the same tree, with no rule: the pack changes the lint and nothing else.
  const core = rustOf(detectProfile(root, null, []));
  expect(core.stack).toBe("rust");
  expect(core.tags).toBeUndefined();
  expect(core.gates.lint?.command).toBe("cargo clippy --all-targets -- -D warnings");
  for (const gate of ["test", "build", "typecheck"] as const) {
    expect(core.gates[gate], gate).toBeDefined();
    expect(t.gates[gate], gate).toEqual(core.gates[gate]);
  }
  // A plain crate: the core's target, nothing of the pack.
  const plain = rustOf(detectProfile(plainCrate(), null, rules));
  expect(plain.stack).toBe("rust");
  expect(plain.tags).toBeUndefined();
  expect(Object.values(plain.gates).some((g) => "pack" in g)).toBe(false);
  // Four of the five files are not an application: the rule needs them all.
  for (const missing of RULE.markers.filter((m) => m !== "Cargo.toml")) {
    const partial = laravelRustTree();
    rmSync(join(partial, missing));
    const p = rustOf(detectProfile(partial, null, rules));
    expect(p.stack, missing).toBe("rust");
    expect(p.tags, missing).toBeUndefined();
    expect(p.gates.lint, missing).toEqual(core.gates.lint);
  }
  // The hold: a sentinel in the pack's place keeps the source and the pack, and does not run.
  const work = createWork(paths, "feature");
  work.route = "fast";
  addCriterion(work, "x");
  write(root, "src/app.rs", "pub fn configure() { }\n");
  t.gates.lint = { command: "touch lint-ran.txt && exit 0", source: "proposed", pack: RUST };
  const run = await runOneGate(
    paths,
    work,
    profile,
    // Two targets share the path, so the planned gate names its stack, as the gate run's plan does.
    { gate: "lint", target: ".", stack: "rust" },
    "fp",
    ["src/app.rs"],
    DEFAULT_POLICY,
  );
  expect(run.status).toBe("unavailable");
  expect(run.confirmed).toBe(false);
  expect(run.reason).toBe(`pack ${RUST}'s command is not confirmed (crew profile confirm lint)`);
  expect(existsSync(join(root, "lint-ran.txt"))).toBe(false);
});

test("2026-12-16-002 AC-5: the pack serves the language's page for any Rust target a change touches, the application's page beside it for the tagged one, and each framework's page and each checklist by its key", () => {
  const env = testEnv();
  const root = laravelRustTree();
  const paths = repoPaths(root, env);
  const copy = registered(paths.userDir);
  const rules = packRules(paths.userDir);
  const page = (key: string) => real(join(copy, "knowledge", `${key}.md`));
  const tagged = knowledgeFilesFor(
    paths.userDir,
    detectProfile(root, null, rules),
    ["src/app.rs"],
    DEFAULT_POLICY,
  );
  expect(tagged.paths.map(real)).toEqual([page("rust"), page("laravel-rust")]);
  expect(tagged.packs).toEqual([RUST]);
  expect(tagged.skipped).toEqual([]);
  const plain = knowledgeFilesFor(
    paths.userDir,
    detectProfile(plainCrate(), null, rules),
    ["src/lib.rs"],
    DEFAULT_POLICY,
  );
  expect(plain.paths.map(real)).toEqual([page("rust")]);
  for (const key of Object.keys(PAGES))
    expect(packFiles(paths.userDir, "knowledge", key).map(real), key).toEqual([page(key)]);
  for (const name of CHECKLISTS)
    expect(packFiles(paths.userDir, "checklists", name).map(real), name).toEqual([
      real(join(copy, "checklists", `${name}.md`)),
    ]);
  // The language's page says where the other five are.
  const rust = read(join(ROOT, "knowledge", "rust.md"));
  for (const key of Object.keys(PAGES).filter((k) => k !== "rust"))
    expect(rust, key).toContain(`\`${key}\``);
  expect(rust).toContain("crew pack files knowledge");
});

test("2026-12-16-002 AC-6: the rust pack is in the repository's lists: plugin:check validates it, CLAUDE.md's release section names its two files, the README and the wiki name six packs", () => {
  const pkg = JSON.parse(read(join(REPO, "package.json")));
  expect(pkg.scripts["plugin:check"]).toContain("claude plugin validate packs/rust --strict");
  const claudeMd = read(join(REPO, "CLAUDE.md"));
  const section = claudeMd.slice(
    claudeMd.indexOf("## Releasing"),
    claudeMd.indexOf("## Conventions"),
  );
  for (const rel of ["packs/rust/pack.json", "packs/rust/.claude-plugin/plugin.json"])
    expect(section, rel).toContain(`\`${rel}\``);
  const readme = read(join(REPO, "README.md"));
  expect(readme).toContain(`- \`${RUST}\`, a stack pack`);
  expect(readme).toContain("packs/rust");
  const wiki = read(join(REPO, "docs", "wiki", "Packs.md"));
  expect(wiki).toContain("## The six packs");
  expect(wiki).toContain(`| \`${RUST}\` | Stack |`);
  expect(wiki).toContain("packs/rust/README.md");
});

// Item 2026-12-07-001 (findings 250 and 251): detection reads a project's files as regular files
// under 1 MiB and never through a link, walks no linked folder, bounds and matches workspaces in
// linear time, and no shape of a saved profile makes a refresh throw.

import { expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MANIFEST_MAX_BYTES } from "../src/detect/frameworks.ts";
import { detectProfile } from "../src/detect/index.ts";
import { segmentGlobMatch } from "../src/glob.ts";
import { onSessionStart } from "../src/hooks/session-start.ts";
import { loadProfile, refreshProfile, saveProfile } from "../src/profile.ts";
import type { Profile } from "../src/types.ts";
import { hookContext, makeRepo, repoPaths, tempDir, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-07-001";
const ENGINE = join(import.meta.dir, "..", "src", "detect", "index.ts");

/** detectProfile(root) in a child process bounded at `ms`: what it printed, or "timed out". */
function detectBounded(root: string, ms = 8000): string {
  const script = `import { detectProfile } from ${JSON.stringify(ENGINE)};
const t = Date.now();
const p = detectProfile(${JSON.stringify(root)});
console.log(JSON.stringify({ ms: Date.now() - t, targets: p.targets.map((x) => [x.path, x.stack, x.gates.test?.command ?? null, x.workspaceOf ?? null]), env: p.environment?.start?.command ?? null }));`;
  const run = spawnSync("bun", ["-e", script], { timeout: ms, encoding: "utf8" });
  if (run.error || run.signal) return "timed out";
  return run.stdout.trim();
}

const stacks = (root: string) => detectProfile(root).targets.map((t) => `${t.path} ${t.stack}`);
const padded = (size: number) => {
  const head = '{"name":"x","scripts":{"test":"exit 0"}}';
  return head + " ".repeat(size - Buffer.byteLength(head));
};

test(`${ITEM} AC-7: a manifest that is a link, a pipe or over 1 MiB makes no target; a pipe under the environment's files blocks nothing; exactly 1 MiB is read`, () => {
  for (const [file, stack, body] of [
    ["composer.json", "php", JSON.stringify({ scripts: { test: "phpunit" } })],
    ["package.json", "node", JSON.stringify({ scripts: { test: "exit 0" } })],
    ["pyproject.toml", "python", "[tool.pytest.ini_options]\n"],
  ] as const) {
    const linked = tempDir("crew-");
    write(linked, `real-${file}`, body);
    symlinkSync(join(linked, `real-${file}`), join(linked, file));
    expect({ file, found: stacks(linked).includes(`. ${stack}`) }).toEqual({ file, found: false });
    const piped = tempDir("crew-");
    execFileSync("mkfifo", [join(piped, file)]);
    const out = detectBounded(piped);
    expect({ file, out: out === "timed out" ? out : "returned" }).toEqual({
      file,
      out: "returned",
    });
    expect(JSON.parse(out).targets.some((t: string[]) => t[1] === stack)).toBe(false);
  }
  const over = tempDir("crew-");
  write(over, "package.json", padded(MANIFEST_MAX_BYTES + 1));
  expect(stacks(over)).not.toContain(". node");
  const at = tempDir("crew-");
  write(at, "package.json", padded(MANIFEST_MAX_BYTES));
  expect(stacks(at)).toContain(". node");
  // The environment's own reads: a piped Makefile or root package.json blocks nothing.
  for (const file of ["Makefile", "package.json"]) {
    const root = tempDir("crew-");
    write(root, "composer.json", JSON.stringify({ scripts: { test: "phpunit" } }));
    execFileSync("mkfifo", [join(root, file)]);
    const out = detectBounded(root);
    expect({ file, out: out === "timed out" ? out : "returned" }).toEqual({
      file,
      out: "returned",
    });
    // Nothing is proposed from the pipe: the php project here has no server of its own.
    expect({ file, env: JSON.parse(out).env }).toEqual({ file, env: null });
  }
  // A compose file that is a link is no marker.
  const compose = tempDir("crew-");
  write(compose, "real-compose.yml", "services:\n  web:\n    ports:\n      - '8080:80'\n");
  symlinkSync(join(compose, "real-compose.yml"), join(compose, "docker-compose.yml"));
  expect(detectProfile(compose).environment?.start?.command ?? null).not.toBe(
    "docker compose up -d",
  );
});

test(`${ITEM} AC-8: a linked folder is not walked, and a test file inside one does not make bun test the gate`, () => {
  const outside = tempDir("crew-");
  write(outside, "package.json", JSON.stringify({ scripts: { test: "exit 0" } }));
  write(outside, "a.test.ts", "x");
  const root = tempDir("crew-");
  write(root, "package.json", JSON.stringify({ packageManager: "bun@1.1.0" }));
  symlinkSync(outside, join(root, "linked"));
  const profile = detectProfile(root);
  expect(profile.targets.map((t) => t.path)).toEqual(["."]);
  expect(profile.targets[0]?.gates.test).toBeUndefined();
});

test(`${ITEM} AC-9: workspaces not an array give no globs and do not throw; the globs are capped; membership is matched in linear time`, () => {
  for (const workspaces of [{ packages: "x" }, { packages: {} }, "packages/*", 7]) {
    const root = tempDir("crew-");
    write(root, "package.json", JSON.stringify({ workspaces }));
    write(root, "packages/a/package.json", "{}");
    expect(() => detectProfile(root)).not.toThrow();
    expect(detectProfile(root).targets.find((t) => t.path === "packages/a")?.workspaceOf).toBe(
      undefined,
    );
  }
  // As before: packages/* and apps/** take their members.
  const plain = tempDir("crew-");
  write(plain, "package.json", JSON.stringify({ workspaces: ["packages/*", "apps/**"] }));
  write(plain, "packages/a/package.json", "{}");
  write(plain, "apps/b/c/package.json", "{}");
  write(plain, "other/package.json", "{}");
  const members = Object.fromEntries(
    detectProfile(plain).targets.map((t) => [t.path, t.workspaceOf ?? null]),
  );
  expect(members).toMatchObject({ "packages/a": ".", "apps/b/c": ".", other: null });
  // 64 kept: a member only the 65th glob names is not a member. A glob over 256 characters, first
  // in the list, is left out though a member folder matches it, and the next glob is still kept.
  const many = tempDir("crew-");
  const long = `${"z".repeat(150)}/${"y".repeat(150)}/*`;
  const globs = Array.from({ length: 64 }, (_, i) => `n${i}/*`);
  write(many, "package.json", JSON.stringify({ workspaces: [long, ...globs, "late/*"] }));
  write(many, "late/a/package.json", "{}");
  write(many, "n0/a/package.json", "{}");
  write(many, `${"z".repeat(150)}/${"y".repeat(150)}/m/package.json`, "{}");
  const kept = Object.fromEntries(
    detectProfile(many).targets.map((t) => [t.path, t.workspaceOf ?? null]),
  );
  expect(kept).toMatchObject({
    "n0/a": ".",
    "late/a": null,
    [`${"z".repeat(150)}/${"y".repeat(150)}/m`]: null,
  });
  // The worst case of a backtracking match: a*a*…b against 255 a's at depth 3.
  const slow = tempDir("crew-");
  const name = "a".repeat(255);
  write(slow, "package.json", JSON.stringify({ workspaces: [`p/q/${"a*".repeat(40)}b`] }));
  mkdirSync(join(slow, "p", "q", name), { recursive: true });
  writeFileSync(join(slow, "p", "q", name, "package.json"), "{}");
  const out = detectBounded(slow, 10_000);
  expect(out).not.toBe("timed out");
  expect(JSON.parse(out).ms).toBeLessThan(200);
});

const BAD_SHAPES: [string, (p: Profile) => unknown][] = [
  ["targets not an array", (p) => ({ ...p, targets: "x" })],
  ["a null target", (p) => ({ ...p, targets: [null, ...p.targets] })],
  ["a string target", (p) => ({ ...p, targets: ["x", ...p.targets] })],
  [
    "a target with no path",
    (p) => ({ ...p, targets: [{ stack: "node", gates: {} }, ...p.targets] }),
  ],
  ...(["s", 3, null, [null], undefined] as unknown[]).map(
    (gates) =>
      [
        `gates ${JSON.stringify(gates) ?? "missing"}`,
        (p: Profile) => ({ ...p, targets: p.targets.map((t) => ({ ...t, gates })) }),
      ] as [string, (p: Profile) => unknown],
  ),
  ...(["test", { length: 1 }] as unknown[]).map(
    (unset) =>
      [
        `unset ${JSON.stringify(unset)}`,
        (p: Profile) => ({ ...p, targets: p.targets.map((t) => ({ ...t, unset })) }),
      ] as [string, (p: Profile) => unknown],
  ),
  ["watch null", (p) => ({ ...p, watch: null })],
  ["watch.exclude not an array", (p) => ({ ...p, watch: { exclude: "x" } })],
];

test(`${ITEM} AC-12: no shape of a saved profile makes a refresh or the session start throw; the fresh detection is saved with its change lines`, () => {
  for (const [what, shape] of BAD_SHAPES) {
    const root = makeRepo({ "package.json": JSON.stringify({ scripts: { test: "exit 0" } }) });
    const env = testEnv();
    const paths = repoPaths(root, env);
    const fresh = detectProfile(root);
    saveProfile(paths, shape(fresh) as Profile);
    const loaded = loadProfile(paths);
    expect({ what, tampered: loaded.tampered }).toEqual({ what, tampered: false });
    let refreshed: ReturnType<typeof refreshProfile> | string;
    try {
      refreshed = refreshProfile(paths, loaded.profile as Profile);
    } catch (error) {
      refreshed = `threw: ${(error as Error).message}`;
    }
    expect({ what, threw: typeof refreshed === "string" ? refreshed : null }).toEqual({
      what,
      threw: null,
    });
    // Every shape shows as a change, and the file on disk holds the engine's shape afterwards.
    if (typeof refreshed !== "string")
      expect({ what, changed: refreshed.changed.length > 0 }).toEqual({ what, changed: true });
    const raw = JSON.parse(readFileSync(join(root, ".crew", "profile.json"), "utf8"));
    expect({ what, targets: Array.isArray(raw.targets) }).toEqual({ what, targets: true });
    for (const target of raw.targets)
      expect({
        what,
        path: typeof target?.path,
        gates:
          target?.gates !== null &&
          typeof target?.gates === "object" &&
          !Array.isArray(target?.gates),
        unset:
          target?.unset === undefined ||
          (Array.isArray(target.unset) &&
            target.unset.every((g: unknown) => typeof g === "string")),
      }).toEqual({ what, path: "string", gates: true, unset: true });
    expect({ what, exclude: Array.isArray(raw.watch?.exclude) }).toEqual({ what, exclude: true });
    const saved = loadProfile(paths).profile as Profile;
    expect({ what, targets: saved.targets.map((t) => [t.path, t.stack]) }).toEqual({
      what,
      targets: [[".", "node"]],
    });
    expect(Array.isArray(saved.watch.exclude)).toBe(true);
    // The session start reads the same saved profile and answers with its context.
    saveProfile(paths, shape(fresh) as Profile);
    const answer = onSessionStart(hookContext({ session_id: "s", cwd: root }, env), {
      source: "startup",
    });
    expect({ what, context: typeof answer.hookSpecificOutput }).toEqual({
      what,
      context: "object",
    });
  }
});

test(`${ITEM} AC-5: findings 250 and 251 read closed by this item`, async () => {
  const { readFileSync } = await import("node:fs");
  const text = readFileSync(
    join(import.meta.dir, "..", "..", "..", "docs", "real-use", "findings.md"),
    "utf8",
  );
  for (const n of [250, 251]) {
    const start = text.indexOf(`### ${n}.`);
    const finding = text.slice(start, text.indexOf("\n### ", start + 1));
    expect({ n, closed: finding.includes("- Outcome: closed by item `2026-12-07-001`") }).toEqual({
      n,
      closed: true,
    });
  }
});

test(`${ITEM} AC-9: segmentGlobMatch reads * and ? within a segment, ** across segments, collapsed stars and any case`, () => {
  for (const [path, glob, want] of [
    ["packages/a", "packages/*", true],
    ["packages/a/b", "packages/*", false],
    ["apps/x/y/z", "apps/**", true],
    ["a/x/y/b", "a/**/b", true],
    ["a/b", "a/**/b", true],
    ["a/x/c", "a/**/b", false],
    ["pkg-1", "pkg-?", true],
    ["pkg-12", "pkg-?", false],
    ["abcbd", "a***b*d", true],
    ["abcbe", "a*b*d", false],
    ["Packages/A", "packages/a", true],
    ["aXbYc", "a*b*c", true],
  ] as const)
    expect({ path, glob, match: segmentGlobMatch(path, glob) }).toEqual({
      path,
      glob,
      match: want,
    });
});

test(`${ITEM} AC-12: a saved profile that is no object (a number, a string, an array) is read as none, so ensureProfile detects afresh and the session start answers`, async () => {
  const { ensureProfile } = await import("../src/profile.ts");
  for (const value of [5, "x", []]) {
    const root = makeRepo({ "package.json": JSON.stringify({ scripts: { test: "exit 0" } }) });
    const env = testEnv();
    const paths = repoPaths(root, env);
    saveProfile(paths, value as unknown as Profile);
    let ensured: string;
    try {
      ensured = ensureProfile(paths)
        .profile.targets.map((t) => `${t.path} ${t.stack}`)
        .join();
    } catch (error) {
      ensured = `threw: ${(error as Error).message}`;
    }
    expect({ value, ensured }).toEqual({ value, ensured: ". node" });
    saveProfile(paths, value as unknown as Profile);
    const answer = onSessionStart(hookContext({ session_id: "s", cwd: root }, env), {
      source: "startup",
    });
    expect({ value, context: typeof answer.hookSpecificOutput }).toEqual({
      value,
      context: "object",
    });
  }
});

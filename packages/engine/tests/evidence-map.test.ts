// Item 2026-12-01-003: a research run's evidence map and its validator (the researchers' definition,
// line 206, and build-evidence-map's rules, line 275).

import { expect, test } from "bun:test";
import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { mapFaults, readMap } from "../src/evidence-map.ts";
import { buildContext } from "../src/hooks/context.ts";
import { fileAnswer, fileAnswerBySession, type Progress } from "../src/hooks/subagent-stop.ts";
import { withLock } from "../src/lock.ts";
import { workDir } from "../src/paths.ts";
import { makeRepo, tempDir, testEnv, write } from "./helpers.ts";

const FACTS = ["F-1", "F-2"];
const node = (id: string, kind: string, text = id, fact?: string) => ({
  id,
  kind,
  text,
  ...(fact ? { fact } : {}),
});
const edge = (from: string, to: string, kind: string) => ({ from, to, kind });
/** A valid map: a position a claim supports, the claim an evidence node supports, a second claim missing its evidence. */
const VALID = {
  nodes: [
    node("P", "position", "The cache lives one hour"),
    node("C1", "claim", "The docs give one hour"),
    node("E1", "evidence", "covers 50% of requests", "F-1"),
    node("C2", "claim", "The window is the same in production"),
    node("U1", "unknown", "the production window is not in any source read"),
  ],
  edges: [edge("C1", "P", "supports"), edge("E1", "C1", "supports"), edge("C2", "U1", "missing")],
};
const faultsOf = (map: unknown) => mapFaults(JSON.stringify(map), FACTS);

test("2026-12-01-003 AC-5: the validator names each fault of a map, in order, and a valid map has none", () => {
  expect(faultsOf(VALID)).toEqual([]);
  expect(mapFaults("not json", FACTS)).toEqual(["evidence-map.json: not JSON"]);
  expect(faultsOf({ nodes: {}, edges: [] })).toEqual([
    "evidence-map.json: nodes and edges are arrays of objects with string fields",
  ]);
  expect(faultsOf({ nodes: [{ id: 1, kind: "claim", text: "x" }], edges: [] })).toEqual([
    "evidence-map.json: nodes and edges are arrays of objects with string fields",
  ]);
  const map = (nodes: unknown[], edges: unknown[]) => faultsOf({ nodes, edges });
  expect(map([...VALID.nodes, node("X", "opinion")], VALID.edges)).toContain(
    "evidence-map.json: node X has the kind opinion (position, claim, evidence or unknown)",
  );
  expect(map(VALID.nodes, [...VALID.edges, edge("E1", "C1", "proves")])).toContain(
    "evidence-map.json: edge E1 -> C1 has the kind proves (supports, contradicts, qualifies or missing)",
  );
  expect(map([...VALID.nodes, node("P", "position")], VALID.edges)).toContain(
    "evidence-map.json: node id P is used twice",
  );
  expect(map(VALID.nodes, [...VALID.edges, edge("E1", "Z", "supports")])).toContain(
    "evidence-map.json: edge E1 -> Z names no node Z",
  );
  expect(
    map(
      [...VALID.nodes, node("E2", "evidence", "x")],
      [...VALID.edges, edge("E2", "C1", "supports")],
    ),
  ).toContain("evidence-map.json: evidence node E2 has no fact of conclave/researcher.md");
  expect(
    map(
      [...VALID.nodes, node("E3", "evidence", "x", "F-9")],
      [...VALID.edges, edge("E3", "C1", "supports")],
    ),
  ).toContain("evidence-map.json: evidence node E3 has no fact of conclave/researcher.md");
  expect(map([...VALID.nodes, node("C3", "claim")], VALID.edges)).toContain(
    "evidence-map.json: claim C3 has no supports edge from an evidence node and no missing edge to an unknown node",
  );
  expect(map([...VALID.nodes, node("P2", "position")], VALID.edges)).toContain(
    "evidence-map.json: position P2 has no supports edge from a claim",
  );
  expect(map(VALID.nodes, [...VALID.edges, edge("C1", "E1", "missing")])).toContain(
    "evidence-map.json: missing edge C1 -> E1 points at a node that is not unknown",
  );
  expect(
    map(
      [...VALID.nodes, { ...node("C4", "claim"), confidence: "high" }],
      [...VALID.edges, edge("C4", "U1", "missing")],
    ),
  ).toContain("evidence-map.json: node C4 carries a confidence or probability field");
  expect(
    map(VALID.nodes, [...VALID.edges, { ...edge("E1", "P", "qualifies"), probability: "0.8" }]),
  ).toContain("evidence-map.json: edge E1 -> P carries a confidence or probability field");
  for (const text of ["80% confident", "confidence: 80%", "80% likely", "90 % certain"])
    expect([
      text,
      map(
        [...VALID.nodes, node("C5", "claim", text)],
        [...VALID.edges, edge("C5", "U1", "missing")],
      ),
    ]).toEqual([text, ["evidence-map.json: node C5 gives a confidence as a percentage"]]);
  // A long id is cut in the fault line.
  const long = "N".repeat(200);
  expect(map([...VALID.nodes, node(long, "opinion")], VALID.edges)[0]).toBe(
    `evidence-map.json: node ${"N".repeat(60)}… has the kind opinion (position, claim, evidence or unknown)`,
  );
});

test("2026-12-01-003 AC-7: the map is read as a regular file under 256 KiB", () => {
  const dir = tempDir("crew-map-");
  const file = join(dir, "evidence-map.json");
  expect(readMap(file)).toBeNull();
  writeFileSync(file, JSON.stringify(VALID));
  expect(readMap(file)).toEqual({ text: JSON.stringify(VALID) });
  writeFileSync(file, "x".repeat(256 * 1024 + 1));
  expect(readMap(file)).toEqual({ fault: "evidence-map.json is not a regular file under 256 KiB" });
  const link = join(dir, "link.json");
  writeFileSync(join(dir, "target.json"), "{}");
  symlinkSync(join(dir, "target.json"), link);
  expect(readMap(link)).toEqual({ fault: "evidence-map.json is not a regular file under 256 KiB" });
});

// The CLI flow on a research item, as research-item.test.ts and research-ledger.test.ts run it.
function io(cwd: string, env = testEnv()) {
  const out: string[] = [];
  const err: string[] = [];
  const cli: CliIo = {
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
    stdin: async () => "",
    env,
    cwd,
  };
  return async (...argv: string[]) => {
    out.length = 0;
    err.length = 0;
    const code = await main(argv, cli);
    return { code, out: out.join(""), err: err.join("") };
  };
}

const answers = (scope: number) =>
  JSON.stringify({
    work_type: "research",
    is_vague: 0.1,
    scope,
    touches_auth: 0,
    touches_payments: 0,
    touches_personal_data: 0,
    touches_data_migration: 0,
    touches_infra: 0,
    touches_public_api: 0,
  });

const RESEARCHER = [
  "# Research",
  "## What the code does today",
  "- src/a.ts:1 · the module holds x",
  "## What the documentation says",
  '- docs/notes.md · "The cache lives one hour" · the cache\'s window',
  '- docs/notes.md · "It lives one hour" · the window again',
].join("\n");
const ANSWER = [
  "# Answer",
  "",
  "## Question",
  "How long does the cache live?",
  "",
  "## Answer",
  "- The cache lives one hour [R5]",
  "",
  "## What is not known",
  "- none",
  "",
].join("\n");
const RULING = JSON.stringify({
  rulings: [
    {
      gate: "research",
      verdict: "proven",
      reviewer: "judge",
      judge: "judge",
      findings: [],
      tokens: 0,
    },
  ],
});

/** A research item at its check, on a standard route (normal depth) or a fast one (quick). */
async function ready(route: "standard" | "fast") {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
    "docs/notes.md": "The cache lives one hour. It lives one hour.\n",
  });
  const env = testEnv();
  const run = io(root, env);
  const started = await run(
    "start",
    "How long does the cache live?",
    "--answers",
    answers(route === "standard" ? 1 : 0),
    "--json",
  );
  const id = (JSON.parse(started.out) as { id: string }).id;
  expect((await run("phase", id, "next")).code).toBe(0);
  expect((await run("research", id, "plan", "--kind", "documentation")).code).toBe(0);
  const ctx = buildContext({ session_id: "crew-test", cwd: root }, env);
  if (!ctx) throw new Error("crew is inactive");
  fileAnswerBySession(ctx, id, "researcher", { answer: RESEARCHER });
  expect((await run("research", id, "verify")).code).toBe(0);
  write(root, `.crew/work/${id}/answer.md`, ANSWER);
  const mapPath = join(root, ".crew", "work", id, "evidence-map.json");
  /** A fresh judge's ruling, filed as the hook files it, then recorded. */
  const rule = async (agentId: string) => {
    const progress: Progress = { saved: null, recorded: false, pending: null, reply: null };
    withLock(
      workDir(ctx.paths, id),
      () =>
        fileAnswer(
          ctx,
          id,
          "judge",
          { answer: RULING, agentId, filedBy: "hook", tokens: { tokens: 0, from: "none" } },
          "",
          progress,
        ),
      { what: "work folder" },
    );
    return run(
      "judgement",
      id,
      "record",
      "--ruling",
      join(root, ".crew", "work", id, progress.saved?.file ?? ""),
    );
  };
  return { root, run, id, mapPath, rule };
}

test("2026-12-01-003 AC-2: a normal depth asks the map and passes with a valid one; a quick depth passes with none and validates one given", async () => {
  const normal = await ready("standard");
  const refused = await normal.run("research", normal.id, "check");
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(
    `no evidence map: write .crew/work/${normal.id}/evidence-map.json (references/research.md)`,
  );
  writeFileSync(normal.mapPath, JSON.stringify(VALID));
  const passed = await normal.run("research", normal.id, "check");
  expect(passed.code, passed.err).toBe(0);
  const quick = await ready("fast");
  expect((await quick.run("research", quick.id, "check")).code).toBe(0);
  writeFileSync(quick.mapPath, JSON.stringify({ nodes: [node("X", "opinion")], edges: [] }));
  const bad = await quick.run("research", quick.id, "check");
  expect(bad.code).toBe(1);
  expect(bad.err).toContain("evidence-map.json: node X has the kind opinion");
});

test("2026-12-01-003 AC-3: status prints the map's counts once the check passed with it, saying a valid structure is no proof", async () => {
  const { run, id, mapPath } = await ready("standard");
  writeFileSync(mapPath, JSON.stringify(VALID));
  expect((await run("status", id)).out).not.toContain("evidence map:");
  expect((await run("research", id, "check")).code).toBe(0);
  expect((await run("status", id)).out).toContain(
    "  evidence map: 1 positions, 2 claims, 1 evidence, 1 unknowns, 3 edges; a valid structure, not proof the answer is true",
  );
});

test("2026-12-01-003 AC-6: a map edited into a fault after a passing check holds the item in research and drops the status line", async () => {
  const { run, id, mapPath, rule } = await ready("standard");
  writeFileSync(mapPath, JSON.stringify(VALID));
  expect((await run("research", id, "check")).code).toBe(0);
  expect((await rule("agent-fresh-6")).code).toBe(0);
  writeFileSync(
    mapPath,
    JSON.stringify({ ...VALID, edges: [...VALID.edges, edge("E1", "Z", "supports")] }),
  );
  const held = await run("phase", id, "next");
  expect(held.code).toBe(1);
  expect(held.err).toContain("evidence-map.json: edge E1 -> Z names no node Z");
  expect((await run("status", id)).out).not.toContain("evidence map:");
});

test("2026-12-01-003 AC-7: a valid map swapped, or deleted, after a proven ruling makes the ruling stale and holds the item", async () => {
  const { run, id, mapPath, rule } = await ready("standard");
  writeFileSync(mapPath, JSON.stringify(VALID));
  expect((await run("research", id, "check")).code).toBe(0);
  expect((await rule("agent-fresh-7")).code).toBe(0);
  const swapped = {
    ...VALID,
    nodes: VALID.nodes.map((n) => (n.id === "P" ? { ...n, text: "The cache lives a day" } : n)),
  };
  writeFileSync(mapPath, JSON.stringify(swapped));
  const held = await run("phase", id, "next");
  expect(held.code).toBe(1);
  expect(held.err).toContain("no proven research ruling at the files' hash");
  // The check and a new ruling on the swapped map let it leave.
  expect((await run("research", id, "check")).code).toBe(0);
  expect((await rule("agent-fresh-7b")).code).toBe(0);
  const { unlinkSync } = await import("node:fs");
  unlinkSync(mapPath);
  const gone = await run("phase", id, "next");
  expect(gone.code).toBe(1);
  expect(gone.err).toContain("no evidence map:");
});

test("2026-12-01-003 AC-4: the reference says how to write the map, and the rubric has the verifier read it", () => {
  const { readFileSync } = require("node:fs") as typeof import("node:fs");
  const plugin = join(import.meta.dir, "..", "..", "..", "plugins", "core", "skills", "crew");
  const reference = readFileSync(join(plugin, "references", "research.md"), "utf8");
  expect(reference).toContain("## The evidence map");
  expect(reference).toContain("A valid map is no proof the answer is true");
  expect(reference).toContain("Never a confidence as a percentage");
  const rubric = readFileSync(join(plugin, "rubrics", "research.md"), "utf8");
  expect(rubric).toContain("Read `evidence-map.json` against the answer");
});

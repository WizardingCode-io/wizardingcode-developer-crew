// Item 2026-12-03-001: the researcher's collection scripts (the researchers' definition,
// docs/specs/2026-11-15-researchers-team-design.md, section 6 and the open item at line 426). One
// engine command sends one query to one declared source: its host fixed, its one key in a header, its
// answer written in the item's folder, and only the words of the item's request sent unless the user
// agrees. The CLI runs in-process, so `globalThis.fetch` is replaced and every request is seen.

import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { listDecisions } from "../src/decisions.ts";
import { onPreToolUse } from "../src/hooks/pre-tool-use.ts";
import { RESEARCHER_REFUSAL, researcherCommandRefusal } from "../src/hooks/researcher-bash.ts";
import { workDir } from "../src/paths.ts";
import { activeWork, createWork, loadWork, saveWork } from "../src/work.ts";
import { hookContext, makeRepo, repoPaths, testEnv } from "./helpers.ts";

const REQUEST =
  "Research react hooks on hacker news, arxiv electron, crossref dna, openalex dna, endoflife nodejs, wayback example.com, mailto x";

interface Call {
  url: string;
  init: RequestInit | undefined;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Replaces fetch: every call is kept, and each answers with `answer()`. */
function stubFetch(answer: () => Response = () => json({ hits: [] })): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return answer();
  }) as typeof fetch;
  return calls;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function setup(env: NodeJS.ProcessEnv = testEnv()) {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const out: string[] = [];
  const err: string[] = [];
  const cli: CliIo = {
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
    stdin: async () => "",
    env,
    cwd: root,
  };
  const run = async (...argv: string[]) => {
    out.length = 0;
    err.length = 0;
    const code = await main(argv, cli);
    return { code, out: out.join(""), err: err.join("") };
  };
  const answers = JSON.stringify({
    work_type: "research",
    is_vague: 0.1,
    scope: 0,
    touches_auth: 0,
    touches_payments: 0,
    touches_personal_data: 0,
    touches_data_migration: 0,
    touches_infra: 0,
    touches_public_api: 0,
  });
  const started = await run("start", REQUEST, "--answers", answers);
  expect(started.code, started.err).toBe(0);
  const paths = repoPaths(root, env);
  const id = activeWork(paths)?.work?.id ?? "";
  const next = await run("phase", id, "next");
  expect(next.code, next.err).toBe(0);
  expect(loadWork(paths, id).work?.phase).toBe("research");
  const dir = workDir(paths, id);
  const collected = () =>
    existsSync(join(dir, "research", "collected"))
      ? readdirSync(join(dir, "research", "collected"))
      : [];
  return { root, env, paths, id, dir, run, collected };
}

test("2026-12-03-001 AC-10: collect hn sends one GET to the source's host with the query as one value, manual redirects and an abort signal, and writes the answer in the item", async () => {
  const s = await setup();
  const calls = stubFetch(() => json({ hits: [{ title: "react hooks" }] }));
  const r = await s.run("research", s.id, "collect", "hn", "react hooks mailto x");
  expect(r.code, r.err).toBe(0);
  expect(calls).toHaveLength(1);
  const url = new URL(calls[0]?.url ?? "");
  expect(url.origin + url.pathname).toBe("https://hn.algolia.com/api/v1/search");
  expect(url.searchParams.get("query")).toBe("react hooks mailto x");
  expect(calls[0]?.init?.redirect).toBe("manual");
  expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  expect(s.collected()).toEqual(["1-hn.json"]);
  const saved = JSON.parse(
    readFileSync(join(s.dir, "research", "collected", "1-hn.json"), "utf8"),
  ) as Record<string, unknown>;
  expect(saved.source).toBe("hn");
  expect(saved.host).toBe("hn.algolia.com");
  expect(saved.query).toBe("react hooks mailto x");
  expect(saved.url).toBe(calls[0]?.url);
  expect(saved.status).toBe(200);
  expect(saved.contentType).toBe("application/json");
  expect(typeof saved.at).toBe("string");
  expect(saved.body).toContain("react hooks");
  expect(r.out).toContain("research/collected/1-hn.json");
  const work = loadWork(s.paths, s.id).work;
  expect(work?.collected?.map((c) => [c.source, c.query, c.file])).toEqual([
    ["hn", "react hooks mailto x", "research/collected/1-hn.json"],
  ]);
});

test("2026-12-03-001 AC-10: a query's & and = are encoded inside the one value and add no parameter", async () => {
  const s = await setup();
  const calls = stubFetch();
  // `&` and `=` are not allowed characters (AC-13), so the encoding is shown on the built URL.
  const { collectRequest } = await import("../src/collect.ts");
  const built = collectRequest("hn", "react hooks&mailto=x", {});
  expect(built.ok).toBe(true);
  if (built.ok) {
    const url = new URL(built.url);
    expect([...url.searchParams.keys()]).toEqual(["query"]);
    expect(url.searchParams.get("query")).toBe("react hooks&mailto=x");
  }
  expect(calls).toHaveLength(0);
  expect(s.collected()).toEqual([]);
});

test("2026-12-03-001 AC-11: each source sends its request to its own host and path; an unknown source and a bad endoflife slug are refused before any request", async () => {
  const s = await setup();
  const calls = stubFetch();
  const cases: [string, string, string, string, string][] = [
    ["arxiv", "electron", "https://export.arxiv.org/api/query", "search_query", "all:electron"],
    ["crossref", "dna", "https://api.crossref.org/works", "query", "dna"],
    ["openalex", "dna", "https://api.openalex.org/works", "search", "dna"],
    ["wayback", "example.com", "https://archive.org/wayback/available", "url", "example.com"],
  ];
  for (const [source, query, at, param, value] of cases) {
    const r = await s.run("research", s.id, "collect", source, query);
    expect(r.code, `${source}: ${r.err}`).toBe(0);
    const url = new URL(calls.at(-1)?.url ?? "");
    expect(url.origin + url.pathname, source).toBe(at);
    expect(url.searchParams.get(param), source).toBe(value);
  }
  const eol = await s.run("research", s.id, "collect", "endoflife", "nodejs");
  expect(eol.code, eol.err).toBe(0);
  expect(calls.at(-1)?.url).toBe("https://endoflife.date/api/v1/products/nodejs");
  const sent = calls.length;
  const unknown = await s.run("research", s.id, "collect", "stackexchange", "dna");
  expect(unknown.code).not.toBe(0);
  for (const name of ["hn", "arxiv", "crossref", "openalex", "endoflife", "wayback"])
    expect(unknown.err).toContain(name);
  for (const slug of ["nodejs/x", ".", ".."]) {
    const bad = await s.run("research", s.id, "collect", "endoflife", slug);
    expect(bad.code, slug).not.toBe(0);
  }
  expect(calls).toHaveLength(sent);
});

test("2026-12-03-001 AC-12: a 3xx, a non-2xx and a body over 2 MiB are each refused and nothing is written", async () => {
  const s = await setup();
  const answers: [() => Response, string][] = [
    () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }),
    () => json({ error: "no" }, 500),
    () => new Response("x".repeat(3 * 1024 * 1024), { status: 200 }),
  ].map((a, i) => [a, ["redirect", "500", "2 MiB"][i] ?? ""]);
  for (const [answer, why] of answers) {
    stubFetch(answer);
    const r = await s.run("research", s.id, "collect", "hn", "react hooks");
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(why);
    expect(s.collected()).toEqual([]);
  }
  expect(loadWork(s.paths, s.id).work?.collected ?? []).toEqual([]);
  // The control: the same query with a good answer is written.
  stubFetch();
  expect((await s.run("research", s.id, "collect", "hn", "react hooks")).code).toBe(0);
  expect(s.collected()).toEqual(["1-hn.json"]);
});

test("2026-12-03-001 AC-4: the OpenAlex key travels in a header only, and no other source sends one", async () => {
  const env = { ...testEnv(), OPENALEX_API_KEY: "oa-secret-123" };
  const s = await setup(env);
  const calls = stubFetch();
  const r = await s.run("research", s.id, "collect", "openalex", "dna");
  expect(r.code, r.err).toBe(0);
  const headers = new Headers(calls[0]?.init?.headers);
  expect(headers.get("authorization")).toBe("Bearer oa-secret-123");
  expect(calls[0]?.url).not.toContain("oa-secret-123");
  expect(r.out).not.toContain("oa-secret-123");
  const file = readFileSync(join(s.dir, "research", "collected", "1-openalex.json"), "utf8");
  expect(file).not.toContain("oa-secret-123");
  for (const [source, query] of [
    ["hn", "dna"],
    ["crossref", "dna"],
    ["wayback", "example.com"],
  ] as const) {
    await s.run("research", s.id, "collect", source, query);
    expect(new Headers(calls.at(-1)?.init?.headers).get("authorization"), source).toBeNull();
  }
});

test("2026-12-03-001 AC-13: a piece not in the request, a character outside the set, or an item not active in its research phase is refused with no request; case passes; --agreed sends and records", async () => {
  const s = await setup();
  const calls = stubFetch();
  const outside = await s.run("research", s.id, "collect", "hn", "react sk 4f 9a");
  expect(outside.code).not.toBe(0);
  for (const piece of ["sk", "4f", "9a"]) expect(outside.err).toContain(piece);
  const chars = await s.run("research", s.id, "collect", "hn", "react/hooks");
  expect(chars.code).not.toBe(0);
  expect(chars.err).toContain("letters, digits, spaces");
  expect(calls).toHaveLength(0);
  const folded = await s.run("research", s.id, "collect", "hn", "REACT Hooks");
  expect(folded.code, folded.err).toBe(0);
  expect(calls).toHaveLength(1);
  const agreed = await s.run(
    "research",
    s.id,
    "collect",
    "hn",
    "react suspense",
    "--agreed",
    "the user agreed to send suspense on 2026-12-03",
  );
  expect(agreed.code, agreed.err).toBe(0);
  expect(calls).toHaveLength(2);
  expect(
    listDecisions(s.paths).some(
      (d) => d.item === s.id && d.text.includes("the user agreed to send suspense"),
    ),
  ).toBe(true);
  // An agent's --mode is no person's agreement: refused, nothing sent, nothing recorded.
  const decisionsBefore = listDecisions(s.paths).length;
  const moded = await s.run(
    "research",
    s.id,
    "collect",
    "hn",
    "react concurrency",
    "--agreed",
    "x",
    "--mode",
    "dontAsk",
  );
  expect(moded.code).not.toBe(0);
  expect(moded.err).toContain("on a person's word alone: no --mode");
  expect(calls).toHaveLength(2);
  expect(listDecisions(s.paths)).toHaveLength(decisionsBefore);
  // An agreed query whose request fails is still in the register: it left the machine.
  stubFetch(() => json({ error: "no" }, 500));
  const failed = await s.run(
    "research",
    s.id,
    "collect",
    "hn",
    "react transitions",
    "--agreed",
    "the user agreed to send transitions on 2026-12-03",
  );
  expect(failed.code).not.toBe(0);
  expect(
    listDecisions(s.paths).some((d) => d.item === s.id && d.text.includes("transitions")),
  ).toBe(true);
  // Out of its research phase the item collects nothing.
  const work = loadWork(s.paths, s.id).work;
  if (work) saveWork(s.paths, { ...work, phase: "deliver" });
  const late = await s.run("research", s.id, "collect", "hn", "react");
  expect(late.code).not.toBe(0);
  expect(late.err).toContain("a collect runs in the understand phase");
  expect(calls).toHaveLength(2);
});

test("2026-12-03-001 AC-13: an item that is not the active one collects nothing, even with its own request's words", async () => {
  const s = await setup();
  const calls = stubFetch();
  createWork(s.paths, "another request");
  expect(activeWork(s.paths)?.work?.id).not.toBe(s.id);
  const r = await s.run("research", s.id, "collect", "hn", "react hooks");
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("is not the active item");
  expect(calls).toHaveLength(0);
  expect(s.collected()).toEqual([]);
});

test("2026-12-03-001 AC-6: a second arxiv collect within three seconds is refused with the wait; past three seconds it passes", async () => {
  const s = await setup();
  const calls = stubFetch();
  expect((await s.run("research", s.id, "collect", "arxiv", "electron")).code).toBe(0);
  const again = await s.run("research", s.id, "collect", "arxiv", "electron");
  expect(again.code).not.toBe(0);
  expect(again.err).toMatch(/wait \d/);
  expect(calls).toHaveLength(1);
  const work = loadWork(s.paths, s.id).work;
  if (work?.collected)
    saveWork(s.paths, {
      ...work,
      collected: work.collected.map((c) => ({
        ...c,
        at: new Date(Date.now() - 4000).toISOString(),
      })),
    });
  expect((await s.run("research", s.id, "collect", "arxiv", "electron")).code).toBe(0);
  expect(calls).toHaveLength(2);
});

test("2026-12-03-001 AC-8: on a people-kind item the .gitignore holds research/collected/", async () => {
  const s = await setup();
  stubFetch();
  const plan = await s.run("research", s.id, "plan", "--kind", "voice");
  expect(plan.code, plan.err).toBe(0);
  const ignore = readFileSync(join(s.dir, ".gitignore"), "utf8");
  expect(ignore.split("\n")).toContain("research/collected/");
});

test("2026-12-03-001 AC-14: the researcher runs crew research <id> collect and nothing else of crew; --agreed is the user's", () => {
  expect(researcherCommandRefusal('crew research w1 collect hn "react hooks"')).toBeNull();
  expect(researcherCommandRefusal("crew research w1 collect arxiv electron")).toBeNull();
  for (const c of [
    "node ./x/crew.mjs research w1 collect hn q",
    'crew research w1 collect hn q --agreed "x"',
    "crew research w1 collect hn q --agreed=x",
    "crew research w1 collect hn q --mode dontAsk",
    "crew research w1 verify",
    "crew status",
    "crew approve w1 spec",
  ])
    expect(researcherCommandRefusal(c), c).toBe(RESEARCHER_REFUSAL);
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  const bash = (command: string, permission_mode?: string) =>
    onPreToolUse(ctx, { tool_name: "Bash", tool_input: { command }, permission_mode }) as {
      hookSpecificOutput?: { permissionDecision?: string };
    };
  // The session: the plain collect is no decision; with --agreed it is the user's, denied unattended.
  expect(bash("crew research w1 collect hn react", "default")).toEqual({});
  expect(
    bash('crew research w1 collect hn react --agreed "yes"', "dontAsk").hookSpecificOutput
      ?.permissionDecision,
  ).toBe("deny");
});

test("2026-12-03-001 AC-9: the researcher's role file and the research reference name the command, the six sources and hosts, the key and the folder", () => {
  const base = join(import.meta.dir, "..", "..", "..", "plugins", "core");
  for (const rel of ["agents/researcher.md", "skills/crew/references/research.md"]) {
    const text = readFileSync(join(base, rel), "utf8");
    expect(text, rel).toContain("crew research <id> collect <source>");
    for (const host of [
      "hn.algolia.com",
      "export.arxiv.org",
      "api.crossref.org",
      "api.openalex.org",
      "endoflife.date",
      "archive.org",
    ])
      expect(text, `${rel}: ${host}`).toContain(host);
    expect(text, rel).toContain("OPENALEX_API_KEY");
    expect(text, rel).toContain("research/collected/");
  }
});

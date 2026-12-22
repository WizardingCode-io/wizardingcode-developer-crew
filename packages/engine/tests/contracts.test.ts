import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { namesPath, spotsOf } from "../src/contract-break.ts";
import {
  childEnv,
  cliIo,
  git,
  makeRepo,
  seeded,
  tempDir,
  testEnv,
  write as writeFile,
} from "./helpers.ts";

const ANSWERS = JSON.stringify({
  work_type: "feature",
  is_vague: 0,
  scope: 0,
  touches_auth: 0,
  touches_payments: 0,
  touches_personal_data: 0,
  touches_data_migration: 0,
  touches_infra: 0,
  touches_public_api: 0,
});

const PRICE = `export function price(qty) {
  const rate = qty >= 5 ? 0.9 : 1;
  return qty * 10 * rate;
}
`;
/** A test over generated quantities that names the quantity that failed. */
const CHECKING = `import { test } from "node:test";
import { price } from "../src/price.mjs";
test("10% off from 5 units, never below", () => {
  for (let qty = 1; qty <= 50; qty++) {
    const want = qty >= 5 ? qty * 9 : qty * 10;
    if (Math.abs(price(qty) - want) > 1e-9) {
      console.log("ITEM AC-2 counterexample: qty=" + qty);
      throw new Error("wrong price for " + qty);
    }
  }
});
`;
const SILENT = CHECKING.replace(/ {6}console\.log.*\n/, "");
/** Fails before the function exists and asserts nothing after it does. */
const EMPTY = `import { test } from "node:test";
import { price } from "../src/price.mjs";
test("a price", () => {
  price(1);
});
`;
const STUB = `export function price() {
  throw new Error("not built");
}
`;
const RUN = ["--", "node", "--test", "test/price.test.mjs"];
const TERMS = ["--requires", "a whole quantity", "--ensures", "10% off from 5 units"];

/** Writes a file of the project; `ITEM` in it becomes the number of the project's item. */
function write(root: string, rel: string, text: string): void {
  const id = readdirSync(join(root, ".crew/work"))[0] as string;
  writeFile(root, rel, text.replaceAll("ITEM", id.slice(0, "2026-12-22-001".length)));
}

/** A project with one plain criterion, AC-1; the commands run in this process, as a person's. */
async function project(files: Record<string, string> = {}) {
  const env = { ...testEnv(), PATH: childEnv().PATH };
  const root = makeRepo({
    "package.json": '{"name":"p","type":"module","scripts":{"test":"node --test"}}\n',
    "src/price.mjs": STUB,
    ...files,
  });
  // The break run's bound, which a test of the bound shortens.
  const io: { contractBoundMs?: number } = {};
  const run = (...argv: string[]) => cliIo(root, env, io)(...argv);
  await run("detect");
  const started = await run("start", "a price", "--answers", ANSWERS, "--observed", "a readme");
  expect(started.err).toBe("");
  const id = readdirSync(join(root, ".crew/work"))[0] as string;
  const read = (name: string) =>
    JSON.parse(readFileSync(join(root, ".crew/work", id, name), "utf8"));
  return {
    root,
    io,
    run,
    id,
    work: () => read("work.json"),
    evidence: () => read("evidence.json"),
    status: async () => (await run("status")).out,
  };
}

/** A project whose AC-2 holds an approved contract with a red and a green, on the test given. */
async function built(test: string, extra: string[] = [], files: Record<string, string> = {}) {
  const p = await project(files);
  expect((await p.run("criteria", p.id, "add", "a discount", ...TERMS, ...extra)).err).toBe("");
  expect((await p.run("approve", p.id, "contracts")).err).toBe("");
  write(p.root, "test/price.test.mjs", test);
  expect((await p.run("tdd", "red", p.id, "AC-2", ...RUN)).err).toBe("");
  write(p.root, "src/price.mjs", PRICE);
  expect((await p.run("tdd", "green", p.id, "AC-2")).err).toBe("");
  return p;
}

test("2026-12-22-001 AC-1: a behaviour criterion takes a contract, saved and shown; one with neither ensures nor never, on another kind, or with examples and no reason is refused", async () => {
  const p = await project();
  const added = await p.run("criteria", p.id, "add", "a discount", ...TERMS, "--never", "a loss");
  expect(added.err).toBe("");
  expect(p.work().criteria[1].terms).toEqual({
    requires: "a whole quantity",
    ensures: "10% off from 5 units",
    never: "a loss",
    check: "generated",
  });
  const before = p.work().criteria.length;
  for (const [flags, why] of [
    [["--requires", "x"], "--ensures or --never"],
    [["--ensures", "x", "--kind", "preserve"], "behavior"],
    [["--ensures", "x", "--kind", "observed"], "behavior"],
    [["--ensures", "x", "--check", "examples"], "--reason"],
    [["--ensures", "x", "--check", "guess"], "generated"],
    [["--check", "generated"], "--ensures or --never"],
    [["--ensures", " "], "--ensures"],
    [["--ensures", "x", "--never", " "], "--never"],
    [["--ensures", "x", "--reason", "y"], "--check examples"],
    [["--reason", "y"], "--check examples"],
  ] as const) {
    const refused = await p.run("criteria", p.id, "add", "another", ...flags);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain(why);
  }
  expect(p.work().criteria.length).toBe(before);
  const shown = JSON.parse((await p.run("status", "--json")).out);
  expect(JSON.stringify(shown)).toContain(JSON.stringify(p.work().criteria[1].terms));
  const alone = await p.run("criteria", p.id, "add", "no loss", "--never", "a loss");
  expect(alone.err).toBe("");
  expect(p.work().criteria.at(-1).terms).toEqual({ never: "a loss", check: "generated" });
  const report = (await p.run("evidence", p.id)).out;
  expect(report).toContain("requires: a whole quantity");
  expect(report).toContain("check: generated");
  expect(report).toContain("ensures: 10% off from 5 units");
  expect(report).toContain("never: a loss");
});

test("2026-12-22-001 AC-2: the red waits for the person's approval, which no mode and no rule stands in for", async () => {
  const p = await project();
  await p.run("criteria", p.id, "add", "a discount", ...TERMS);
  write(p.root, "test/price.test.mjs", CHECKING);
  const early = await p.run("tdd", "red", p.id, "AC-2", ...RUN);
  expect(early.err).toContain(`crew approve ${p.id} contracts`);
  for (const flags of [
    ["--mode", "bypassPermissions"],
    ["--validator", "complete-gap-round"],
  ])
    expect((await p.run("approve", p.id, "contracts", ...flags)).err).toContain("by a person");
  expect((await p.run("approve", p.id, "contracts")).out).toContain("contracts approved");
  expect((await p.run("tdd", "red", p.id, "AC-2", ...RUN)).err).toBe("");
  // A contract added after the approval is not covered by it.
  await p.run("criteria", p.id, "add", "another", "--ensures", "y");
  expect((await p.run("tdd", "red", p.id, "AC-3", ...RUN)).err).toContain("contracts");
});

test("2026-12-22-001 AC-2: over 40 generated runs of adds, removals, supersedes and approvals, the verdict asks for an approval exactly when the last one does not cover the contracts", async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const next = seeded(seed);
    const p = await project();
    // The model: the contracts in force, and those the last approval covered (null before one).
    let live: string[] = [];
    let covered: string | null = null;
    let count = 1;
    const steps: string[] = [];
    for (let step = 0; step < 7; step++) {
      const pick = next();
      const last = live.at(-1);
      if (pick < 0.35) {
        await p.run("criteria", p.id, "add", `c${step}`, "--ensures", `e${step}`);
        live = [...live, `AC-${++count}`];
        steps.push("add");
      } else if (pick < 0.5 && last) {
        expect((await p.run("criteria", p.id, "remove", last)).err).toBe("");
        live = live.slice(0, -1);
        steps.push(`remove ${last}`);
      } else if (pick < 0.7 && last) {
        // A contract replaced by a plain criterion leaves the set: weaker, so it is asked too.
        await p.run("criteria", p.id, "add", `p${step}`);
        await p.run("criteria", p.id, "supersede", last, "--by", `AC-${++count}`);
        live = live.slice(0, -1);
        steps.push(`supersede ${last}`);
      } else {
        const said = await p.run("approve", p.id, "contracts");
        if (live.length || covered !== null) {
          expect(said.err).toBe("");
          covered = live.join();
        } else expect(said.err).toContain("no contract");
        steps.push("approve");
      }
      const asks = covered === null ? live.length > 0 : covered !== live.join();
      const where = `counterexample: seed ${seed}: ${steps.join("; ")}; asks`;
      expect(`${where} ${(await p.status()).includes("contracts not approved")}`).toBe(
        `${where} ${asks}`,
      );
    }
  }
}, 120_000);

test("2026-12-22-001 AC-3: a test that checks catches every change, each on record, and the checkout is as it was", async () => {
  const p = await built(CHECKING);
  const tree = () => [
    git(p.root, "status", "--porcelain", "--", "src", "test", "package.json"),
    readFileSync(join(p.root, "src/price.mjs"), "utf8"),
  ];
  const before = tree();
  expect((await p.run("contract", p.id, "break", "AC-2")).err).toBe("");
  const record = p.evidence().contracts[0];
  expect(record).toMatchObject({ criterion: "AC-2", status: "run" });
  expect(record.changes.length).toBeGreaterThanOrEqual(5);
  for (const c of record.changes) {
    expect(c.outcome).toBe("caught");
    expect(c.file).toBe("src/price.mjs");
    expect(PRICE.split("\n")[c.line - 1]?.trim()).toBe(c.before);
    expect(c.after).not.toBe(c.before);
  }
  expect(tree()).toEqual(before);
  expect(await p.status()).not.toContain("contract AC-2");
  // The proof is of this code alone.
  write(p.root, "src/price.mjs", `${PRICE}// later\n`);
  expect(await p.status()).toContain("contract AC-2");
}, 60_000);

test("2026-12-22-001 AC-3: at every moment of a break run the person's file is the one they wrote, so a killed run leaves nothing to put back", async () => {
  const p = await project();
  const [original, seen] = [join(p.root, "src/price.mjs"), join(tempDir(), "seen.txt")];
  await p.run("criteria", p.id, "add", "a discount", ...TERMS);
  await p.run("approve", p.id, "contracts");
  // The copy's own test reads the person's file while the copy is broken.
  write(
    p.root,
    "test/price.test.mjs",
    `import { appendFileSync, readFileSync } from "node:fs";
const text = (path) => readFileSync(path, "utf8");
appendFileSync(${JSON.stringify(seen)}, JSON.stringify([text(${JSON.stringify(original)}), text("src/price.mjs")]) + "\\n");
${CHECKING}`,
  );
  await p.run("tdd", "red", p.id, "AC-2", ...RUN);
  write(p.root, "src/price.mjs", PRICE);
  await p.run("tdd", "green", p.id, "AC-2");
  await p.run("contract", p.id, "break", "AC-2");
  // The first two are the red and the green, the third the unchanged copy.
  const read: [string, string][] = readFileSync(seen, "utf8")
    .trim()
    .split("\n")
    .slice(2)
    .map((line) => JSON.parse(line));
  expect(read.length).toBeGreaterThan(5);
  expect([...new Set(read.map(([mine]) => mine))]).toEqual([PRICE]);
  // Each run sees one changed line and no more: the change before it was put back.
  const lines = PRICE.split("\n");
  const changed = read.map(([, copy]) => copy.split("\n").filter((l, i) => l !== lines[i]).length);
  expect(changed).toEqual([0, ...read.slice(1).map(() => 1)]);
}, 60_000);

/** The outcomes of a contract's latest break run, with their reasons. */
const outcomes = (p: Awaited<ReturnType<typeof project>>) =>
  p
    .evidence()
    .contracts[0].changes.map((c: { outcome: string; reason?: string }) =>
      c.reason ? `${c.outcome}: ${c.reason}` : c.outcome,
    );
const EXAMPLES = ["--check", "examples", "--reason", "one shape alone"];

test("2026-12-22-001 AC-3: a test that asserts nothing has every change survive, and reasons for all of them do not make it a proof", async () => {
  const p = await built(EMPTY, EXAMPLES);
  await p.run("contract", p.id, "break", "AC-2");
  expect([...new Set(outcomes(p))]).toEqual(["survived"]);
  expect(await p.status()).toContain("contract AC-2: the test did not notice");
  const explain = (...rest: string[]) => p.run("contract", p.id, "explain", "AC-2", ...rest);
  expect((await explain("M-1")).err).toContain("--reason");
  expect((await explain("M-99", "--reason", "x")).err).toContain("M-99");
  for (const c of p.evidence().contracts[0].changes)
    await explain(c.id, "--reason", "the same result");
  expect(await p.status()).not.toContain("did not notice");
  expect(await p.status()).toContain("contract AC-2: no change was caught");
  expect((await p.run("evidence", p.id)).out).toContain("the same result");
}, 60_000);

test("2026-12-22-001 AC-3: a reason clears the survivor it was given for and no other, an identical line included; it outlives a run on the same file and not an edit of it", async () => {
  // Two identical lines no test of the price reads.
  const twins =
    "export const a = 1;\nexport function idle() {\n  if (a > 7) return a;\n  if (a > 7) return a;\n}\n";
  const p = await built(CHECKING);
  write(p.root, "src/price.mjs", PRICE + twins);
  const again = () => p.run("contract", p.id, "break", "AC-2", "--scope", "src/price.mjs:2-8");
  await again();
  const survivors = outcomes(p).filter((o: string) => o === "survived").length;
  expect(survivors).toBeGreaterThanOrEqual(4);
  const ids = p
    .evidence()
    .contracts[0].changes.filter((c: { before: string }) => c.before === "if (a > 7) return a;")
    .map((c: { id: string }) => c.id);
  await p.run("contract", p.id, "explain", "AC-2", ids[0], "--reason", "never read");
  await again();
  expect(outcomes(p).filter((o: string) => o === "survived: never read").length).toBe(1);
  expect(outcomes(p).filter((o: string) => o === "survived").length).toBe(survivors - 1);
  expect(await p.status()).toContain("did not notice");
  for (const c of p.evidence().contracts[0].changes)
    if (c.outcome === "survived")
      await p.run("contract", p.id, "explain", "AC-2", c.id, "--reason", "never read");
  expect(await p.status()).not.toContain("contract AC-2");
  write(p.root, "src/price.mjs", `${PRICE}${twins}// edited\n`);
  await again();
  expect(outcomes(p).filter((o: string) => o.startsWith("survived:")).length).toBe(0);
}, 60_000);

test("2026-12-22-001 AC-3: a changed file that is a link into the checkout is never written through", async () => {
  for (const absolute of [true, false]) {
    const p = await built(CHECKING);
    const real = join(p.root, "src/price.mjs");
    mkdirSync(join(p.root, "lib"));
    symlinkSync(absolute ? real : "../src/price.mjs", join(p.root, "lib/linked.mjs"));
    write(
      p.root,
      "test/price.test.mjs",
      `import { readFileSync } from "node:fs";
if (readFileSync(${JSON.stringify(real)}, "utf8") !== ${JSON.stringify(PRICE)}) throw new Error("written");
${CHECKING.replace("../src/price.mjs", "../lib/linked.mjs")}`,
    );
    await p.run("contract", p.id, "break", "AC-2", "--scope", "lib/linked.mjs");
    expect(p.evidence().contracts[0].reason).toContain("no spot");
    expect(readFileSync(real, "utf8")).toBe(PRICE);
  }
}, 60_000);

test("2026-12-22-001 AC-3: only the lines the item changed are broken, at most 10 of them, spread over all, in the file named and no other", async () => {
  const many = Array.from({ length: 25 }, (_, i) => `export const n${i} = ${i};`).join("\n");
  const p = await built(EMPTY, EXAMPLES, {
    "src/old.mjs": "export const kept = 1;\nexport const other = 2;\n",
    "src/a1.mjs": "export const x = 1;\nexport const y = 2;\n",
    "src/a[1].mjs": "export const x = 1;\nexport const y = 2;\n",
  });
  const lines = () =>
    p.evidence().contracts[0].changes.map((c: { line: number }) => c.line) as number[];
  write(p.root, "src/old.mjs", "export const kept = 1;\nexport const other = 3;\n");
  await p.run("contract", p.id, "break", "AC-2", "--scope", "src/old.mjs");
  expect(lines()).toEqual([2]);
  write(p.root, "src/a1.mjs", "export const x = 7;\nexport const y = 2;\n");
  write(p.root, "src/a[1].mjs", "export const x = 1;\nexport const y = 7;\n");
  await p.run("contract", p.id, "break", "AC-2", "--scope", "src/a[1].mjs");
  expect(lines()).toEqual([2]);
  write(p.root, "src/many.mjs", `${many}\n`);
  await p.run("contract", p.id, "break", "AC-2", "--scope", "src/many.mjs");
  expect(lines()).toEqual([1, 3, 6, 8, 11, 13, 16, 18, 21, 23]);
}, 60_000);

test("2026-12-22-001 AC-3: a comment is never broken, and a number keeps its decimals", () => {
  const after = (file: string, text: string) => spotsOf(file, 1, text).map((s) => s.after);
  expect(after("a.py", "rate = 0.9  # 10% off")).toEqual(["rate = 1.9  # 10% off"]);
  expect(after("a.py", "return n // 10 > 3")).toEqual([
    "return n // 11 > 3",
    "return n // 10 >= 3",
    "return n // 10 > 4",
  ]);
  expect(after("a.ts", "return a > 5; // 10\r")).toEqual([
    "return a >= 5; // 10",
    "return a > 6; // 10",
  ]);
  expect(after("a.rs", "let r: f64 = 1.0;")).toEqual(["let r: f64 = 2.0;"]);
  expect(after("a.ts", 'const s = "a == 1";')).toEqual([]);
  expect(after("a.php", "# at least 5 units")).toEqual([]);
  expect(after("a.php", "$rate = 1; # 10%")).toEqual(["$rate = 2; # 10%"]);
  expect(after("a.php", "$rate = 1; // 10%")).toEqual(["$rate = 2; // 10%"]);
  expect(after("a.php", "#[Limit(5)]")).toEqual(["#[Limit(6)]"]);
  expect(after("a.ts", "f(/* 10 */ 3); /* 4")).toEqual(["f(/* 10 */ 4); /* 4"]);
});

test("2026-12-22-001 AC-3: a failure that names no input is not a catch: a file that cannot be read, a compiler that stops, whatever the words", async () => {
  const p = await built(CHECKING);
  write(p.root, "src/price.mjs", `${PRICE}export const SHAPE = /x{1,1}/;\n`);
  await p.run("contract", p.id, "break", "AC-2", "--scope", "src/price.mjs:5-5");
  const { changes } = p.evidence().contracts[0];
  expect(changes.map((c: { outcome: string }) => c.outcome)).toEqual(["unnamed", "survived"]);
  expect(await p.status()).toContain("contract AC-2: no failure named its input");
  // A compiler that stops says so in its own words: no test ran either.
  for (const said of ["error[E0308]: mismatched types", "lib/a.dart:3:33: Error: no length"]) {
    const compiled = CHECKING.replace(
      'console.log("ITEM AC-2 counterexample: qty=" + qty);',
      `console.log(${JSON.stringify(said)});`,
    );
    const q = await built(compiled, EXAMPLES);
    await q.run("contract", q.id, "break", "AC-2");
    expect([...new Set(outcomes(q))]).toEqual(["unnamed"]);
  }
}, 60_000);

test("2026-12-22-001 AC-3: a case named by another criterion or by an older item's, and a frame of the test's own source, are no catch of this one", async () => {
  // The command runs a second test, which checks and names its cases as AC-3's.
  const p = await built(
    EMPTY.replace('test("a price"', 'import "./other.test.mjs";\ntest("a price"'),
    EXAMPLES,
    { "test/other.test.mjs": "export {};\n" },
  );
  for (const other of ["ITEM AC-3", "2020-01-01-001 AC-2", "AC-2"]) {
    write(p.root, "test/other.test.mjs", CHECKING.replace("ITEM AC-2", other));
    await p.run("contract", p.id, "break", "AC-2");
    expect([...new Set(outcomes(p))]).toEqual(["unnamed"]);
  }
  expect(await p.status()).toMatch(
    /no failure named its input: print "[\d-]+ AC-2 counterexample: /,
  );
  // What a runner prints around a failure: the line of the source that would name a case.
  const frame = `31 |   console.log("ITEM AC-2 counterexample: qty=" + qty);`;
  const q = await built(
    CHECKING.replace(
      'console.log("ITEM AC-2 counterexample: qty=" + qty);',
      `console.log(${JSON.stringify(frame)});`,
    ),
    EXAMPLES,
  );
  await q.run("contract", q.id, "break", "AC-2");
  expect([...new Set(outcomes(q))]).toEqual(["unnamed"]);
}, 60_000);

test("2026-12-22-001 AC-3: a failure with no named input neither counts nor stops a contract that caught another, and a passing test that prints one has noticed nothing", async () => {
  const p = await built(CHECKING);
  write(
    p.root,
    "src/price.mjs",
    PRICE.replace("return qty", "const s = /x{1,1}/;\n  return s && qty"),
  );
  await p.run("contract", p.id, "break", "AC-2", "--scope", "src/price.mjs:2-3");
  expect(outcomes(p)).toContain("unnamed");
  expect(outcomes(p).filter((o: string) => o === "caught").length).toBeGreaterThan(0);
  for (const c of p.evidence().contracts[0].changes)
    if (c.outcome === "survived")
      await p.run("contract", p.id, "explain", "AC-2", c.id, "--reason", "the same match");
  expect(await p.status()).not.toContain("contract AC-2");
  const always = EMPTY.replace(
    "  price(1);",
    '  price(1);\n  console.log("ITEM AC-2 counterexample: x");',
  );
  const q = await built(always, EXAMPLES);
  await q.run("contract", q.id, "break", "AC-2");
  expect([...new Set(outcomes(q))]).toEqual(["survived"]);
}, 60_000);

test("2026-12-22-001 AC-3: a test whose title names a syntax error still catches, and one that names its input ran, whatever else it printed", async () => {
  const titled = CHECKING.replace("10% off from 5 units", "throws SyntaxError on bad input");
  const p = await built(titled);
  await p.run("contract", p.id, "break", "AC-2");
  expect([...new Set(outcomes(p))]).toEqual(["caught"]);
  const loud = CHECKING.replace("console.log(", 'console.log("SyntaxError: a word"); console.log(');
  const q = await built(loud);
  await q.run("contract", q.id, "break", "AC-2");
  expect([...new Set(outcomes(q))]).toEqual(["caught"]);
}, 60_000);

test("2026-12-22-001 AC-4: a break run that cannot judge says why and proves nothing", async () => {
  const p = await built(CHECKING);
  const record = () => p.evidence().contracts[0];
  const notRun = (why: string) => ({ status: "not-run", reason: expect.stringContaining(why) });
  await p.run("contract", p.id, "break", "AC-2", "--scope", "src/price.mjs:4-4");
  expect(record()).toMatchObject(notRun("no spot"));
  expect(await p.status()).toContain("contract AC-2: the break run did not judge");
  write(p.root, "src/price.mjs", PRICE.replace("0.9", "0.5"));
  await p.run("contract", p.id, "break", "AC-2");
  expect(record()).toMatchObject(notRun("unchanged"));
  write(p.root, "src/price.mjs", PRICE);
  p.io.contractBoundMs = 1;
  await p.run("contract", p.id, "break", "AC-2");
  expect(record()).toMatchObject(notRun("time"));
  expect(await p.status()).toContain("contract AC-2: the break run did not judge");
  // The bound falls in the middle of the last change: that change was not judged.
  write(p.root, "src/slow.mjs", "export const SLOW = false;\n");
  write(
    p.root,
    "test/price.test.mjs",
    `import { SLOW } from "../src/slow.mjs";
if (SLOW) await new Promise((done) => setTimeout(done, 20_000));
${CHECKING}`,
  );
  p.io.contractBoundMs = 4000;
  await p.run("contract", p.id, "break", "AC-2", "--scope", "src/slow.mjs");
  expect(record()).toMatchObject({ ...notRun("after 0 of 1"), changes: [] });
  p.io.contractBoundMs = undefined;
  const q = await project();
  await q.run("criteria", q.id, "add", "a discount", ...TERMS);
  expect((await q.run("contract", q.id, "break", "AC-2")).err).toContain("green");
}, 60_000);

test("2026-12-22-001 AC-4: a command that goes back to the checkout by its full path is not run, since it would test the code unbroken", async () => {
  const p = await project();
  await p.run("criteria", p.id, "add", "a discount", ...TERMS);
  await p.run("approve", p.id, "contracts");
  write(p.root, "test/price.test.mjs", CHECKING);
  const line = `cd ${p.root} && node --test test/price.test.mjs`;
  expect((await p.run("tdd", "red", p.id, "AC-2", "--", line)).err).toBe("");
  write(p.root, "src/price.mjs", PRICE);
  expect((await p.run("tdd", "green", p.id, "AC-2")).err).toBe("");
  await p.run("contract", p.id, "break", "AC-2");
  const run = p.evidence().contracts[0];
  expect(run).toMatchObject({ status: "not-run", reason: expect.stringContaining("full path") });
}, 60_000);

test("2026-12-22-001 AC-2: a contract is not handed to another checkout, where its approval would be lost", async () => {
  const p = await project();
  await p.run("criteria", p.id, "add", "a discount", ...TERMS);
  const handed = await p.run("task", p.id, "open", "T-1", "--criteria", "AC-1,AC-2", "--text", "x");
  expect(handed.err).toContain("AC-2 holds a contract");
});

test("2026-12-22-001 AC-4: the checkout's path is read as the shell reads it, and a folder whose name only starts the same is another", () => {
  const at = "/x/My App";
  for (const line of [`cd "${at}" && t`, "cd /x/My\\ App && t", `t '${at}/a.mjs'`, `cd ${at}`])
    expect(`${line} ${namesPath(line, at)}`).toBe(`${line} true`);
  for (const line of ["cd '/x/My App-2' && t", "t /x/My/App", "node --test"])
    expect(`${line} ${namesPath(line, at)}`).toBe(`${line} false`);
});

test("2026-12-22-001 AC-4: a run over every contract goes on past one with no green, and a person's skip of a test-first record lets its break run go too", async () => {
  const p = await built(CHECKING, [], { ".crew/policy.json": '{"allowSkips":["tdd"]}' });
  await p.run("criteria", p.id, "add", "another", "--ensures", "y");
  await p.run("approve", p.id, "contracts");
  const all = await p.run("contract", p.id, "break");
  expect(all.out).toMatch(/AC-2: \d+ of \d+ changes caught/);
  expect(all.out).toContain("AC-3: not run: AC-3 has no green");
  expect(await p.status()).toContain("contract AC-3");
  expect((await p.run("skip", p.id, "tdd:AC-3", "--reason", "by hand")).err).toBe("");
  expect(await p.status()).not.toContain("contract AC-3");
}, 60_000);

test("2026-12-22-001 AC-5: the input a generated check names is in the report, and a generated check that names none is not proven", async () => {
  const p = await built(CHECKING);
  await p.run("contract", p.id, "break", "AC-2");
  expect((await p.run("evidence", p.id)).out).toMatch(/counterexample: qty=\d+/);
  expect(await p.status()).not.toContain("contract AC-2");
  const q = await built(SILENT);
  await q.run("contract", q.id, "break", "AC-2");
  expect(await q.status()).toContain("contract AC-2: no failure named its input");
  // A chosen example is named too: it is what shows the test ran and failed on a case.
  const r = await built(CHECKING, EXAMPLES);
  await r.run("contract", r.id, "break", "AC-2", "--scope", "src/price.mjs:2-2");
  expect([...new Set(outcomes(r))]).toEqual(["caught"]);
  expect(await r.status()).not.toContain("contract AC-2");
  // With no criterion named, each contract keeps the scope of its last run.
  await r.run("contract", r.id, "break");
  expect(r.evidence().contracts[0].scope).toEqual(["src/price.mjs:2-2"]);
}, 60_000);

test("2026-12-22-002 AC-4: two ranges of one file are both tried, given in one --scope or in two, and a term given twice is refused by its name", async () => {
  const p = await built(CHECKING);
  // A line between the two ranges, which neither names.
  write(p.root, "src/price.mjs", PRICE.replace("  return", "  if (qty === 0) return 0;\n  return"));
  const lines = () =>
    [...new Set(p.evidence().contracts[0].changes.map((c: { line: number }) => c.line))].sort();
  await p.run("contract", p.id, "break", "AC-2", "--scope", "src/price.mjs");
  const all = lines();
  expect(all).toEqual([2, 3, 4]);
  const [first, last] = [all[0], all.at(-1)];
  const range = (n: unknown) => `src/price.mjs:${n}-${n}`;
  for (const scope of [
    ["--scope", `${range(first)},${range(last)}`],
    ["--scope", `${range(last)},${range(first)}`],
    ["--scope", range(first), "--scope", range(last)],
  ]) {
    await p.run("contract", p.id, "break", "AC-2", ...scope);
    expect({ scope, lines: lines() }).toEqual({ scope, lines: [first, last] });
  }
  const before = p.work().criteria.length;
  for (const [term, a, b] of [
    ["requires", "a", "b"],
    ["ensures", "a", "b"],
    ["never", "a", "b"],
    ["check", "generated", "examples"],
    ["reason", "a", "b"],
  ] as const) {
    const plain = ["--ensures", "x", "--check", "examples", "--reason", "r"];
    const kept = plain.flatMap((w, i) =>
      i % 2 || w === `--${term}` ? [] : [w, plain[i + 1] ?? ""],
    );
    const twice = [...kept, `--${term}`, a, `--${term}`, b];
    const refused = await p.run("criteria", p.id, "add", "another", ...twice);
    expect({ term, refused: refused.code !== 0 }).toEqual({ term, refused: true });
    expect(refused.err).toContain(`--${term} is given`);
  }
  expect(p.work().criteria.length).toBe(before);
  const twice = ["--reason", "a", "--reason", "b"];
  const explained = await p.run("contract", p.id, "explain", "AC-2", "M-1", ...twice);
  expect(explained.err).toContain("--reason is given");
}, 60_000);

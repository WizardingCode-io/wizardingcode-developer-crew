// The deal reads the library's sectors (item 2026-11-29-003).
import { expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import {
  type DealRecord,
  dealDirections,
  designDir,
  type LibraryRow,
  loadLibrary,
  redrawSlot,
  SECTORS,
  saveDeal,
} from "../src/design.ts";
import { makeRepo, repoPaths, testEnv } from "./helpers.ts";

const SOURCE_SECTORS = [
  "saas",
  "dev-tool",
  "ai-product",
  "consumer-app",
  "finance",
  "agency",
  "studio-portfolio",
  "personal-portfolio",
  "ecommerce",
  "physical-product",
  "fashion",
  "hospitality",
  "restaurant",
  "real-estate",
  "architecture",
  "event",
  "health",
  "education",
  "nonprofit",
  "culture",
  "music",
  "other",
];
const LIST_MESSAGE = `--sector takes one of: ${SOURCE_SECTORS.join(", ")}`;
const UNKNOWN_RECORDED = "design/deal.json holds a sector the engine does not know";
const SLOTS = ["direction", "hero", "type", "palette", "macrostructure", "grammar"];

const library = loadLibrary();
const directions = (library.directions ?? []) as LibraryRow[];
const sectorsOf = (id: string) =>
  (directions.find((d) => d.id === id)?.sectors as string[] | undefined) ?? [];
const poolOf = (sector: string) =>
  directions.filter((d) => (d.sectors as string[]).includes(sector)).map((d) => d.id);

async function item() {
  const root = makeRepo({ "README.md": "# t\n", "package.json": '{"name":"t"}\n' });
  const env = testEnv();
  const run = async (...args: string[]) => {
    const lines: string[] = [];
    const io: CliIo = {
      cwd: root,
      env,
      stdout: (t: string) => void lines.push(t),
      stderr: (t: string) => void lines.push(t),
      stdin: async () => "",
    };
    const code = await main(args, io);
    return { code, text: lines.join("\n") };
  };
  await run("detect");
  const answers = JSON.stringify({
    work_type: "feature",
    is_vague: 0,
    scope: 1,
    touches_auth: 0,
    touches_payments: 0,
    touches_personal_data: 0,
    touches_data_migration: 0,
    touches_infra: 0,
    touches_public_api: 0,
  });
  const started = await run("start", "a site", "--answers", answers, "--json");
  const id = /(\d{4}-\d{2}-\d{2}-\d{3}-[a-z0-9-]+)/.exec(started.text)?.[1] ?? "";
  await run("design", id, "surface", "persuade", "--invention", "world");
  const paths = repoPaths(root, env);
  const file = join(designDir(paths, id), "deal.json");
  const bytes = () => (existsSync(file) ? readFileSync(file, "utf8") : null);
  const deal = () => JSON.parse(readFileSync(file, "utf8")) as DealRecord;
  return { run, id, paths, file, bytes, deal };
}

test("AC-1: a sector's deal gives three different directions of that sector, the same for the same seed", () => {
  for (const sector of SOURCE_SECTORS) {
    const one = dealDirections(library, { seed: 11, recent: [], sector });
    const picked = one.options.map((o) => o.direction);
    expect(new Set(picked).size).toBe(3);
    for (const id of picked) expect(sectorsOf(id)).toContain(sector);
    expect(dealDirections(library, { seed: 11, recent: [], sector })).toEqual(one);
  }
});

test("AC-3: SECTORS is the source's 22, holds every sector a row carries, and each has three rows or more", () => {
  expect([...SECTORS]).toEqual(SOURCE_SECTORS);
  for (const row of directions)
    for (const sector of row.sectors as string[]) expect(SOURCE_SECTORS).toContain(sector);
  for (const sector of SOURCE_SECTORS) expect(poolOf(sector).length).toBeGreaterThanOrEqual(3);
});

test("AC-9: inside a sector's pool the deal avoids recent directions while three are free, deals the free first, and deals a whole recent pool of three", () => {
  const saas = poolOf("saas");
  expect(saas.length).toBeGreaterThan(3);
  const free = saas.slice(0, 3);
  const recent = saas.slice(3);
  const wide = dealDirections(library, { seed: 5, recent, sector: "saas" });
  expect(wide.options.map((o) => o.direction).sort()).toEqual([...free].sort());

  const studio = poolOf("studio-portfolio");
  expect(studio.length).toBe(4);
  const partial = dealDirections(library, {
    seed: 5,
    recent: studio.slice(0, 2),
    sector: "studio-portfolio",
  });
  const dealt = partial.options.map((o) => o.direction);
  expect(new Set(dealt).size).toBe(3);
  for (const id of studio.slice(2)) expect(dealt).toContain(id);
  for (const id of dealt) expect(studio).toContain(id);

  for (const sector of ["real-estate", "architecture"]) {
    const pool = poolOf(sector);
    expect(pool.length).toBe(3);
    const all = dealDirections(library, { seed: 5, recent: pool, sector });
    expect(all.options.map((o) => o.direction).sort()).toEqual([...pool].sort());
  }
});

test("AC-4: --sector is written in deal.json and named in the first line; with none, neither", async () => {
  const a = await item();
  const out = await a.run("design", a.id, "deal", "--seed", "7", "--sector", "restaurant");
  expect(out.code).toBe(0);
  expect(out.text.split("\n")[0]).toBe("deal 7 (sector restaurant):");
  expect(a.deal().sector).toBe("restaurant");
  for (const o of a.deal().options) expect(sectorsOf(o.direction)).toContain("restaurant");

  const b = await item();
  const plain = await b.run("design", b.id, "deal", "--seed", "7");
  expect(plain.code).toBe(0);
  expect(plain.text.split("\n")[0]).toBe("deal 7:");
  expect("sector" in b.deal()).toBe(false);
});

test("AC-10: an old deal with no sector redraws over all the rows; a sector's redraw stays in the sector past a whole pool of three", async () => {
  const a = await item();
  const base = dealDirections(library, { seed: 7, recent: [] });
  const current = base.options[0]?.direction ?? "";
  const ids = directions.map((d) => d.id);
  const remaining = ids.filter((id) => id !== current).at(-1) ?? "";
  const seenBefore = ids.filter((id) => id !== current && id !== remaining);
  const record: DealRecord = {
    ...base,
    redraws: seenBefore.map((was) => ({ slot: "direction", reason: "r", was, now: "x", at: "t" })),
    chosen: null,
  };
  saveDeal(a.paths, a.id, record);
  const expected = redrawSlot(library, record, "direction", "why", "t").options[0]?.direction;
  expect(expected).toBe(remaining);
  const out = await a.run("design", a.id, "deal", "--redraw", "direction", "--reason", "why");
  expect(out.code).toBe(0);
  expect(a.deal().options[0]?.direction).toBe(remaining);
  expect("sector" in a.deal()).toBe(false);

  const b = await item();
  await b.run("design", b.id, "deal", "--seed", "9", "--sector", "architecture");
  for (let i = 0; i < 5; i++) {
    const r = await b.run("design", b.id, "deal", "--redraw", "direction", "--reason", `try ${i}`);
    expect(r.code).toBe(0);
    expect(sectorsOf(b.deal().options[0]?.direction ?? "")).toContain("architecture");
  }
});

test("AC-11: each refusal exits 1 with its fixed message, never the value given, and writes nothing", async () => {
  const a = await item();
  const unknown = await a.run("design", a.id, "deal", "--sector", "bakery\nINJECTED");
  expect(unknown.code).toBe(1);
  expect(unknown.text.trimEnd()).toBe(LIST_MESSAGE);
  expect(unknown.text).not.toContain("bakery");
  expect(a.bytes()).toBeNull();
  const bare = await a.run("design", a.id, "deal", "--sector");
  expect(bare.code).toBe(1);
  expect(bare.text.trimEnd()).toBe(LIST_MESSAGE);
  expect(a.bytes()).toBeNull();

  await a.run("design", a.id, "deal", "--seed", "7", "--sector", "music");
  const before = a.bytes();
  const written = statSync(a.file).mtimeMs;
  const other = await a.run("design", a.id, "deal", "--sector", "fashion");
  expect(other.code).toBe(1);
  expect(other.text.trimEnd()).toBe(
    "the deal was dealt for sector music: give that sector or none",
  );
  expect(a.bytes()).toBe(before);
  const same = await a.run("design", a.id, "deal", "--sector", "music");
  expect(same.code).toBe(0);
  expect(a.bytes()).toBe(before);
  expect(statSync(a.file).mtimeMs).toBe(written);

  const b = await item();
  await b.run("design", b.id, "deal", "--seed", "7");
  const none = b.bytes();
  const late = await b.run("design", b.id, "deal", "--sector", "music");
  expect(late.code).toBe(1);
  expect(late.text.trimEnd()).toBe("the deal was dealt with no sector: give none");
  expect(b.bytes()).toBe(none);
});

test("AC-12: a recorded sector outside the list refuses the bare deal and every redraw, the file unchanged", async () => {
  for (const sector of [5, "bakery"]) {
    const a = await item();
    const base = dealDirections(library, { seed: 7, recent: [] });
    saveDeal(a.paths, a.id, {
      ...base,
      redraws: [],
      chosen: null,
      sector,
    } as unknown as DealRecord);
    const before = a.bytes();
    const bare = await a.run("design", a.id, "deal");
    expect(bare.code).toBe(1);
    expect(bare.text.trimEnd()).toBe(UNKNOWN_RECORDED);
    for (const slot of SLOTS) {
      const r = await a.run("design", a.id, "deal", "--redraw", slot, "--reason", "why");
      expect(r.code).toBe(1);
      expect(r.text.trimEnd()).toBe(UNKNOWN_RECORDED);
    }
    expect(a.bytes()).toBe(before);
  }
});

test("AC-7: the direction skill's deal step passes the closest sector, other only when none fits", () => {
  const skill = readFileSync(
    join(import.meta.dir, "../../../plugins/core/skills/wizardingcode-design-direction/SKILL.md"),
    "utf8",
  );
  const step = skill.split("\n").find((l) => l.startsWith("3. **Deal**")) ?? "";
  expect(step).toContain("`crew design <id> deal --sector <sector>`");
  expect(step).toContain("the closest sector of the list");
  expect(step).toContain("`other` only when none fits");
});

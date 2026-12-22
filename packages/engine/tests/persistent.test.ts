import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processStart } from "../src/open.ts";
import { pathsFor } from "../src/paths.ts";
import {
  type OnInput,
  onRefusal,
  ownerLive,
  parseUntil,
  readIndex,
  writeIndex,
} from "../src/persistent.ts";
import { updateSession } from "../src/state.ts";
import type { PersistentIndex, WorkItem } from "../src/types.ts";
import { fileHash } from "../src/validation.ts";
import { seeded } from "./helpers.ts";

const NOW = new Date("2026-12-20T12:00:00Z");

test("2026-12-18-001 AC-33: parseUntil reads an instant with a zone or a duration, and refuses anything else and a deadline within five minutes", () => {
  expect(parseUntil("48h", NOW)).toEqual({ until: "2026-12-22T12:00:00.000Z" });
  expect(parseUntil("2d", NOW)).toEqual({ until: "2026-12-22T12:00:00.000Z" });
  expect(parseUntil("2026-12-21T09:00:00Z", NOW)).toEqual({ until: "2026-12-21T09:00:00.000Z" });
  expect(parseUntil("2026-12-21T09:00:00+01:00", NOW)).toEqual({
    until: "2026-12-21T08:00:00.000Z",
  });
  for (const bad of ["2026-12-21", "0h", "-1h", "soon", "", "1.5h"])
    expect(parseUntil(bad, NOW)).toHaveProperty("refused");
  expect(parseUntil("2026-12-19T09:00:00Z", NOW)).toHaveProperty("refused");
  expect(parseUntil("2026-12-20T12:03:00Z", NOW)).toHaveProperty("refused");
  expect(parseUntil("2026-12-20T12:06:00Z", NOW)).toEqual({ until: "2026-12-20T12:06:00.000Z" });
});

const PLAN = "# Plan\n";
function ready(): OnInput {
  const work = {
    id: "2026-12-20-001-x",
    route: "full",
    approvals: [
      { what: "spec", at: "2026-12-20T10:00:00Z", by: "user" },
      { what: "plan", hash: fileHash(PLAN), at: "2026-12-20T10:01:00Z", by: "user" },
    ],
    specReview: { rounds: [], done: "clean" },
  } as unknown as WorkItem;
  return {
    work,
    until: "2h",
    now: NOW,
    planText: PLAN,
    reviewDone: true,
    dirty: [],
    tampered: false,
    index: null,
    ownerLive: false,
    journey: false,
    openedBy: null,
    adapterStale: null,
  };
}

test("2026-12-18-001 AC-33: onRefusal runs checks 2 to 10 in order, each with its reason and next command", () => {
  expect(onRefusal(ready())).toBeNull();
  const cases: [Partial<OnInput>, string, string | null][] = [
    [{ until: "soon" }, "--until", null],
    [{ maxTokens: "0" }, "--max-tokens", null],
    [{ maxTokens: "-5" }, "--max-tokens", null],
    [{ work: { ...ready().work, route: "standard" } as WorkItem }, "full route", null],
    [
      { work: { ...ready().work, approvals: [] } as WorkItem },
      "spec is not approved",
      "crew approve 2026-12-20-001-x spec",
    ],
    [{ reviewDone: false }, "document review", "crew spec-review 2026-12-20-001-x status"],
    [{ planText: "# Plan, changed\n" }, "plan's approval", "crew approve 2026-12-20-001-x plan"],
    [{ dirty: ["notes.txt"] }, "notes.txt", "commit or stash it"],
    [{ tampered: true }, "hand-edited", null],
    [
      {
        index: {
          item: "2026-12-19-002-y",
          owner: "s9",
          until: "2026-12-21T00:00:00Z",
          on: true,
          exits: [],
        },
      },
      "2026-12-19-002-y",
      "crew persistent 2026-12-19-002-y off",
    ],
    [
      {
        index: {
          item: "2026-12-20-001-x",
          owner: "s9",
          until: "2026-12-21T00:00:00Z",
          on: true,
          exits: [],
        },
        ownerLive: true,
      },
      "s9",
      "crew persistent 2026-12-20-001-x off",
    ],
    [{ journey: true }, "journey", null],
    [{ openedBy: "m-1" }, "opened by mail", null],
    [
      {
        adapterStale: {
          what: "the OpenCode plugin is 1.0.4",
          next: "crew runtime install opencode",
        },
      },
      "1.0.4",
      "crew runtime install opencode",
    ],
  ];
  for (const [change, reason, next] of cases) {
    const refusal = onRefusal({ ...ready(), ...change });
    expect(refusal?.reason).toContain(reason);
    if (next) expect(refusal?.next).toContain(next);
  }
  // Two failing checks: the earlier one is named.
  expect(onRefusal({ ...ready(), dirty: ["zz-file"], tampered: true })?.reason).toContain(
    "zz-file",
  );
  // This item's mode with an owner that is not live is taken over, not refused.
  expect(
    onRefusal({
      ...ready(),
      index: {
        item: "2026-12-20-001-x",
        owner: "s9",
        until: "2026-12-21T00:00:00Z",
        on: true,
        exits: [],
      },
    }),
  ).toBeNull();
});

function repo() {
  const root = mkdtempSync(join(tmpdir(), "crew-persistent-"));
  mkdirSync(join(root, ".crew", "work", "2026-12-20-001-x", "running"), { recursive: true });
  return { root, paths: pathsFor(root, mkdtempSync(join(tmpdir(), "crew-user-"))) };
}

test("2026-12-18-001 AC-33: ownerLive is seen within SESSION_LIVE_MS, or a live run marker of the session", () => {
  const { paths } = repo();
  // Times from the clock the test runs on: the state drops a session not seen for a day of the
  // real clock when it is written, so a fixed date would age out of the record.
  const now = Date.now();
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  updateSession(paths, "near", (s) => {
    s.seenAt = ago(5);
  });
  updateSession(paths, "far", (s) => {
    s.seenAt = ago(20);
  });
  updateSession(paths, "running", (s) => {
    s.seenAt = ago(20);
  });
  writeFileSync(
    join(paths.root, ".crew", "work", "2026-12-20-001-x", "running", `${process.pid}.json`),
    JSON.stringify({
      command: "gate run",
      pid: process.pid,
      processStart: processStart(process.pid),
      session: "running",
      startedAt: ago(19),
    }),
  );
  expect(ownerLive(paths, "2026-12-20-001-x", "near", now)).toBe(true);
  expect(ownerLive(paths, "2026-12-20-001-x", "far", now)).toBe(false);
  expect(ownerLive(paths, "2026-12-20-001-x", "running", now)).toBe(true);
  expect(ownerLive(paths, "2026-12-20-001-x", null, now)).toBe(false);
});

test("2026-12-18-001 AC-33: the index is written under its own lock and answers false while that lock is held", () => {
  const { paths } = repo();
  const index: PersistentIndex = {
    item: "2026-12-20-001-x",
    owner: null,
    until: "2026-12-21T00:00:00Z",
    on: true,
    exits: [],
  };
  expect(writeIndex(paths, () => index)).toBe(true);
  expect(readIndex(paths)).toEqual(index);
  mkdirSync(join(paths.localDir, "persistent.lock", ".lock"), { recursive: true });
  expect(writeIndex(paths, (i) => (i ? { ...i, on: false } : null), { waitMs: 50 })).toBe(false);
  expect(readIndex(paths)?.on).toBe(true);
});

test("2026-12-18-001 AC-34: progress, free holds and ticks as the Stop rule's step 8 says", async () => {
  const { progress } = await import("../src/persistent.ts");
  const { UNAVAILABLE } = await import("../src/fingerprint.ts");
  const fresh = { ticks: 0, free: 0, minMissing: Number.MAX_SAFE_INTEGER, seen: [] as string[] };
  // The first hold is progress; a shorter list later is progress again and resets the counts.
  let step = progress(fresh, ["a", "b"], "f0", false);
  expect(step).toEqual({
    idle: { ticks: 0, free: 0, minMissing: 2, seen: ["f0"] },
    kind: "progress",
  });
  step = progress({ ticks: 2, free: 5, minMissing: 2, seen: ["x"] }, ["a"], "f1", false);
  expect(step).toEqual({
    idle: { ticks: 0, free: 0, minMissing: 1, seen: ["f1"] },
    kind: "progress",
  });
  // Six new fingerprints with the same list are free holds, the next three are ticks.
  let idle = progress(fresh, ["a"], "f0", false).idle;
  const kinds: string[] = [];
  for (let i = 1; i <= 9; i++) {
    const next = progress(idle, ["a"], `g${i}`, false);
    kinds.push(next.kind);
    idle = next.idle;
  }
  expect(kinds).toEqual(["free", "free", "free", "free", "free", "free", "tick", "tick", "tick"]);
  expect(idle.ticks).toBe(3);
  // The same list and the same fingerprint three times are three ticks.
  idle = progress(fresh, ["a"], "f0", false).idle;
  for (let i = 0; i < 3; i++) idle = progress(idle, ["a"], "f0", false).idle;
  expect(idle).toMatchObject({ ticks: 3, free: 0 });
  // A, B, A ticks at the second A.
  idle = progress(fresh, ["a"], "A", false).idle;
  expect(progress(idle, ["a"], "B", false).kind).toBe("free");
  idle = progress(idle, ["a"], "B", false).idle;
  expect(progress(idle, ["a"], "A", false).kind).toBe("tick");
  // An unavailable fingerprint counts as seen.
  idle = progress(fresh, ["a"], "A", false).idle;
  expect(progress(idle, ["a"], UNAVAILABLE, false).kind).toBe("tick");
  // An open round makes a free hold that does not count against free.
  idle = { ticks: 2, free: 6, minMissing: 1, seen: ["A"] };
  const open = progress(idle, ["a"], "A", true);
  expect(open.kind).toBe("free");
  expect(open.idle).toMatchObject({ ticks: 2, free: 6 });
  // seen keeps the newest 50.
  idle = { ticks: 0, free: 0, minMissing: 1, seen: Array.from({ length: 50 }, (_, i) => `s${i}`) };
  const kept = progress(idle, ["a"], "new", false).idle.seen;
  expect(kept.length).toBe(50);
  expect(kept.at(-1)).toBe("new");
  expect(kept[0]).toBe("s1");
});

test("2026-12-18-001 AC-27: transcriptTokens sums input, output and cache written once per request from the start on, leaves cache reads out, counts a request across a chunk edge once, and gives null over 400 MB", async () => {
  const { transcriptTokens } = await import("../src/persistent.ts");
  const { truncateSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "crew-transcript-"));
  const line = (requestId: string, timestamp: string, n: number) =>
    JSON.stringify({
      type: "assistant",
      requestId,
      timestamp,
      message: {
        usage: {
          input_tokens: n,
          output_tokens: n,
          cache_creation_input_tokens: n,
          cache_read_input_tokens: 1000,
        },
      },
    });
  const file = join(dir, "t.jsonl");
  writeFileSync(
    file,
    [
      line("r0", "2026-12-20T09:00:00.000Z", 50),
      JSON.stringify({ type: "user", timestamp: "2026-12-20T10:00:01.000Z" }),
      line("r1", "2026-12-20T10:00:02.000Z", 1),
      line("r1", "2026-12-20T10:00:02.500Z", 1),
      line("r2", "2026-12-20T10:00:03.000Z", 10),
      line("r3", "2026-12-20T10:00:04.000Z", 100),
    ].join("\n"),
  );
  expect(transcriptTokens(file, "2026-12-20T10:00:00.000Z")).toBe(3 + 30 + 300);
  // Small chunks put a request's two lines on both sides of an edge.
  expect(transcriptTokens(file, "2026-12-20T10:00:00.000Z", { chunkBytes: 97 })).toBe(333);
  expect(transcriptTokens(join(dir, "none.jsonl"), "2026-12-20T10:00:00.000Z")).toBeNull();
  const big = join(dir, "big.jsonl");
  writeFileSync(big, "");
  truncateSync(big, 401 * 1024 * 1024);
  expect(transcriptTokens(big, "2026-12-20T10:00:00.000Z")).toBeNull();
});

test("2026-12-18-001 AC-44: over 500 generated runs of holds, edits and rulings, no two rounds that ruled a solution open on one missing list and one fingerprint, and an unchanged block ends the mode", async () => {
  const { asksForRound, progress, roundOpen, stalledRound } = await import("../src/persistent.ts");
  type Mode = Parameters<typeof asksForRound>[0];
  const GATES = ["gate test failing", "gate lint failing", "judgement gate risk not run"];
  let rounds = 0;
  let ends = 0;
  for (let seed = 1; seed <= 500; seed++) {
    const next = seeded(seed);
    const pick = (n: number) => Math.floor(next() * n);
    const fresh = () => ({
      ticks: 0,
      free: 0,
      minMissing: Number.MAX_SAFE_INTEGER,
      seen: [] as string[],
    });
    const mode: Mode = { idle: fresh(), rounds: [] };
    const opened: { key: string; solved: boolean }[] = [];
    let tree = "t0";
    let missing = [...GATES];
    for (let step = 0; step < 80; step++) {
      // An edit, a gate that changes its answer, the list in another order, or nothing at all.
      const event = pick(10);
      if (event === 0) tree = `t${pick(4)}`;
      if (event === 1) missing = GATES.filter((_, i) => i === 0 || next() < 0.5);
      if (event === 2) missing = [...missing].reverse();
      mode.idle = progress(mode.idle, missing, tree, roundOpen(mode)).idle;
      if (!asksForRound(mode)) continue;
      const key = `${tree}|${[...missing].sort().join(";")}`;
      const known = opened.some((o) => o.solved && o.key === key);
      const stalled = stalledRound(mode, missing, tree);
      const where = `seed ${seed}, step ${step}, ${key}`;
      expect([where, stalled !== null]).toEqual([where, known]);
      if (stalled) {
        ends++;
        break;
      }
      const solved = next() < 0.8;
      rounds++;
      opened.push({ key, solved });
      mode.rounds.push({
        n: mode.rounds.length + 1,
        openedAt: "t",
        missing: [...missing],
        fingerprint: tree,
        personalities: [],
        ruling: solved
          ? { at: "t", rootCause: "a:1", solution: "s" }
          : { at: "t", noSolution: "none held" },
      });
      if (solved) mode.idle = fresh();
    }
  }
  // The generator reaches both outcomes, so the property is not held by runs that never ask.
  expect(rounds).toBeGreaterThan(500);
  expect(ends).toBeGreaterThan(100);
});

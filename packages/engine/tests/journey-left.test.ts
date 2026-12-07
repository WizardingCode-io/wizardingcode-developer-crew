// Item 2026-12-07-003 (finding 215): a journey's sessions carry a marker of the journey, and when
// the journey ends every process still carrying it is ended, recorded and named.

import { expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  addPart,
  type JourneyDeps,
  type JourneyRecord,
  readJourney,
  renderJourneyReport,
  saveJourney,
  startJourney,
  stopJourney,
  tickJourneys,
  waitPart,
} from "../src/journey.ts";
import { realJourneyDeps } from "../src/journey-real.ts";
import { childEnv, makeRepo, repoPaths, testEnv } from "./helpers.ts";

const ITEM = "2026-12-07-003";
const T0 = new Date("2026-12-07T10:00:00.000Z");

type Left = { pid: number; uid: number; start: string; command: string };

function journey(listed: Left[] = [], outcome: "ended" | "gone" | "survived" = "ended") {
  const root = makeRepo({ "README.md": "# t\n" });
  const env = testEnv();
  const paths = repoPaths(root, env);
  const state = {
    now: T0,
    alive: new Set<number>(),
    envs: [] as NodeJS.ProcessEnv[],
    asked: [] as string[],
    ended: [] as number[],
    killed: [] as number[],
  };
  const d: JourneyDeps = {
    now: () => state.now,
    platform: "darwin",
    home: join(root, "fake-home"),
    uid: 501,
    node: "/usr/bin/node",
    bundle: "/plugin/dist/crew.mjs",
    pathEntries: ["/usr/bin"],
    baseEnv: { HOME: "/h" },
    spawn: (_args, opts) => {
      const pid = 100 + state.envs.length;
      state.alive.add(pid);
      state.envs.push(opts.env);
      return { pid, processStart: `start-${pid}` };
    },
    isSession: (pid) => state.alive.has(pid),
    kill: (pid) => {
      state.killed.push(pid);
      state.alive.delete(pid);
    },
    leftBehind: (marker) => {
      state.asked.push(marker);
      return listed;
    },
    end: (left) => {
      state.ended.push(left.pid);
      return outcome;
    },
    launchctl: () => {},
    writePlist: () => {},
    removePlist: () => {},
    lsRemote: () => "abc\trefs/heads/main\n",
    notify: () => {},
  };
  const started = startJourney(paths.userDir, root, { mission: "m", allow: [] }, d);
  if ("refused" in started) throw new Error(started.refused);
  const read = () => readJourney(paths.userDir, started.id) as JourneyRecord;
  const endSession = (cost = 1) => {
    const last = read().sessions.at(-1);
    if (!last) throw new Error("no session");
    state.alive.delete(last.pid);
    mkdirSync(join(paths.userDir, "journeys", started.id), { recursive: true });
    writeFileSync(last.log, `${JSON.stringify({ result: "ok", total_cost_usd: cost })}\n`);
  };
  return { paths, d, state, id: started.id, read, endSession };
}

const LEFT: Left = {
  pid: 4242,
  uid: 501,
  start: "Mon Dec  7 10:00:00 2026",
  command: "wizardingcode-mem ui --auto",
};

test(`${ITEM} AC-8: every ending ends what the sessions left, records it and names it; a record with no marker skips the listing`, () => {
  // The marker: the id and a nonce of 16 hex characters, kept on the record and in the session's environment.
  const t = journey([LEFT]);
  const marker = (t.read() as JourneyRecord & { marker?: string }).marker ?? "";
  expect(marker).toMatch(new RegExp(`^${t.id}\\.[0-9a-f]{16}$`));
  expect(t.state.envs[0]?.WIZARDINGCODE_JOURNEY_ID).toBe(marker);
  // A stop.
  stopJourney(t.paths.userDir, t.id, t.d);
  expect(t.state.asked).toEqual([marker]);
  expect(t.state.ended).toEqual([4242]);
  const stopped = t.read() as JourneyRecord & { leftProcesses?: unknown };
  expect(stopped.leftProcesses).toEqual([
    { pid: 4242, command: "wizardingcode-mem ui --auto", outcome: "ended" },
  ]);
  expect(stopped.endedBecause).toContain("1 process its sessions left was ended");
  expect(renderJourneyReport(t.paths.userDir, t.id, t.d, [])).toContain(
    '4242 "wizardingcode-mem ui --auto": ended',
  );
  // The tick past the journey's time.
  const late = journey([LEFT]);
  late.state.now = new Date(late.read().until);
  tickJourneys(late.paths.userDir, late.d);
  expect(late.read().status).toBe("ended");
  expect(late.state.ended).toEqual([4242]);
  // Done, with the last session already gone: the group is not killed, the left process is.
  const done = journey([LEFT]);
  const part = addPart(done.paths.userDir, done.id, "one");
  if ("refused" in part) throw new Error(part.refused);
  waitPart(done.paths.userDir, done.id, part.id, "a person");
  done.endSession();
  tickJourneys(done.paths.userDir, done.d);
  expect(done.read().status).toBe("done");
  expect(done.state.killed).toEqual([]);
  expect(done.state.ended).toEqual([4242]);
  // The cost cap.
  const cap = journey([LEFT]);
  cap.endSession(1000);
  tickJourneys(cap.paths.userDir, cap.d);
  expect(cap.read().endedBecause).toContain("USD was reached");
  expect(cap.state.ended).toEqual([4242]);
  // A survivor is named as one.
  const hard = journey([LEFT], "survived");
  stopJourney(hard.paths.userDir, hard.id, hard.d);
  expect(hard.read().endedBecause).toContain("1 survived");
  // Nothing listed: nothing added.
  const none = journey([]);
  stopJourney(none.paths.userDir, none.id, none.d);
  expect((none.read() as JourneyRecord & { leftProcesses?: unknown }).leftProcesses).toBe(
    undefined,
  );
  expect(none.read().endedBecause).not.toContain("process");
  // A record from before this release, with no marker: the listing is skipped.
  const old = journey([LEFT]);
  const record = old.read() as JourneyRecord & { marker?: string };
  delete record.marker;
  saveJourney(old.paths.userDir, record);
  stopJourney(old.paths.userDir, old.id, old.d);
  expect(old.state.asked).toEqual([]);
  expect(old.state.ended).toEqual([]);
});

test(`${ITEM} AC-8: the listed command is recorded on one line without control characters, cut to 200 characters`, () => {
  const t = journey([{ ...LEFT, command: `a\nb\u001b[31mc${"x".repeat(300)}` }]);
  stopJourney(t.paths.userDir, t.id, t.d);
  const [kept] = (t.read() as JourneyRecord & { leftProcesses: { command: string }[] })
    .leftProcesses;
  expect(kept?.command).not.toContain("\n");
  expect(kept?.command).not.toContain("\u001b");
  expect(kept?.command.length).toBeLessThanOrEqual(200);
  expect(kept?.command.startsWith("a b[31mc")).toBe(true);
});

/**
 * A detached process of this user that waits, with the given environment and arguments. It runs this
 * runtime's own binary: macOS shows no environment for its protected system binaries (`/bin/sh`,
 * `/bin/sleep`), so one of those would never be listed.
 */
function detached(env: NodeJS.ProcessEnv, args: string[] = [], trap = false): number {
  const script = trap
    ? "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"
    : "setTimeout(() => {}, 30000);";
  const child = spawn(process.execPath, ["-e", script, ...args], {
    env: { PATH: "/bin:/usr/bin", ...env },
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  return child.pid as number;
}

/** Still running: a child this test has not reaped yet is a zombie, which `kill -0` still answers for. */
const alive = (pid: number) => {
  const stat = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], {
    encoding: "utf8",
  }).stdout.trim();
  return stat !== "" && !stat.startsWith("Z");
};

test(`${ITEM} AC-9: the real listing finds a process carrying the marker in its environment and no other; the command holds no environment value; a process that traps SIGTERM is gone after the end`, async () => {
  const real = realJourneyDeps(childEnv());
  const marker = `2026-12-07-099-j-x.${"ab12".repeat(4)}`;
  const own = detached({ WIZARDINGCODE_JOURNEY_ID: marker, SOME_TOKEN: "secret" }, [
    "y".repeat(250),
  ]);
  const none = detached({});
  const prefix = detached({ WIZARDINGCODE_JOURNEY_ID: `${marker}0` });
  const arg = detached({}, [`WIZARDINGCODE_JOURNEY_ID=${marker}`]);
  const longArg = detached({}, ["z".repeat(320), `WIZARDINGCODE_JOURNEY_ID=${marker}`]);
  const value = detached({ OTHER: "a WIZARDINGCODE_JOURNEY_ID=2026-12-07-099-j-x" });
  const trapped = detached({ WIZARDINGCODE_JOURNEY_ID: marker }, [], true);
  await new Promise((r) => setTimeout(r, 300));
  try {
    const listed = real.leftBehind?.(marker) ?? [];
    const pids = listed.map((l) => l.pid);
    expect(pids).toContain(own);
    expect(pids).toContain(trapped);
    for (const other of [none, prefix, arg, longArg, value])
      expect({ other, listed: pids.includes(other) }).toEqual({ other, listed: false });
    const mine = listed.find((l) => l.pid === own);
    expect(mine?.command).not.toContain("secret");
    expect(mine?.command).not.toContain("SOME_TOKEN");
    expect((mine?.command.length ?? 0) <= 200).toBe(true);
    const hard = listed.find((l) => l.pid === trapped);
    if (!hard) throw new Error("the trapping process was not listed");
    expect(real.end?.(hard)).toBe("ended");
    expect(alive(trapped)).toBe(false);
  } finally {
    for (const pid of [own, none, prefix, arg, longArg, value, trapped])
      spawnSync("kill", ["-9", String(pid)]);
  }
});

test(`${ITEM} AC-8: the real end signals no listed process whose start time or owner is no longer the one listed`, async () => {
  const real = realJourneyDeps(childEnv());
  const marker = `2026-12-07-098-j-y.${"cd34".repeat(4)}`;
  const pid = detached({ WIZARDINGCODE_JOURNEY_ID: marker });
  await new Promise((r) => setTimeout(r, 300));
  try {
    const listed = (real.leftBehind?.(marker) ?? []).find((l) => l.pid === pid);
    if (!listed) throw new Error("the process was not listed");
    expect(real.end?.({ ...listed, start: "Mon Jan  1 00:00:00 2001" })).toBe("gone");
    expect(alive(pid)).toBe(true);
    expect(real.end?.({ ...listed, uid: listed.uid + 1 })).toBe("gone");
    expect(alive(pid)).toBe(true);
  } finally {
    spawnSync("kill", ["-9", String(pid)]);
  }
});

test(`${ITEM} AC-10: finding 215 reads closed by this item, naming both limits`, () => {
  const text = readFileSync(
    join(import.meta.dir, "..", "..", "..", "docs", "real-use", "findings.md"),
    "utf8",
  );
  const start = text.indexOf("### 215.");
  const finding = text.slice(start, text.indexOf("\n### ", start + 1));
  expect(finding).toContain("- Outcome: closed by item `2026-12-07-003`");
  expect(finding).toContain("clears its environment");
  expect(finding).toContain("protected system binary of macOS");
});

import { expect, test } from "bun:test";
import { join } from "node:path";
import { main } from "../src/cli.ts";
import {
  type JourneyDeps,
  type JourneyRecord,
  journeyPrompt,
  readJourney,
  sessionEnv,
  startJourney,
} from "../src/journey.ts";
import { BRANCH_FLAGS } from "../src/open.ts";
import { makeRepo, repoPaths, testEnv } from "./helpers.ts";

const ITEM = "2026-12-08-002";

/** A journey started with stand-in deps that record what the session was spawned with. */
async function started(allow: string[]) {
  const root = makeRepo({ "README.md": "# t\n", "tests/t.test.sh": "exit 0\n" });
  const env = testEnv();
  // A profile with a gate command, so the session's arguments end with that command's grant.
  const io = { stdout: () => {}, stderr: () => {}, stdin: async () => "", env, cwd: root };
  await main(["detect"], io);
  await main(["profile", "set", "test", "sh tests/t.test.sh"], io);
  const paths = repoPaths(root, env);
  const spawned: { args: string[]; cwd: string; env: NodeJS.ProcessEnv }[] = [];
  const baseEnv = { HOME: "/h", WIZARDINGCODE_CREW_MAIL_ID: "x", CLAUDE_CODE_SESSION_ID: "s" };
  const d: JourneyDeps = {
    now: () => new Date("2026-12-08T10:00:00.000Z"),
    platform: "darwin",
    home: join(root, "fake-home"),
    uid: 501,
    node: "/usr/bin/node",
    bundle: "/plugin/dist/crew.mjs",
    pathEntries: ["/usr/bin"],
    pluginDir: "/plugin",
    baseEnv,
    spawn: (args, opts) => {
      spawned.push({ args, cwd: opts.cwd, env: opts.env });
      return { pid: 100, processStart: "start-100" };
    },
    isSession: () => true,
    kill: () => {},
    launchctl: () => {},
    writePlist: () => {},
    removePlist: () => {},
    lsRemote: () => "abc\trefs/heads/main\n",
    notify: () => {},
  };
  const journey = startJourney(paths.userDir, root, { mission: "Do two things", allow }, d);
  if ("refused" in journey) throw new Error(journey.refused);
  const record = readJourney(paths.userDir, journey.id) as JourneyRecord;
  const session = spawned[0];
  if (!session) throw new Error("no session was spawned");
  return { record, session, baseEnv };
}

/** The arguments with the `--settings` pair taken out, wherever it stands. */
function withoutSettings(args: string[]): string[] {
  const at = args.indexOf("--settings");
  return at === -1 ? args : [...args.slice(0, at), ...args.slice(at + 2)];
}

for (const allow of [[], ["push"]])
  test(`${ITEM} AC-2: but for the settings pair, a journey's session (allow ${JSON.stringify(allow)}) is spawned with the arguments, the folder and the environment it had before the sandbox`, async () => {
    const { record, session, baseEnv } = await started(allow);
    // The prompt is read from the record as it was when the session started: no session, no part.
    const prompt = journeyPrompt({ ...record, sessions: [] });
    expect(withoutSettings(session.args)).toEqual([
      "--name",
      `crew-${record.id}-1`,
      "-p",
      prompt,
      "--permission-mode",
      "dontAsk",
      "--max-turns",
      "200",
      "--output-format",
      "json",
      "--plugin-dir",
      "/plugin",
      ...BRANCH_FLAGS,
      "Bash(sh *)",
    ]);
    expect(session.cwd).toBe(record.worktree);
    expect(session.env).toEqual(sessionEnv(baseEnv, allow.includes("push"), record.marker));
    expect(session.env.CLAUDE_CODE_SESSION_ID).toBeUndefined();
    expect(session.env.GIT_CONFIG_COUNT).toBe(allow.includes("push") ? undefined : "3");
  });

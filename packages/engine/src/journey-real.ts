import { spawn, spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { type JourneyDeps, type LeftListed, leftCommand } from "./journey.ts";
import type { LeftProcess } from "./journey-record.ts";
import { claudeBinary, killGroup, pluginDirOf, processGone, processStart } from "./open.ts";

/** What a journey does on this machine: the real calls behind `JourneyDeps`. */
export function realJourneyDeps(processEnv: NodeJS.ProcessEnv): JourneyDeps {
  const home = processEnv.HOME ?? "";
  const run = (cmd: string, args: string[], cwd?: string) =>
    spawnSync(cmd, args, { encoding: "utf8", ...(cwd ? { cwd } : {}), env: processEnv });
  return {
    now: () => new Date(),
    platform: process.platform,
    home,
    uid: process.getuid?.() ?? 0,
    node: process.execPath,
    bundle: process.argv[1] ?? "",
    pathEntries: (processEnv.PATH ?? "").split(":").filter(Boolean),
    pluginDir: pluginDirOf(processEnv),
    baseEnv: processEnv,
    spawn: (args, options) => {
      mkdirSync(dirname(options.log), { recursive: true });
      const fd = openSync(options.log, "a");
      try {
        const child = spawn(claudeBinary(processEnv), args, {
          cwd: options.cwd,
          env: options.env,
          detached: true,
          stdio: ["ignore", fd, fd],
        });
        child.on("error", () => {});
        child.unref();
        if (child.pid === undefined) return { failed: "the session did not start (no pid)" };
        return { pid: child.pid, processStart: processStart(child.pid) };
      } finally {
        closeSync(fd);
      }
    },
    isSession: (pid, start) => !processGone(pid) && (!start || processStart(pid) === start),
    kill: (pid) => killGroup(pid),
    leftBehind: (marker) => leftBehind(marker, processEnv),
    end: (left) => endLeft(left, processEnv),
    launchctl: (args) => {
      run("launchctl", args);
    },
    writePlist: (path, text) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    },
    removePlist: (path) => rmSync(path, { force: true }),
    lsRemote: (root) => {
      const listed = run("git", ["ls-remote", "origin"], root);
      return listed.status === 0 ? listed.stdout : null;
    },
    notify: (text) => {
      run("osascript", ["-e", `display notification ${JSON.stringify(text)} with title "Crew"`]);
    },
  };
}

/** One answer of `ps`, as text; empty when it cannot run. */
function ps(args: string[], processEnv: NodeJS.ProcessEnv): string {
  const run = spawnSync("ps", args, {
    encoding: "utf8",
    env: processEnv,
    maxBuffer: 64 * 1024 * 1024,
  });
  return run.status === 0 ? run.stdout : "";
}

/** `<pid> <rest>` lines of a `ps` answer, by pid. */
function byPid(text: string): Map<number, string> {
  const lines = new Map<number, string>();
  for (const line of text.split("\n")) {
    const match = /^\s*(\d+) (.*)$/.exec(line);
    if (match) lines.set(Number(match[1]), match[2] ?? "");
  }
  return lines;
}

/** A process's owner and start time, or null when it is gone. */
function owner(rest: string): { uid: number; start: string } | null {
  const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(rest);
  return match ? { uid: Number(match[1]), start: match[2] ?? "" } : null;
}

/**
 * This user's processes, the caller aside, whose environment carries `WIZARDINGCODE_JOURNEY_ID=<marker>`
 * as a whole word (finding 215). macOS prints a process's arguments and then its environment in one
 * `-Eww` line (`-e` there is `-A`), so the environment is what follows the arguments line, read as wide; an argument that
 * is the marker never matches. The command kept is the arguments line, cut as the record keeps it.
 * macOS shows no environment for its protected system binaries (`/bin/sh`, `/bin/sleep`): a process
 * running one is not found.
 */
function leftBehind(marker: string, processEnv: NodeJS.ProcessEnv): LeftListed[] {
  const uid = process.getuid?.() ?? -1;
  const owners = byPid(ps(["-A", "-o", "pid=,uid=,lstart="], processEnv));
  const args = byPid(ps(["-Aww", "-o", "pid=,command="], processEnv));
  const full = byPid(ps(["-AEww", "-o", "pid=,command="], processEnv));
  const word = `WIZARDINGCODE_JOURNEY_ID=${marker}`;
  const listed: LeftListed[] = [];
  for (const [pid, line] of full) {
    if (pid === process.pid) continue;
    const who = owner(owners.get(pid) ?? "");
    const command = args.get(pid);
    if (!who || who.uid !== uid || command === undefined || !line.startsWith(command)) continue;
    if (!line.slice(command.length).split(/\s+/).includes(word)) continue;
    listed.push({ pid, uid: who.uid, start: who.start, command: leftCommand(command) });
  }
  return listed;
}

/** The process is still the one listed: same owner and start time, not a zombie. */
function stillListed(left: LeftListed, processEnv: NodeJS.ProcessEnv): boolean {
  const rest = ps(["-o", "uid=,lstart=", "-p", String(left.pid)], processEnv).trim();
  const who = owner(rest);
  return !!who && who.uid === left.uid && who.start === left.start;
}

function running(pid: number, processEnv: NodeJS.ProcessEnv): boolean {
  const state = ps(["-o", "stat=", "-p", String(pid)], processEnv).trim();
  return state !== "" && !state.startsWith("Z");
}

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * A listed process ended (finding 215): signalled only while it is still the one listed, SIGTERM,
 * up to 2 s for it to go, then SIGKILL and a last check.
 */
function endLeft(left: LeftListed, processEnv: NodeJS.ProcessEnv): LeftProcess["outcome"] {
  if (!stillListed(left, processEnv)) return "gone";
  try {
    process.kill(left.pid, "SIGTERM");
  } catch {
    return "gone";
  }
  for (let waited = 0; waited < 2000; waited += 100) {
    if (!running(left.pid, processEnv)) return "ended";
    pause(100);
  }
  if (!stillListed(left, processEnv)) return "ended";
  try {
    process.kill(left.pid, "SIGKILL");
  } catch {
    return "ended";
  }
  for (let waited = 0; waited < 1000; waited += 100) {
    if (!running(left.pid, processEnv)) return "ended";
    pause(100);
  }
  return "survived";
}

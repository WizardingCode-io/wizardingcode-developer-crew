// axe-core for the engine's own capture (item 2026-12-08-001, the user's decision D-1 of
// 2026-12-08): the engine holds no copy of it (MPL-2.0). It loads one pinned version at run time
// from the person's npm cache, the registry only when the cache has none, and gives a page only the
// bytes whose SHA-256 is the pinned one.

import { createHash } from "node:crypto";
import { lstatSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { seconds } from "./cdp.ts";
import { DETECTOR_REGISTRY, namedEnv, runFolder } from "./design-detect.ts";
import { onPath } from "./pdf.ts";
import { runCommand, shellWord } from "./run.ts";

/** The version the capture runs: a new one enters with a release of the crew, never by itself. */
export const AXE_VERSION = "4.14.1";
/** The SHA-256 of that version's `axe.min.js`. */
export const AXE_SHA256 = "29348999450cdf2849a8e70b7912fc2da85a849da39c0d0d5394f51d4a9ed95c";
/** The load's own bound: the first run on a machine downloads the package. */
export const AXE_LOAD_TIMEOUT_MS = 180_000;
/** The file past this size is not read. */
const AXE_FILE_MAX = 4 * 1024 * 1024;

export interface AxePin {
  version: string;
  sha256: string;
}

/** The command line: every word the engine's. */
export function axeInstallCommand(folder: string, version: string): string {
  return [
    "npm",
    "install",
    "--no-save",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    // The person's npm cache first, the registry only when the cache holds no such package.
    "--prefer-offline",
    `--registry=${DETECTOR_REGISTRY}`,
    "--prefix",
    shellWord(folder),
    `axe-core@${version}`,
  ].join(" ");
}

/**
 * The pinned axe-core's source, or why it could not be loaded: installed into a folder of the
 * engine's own outside the project (so the project's `node_modules` and `.npmrc` are not read),
 * under the named minimum of the caller's environment, read as a regular file under the size bound
 * and compared with the pinned hash. The folder is removed whatever happened.
 */
export async function loadAxe(
  root: string,
  env: NodeJS.ProcessEnv,
  pin: AxePin = { version: AXE_VERSION, sha256: AXE_SHA256 },
  timeoutMs: number = AXE_LOAD_TIMEOUT_MS,
): Promise<{ source: string } | { why: string }> {
  if (!onPath("npm", env)) return { why: "no npm on PATH" };
  const folder = runFolder(root, env, "crew-axe-");
  if (!folder) return { why: "no folder outside the project to load it in" };
  try {
    const result = await runCommand(axeInstallCommand(folder, pin.version), {
      cwd: folder,
      timeoutMs,
      logPath: join(folder, "npm.log"),
      env: namedEnv(env),
    });
    if (result.timedOut) return { why: `no answer in ${seconds(timeoutMs)} seconds` };
    if (result.exit !== 0) return { why: `npm exited ${result.exit ?? "with no status"}` };
    const file = join(folder, "node_modules", "axe-core", "axe.min.js");
    let bytes: Buffer;
    try {
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.size > AXE_FILE_MAX)
        return { why: "the package holds no axe.min.js the engine reads" };
      bytes = readFileSync(file);
    } catch {
      return { why: "the package holds no axe.min.js the engine reads" };
    }
    if (createHash("sha256").update(bytes).digest("hex") !== pin.sha256)
      return { why: "axe.min.js is not the file the engine pinned" };
    return { source: bytes.toString("utf8") };
  } finally {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // The folder is under the temporary folder: what stays is the system's to clear.
    }
  }
}

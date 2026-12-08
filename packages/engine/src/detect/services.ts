// What in a project shows a service of the backend declaration's table Common to every stack: a
// database by the names a stack's manifest declares, and GitHub by the origin of the checkout's
// own git config (ADR 0025's amendment of 2026-12-08). A row shown is still held. `.git/config` is
// the one file the detectors open that is not a manifest, and it can hold a credential: nothing of
// it leaves this file but one boolean.

import { lstatSync } from "node:fs";
import { join } from "node:path";
import { readRegularText } from "../fs.ts";
import type { Target } from "../types.ts";
import { MANIFEST_MAX_BYTES, manifestFacts } from "./frameworks.ts";
import { ROW_TOOLS } from "./row-tools.ts";
import { signsShown, type ToolSigns } from "./tools.ts";

type StackSigns = Readonly<Record<string, ToolSigns>>;

/** The first cell of the row of GitHub's own server. */
export const SOURCE_ROW = "Source, releases and issues";

/** The drivers of PostgreSQL and MySQL per stack, as the other teams' table holds them, read on 2026-11-24. */
const SQL_DRIVERS: StackSigns =
  ROW_TOOLS.find((entry) => entry.page === "https://github.com/planetscale/database-skills")
    ?.stacks ?? {};

/**
 * The names that show a database, keyed by the first cell of its row, each a stack's own: a name
 * of one stack is no sign in another. Read on 2026-12-08 on the page named over each entry. Left
 * out, and so never shown: a PHP project's database (PDO is an extension, and no Composer package
 * shows it); Supabase for Go (a community library alone), Rust and PHP (no library listed), and
 * the `supabase/` folder of its CLI, which connects nothing to a hosted project; Neon for Python,
 * Go, Rust and PHP, which use a plain PostgreSQL driver, with the host in an environment file the
 * engine does not read, and `.neon`, which git ignores by default.
 */
const DATABASE_ROWS: Readonly<Record<string, StackSigns>> = {
  "Database: PostgreSQL and MySQL": SQL_DRIVERS,
  // supabase.com/docs/reference/javascript/installing, /docs/guides/auth/server-side/creating-a-client,
  // /docs/reference/python/installing.
  "Database: a project hosted on Supabase": {
    node: { dependencies: ["@supabase/supabase-js", "@supabase/ssr"] },
    python: { dependencies: ["supabase"] },
  },
  // neon.com/docs/serverless/serverless-driver.
  "Database: a project hosted on Neon": {
    node: { dependencies: ["@neondatabase/serverless", "@prisma/adapter-neon"] },
  },
};

/** Whether a manifest of one of a project's targets declares a name of the database row that opens with `use`. */
export function databaseShown(
  use: string,
  root: string,
  targets: readonly Pick<Target, "path" | "stack">[],
): boolean {
  const stacks = Object.hasOwn(DATABASE_ROWS, use) ? DATABASE_ROWS[use] : undefined;
  if (stacks === undefined) return false;
  return targets.some((target) => {
    const signs = Object.hasOwn(stacks, target.stack) ? stacks[target.stack] : undefined;
    if (signs === undefined) return false;
    const dir = join(root, target.path);
    return signsShown(dir, manifestFacts(dir, target.stack), signs);
  });
}

const SCHEMES: readonly string[] = ["https", "http", "ssh", "git"];
const HOST_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789.-";
const DIGITS = "0123456789";
const ORIGIN = '[remote "origin"]';

const madeOf = (text: string, chars: string): boolean => {
  for (const char of text) if (!chars.includes(char)) return false;
  return true;
};

/** Whether a value holds what no remote's URL the engine reads may hold: a control character, a space, a backslash, or what ends an authority before its first slash. */
function unreadable(value: string): boolean {
  for (let at = 0; at < value.length; at++) {
    const code = value.charCodeAt(at);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return value.includes("\\") || value.includes("?") || value.includes("#");
}

/** What follows the last `@` of an authority, with a final port dropped. */
function hostOf(authority: string): string {
  const named = authority.slice(authority.lastIndexOf("@") + 1);
  const colon = named.lastIndexOf(":");
  const port = colon === -1 ? "" : named.slice(colon + 1);
  return colon !== -1 && port !== "" && madeOf(port, DIGITS) ? named.slice(0, colon) : named;
}

/**
 * Whether a remote's URL names a host GitHub's own server serves in its hosted form: `github.com`
 * or a host under `ghe.com`, in git's `<scheme>://` and scp-like forms. The host is compared
 * whole, so a value that carries GitHub's name as a user, a path or a part of another host is
 * none. It takes no URL parser, builds no text from the value and does not throw.
 */
export function isGitHubUrl(value: string): boolean {
  if (value === "" || unreadable(value)) return false;
  const scheme = value.indexOf("://");
  let host: string;
  if (scheme !== -1) {
    if (!SCHEMES.includes(value.slice(0, scheme).toLowerCase())) return false;
    const rest = value.slice(scheme + 3);
    const slash = rest.indexOf("/");
    host = hostOf(slash === -1 ? rest : rest.slice(0, slash));
  } else {
    // The scp-like form: a colon with no slash before it.
    const colon = value.indexOf(":");
    const slash = value.indexOf("/");
    if (colon === -1 || (slash !== -1 && slash < colon)) return false;
    const before = value.slice(0, colon);
    host = before.slice(before.lastIndexOf("@") + 1);
  }
  host = host.toLowerCase();
  if (host === "" || !madeOf(host, HOST_CHARS)) return false;
  return host === "github.com" || (host.endsWith(".ghe.com") && host.length > ".ghe.com".length);
}

/** The value of the first `url` of the first `[remote "origin"]` section of a git config's text, or null. Each line is read by index: no pattern runs over it. */
function originUrl(config: string): string | null {
  let inOrigin = false;
  for (const raw of config.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      if (inOrigin) return null;
      const quote = line.indexOf('"');
      const header =
        quote === -1 ? line : `${line.slice(0, quote).toLowerCase()}${line.slice(quote)}`;
      inOrigin = header === ORIGIN;
      continue;
    }
    if (!inOrigin) continue;
    const sign = line.indexOf("=");
    if (sign === -1 || line.slice(0, sign).trim().toLowerCase() !== "url") continue;
    const value = line.slice(sign + 1).trim();
    const quoted = value.length >= 2 && value.startsWith('"') && value.endsWith('"');
    return quoted ? value.slice(1, -1) : value;
  }
  return null;
}

/**
 * Whether the origin of the checkout at `root` is GitHub's, by the first url of `[remote "origin"]`
 * in its own `.git/config`: a regular file under the detectors' cap, never read through a link nor
 * a gitfile (a linked worktree, a submodule). No other remote, no rewrite, no included config.
 */
export function originIsGitHub(root: string): boolean {
  try {
    if (!lstatSync(join(root, ".git")).isDirectory()) return false;
  } catch {
    return false;
  }
  const config = readRegularText(join(root, ".git", "config"), MANIFEST_MAX_BYTES);
  if (config === null) return false;
  const url = originUrl(config);
  return url !== null && isGitHubUrl(url);
}

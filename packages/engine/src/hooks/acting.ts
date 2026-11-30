import { EXPANSION_CHARS, PATTERN_CHARS, runnerOptions } from "../shell-words.ts";

/**
 * One tool whose commands can change something outside the machine (ADR 0026): its names, its
 * options that take the next word as their value, and what acts. `acts` are paths of subcommand
 * words, `*` standing for any one word; `anyWord` acts at any position among the words read;
 * `reads` are the first words that do not act, for a tool that acts with no subcommand; `whole`
 * means every use acts; `flagged` is a path with the flags that make it act, and a path of no
 * word makes any use with one of the flags act; `images` are the container images whose `run`
 * acts, read in every word after it (item 2026-11-26-006). `data` marks a tool that restores,
 * loads or changes a database's data: a session opened by mail or by a journey is denied it only
 * where the project turned the key on (item 2026-11-27-002). `client` is a database client's row:
 * its use acts unless every statement the line carries is one the reader knows as a read.
 */
export interface ActingTool {
  names: string[];
  valued: string[];
  acts?: string[][];
  anyWord?: string[];
  reads?: string[];
  whole?: true;
  flagged?: { path: string[]; flags: string[] }[];
  images?: string[];
  client?: Client;
  data?: true;
}

/**
 * How a database client's line is read. `statement` are the options a statement follows, in the
 * place of standard input; `before`, those whose statement runs before standard input is read;
 * `acts`, the options the use acts with; `shows`, those with which the client shows something and
 * leaves; `two`, the options that take two words; `listing`, the client's own commands that only
 * list. With `positional` the first word that is no option is the file and each later one a
 * statement; with `dashes` one dash and two are the same; with `ends` a `--` ends the options;
 * `attached` is a statement option whose value may stand in its own word.
 */
interface Client {
  statement: string[];
  before?: string[];
  acts: string[];
  shows: string[];
  two?: string[];
  listing?: RegExp;
  positional?: true;
  dashes?: true;
  ends?: true;
  attached?: string;
  /**
   * Strict reading (item 2026-11-30-006): an option word the row does not know exactly as written
   * makes the use act. `known` are the options that take no value.
   */
  strict?: true;
  /** mongosh's, as its parser reads: a valued option followed by a word that starts with `-` takes no value. redis-cli takes the next word whatever it is. */
  dashEndsValue?: true;
  known?: string[];
  /** mongosh's positionals: the first is the connection unless it names a script or `nodb` is given; every other one is a script it runs. */
  scripts?: { nodb: string };
  /** redis-cli's: the first positional starts the command, and no later word is an option. */
  command?: true;
  /** redis-cli's read modes, which pass with no command. */
  modes?: string[];
  /** How a statement is read, where it is not SQL. */
  read?: (statement: string) => boolean;
}

const PSQL_LISTING = /^\\(?:d\S*|l|z|conninfo)(?: |$)/;
const SHELL_LISTING = /^\.(?:tables|schema|indexes|databases)(?: |$)/;

/** Paths of one word each. */
const verbs = (...names: string[]): string[][] => names.map((name) => [name]);

/** Rows of the tools of a database's data, each marked so. */
const dataRows = (...rows: ActingTool[]): ActingTool[] =>
  rows.map((row) => ({ ...row, data: true }));

/**
 * The table. A row lists the verbs that deploy, apply, destroy, delete, publish or push: a tool's
 * other changing verbs, and an unknown subcommand, pass (ADR 0026 says which). Part of the verbs
 * and every valued option were not read on the tool's own page; the ADR says which were.
 */
export const ACTING_TOOLS: readonly ActingTool[] = [
  { names: ["terraform", "tofu"], valued: [], acts: verbs("apply", "destroy") },
  {
    names: ["pulumi"],
    valued: ["-s", "--stack", "-C", "--cwd", "--color", "-v"],
    acts: verbs("up", "update", "destroy"),
  },
  {
    names: ["kubectl"],
    valued: [
      "-n",
      "--namespace",
      "--context",
      "--kubeconfig",
      "--cluster",
      "--user",
      "-s",
      "--server",
      "--as",
      "--as-group",
      "--as-uid",
      "--token",
      "--request-timeout",
      "--certificate-authority",
      "--client-certificate",
      "--client-key",
      "--tls-server-name",
      "--cache-dir",
      "-v",
    ],
    acts: [
      ...verbs("apply", "delete", "replace", "patch", "scale", "create", "set"),
      ["rollout", "restart"],
      ["rollout", "undo"],
    ],
  },
  {
    names: ["helm"],
    valued: [
      "-n",
      "--namespace",
      "--kube-context",
      "--kubeconfig",
      "--kube-apiserver",
      "--kube-token",
      "--kube-as-user",
      "--registry-config",
      "--repository-config",
    ],
    acts: verbs("install", "upgrade", "uninstall", "delete", "rollback", "push"),
  },
  {
    names: ["aws"],
    valued: [
      "--profile",
      "--region",
      "--endpoint-url",
      "--output",
      "--query",
      "--color",
      "--ca-bundle",
      "--cli-read-timeout",
      "--cli-connect-timeout",
    ],
    acts: [
      ["cloudformation", "deploy"],
      ["cloudformation", "create-stack"],
      ["cloudformation", "update-stack"],
      ["cloudformation", "delete-stack"],
      ["cloudformation", "execute-change-set"],
      ["deploy", "create-deployment"],
      ["deploy", "stop-deployment"],
    ],
  },
  {
    names: ["cdk"],
    valued: ["--profile", "-a", "--app", "-c", "--context", "-o", "--output"],
    acts: verbs("deploy", "destroy"),
  },
  {
    names: ["az"],
    valued: ["--subscription", "-o", "--output", "--query"],
    acts: [
      ["deployment", "*", "create"],
      ["deployment", "*", "delete"],
    ],
  },
  {
    names: ["gcloud"],
    valued: [
      "--project",
      "--account",
      "--configuration",
      "--region",
      "--zone",
      "--format",
      "--impersonate-service-account",
      "--verbosity",
      "--billing-project",
    ],
    anyWord: ["deploy"],
  },
  { names: ["ansible-playbook"], valued: [], whole: true },
  {
    names: ["wrangler"],
    valued: ["-c", "--config", "-e", "--env", "--cwd"],
    acts: [
      ...verbs("deploy", "publish", "rollback", "delete"),
      ["versions", "deploy"],
      ["pages", "deploy"],
    ],
  },
  {
    names: ["vercel", "vc"],
    valued: [
      "--cwd",
      "-t",
      "--token",
      "-S",
      "--scope",
      "-T",
      "--team",
      "-A",
      "--local-config",
      "-Q",
      "--global-config",
    ],
    reads: [
      "dev",
      "build",
      "pull",
      "link",
      "login",
      "logout",
      "whoami",
      "list",
      "ls",
      "inspect",
      "logs",
      "help",
      "switch",
    ],
  },
  { names: ["netlify", "ntl"], valued: ["--auth", "--filter"], acts: verbs("deploy") },
  {
    names: ["fly", "flyctl"],
    valued: ["-a", "--app", "-c", "--config", "-t", "--access-token"],
    acts: verbs("deploy"),
  },
  {
    names: ["kamal"],
    valued: ["-c", "--config-file", "-d", "--destination", "-h", "--hosts", "-r", "--roles"],
    acts: verbs("deploy", "redeploy", "rollback", "remove", "setup"),
  },
  {
    names: ["docker"],
    valued: ["--context", "-c", "--config", "-H", "--host", "-l", "--log-level"],
    acts: [["push"], ["image", "push"], ["compose", "push"], ["manifest", "push"]],
    // The images of the tools that send requests to a running application, as their pages name them (2026-11-26).
    images: [
      "ghcr.io/zaproxy/zaproxy",
      "zaproxy/zap-stable",
      "zaproxy/zap-weekly",
      "zaproxy/zap-nightly",
      "zaproxy/zap-bare",
      "projectdiscovery/nuclei",
      "drwetter/testssl.sh",
      "ghcr.io/testssl/testssl.sh",
      "ghcr.io/schemathesis/schemathesis",
      "schemathesis/schemathesis",
      "grafana/k6",
    ],
    flagged: [
      { path: ["build"], flags: ["--push"] },
      { path: ["buildx", "build"], flags: ["--push"] },
    ],
  },
  {
    names: ["npm"],
    valued: ["-w", "--workspace", "--prefix", "--registry", "--userconfig"],
    acts: verbs("publish", "unpublish"),
  },
  { names: ["pnpm"], valued: ["-C", "--dir", "--filter", "-F"], acts: verbs("publish") },
  { names: ["yarn"], valued: ["--cwd"], acts: [["publish"], ["npm", "publish"]] },
  { names: ["bun"], valued: ["--cwd"], acts: verbs("publish") },
  {
    names: ["cargo"],
    valued: ["--manifest-path", "--color", "--config", "-Z"],
    acts: verbs("publish", "yank"),
  },
  { names: ["twine"], valued: [], acts: verbs("upload") },
  { names: ["uv"], valued: ["--directory", "--project"], acts: verbs("publish") },
  {
    names: ["poetry"],
    valued: ["-C", "--directory", "-P", "--project"],
    acts: verbs("publish"),
  },
  { names: ["gem"], valued: [], acts: verbs("push", "yank") },
  {
    names: ["gh"],
    valued: ["-R", "--repo"],
    acts: [
      ["release", "create"],
      ["release", "delete"],
      ["workflow", "run"],
      ["run", "rerun"],
    ],
  },
  {
    names: ["eas"],
    valued: [],
    acts: verbs("submit", "update", "deploy"),
    flagged: [{ path: ["build"], flags: ["--auto-submit"] }],
  },
  {
    names: ["promptfoo"],
    valued: [],
    acts: [...verbs("share"), ["redteam", "run"], ["redteam", "eval"], ["redteam", "discover"]],
    flagged: [{ path: ["eval"], flags: ["--share", "--remote"] }],
  },
  // The tools that send requests to a running application (item 2026-11-26-006, pages read on 2026-11-26).
  { names: ["zap-baseline.py", "zap-full-scan.py", "zap-api-scan.py"], valued: [], whole: true },
  { names: ["zap.sh", "zap-x.sh"], valued: [], whole: true },
  { names: ["nuclei"], valued: [], whole: true },
  {
    names: ["schemathesis", "st"],
    valued: ["--config-file"],
    acts: verbs("run", "fuzz", "replay"),
  },
  { names: ["testssl.sh", "testssl"], valued: [], whole: true },
  { names: ["sqlmap", "sqlmap.py"], valued: [], whole: true },
  {
    names: ["k6"],
    valued: ["-c", "--config", "--log-output", "-f", "--log-format", "-a", "--address"],
    acts: [["run"], ["cloud", "run"]],
  },
  // The tools that restore, load or change a database's data (item 2026-11-27-002, pages read on 2026-11-27).
  ...dataRows(
    { names: ["pg_restore"], valued: [], flagged: [{ path: [], flags: ["-d", "--dbname"] }] },
    { names: ["mongorestore"], valued: [], whole: true },
    { names: ["myloader"], valued: [], whole: true },
    { names: ["pgbackrest"], valued: [], acts: verbs("restore", "expire", "stanza-delete") },
    {
      names: ["barman"],
      valued: ["-c", "--config", "--color", "--colour", "-f", "--format", "--log-level"],
      acts: verbs("restore", "recover", "delete"),
    },
    {
      names: ["wal-g"],
      valued: ["--config"],
      acts: [
        ...verbs(
          "backup-fetch",
          "wal-restore",
          "catchup-fetch",
          "catchup-receive",
          "binlog-replay",
        ),
        ["pgbackrest", "backup-fetch"],
      ],
      flagged: [{ path: ["delete"], flags: ["--confirm"] }],
    },
    {
      names: ["xtrabackup"],
      valued: [],
      flagged: [{ path: [], flags: ["--copy-back", "--move-back"] }],
    },
    { names: ["litestream"], valued: [], acts: verbs("restore") },
    { names: ["pgbench"], valued: [], whole: true },
    {
      names: ["sysbench"],
      valued: [],
      acts: [
        ["*", "prepare"],
        ["*", "run"],
        ["*", "cleanup"],
      ],
    },
    {
      names: ["dbt"],
      valued: [
        "--project-dir",
        "--profiles-dir",
        "--profile",
        "--target",
        "--target-path",
        "--log-path",
        "--log-format",
        "--log-level",
        "--state",
      ],
      acts: verbs("build", "run", "seed", "snapshot", "clone", "run-operation", "retry"),
    },
    {
      names: ["sqlmesh"],
      valued: ["-p", "--paths", "--config", "--gateway", "--log-file-dir", "--dotenv"],
      acts: [
        ...verbs("plan", "run", "destroy", "invalidate", "janitor", "migrate", "rollback"),
        ["state", "import"],
      ],
    },
    {
      names: ["dlt"],
      valued: ["--pipelines-dir"],
      acts: ["drop", "sync", "abort-packages", "drop-pending-packages", "load-package"].map(
        (verb) => ["pipeline", "*", verb],
      ),
    },
    {
      names: ["meltano"],
      valued: [
        "--cwd",
        "--log-config",
        "--log-format",
        "--log-level",
        "--env-file",
        "--environment",
        "--state-id-suffix",
      ],
      acts: [
        ...verbs("run", "el", "elt", "invoke"),
        ...["set", "clear", "merge", "copy", "move", "import"].map((verb) => ["state", verb]),
      ],
    },
    {
      names: ["airflow"],
      valued: [],
      acts: [
        ["dags", "trigger"],
        ["dags", "test"],
        ["dags", "clear"],
        ["dags", "delete"],
        ["tasks", "test"],
        ["tasks", "clear"],
        ["backfill", "create"],
        ["assets", "materialize"],
        ["db", "migrate"],
        ["db", "downgrade"],
        ["db", "reset"],
        ["db", "clean"],
        ["db", "drop-archived"],
        ["db-manager", "migrate"],
        ["db-manager", "downgrade"],
        ["db-manager", "reset"],
      ],
    },
    {
      names: ["dagster"],
      valued: [],
      acts: [
        ["asset", "materialize"],
        ["asset", "wipe"],
        ["job", "execute"],
        ["job", "launch"],
        ["job", "backfill"],
        ["run", "delete"],
        ["run", "wipe"],
        ["instance", "migrate"],
      ],
    },
    { names: ["dg"], valued: [], acts: verbs("launch") },
    {
      names: ["prefect"],
      valued: ["--profile"],
      acts: [
        ["deployment", "run"],
        ["flow-run", "execute"],
        ["flow-run", "retry"],
        ["server", "database", "reset"],
        ["server", "database", "upgrade"],
        ["server", "database", "downgrade"],
      ],
    },
    {
      names: ["alembic"],
      valued: ["-x", "--name", "--config", "-n", "-c"],
      acts: verbs("upgrade", "downgrade", "stamp"),
    },
    {
      names: ["prisma"],
      valued: [],
      acts: [
        ...["dev", "deploy", "reset", "resolve"].map((verb) => ["migrate", verb]),
        ...["push", "execute", "seed", "init", "migrate", "update", "sign"].map((verb) => [
          "db",
          verb,
        ]),
      ],
    },
    { names: ["drizzle-kit"], valued: [], acts: verbs("migrate", "push") },
    {
      names: ["migrate"],
      valued: ["-source", "-path", "-database", "-prefetch", "-lock-timeout"],
      acts: verbs("up", "down", "goto", "drop", "force"),
    },
    {
      names: ["atlas"],
      valued: ["-c", "--config", "--env", "--var"],
      acts: [
        ["migrate", "apply"],
        ["migrate", "down"],
        ["migrate", "set"],
        ["schema", "apply"],
        ["schema", "clean"],
      ],
    },
    {
      names: ["sqlx"],
      valued: ["--database-url"],
      acts: [
        ["migrate", "run"],
        ["migrate", "revert"],
        ["database", "create"],
        ["database", "drop"],
      ],
    },
    { names: ["gh-ost"], valued: [], flagged: [{ path: [], flags: ["--execute"] }] },
    {
      names: ["pt-online-schema-change"],
      valued: [],
      flagged: [{ path: [], flags: ["--execute", "--dry-run"] }],
    },
    {
      names: ["pgroll"],
      valued: ["--postgres-url"],
      acts: verbs("init", "start", "complete", "rollback", "baseline"),
    },
    { names: ["pg_repack"], valued: [], whole: true },
    // The frameworks' own migration commands (item 2026-11-27-003, pages read on 2026-11-27).
    {
      names: ["artisan"],
      valued: [],
      acts: verbs(
        "migrate",
        "migrate:fresh",
        "migrate:refresh",
        "migrate:reset",
        "migrate:rollback",
        "migrate:install",
        "db:seed",
        "db:wipe",
      ),
    },
    {
      names: ["manage.py", "django-admin", "django"],
      valued: [],
      acts: verbs(
        "migrate",
        "flush",
        "loaddata",
        "createcachetable",
        "createsuperuser",
        "changepassword",
        "clearsessions",
        "remove_stale_contenttypes",
      ),
    },
    // The database clients (item 2026-11-27-004, pages read on 2026-11-27).
    {
      names: ["psql"],
      valued: [],
      client: {
        statement: ["-c", "--command"],
        acts: ["-f", "--file"],
        shows: ["-l", "--list", "-V", "--version", "-?", "--help"],
        listing: PSQL_LISTING,
      },
    },
    {
      names: ["mysql", "mariadb"],
      valued: [],
      client: {
        statement: ["-e", "--execute"],
        acts: ["--delimiter"],
        shows: ["-V", "--version", "-?", "--help", "-I"],
        attached: "-e",
      },
    },
    {
      names: ["sqlite3"],
      valued: [
        "-escape",
        "-heap",
        "-maxsize",
        "-mmap",
        "-newline",
        "-nonce",
        "-nullvalue",
        "-separator",
        "-vfs",
      ],
      client: {
        statement: [],
        before: ["-cmd"],
        acts: ["-init", "-A"],
        shows: ["-version", "-help"],
        two: ["-lookaside", "-pagecache"],
        listing: SHELL_LISTING,
        positional: true,
        dashes: true,
        ends: true,
      },
    },
    // mongosh and redis-cli (item 2026-11-30-006): mongosh's options page and argument parser
    // (cli-options.ts), redis-cli 7.4.8's --help and Redis 7.4.8's COMMAND table, read on 2026-11-30.
    {
      names: ["mongosh"],
      valued: [
        "--host",
        "--port",
        "--apiVersion",
        "--tlsCertificateKeyFile",
        "--tlsCertificateKeyFilePassword",
        "--tlsCAFile",
        "--tlsCRLFile",
        "--tlsCertificateSelector",
        "--tlsDisabledProtocols",
        "--authenticationDatabase",
        "--authenticationMechanism",
        "--gssapiServiceName",
        "--sspiHostnameCanonicalization",
        "--sspiRealmOverride",
        "--oidcFlows",
        "--oidcRedirectUri",
        "--oidcRedirectUrl",
        "--browser",
        "--password",
        "-p",
        "--username",
        "-u",
        "--cryptSharedLibPath",
        "--csfleLibraryPath",
        "--awsAccessKeyId",
        "--awsSecretAccessKey",
        "--awsSessionToken",
        "--awsIamSessionToken",
        "--keyVaultNamespace",
        "--kmsURL",
        "--locale",
        "--db",
        "--jsContext",
      ],
      client: {
        statement: ["--eval"],
        acts: ["--file", "-f", "--shell"],
        shows: ["--help", "-h", "--version", "--build-info"],
        strict: true,
        dashEndsValue: true,
        known: [
          "--nodb",
          "--norc",
          "--quiet",
          "--no-quiet",
          "--skipStartupWarnings",
          "--verbose",
          "--apiStrict",
          "--apiDeprecationErrors",
          "--tls",
          "--tlsAllowInvalidHostnames",
          "--tlsAllowInvalidCertificates",
          "--tlsUseSystemCA",
          "--tlsFIPSMode",
          "--oidcTrustedEndpoint",
          "--oidcIdTokenAsAccessToken",
          "--oidcIDTokenAsAccessToken",
          "--oidcNoNonce",
          "--oidcDumpTokens",
          "--retryWrites",
          "--ipv6",
          "--json",
          "--no-browser",
        ],
        scripts: { nodb: "--nodb" },
        read: isMongoRead,
      },
    },
    {
      names: ["redis-cli"],
      valued: [
        "-h",
        "-p",
        "-t",
        "-s",
        "-a",
        "--user",
        "--pass",
        "-u",
        "-r",
        "-i",
        "-n",
        "-d",
        "-D",
        "-X",
        "--sni",
        "--cacert",
        "--cacertdir",
        "--cert",
        "--key",
        "--tls-ciphers",
        "--tls-ciphersuites",
        "--show-pushes",
        "--pipe-timeout",
        "--memkeys-samples",
        "--keystats-samples",
        "--cursor",
        "--top",
        "--pattern",
        "--count",
        "--quoted-pattern",
        "--intrinsic-latency",
        "--rdb",
        "--functions-rdb",
        "--eval",
        "--cluster",
        "--lru-test",
      ],
      client: {
        statement: [],
        acts: ["--eval", "--pipe", "--cluster", "--lru-test"],
        shows: ["--help", "--version"],
        strict: true,
        known: [
          "-2",
          "-3",
          "-x",
          "-c",
          "-e",
          "-4",
          "-6",
          "--tls",
          "--insecure",
          "--raw",
          "--no-raw",
          "--quoted-input",
          "--csv",
          "--json",
          "--quoted-json",
          "--askpass",
          "--verbose",
          "--no-auth-warning",
          "--ldb",
          "--ldb-sync-mode",
        ],
        command: true,
        modes: [
          "--scan",
          "--bigkeys",
          "--memkeys",
          "--keystats",
          "--hotkeys",
          "--stat",
          "--latency",
          "--latency-history",
          "--latency-dist",
          "--replica",
          "--intrinsic-latency",
          "--rdb",
          "--functions-rdb",
        ],
      },
    },
    {
      names: ["duckdb"],
      valued: ["-newline", "-nullvalue", "-separator", "-storage-version"],
      client: {
        statement: ["-c", "-s"],
        before: ["-cmd"],
        acts: ["-f", "-init", "-serve", "-connect", "-ui"],
        shows: ["-version", "-help", "-h", "-manual", "-format", "-format-file"],
        listing: SHELL_LISTING,
        positional: true,
        dashes: true,
      },
    },
  ),
];

const TOOL_BY_NAME = new Map(
  ACTING_TOOLS.flatMap((row) => row.names.map((name) => [name, row] as const)),
);
/** The runners that name a package in one word, and the managers that do it behind a second word. */
const ONE_WORD_RUNNERS = ["npx", "bunx", "pnpx"];
const TWO_WORD_RUNNERS: Record<string, string[]> = {
  pnpm: ["dlx", "exec"],
  yarn: ["dlx"],
  npm: ["exec", "x"],
  bun: ["x"],
};
/** The runners whose `-c`/`--call` line the hook's walk hands on and reads as commands of its own. */
const HANDED_ON = ["npx", "bunx"];
/** How many positional words a row reads at most. */
const MAX_READ = 6;
const CANNOT_BE_READ = new RegExp(`[${EXPANSION_CHARS}${PATTERN_CHARS}]`);
const HELP_OR_VERSION = ["--version", "-v", "--help", "-h"];
const ONE_LETTER = /^-[A-Za-z]$/;

/** A command word as a program's name: its folder and a Windows suffix gone, in lower case. */
function programOf(word: string): string {
  const name = word.slice(Math.max(word.lastIndexOf("/"), word.lastIndexOf("\\")) + 1);
  return name.toLowerCase().replace(/\.(?:exe|cmd)$/, "");
}

/** A runner's package word as the tool it runs: its scope and its version gone. */
function packageOf(word: string): string {
  const name = word.slice(word.lastIndexOf("/") + 1);
  const at = name.indexOf("@", 1);
  return (at < 0 ? name : name.slice(0, at)).toLowerCase();
}

interface Positional {
  word: string;
  index: number;
}

/** The first positional words after the program: options dropped, a valued option's value with it. */
function positionals(words: readonly string[], valued: readonly string[]): Positional[] {
  const kept: Positional[] = [];
  for (let i = 1; i < words.length && kept.length < MAX_READ; i++) {
    const word = words[i] ?? "";
    if (!word.startsWith("-")) kept.push({ word, index: i });
    else if (valued.includes(word)) i++;
  }
  return kept;
}

/** What a runner runs: the words from its package word on, or that its command cannot be read, or nothing. */
function throughRunner(
  words: readonly string[],
  from: number,
  runner: string,
  viaXargs: boolean,
): { words: readonly string[] } | { cannot: string } | null {
  const { end, call } = runnerOptions(words, "npx", from);
  const cannot = { cannot: `${runner} with a command the guard cannot read` };
  if (call !== null) return HANDED_ON.includes(runner) ? null : cannot;
  // `runnerOptions` takes a `--` for an option, so `end` stands past it.
  if (end >= words.length) return viaXargs ? cannot : null;
  return { words: [packageOf(words[end] ?? ""), ...words.slice(end + 1)] };
}

/** A word as an image's name: its digest, its tag and a leading Docker Hub host left out. */
function imageName(word: string): string {
  let name = word.split("@")[0] ?? "";
  const colon = name.lastIndexOf(":");
  if (colon > name.lastIndexOf("/")) name = name.slice(0, colon);
  for (const hub of ["docker.io/", "index.docker.io/"])
    if (name.startsWith(hub)) return name.slice(hub.length);
  return name;
}

/** The listed image a `run` or `container run` of the row names in any word after it, or undefined. */
function imageRun(row: ActingTool, words: readonly string[]): string | undefined {
  const [first, second] = positionals(words, row.valued);
  const run =
    first?.word === "run"
      ? first
      : first?.word === "container" && second?.word === "run"
        ? second
        : undefined;
  if (run === undefined) return undefined;
  for (const word of words.slice(run.index + 1)) {
    const name = imageName(word);
    if (row.images?.includes(name)) return name;
  }
  return undefined;
}

/** An interpreter: its names, its options that take the next word, and those with which no script is read. */
interface Interpreter {
  names: RegExp;
  valued: string[];
  none: string[];
  /** The option a module's name follows, in the next word or in the same one. */
  module?: string;
}

const INTERPRETERS: readonly Interpreter[] = [
  {
    names: /^php(?:\d+(?:\.\d+)?)?$/,
    valued: ["-c", "--php-ini", "-d", "--define", "-t", "--docroot"],
    none: [
      "-r",
      "--run",
      "-B",
      "--process-begin",
      "-R",
      "--process-code",
      "-F",
      "--process-file",
      "-E",
      "--process-end",
      "-S",
      "--server",
      "-a",
      "--interactive",
      "--rf",
      "--rfunction",
      "--rc",
      "--rclass",
      "--re",
      "--rextension",
      "--rz",
      "--rzendextension",
      "--ri",
      "--rextinfo",
      "--",
    ],
  },
  {
    names: /^(?:python(?:\d+(?:\.\d+)?)?|py)$/,
    valued: ["-W", "-X", "--check-hash-based-pycs"],
    none: ["-c", "-"],
    module: "-m",
  },
];

/** A Python runner: its options that take the next word, and the words that make a use a run, each way a list. */
interface Runner {
  valued: string[];
  runs: string[][];
  /** Whether the command word may carry a version (`alembic@1.20`). */
  versioned?: true;
  /** Whether words that start with `+` stand before the command, and an environment's name with a colon before its first word. */
  environments?: true;
}

// uv's page prints these with a value, under `uv run` or under `uv tool run`: one list for both and for `uvx`.
const UV_VALUED = [
  "--allow-insecure-host",
  "--trusted-host",
  "--cache-dir",
  "--color",
  "--config-file",
  "--config-setting",
  "--config-settings",
  "-C",
  "--config-settings-package",
  "--default-index",
  "--directory",
  "--env-file",
  "--exclude-newer",
  "--exclude-newer-package",
  "--extra",
  "--extra-index-url",
  "--find-links",
  "-f",
  "--fork-strategy",
  "--group",
  "--index",
  "--index-strategy",
  "--index-url",
  "-i",
  "--keyring-provider",
  "--link-mode",
  "--no-binary-package",
  "--no-build-isolation-package",
  "--no-build-package",
  "--no-editable-package",
  "--no-extra",
  "--no-group",
  "--no-sources-package",
  "--only-group",
  "--package",
  "--prerelease",
  "--prerelease-package",
  "--project",
  "--python",
  "-p",
  "--python-platform",
  "--refresh-package",
  "--reinstall-package",
  "--resolution",
  "--upgrade-group",
  "--upgrade-package",
  "-P",
  "--with",
  "-w",
  "--with-editable",
  "--with-requirements",
  "--build-constraints",
  "--build-constraint",
  "-b",
  "--constraints",
  "--constraint",
  "-c",
  "--from",
  "--overrides",
  "--override",
  "--torch-backend",
];
const RUN = [["run"]];
const RUNNERS: Record<string, Runner> = {
  uv: {
    valued: UV_VALUED,
    runs: [["run"], ["tool", "run"]],
    versioned: true,
  },
  uvx: { valued: UV_VALUED, runs: [[]], versioned: true },
  poetry: { valued: ["-C", "--directory", "-P", "--project"], runs: RUN },
  pipenv: { valued: ["--python", "--pypi-mirror"], runs: RUN },
  pdm: {
    valued: [
      "-c",
      "--config",
      "--pep582",
      "--venv",
      "--env",
      "--env-file",
      "--working-dir",
      "-p",
      "--project",
      "-k",
      "--skip",
    ],
    runs: RUN,
  },
  hatch: {
    valued: ["-e", "--env", "-p", "--project", "--data-dir", "--cache-dir", "--config"],
    runs: RUN,
    environments: true,
  },
  pipx: {
    valued: [
      "--python-args",
      "--with",
      "--spec",
      "--python",
      "--fetch-python",
      "--index-url",
      "-i",
      "--pip-args",
      "--cooldown",
      "--backend",
    ],
    runs: RUN,
    versioned: true,
  },
};
/** What Sail hands on: its second word, and the program the words after it are read as. */
const SAIL = new Map([
  ["artisan", "artisan"],
  ["debug", "artisan"],
  ["php", "php"],
]);
/** How many interpreters and runners a command is read through at most. */
const MAX_THROUGH = 4;

type Left = { words: readonly string[] } | { cannot: string } | null;

/** What an interpreter runs: its script, or its module, with the words after it; null where it is given none the guard reads. */
function throughInterpreter(lang: Interpreter, words: readonly string[]): Left {
  for (let i = 1; i < words.length; i++) {
    const word = words[i] ?? "";
    const next = words.slice(i + 1);
    if (lang.none.includes(word)) return null;
    if (lang.module !== undefined && word.startsWith(lang.module)) {
      const attached = word.slice(lang.module.length);
      if (attached) return { words: [attached, ...next] };
      return next.length ? { words: next } : null;
    }
    if (lang.valued.includes(word)) i++;
    else if (!word.startsWith("-")) return { words: [word, ...next] };
  }
  return null;
}

/**
 * What a Python runner runs: the words from its command on, or that its command cannot be read,
 * or null where it is given none; undefined where the use is no run and the runner's own row reads it.
 */
function throughPythonRunner(
  name: string,
  runner: Runner,
  words: readonly string[],
  viaXargs: boolean,
): Left | undefined {
  // The index of the first word that is no option of the runner, from `from` on.
  const pastOptions = (from: number, plus: boolean): number => {
    let i = from;
    for (; i < words.length; i++) {
      const word = words[i] ?? "";
      if (!word.startsWith("-") && !(plus && word.startsWith("+"))) return i;
      if (runner.valued.includes(word)) i++;
    }
    return i;
  };
  const start = pastOptions(1, false);
  for (const run of runner.runs) {
    let at = start;
    let matched = true;
    for (const [n, part] of run.entries()) {
      if (words[at] !== part) {
        matched = false;
        break;
      }
      at = pastOptions(at + 1, runner.environments === true && n === run.length - 1);
    }
    if (!matched) continue;
    const said = [name, ...run].join(" ");
    if (at >= words.length)
      return viaXargs ? { cannot: `${said} with a command the guard cannot read` } : null;
    let command = words[at] ?? "";
    if (runner.environments) command = command.slice(command.indexOf(":") + 1);
    if (runner.versioned) command = packageOf(command);
    return { words: [command, ...words.slice(at + 1)] };
  }
  return undefined;
}

/** What a command is read through to, where its program is an interpreter, Sail or a Python runner; undefined where it is none of them. */
function through(program: string, words: readonly string[], viaXargs: boolean): Left | undefined {
  const lang = INTERPRETERS.find((entry) => entry.names.test(program));
  if (lang) return throughInterpreter(lang, words);
  if (program === "sail") {
    const handed = SAIL.get(words[1] ?? "");
    return handed === undefined ? undefined : { words: [handed, ...words.slice(2)] };
  }
  const runner = Object.hasOwn(RUNNERS, program) ? RUNNERS[program] : undefined;
  return runner ? throughPythonRunner(program, runner, words, viaXargs) : undefined;
}

// A whole word is a run of letters, digits and `_` with none of them on either side.
const READ_START = /^(?:select|show|explain|describe|desc|values|with)(?![a-z0-9_])/;
const HELD_WORD =
  /(?<![a-z0-9_])(?:into|insert|update|delete|merge|analyze|analyse|nextval|setval|pg_terminate_backend|pg_cancel_backend|lo_import|lo_export|lo_unlink)(?![a-z0-9_])/;
const EXPANDS = new RegExp(`[${EXPANSION_CHARS}]`);

/** Whether a statement's word is one the reader knows as a read: every part of it, cut at each `;`. */
function isRead(statement: string, listing: RegExp | undefined): boolean {
  if (EXPANDS.test(statement)) return false;
  const parts = statement
    .toLowerCase()
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  return (
    parts.length > 0 &&
    parts.every(
      (part) =>
        (READ_START.test(part) || listing?.test(part) === true) &&
        !HELD_WORD.test(part) &&
        !part.slice(1).includes("\\"),
    )
  );
}

const MONGO_ARG = "\\([^()]*\\)";
const MONGO_READS =
  "find|findOne|countDocuments|estimatedDocumentCount|count|distinct|getIndexes|stats|getCollectionNames|getCollectionInfos|getName|version|serverStatus|hostInfo|hello|isMaster";
const MONGO_CURSOR =
  "limit|skip|sort|project|hint|toArray|pretty|explain|size|itcount|batchSize|maxTimeMS|comment|collation";
/** One part of a mongosh statement that reads: `show`, `use`, or a read call on `db` with cursor methods. */
const MONGO_PART = new RegExp(
  `^(?:show\\s+\\w+|use\\s+[\\w-]+|db(?:\\.getSiblingDB${MONGO_ARG})?(?:\\.getCollection${MONGO_ARG}|\\.[A-Za-z_]\\w*)?\\.(?:${MONGO_READS})${MONGO_ARG}(?:\\.(?:${MONGO_CURSOR})${MONGO_ARG})*)$`,
);
const MONGO_HELD = /(?<![\w$])(?:function|new)(?![\w$])/;

/** Whether a mongosh statement is a read: every part in the closed grammar, and nothing that can call or spell another thing. */
function isMongoRead(statement: string): boolean {
  if (EXPANDS.test(statement) || statement.includes("\\") || statement.includes("=>")) return false;
  if (MONGO_HELD.test(statement)) return false;
  const parts = statement
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 && parts.every((part) => MONGO_PART.test(part));
}

/**
 * The commands Redis 7.4.8 flags `readonly` in its COMMAND table (94, the item's probe), and the
 * server reads that carry neither `readonly` nor `write`; `name|sub` for a subcommand.
 */
const REDIS_READS = new Set([
  ..."bitcount bitfield_ro bitpos dbsize dump eval_ro evalsha_ro exists expiretime fcall_ro geodist geohash geopos georadius_ro georadiusbymember_ro geosearch get getbit getrange hexists hexpiretime hget hgetall hkeys hlen hmget hpexpiretime hpttl hrandfield hscan hstrlen httl hvals keys lcs lindex llen lolwut lpos lrange memory|usage mget object|encoding object|freq object|idletime object|refcount pexpiretime pfcount pttl randomkey scan scard sdiff sinter sintercard sismember smembers smismember sort_ro srandmember sscan strlen substr sunion touch ttl type xinfo|consumers xinfo|groups xinfo|stream xlen xpending xrange xread xrevrange zcard zcount zdiff zinter zintercard zlexcount zmscore zrandmember zrange zrangebylex zrangebyscore zrank zrevrange zrevrangebylex zrevrangebyscore zrevrank zscan zscore zunion".split(
    " ",
  ),
  ..."ping echo info time lastsave role command command|count command|docs command|info command|list command|getkeys command|getkeysandflags config|get client|list client|info client|getname client|id cluster|info cluster|nodes cluster|slots cluster|shards cluster|keyslot cluster|countkeysinslot cluster|myid cluster|myshardid memory|stats memory|doctor latency|latest latency|history latency|doctor slowlog|get slowlog|len function|list function|stats script|exists module|list pubsub|channels pubsub|numsub pubsub|numpat acl|whoami acl|list acl|users acl|cat".split(
    " ",
  ),
]);

/** Whether a redis-cli command is a read: its name, or its name and subcommand, among the reads, matched without case. */
function isRedisRead(command: readonly string[]): boolean {
  const [name, sub] = command;
  if (name === undefined || EXPANDS.test(name)) return false;
  if (REDIS_READS.has(name.toLowerCase())) return true;
  if (sub === undefined || EXPANDS.test(sub)) return false;
  return REDIS_READS.has(`${name.toLowerCase()}|${sub.toLowerCase()}`);
}

/** A database client's row read against a line: what acts, or null where the line shows a read. */
function readClient(
  program: string,
  row: ActingTool,
  client: Client,
  words: readonly string[],
  viaXargs: boolean,
): string | null {
  const statements: { option: string | null; text: string; input: boolean }[] = [];
  const others: string[] = [];
  let acts: string | undefined;
  let shows = false;
  let ended = false;
  let unknown = false;
  let mode = false;
  let nodb = false;
  // Whether a valued option takes the next word: always, unless the row's parser stops at a dash word.
  const next = (i: number): boolean => !(client.dashEndsValue && words[i + 1]?.startsWith("-"));
  for (let i = 1; i < words.length; i++) {
    const word = words[i] ?? "";
    if (ended || !word.startsWith("-")) {
      others.push(word);
      if (client.command) ended = true;
      continue;
    }
    if (client.ends && word === "--") {
      ended = true;
      continue;
    }
    let name = word;
    let value: string | undefined;
    const equals = word.indexOf("=");
    if (client.dashes) name = word.replace(/^--/, "-");
    else if (word.startsWith("--") && equals > 0) {
      name = word.slice(0, equals);
      value = word.slice(equals + 1);
    } else if (client.attached && word.startsWith(client.attached) && word !== client.attached) {
      name = client.attached;
      value = word.slice(name.length);
    }
    const input = client.statement.includes(name);
    // On a strict row, an option that shows and leaves, or the one that drops the connection, counts
    // only as written alone: with `=value` it may be switched off (`--version=false`), so the use acts.
    if (
      client.strict &&
      value !== undefined &&
      (client.shows.includes(name) || name === client.scripts?.nodb)
    )
      unknown = true;
    else if (client.shows.includes(name)) shows = true;
    else if (name === client.scripts?.nodb) nodb = true;
    else if (client.acts.includes(name)) {
      acts ??= name;
      // An option that acts and takes a value (redis-cli's --eval, --cluster, --lru-test): its value is never read as an option.
      if (client.strict && value === undefined && row.valued.includes(name) && next(i)) i++;
    } else if (input || client.before?.includes(name)) {
      const text = value ?? (next(i) ? words[++i] : undefined);
      if (text !== undefined) statements.push({ option: name, text, input });
    } else if (client.two?.includes(name)) i += 2;
    else if (client.modes?.includes(name)) {
      mode = true;
      if (value === undefined && row.valued.includes(name) && next(i)) i++;
    } else if (row.valued.includes(name)) {
      if (value === undefined && next(i)) i++;
    } else if (client.strict && !client.known?.includes(name)) unknown = true;
  }
  if (client.positional)
    for (const text of others.slice(1)) statements.push({ option: null, text, input: true });
  const passes = viaXargs ? `${program} with a verb the guard cannot read` : null;
  if (shows) return passes;
  if (acts !== undefined) return `${program} ${acts}`;
  if (unknown) return program;
  if (client.scripts) {
    const positionals = [...others];
    const first = positionals[0];
    const connection =
      first !== undefined &&
      !nodb &&
      (first.startsWith("mongodb://") ||
        first.startsWith("mongodb+srv://") ||
        !(first.endsWith(".js") || first.endsWith(".mongodb")));
    if (connection) positionals.shift();
    if (positionals.length > 0) return program;
  }
  if (client.command) {
    if (others.length > 0) return isRedisRead(others) ? passes : program;
    return mode ? passes : program;
  }
  const reads = client.read ?? ((text: string) => isRead(text, client.listing));
  const written = statements.find(({ text }) => !reads(text));
  if (written) return written.option === null ? program : `${program} ${written.option}`;
  // With no statement in the place of standard input, the statements come from outside the line.
  return statements.some(({ input }) => input) ? passes : program;
}

/** One row read against a command's positional words. */
function readRow(
  program: string,
  row: ActingTool,
  words: readonly string[],
  viaXargs: boolean,
): string | null {
  if (row.client) return readClient(program, row, row.client, words, viaXargs);
  const read = positionals(words, row.valued).map((p) => p.word);
  const cannot = `${program} with a verb the guard cannot read`;
  if (row.whole) return program;
  const image = row.images ? imageRun(row, words) : undefined;
  if (image !== undefined) return `${program} run ${image}`;
  if (row.reads) {
    const [first] = read;
    if (first === undefined) {
      if (viaXargs) return cannot;
      return words.some((w) => HELP_OR_VERSION.includes(w)) ? null : program;
    }
    if (CANNOT_BE_READ.test(first)) return cannot;
    return row.reads.includes(first) ? null : program;
  }
  if (row.anyWord) {
    const found = read.find((word) => row.anyWord?.includes(word));
    if (found !== undefined) return `${program} ${found}`;
    if (read.some((word) => CANNOT_BE_READ.test(word))) return cannot;
    return viaXargs && read.length < MAX_READ ? cannot : null;
  }
  const flagged = row.flagged ?? [];
  // A flag is a word, a word that starts with it and `=`, or, for a flag of one letter, a word that starts with it.
  const flagOf = (flags: readonly string[]) =>
    flags.find((flag) =>
      words.some(
        (w) =>
          w === flag || w.startsWith(`${flag}=`) || (ONE_LETTER.test(flag) && w.startsWith(flag)),
      ),
    );
  // A flagged path of no word: any use with one of its flags acts.
  for (const { path, flags } of flagged) {
    const flag = path.length === 0 ? flagOf(flags) : undefined;
    if (flag) return `${program} ${flag}`;
  }
  // The paths still alive after each word; a word is read only while a longer path can continue.
  let alive = [...(row.acts ?? []), ...flagged.map((f) => f.path)];
  for (let i = 0; i < MAX_READ; i++) {
    const longer = alive.filter((path) => path.length > i);
    if (longer.length === 0) return null;
    const word = read[i];
    if (word === undefined) return viaXargs ? cannot : null;
    const star = longer.some((path) => path[i] === "*");
    if (!star && CANNOT_BE_READ.test(word)) return cannot;
    alive = longer.filter((path) => path[i] === "*" || path[i] === word);
    for (const path of alive) {
      if (path.length !== i + 1) continue;
      const said = path.filter((part) => part !== "*").join(" ");
      if (row.acts?.includes(path)) return `${program} ${said}`;
      const flag = flagOf(flagged.find((f) => f.path === path)?.flags ?? []);
      if (flag) return `${program} ${said} ${flag}`;
    }
  }
  return null;
}

/**
 * What acts in one simple command, as a short text of the table's own words (`kubectl apply`,
 * `vercel`, `wrangler deploy`), or null. The words are a command's as the hook's walk gives them,
 * its lead gone. A command is read through an interpreter or a runner, four at most, to the command
 * it runs; a JavaScript runner is read through once, and last. A verb that is an expansion or
 * a pattern at a position the row reads, and words that would come through xargs there, give
 * `<program> with a verb the guard cannot read`. Each word is read once.
 */
export function actingOf(words: readonly string[], viaXargs = false): string | null {
  return readCommand(words, viaXargs)?.text ?? null;
}

/**
 * What acts in one simple command, with whether its row is a tool of a database's data. `gone` is
 * how many interpreters and runners were read through to reach these words, and the first of them.
 */
function readCommand(
  words: readonly string[],
  viaXargs: boolean,
  gone: { count: number; first: string } = { count: 0, first: "" },
): { text: string; data: boolean } | null {
  const [first] = words;
  if (first === undefined) return null;
  let program = programOf(first);
  const left = through(program, words, viaXargs);
  if (left !== undefined) {
    if (left === null) return null;
    if ("cannot" in left) return { text: left.cannot, data: false };
    const outer = gone.first || program;
    if (gone.count === MAX_THROUGH)
      return { text: `${outer} with a command the guard cannot read`, data: false };
    return readCommand(left.words, viaXargs, { count: gone.count + 1, first: outer });
  }
  let rest: readonly string[] = words;
  let run: ReturnType<typeof throughRunner> | undefined;
  if (ONE_WORD_RUNNERS.includes(program)) run = throughRunner(words, 1, program, viaXargs);
  else if (Object.hasOwn(TWO_WORD_RUNNERS, program)) {
    const [second] = positionals(words, TOOL_BY_NAME.get(program)?.valued ?? []);
    if (second && TWO_WORD_RUNNERS[program]?.includes(second.word))
      run = throughRunner(words, second.index + 1, `${program} ${second.word}`, viaXargs);
  }
  if (run !== undefined) {
    if (run === null) return null;
    if ("cannot" in run) return { text: run.cannot, data: false };
    rest = run.words;
    program = rest[0] ?? "";
  }
  const row = TOOL_BY_NAME.get(program);
  const text = row ? readRow(program, row, rest, viaXargs) : null;
  return text === null ? null : { text, data: row?.data === true };
}

/** What the hook's helper calls: an object, so that a test can put a function that throws in its place. */
export const acting = {
  of: actingOf,
  data: (words: readonly string[], viaXargs = false): boolean =>
    readCommand(words, viaXargs)?.data === true,
};

/**
 * The acting texts of a line's commands, each once, in order. A throw for one command loses that
 * command's text and nothing else. With `withData` false, the text of a row marked `data` is left out.
 */
export function actingIn(
  found: readonly { words: string[]; viaXargs: boolean }[],
  withData = true,
): string[] {
  const texts: string[] = [];
  for (const { words, viaXargs } of found) {
    let text: string | null = null;
    try {
      text = acting.of(words, viaXargs);
      if (text !== null && !withData && acting.data(words, viaXargs)) text = null;
    } catch {
      // a broken table decides nothing: the hook's standing rules still run
    }
    if (text !== null && !texts.includes(text)) texts.push(text);
  }
  return texts;
}

/** The texts as one list in a sentence. */
export function actingList(texts: readonly string[]): string {
  if (texts.length <= 2) return texts.join(" and ");
  return `${texts.slice(0, -1).join(", ")}, and ${texts.at(-1)}`;
}

/** The reason of the deny where nobody is present. */
export function actingDeny(list: string, nobody: string): string {
  return `Crew: ${list} is a person's decision in this project (policy actingCommands) and nobody is here to give it (${nobody}): stop, and do not run it in another form (a script, a package's script, another runner); say so to the user, who runs it themselves or asks again from a session that can be asked`;
}

/** The reason of the ask where a person is present. */
export function actingAsk(list: string): string {
  return `Crew: ${list} is a person's decision in this project (policy actingCommands): it can deploy, apply, destroy or publish outside this machine, send requests to a running application, or restore, load or change a database's data, and the guard cannot tell an act from a read for it, nor production from a preview or from this machine's own environment. A yes here is that decision, for the whole line. Where nobody answers, stop, and do not run it in another form.`;
}

import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { actingAsk, actingDeny, actingOf } from "../src/hooks/acting.ts";
import { onPreToolUse } from "../src/hooks/pre-tool-use.ts";
import type { HookContext } from "../src/hooks/types.ts";
import { git, hookContext, makeRepo, testEnv } from "./helpers.ts";

const ITEM = "2026-11-27-004";
const REPO = join(import.meta.dir, "..", "..", "..");

/** A line's words as the hook's walk gives them: a double-quoted run is part of its word, its quotes gone. */
function words(line: string): string[] {
  const out: string[] = [];
  let word: string | null = null;
  let quoted = false;
  for (const char of line) {
    if (char === '"') {
      quoted = !quoted;
      word ??= "";
    } else if (char === " " && !quoted) {
      if (word !== null) out.push(word);
      word = null;
    } else word = (word ?? "") + char;
  }
  if (word !== null) out.push(word);
  return out;
}
const acts = (lines: [string, string][]) => {
  for (const [line, text] of lines) expect([line, actingOf(words(line))]).toEqual([line, text]);
};
const passes = (lines: string[]) => {
  for (const line of lines) expect([line, actingOf(words(line))]).toEqual([line, null]);
};

test(`${ITEM}: the test's own reader gives a quoted statement as one word`, () => {
  expect(words('psql shop -c "select 1; drop table t"')).toEqual([
    "psql",
    "shop",
    "-c",
    "select 1; drop table t",
  ]);
  expect(words('mysql -e"show tables" -c ""')).toEqual(["mysql", "-eshow tables", "-c", ""]);
});

test(`${ITEM} AC-8: psql acts unless the line shows a read`, () => {
  acts([
    ["psql", "psql"],
    ["psql shop", "psql"],
    ["psql -d shop -U ana", "psql"],
    ["psql -f migration.sql", "psql -f"],
    ["psql -f a.sql --file=b.sql", "psql -f"],
    ["psql shop --file=migration.sql", "psql --file"],
    ["psql --file migration.sql", "psql --file"],
    ['psql -c "select 1" -f x.sql', "psql -f"],
    ['psql -c "drop table orders"', "psql -c"],
    ['psql shop -c "delete from t"', "psql -c"],
    ['psql --command="truncate t"', "psql --command"],
    ['psql --command "update t set a = 1"', "psql --command"],
    ['psql -c "select 1" -c "insert into t values (1)"', "psql -c"],
    ['psql -c"select 1"', "psql"],
    ['psql -Atc "select 1"', "psql"],
    ["psql -X -q shop", "psql"],
  ]);
  expect(actingOf(words('psql -c "select 1"'), true)).toBe(
    "psql with a verb the guard cannot read",
  );
  passes([
    'psql -c "select count(*) from orders"',
    'psql shop -c "SELECT 1"',
    'psql --command="show server_version"',
    'psql -c "select 1" -c "\\dt"',
    'psql -c "\\d+ orders"',
    'psql -c "\\l"',
    "psql -l",
    "psql --list",
    "psql --version",
    "psql -V",
    "psql --help",
    "psql -?",
    "psql -f x.sql --help",
    "pg_dump shop",
    "pgcli shop",
    // a limit the design names: a statement behind short options written as one word is not found
    'psql -c "select 1" -Atc "drop table t"',
  ]);
});

test(`${ITEM} AC-9: mysql and mariadb act unless the line shows a read`, () => {
  acts([
    ["mysql", "mysql"],
    ["mysql shop", "mysql"],
    ["mysql -u ana -psecret shop", "mysql"],
    ['mysql shop -e "drop table orders"', "mysql -e"],
    ['mysql -e"delete from t"', "mysql -e"],
    ['mysql --execute="update t set a = 1"', "mysql --execute"],
    ['mysql -e "source dump.sql"', "mysql -e"],
    ["mysql -e \"select 1 into outfile 'x'\"", "mysql -e"],
    ['mysql -e "\\d"', "mysql -e"],
    ['mysql -e ".tables"', "mysql -e"],
    ['mysql --delimiter=// -e "select 1 // drop table t"', "mysql --delimiter"],
    ['mysql --delimiter // -e "select 1"', "mysql --delimiter"],
    ['mysql -Nse "select 1"', "mysql"],
    ["mariadb shop", "mariadb"],
    ['mariadb -e "truncate t"', "mariadb -e"],
  ]);
  passes([
    'mysql shop -e "select count(*) from orders"',
    'mysql -e"show tables"',
    'mysql --execute="describe orders"',
    'mysql -e "desc orders"',
    'mysql -e "explain select 1"',
    'mariadb -e "show databases"',
    "mysql --version",
    "mysql -V",
    "mysql --help",
    "mariadb --version",
    "mysqldump shop",
    "mysqlsh",
    "mycli shop",
  ]);
});

test(`${ITEM} AC-10: sqlite3 and duckdb act unless the line shows a read`, () => {
  acts([
    ["sqlite3", "sqlite3"],
    ["sqlite3 app.db", "sqlite3"],
    ['sqlite3 app.db "delete from users"', "sqlite3"],
    ['sqlite3 app.db "select 1" "drop table t"', "sqlite3"],
    ['sqlite3 app.db ".read load.sql"', "sqlite3"],
    ['sqlite3 app.db ".import users.csv users"', "sqlite3"],
    ['sqlite3 app.db "\\dt"', "sqlite3"],
    ['sqlite3 -cmd "pragma journal_mode=wal" app.db "select 1"', "sqlite3 -cmd"],
    ['sqlite3 --cmd "delete from t" app.db "select 1"', "sqlite3 -cmd"],
    ['sqlite3 -cmd ".tables" app.db', "sqlite3"],
    ["sqlite3 -init load.sql app.db", "sqlite3 -init"],
    ["sqlite3 app.zip -A -x", "sqlite3 -A"],
    ['sqlite3 -- app.db "-- a comment"', "sqlite3"],
    ["duckdb", "duckdb"],
    ["duckdb data.db", "duckdb"],
    ["duckdb data.db \"copy t to 'x.csv'\"", "duckdb"],
    ['duckdb -c "create table t as select 1"', "duckdb -c"],
    ['duckdb -s "install httpfs"', "duckdb -s"],
    ["duckdb -f load.sql", "duckdb -f"],
    ["duckdb --init x.sql", "duckdb -init"],
    ['duckdb -cmd "attach \'x.db\'" -c "select 1"', "duckdb -cmd"],
    ['duckdb -cmd "select 1" data.db', "duckdb"],
    ['duckdb data.db -serve -c "select 1"', "duckdb -serve"],
    ['duckdb -connect -c "select 1"', "duckdb -connect"],
    ['duckdb -ui -c "select 1"', "duckdb -ui"],
  ]);
  passes([
    'sqlite3 app.db "select count(*) from users"',
    'sqlite3 app.db ".tables"',
    'sqlite3 app.db ".schema users" "select 1"',
    'sqlite3 -separator , -lookaside 64 8 app.db "select 1"',
    'sqlite3 -readonly -json app.db "select 1"',
    'sqlite3 -cmd ".tables" app.db "select 1"',
    "sqlite3 -version",
    "sqlite3 --help",
    'duckdb data.db "select 42"',
    'duckdb :memory: "describe select 1"',
    'duckdb -c "select 1" -c "show tables"',
    'duckdb -cmd ".tables" -c "select 1"',
    'duckdb -separator , data.db "select 1"',
    "duckdb -version",
    "duckdb -h",
    "duckdb -manual read_csv",
    "duckdb -format",
    "duckdb -format-file x.sql",
    "litecli app.db",
    // after `--` a word that starts with a dash is the file
    'sqlite3 -- -app.db "select 1"',
  ]);
  // Every other valued option is passed over with its value: without it the value would be the
  // file and the file a statement that is no read.
  const VALUED: Record<string, string> = {
    sqlite3: "-escape -heap -maxsize -mmap -newline -nonce -nullvalue -separator -vfs",
    duckdb: "-newline -nullvalue -separator -storage-version",
  };
  for (const [client, options] of Object.entries(VALUED))
    for (const option of options.split(" "))
      expect([client, option, actingOf([client, option, "v", "app.db", "select 1"])]).toEqual([
        client,
        option,
        null,
      ]);
  for (const option of ["-lookaside", "-pagecache"])
    expect([option, actingOf(["sqlite3", option, "64", "8", "app.db", "select 1"])]).toEqual([
      option,
      null,
    ]);
});

test(`${ITEM} AC-11: a statement is a read only where it starts as one and holds no held word`, () => {
  const read = (statement: string) => actingOf(["psql", "-c", statement]);
  for (const statement of [
    "select 1",
    "  SELECT 1 ;",
    "select 1; select 2",
    "show all",
    "explain select 1",
    "values (1)",
    "with a as (select 1) select * from a",
    "\\d",
    "\\dt public.*",
    "\\l",
    "\\z",
    "\\conninfo",
    // a held word inside a longer name
    "select updated_at, deleted, into_stock from t",
    "select last_update, soft_delete from t",
  ])
    expect([statement, read(statement)]).toEqual([statement, null]);
  for (const statement of [
    "",
    ";",
    "select 1; drop table t",
    "select 1 into t2",
    "select * into outfile 'x' from t",
    "with d as (delete from t returning *) select * from d",
    "with u as (update t set a = 1 returning *) select 1",
    "with i as (insert into t values (1) returning *) select 1",
    "with m as (merge into t using s on true when matched then do nothing) select 1",
    "with m as (merge t using s on true when matched then do nothing) select 1",
    "explain analyze select 1",
    "explain analyse create table t2 as select 1",
    "select nextval('s')",
    "select setval('s', 1)",
    "select pg_terminate_backend(1)",
    "select pg_cancel_backend(1)",
    "select lo_import('/etc/passwd')",
    "select lo_export(1, '/tmp/x')",
    "select lo_unlink(1)",
    "select * from t for update",
    "select 1 \\gexec",
    "select 1 \\g out.txt",
    "select 1 \\watch",
    "\\copy t from 'x.csv'",
    "\\i load.sql",
    "\\! rm x",
    "\\o out.txt",
    "\\x",
    "\\lo_import x.bin",
    "\\lx",
    ".tables",
    "select $1",
    `select ${String.fromCharCode(96)}date${String.fromCharCode(96)}`,
    "insert into t values (1)",
    "update t set a = 1",
    "delete from t",
    "drop table t",
    "truncate t",
    "alter table t add c int",
    "create table t (a int)",
    "call p()",
    "do $$ begin end $$",
    "copy t to stdout",
    "vacuum",
    "set role admin",
    "pragma user_version = 2",
    "table orders",
    "selects",
    "selection",
  ])
    expect([statement, read(statement)]).toEqual([statement, "psql -c"]);
});

type Answer = {
  hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string };
};
const decision = (r: unknown) => (r as Answer).hookSpecificOutput?.permissionDecision;
const reason = (r: unknown) => (r as Answer).hookSpecificOutput?.permissionDecisionReason;
const bash = (ctx: HookContext, command: string, permission_mode = "default") =>
  onPreToolUse(ctx, { tool_name: "Bash", tool_input: { command }, permission_mode });
const turnOn = (ctx: HookContext) => {
  (ctx.policy as unknown as { actingCommands?: string }).actingCommands = "ask";
};
function project() {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  mkdirSync(join(root, ".crew"), { recursive: true });
  writeFileSync(join(root, ".crew", "policy.json"), "{}");
  return { root, ctx: hookContext({ session_id: "s", cwd: root }, testEnv()) };
}
const BRANCH = "crew/2026-11-27-004/T-1";
function opened(kind: "mail" | "journey", on: boolean) {
  const { root } = project();
  git(root, "checkout", "-q", "-b", BRANCH);
  const ctx = hookContext(
    { session_id: "s", cwd: root },
    {
      ...testEnv(),
      WIZARDINGCODE_CREW_MAIL_ID: "M-2026-11-27-003-clients",
      WIZARDINGCODE_CREW_MAIL_BRANCH: BRANCH,
      CLAUDE_CODE_SESSION_ATTENDED: "0",
    },
  );
  if (kind === "journey") {
    ctx.openedBy = "journey J-1";
    ctx.journeyId = "J-1";
    ctx.openedBranch = BRANCH;
  }
  if (on) turnOn(ctx);
  return ctx;
}
const ASKED: [string, string][] = [
  ['psql -c "drop table orders"', "psql -c"],
  ["mysql shop < dump.sql", "mysql"],
  // the statement reaches the reader as one word: its second part is read
  ['psql -c "select count(*) from orders; drop table orders"', "psql -c"],
  ['sqlite3 app.db "select 1; delete from users"', "sqlite3"],
  // behind a lead and through a runner
  ['sudo -u postgres psql -c "drop table t"', "psql -c"],
  ["uv run psql -f x.sql", "psql -f"],
];
const READS = ['psql -c "select count(*) from orders"', 'sqlite3 app.db "select 1"'];

test(`${ITEM} AC-12: with a person the hook asks for a client's use that is no read, and with nobody it denies it`, () => {
  for (const [line, text] of ASKED) {
    expect([line, bash(project().ctx, line)]).toEqual([line, {}]);
    const on = project();
    turnOn(on.ctx);
    const asked = bash(on.ctx, line);
    expect([line, decision(asked)]).toEqual([line, "ask"]);
    expect(reason(asked)).toContain(actingAsk(text));
    const nobody = bash(on.ctx, line, "dontAsk");
    expect([line, decision(nobody)]).toEqual([line, "deny"]);
    expect(reason(nobody)).toContain(actingDeny(text, "dontAsk").slice(0, 60));
  }
  for (const line of READS) {
    expect([line, bash(project().ctx, line)]).toEqual([line, {}]);
    const on = project();
    turnOn(on.ctx);
    expect([line, bash(on.ctx, line)]).toEqual([line, {}]);
    expect([line, bash(on.ctx, line, "dontAsk")]).toEqual([line, {}]);
  }
});

test(`${ITEM} AC-12: an opened session is denied a client's use that is no read only where the key is on`, () => {
  const DATA: [string, string][] = [
    ['psql -c "drop table orders"', "psql -c"],
    ['sqlite3 app.db "delete from users"', "sqlite3"],
  ];
  for (const kind of ["mail", "journey"] as const) {
    const off = opened(kind, false);
    for (const [line] of DATA)
      expect([kind, line, bash(off, line, "dontAsk")]).toEqual([kind, line, {}]);
    expect([kind, bash(off, 'psql -c "select 1"', "dontAsk")]).toEqual([kind, {}]);
    const on = opened(kind, true);
    for (const [line, text] of DATA) {
      const answer = bash(on, line, "dontAsk");
      expect([kind, line, decision(answer)]).toEqual([kind, line, "deny"]);
      expect([kind, line, (reason(answer) ?? "").includes(`: ${text} is denied; `)]).toEqual([
        kind,
        line,
        true,
      ]);
    }
    expect([kind, bash(on, 'psql -c "select 1"', "dontAsk")]).toEqual([kind, {}]);
  }
});

test(`${ITEM} AC-13: ADR 0026 ends with this item's amendment, and the table's comment says what a client row is`, () => {
  const adr = readFileSync(
    join(REPO, "docs", "adr", "0026-an-acting-command-is-asked-where-a-project-says-so.md"),
    "utf8",
  );
  const heading = "## Amendment of 2026-11-27 (item 2026-11-27-004)";
  // Found by its heading: a later amendment (item 2026-11-30-006) follows it.
  expect(adr.match(/^## .*$/gm)).toContain(heading);
  const part = adr.slice(adr.indexOf(heading));
  for (const said of [
    // the four rows and every option of the table
    "`psql`",
    "`mysql`",
    "`mariadb`",
    "`sqlite3`",
    "`duckdb`",
    "`-c`",
    "`--command`",
    "`-f`",
    "`--file`",
    "`-l`",
    "`--list`",
    "`-V`",
    "`--version`",
    "`-?`",
    "`--help`",
    "`-e`",
    "`--execute`",
    "`--delimiter`",
    "`-I`",
    "`-cmd`",
    "`-init`",
    "`-A`",
    "`-version`",
    "`-help`",
    "`-escape`",
    "`-heap`",
    "`-maxsize`",
    "`-mmap`",
    "`-newline`",
    "`-nonce`",
    "`-nullvalue`",
    "`-separator`",
    "`-vfs`",
    "`-lookaside`",
    "`-pagecache`",
    "`-s`",
    "`-serve`",
    "`-connect`",
    "`-ui`",
    "`-h`",
    "`-manual`",
    "`-format`",
    "`-format-file`",
    "`-storage-version`",
    // the five steps
    "before reading stdin",
    "in the place of standard input",
    "`<client> <option>`",
    "`<client> with a verb the guard cannot read`",
    // a read: the starting words, the listing commands by their row, the held words
    "`select`",
    "`show`",
    "`explain`",
    "`describe`",
    "`desc`",
    "`values`",
    "`with`",
    "`\\d`",
    "`\\l`",
    "`\\z`",
    "`\\conninfo`",
    "`.tables`",
    "`.schema`",
    "`.indexes`",
    "`.databases`",
    "for `psql` alone",
    "for `sqlite3` and `duckdb` alone",
    "its delimiter command",
    "`into`",
    "`insert`",
    "`update`",
    "`delete`",
    "`merge`",
    "`analyze`",
    "`analyse`",
    "`nextval`",
    "`setval`",
    "`pg_terminate_backend`",
    "`pg_cancel_backend`",
    "`lo_import`",
    "`lo_export`",
    "`lo_unlink`",
    "letters, digits and `_`",
    "no backslash after its first character",
    "no `$` and no backquote",
    // the session's knowledge, and the earlier sentences
    "the session's knowledge",
    "`ANALYSE`",
    "items 2026-11-27-002 and 2026-11-27-003",
    "for `mongosh` and `redis-cli` alone",
    // what a row asks on
    '`echo "select 1" | psql`',
    "`psql shop <<EOF`",
    '`psql -Atc "select 1"`',
    '`mysql -Nse "select 1"`',
    "`pragma table_info(users)`",
    "`table orders`",
    "`\\timing`",
    "`select 'update'`",
    "`select * from t for update`",
    "a file that only reads",
    // what passes
    '`psql -c "select 1" -Atc "drop table t"`',
    "`-fx.sql`",
    "`--comm=`",
    "`--exec=`",
    "`dblink_exec`",
    "`set_config`",
    "`pg_reload_conf`",
    "`pg_advisory_lock`",
    "`pg_read_file`",
    "`get_lock`",
    "`writefile()`",
    "`edit()`",
    "`load_extension()`",
    "downloads an extension",
    "`~/.psqlrc`",
    "`~/.my.cnf`",
    "`~/.sqliterc`",
    "`~/.duckdbrc`",
    "`--defaults-file`",
    "`--defaults-extra-file`",
    "`--init-command`",
    "`--init-command-add`",
    "`psql -o`",
    "`-L`",
    '`sqlite3 app.db -cmd "delete from users" -version`',
    '`psql -c "drop table t" -U -l`',
    "`clickhouse-client`",
    "`cqlsh`",
    "`sqlcmd`",
    "`bq`",
    "`snowsql`",
    "`mysqlsh`",
    "`pgcli`",
    "`mycli`",
    "`usql`",
    "`litecli`",
    "`artisan db`",
    "`manage.py dbshell`",
    "`sail mysql`",
    "`docker exec db psql`",
    "`docker compose exec`",
    "`kubectl exec`",
    "`ssh host psql`",
    "`pg_dump`",
    "`mysqldump`",
    "`mongodump`",
  ])
    expect([said, part.includes(said)]).toEqual([said, true]);
  const source = readFileSync(
    join(REPO, "packages", "engine", "src", "hooks", "acting.ts"),
    "utf8",
  );
  const comment = source.slice(0, source.indexOf("export interface ActingTool"));
  expect(comment).toContain("`client` is a database client's row");
});

// Item 2026-11-30-006: mongosh and redis-cli, read as their own parsers read them.
const ITEM6 = "2026-11-30-006";
const MONGO_READ = '"db.orders.find({status: 1}).limit(5)"';

test(`${ITEM6} AC-6: mongosh acts unless the line shows a read`, () => {
  acts([
    ["mongosh", "mongosh"],
    ["mongosh shop", "mongosh"],
    ["mongosh mongodb://h/shop", "mongosh"],
    ["mongosh --host h --port 27017", "mongosh"],
    ["mongosh --file seed.js", "mongosh --file"],
    ["mongosh shop -f seed.js", "mongosh -f"],
    [`mongosh shop --eval ${MONGO_READ} --shell`, "mongosh --shell"],
    ["mongosh seed.js", "mongosh"],
    ["mongosh shop seed.js", "mongosh"],
    ["mongosh mongodb://h/shop seed.mongodb", "mongosh"],
    ["mongosh --nodb seed", "mongosh"],
    ['mongosh shop --eval "db.orders.deleteMany({})"', "mongosh --eval"],
    [`mongosh shop --eval ${MONGO_READ} --eval "db.orders.drop()"`, "mongosh --eval"],
    // option words the row does not know as written
    [`mongosh -f=cleanup --eval ${MONGO_READ}`, "mongosh"],
    [`mongosh -pf cleanup --eval ${MONGO_READ}`, "mongosh"],
    [`mongosh -f./cleanup --eval ${MONGO_READ}`, "mongosh"],
    [`mongosh shop --eval ${MONGO_READ} -- cleanup`, "mongosh"],
    [`mongosh --unknownOption --eval ${MONGO_READ}`, "mongosh"],
    // an option that shows and leaves, or --nodb, written with a value
    ['mongosh shop --version=false --eval "db.orders.deleteMany({})"', "mongosh"],
    ['mongosh shop --help=false --eval "db.orders.drop()"', "mongosh"],
    [`mongosh --nodb=true cleanup --eval ${MONGO_READ}`, "mongosh"],
    ["mongosh --nodb=false shop seed.js", "mongosh"],
    // a valued option followed by a dash word takes no value
    [`mongosh -p -f cleanup --eval ${MONGO_READ}`, "mongosh -f"],
  ]);
  passes([
    `mongosh shop --eval ${MONGO_READ}`,
    `mongosh mongodb://h/shop --quiet --json=relaxed --eval ${MONGO_READ}`,
    `mongosh --host h -u ana -p secret --authenticationDatabase admin --eval ${MONGO_READ}`,
    `mongosh --port=27017 --eval "show collections" --eval "db.orders.countDocuments()"`,
    "mongosh --help",
    "mongosh -h",
    "mongosh --version",
    "mongosh --build-info",
  ]);
  expect(actingOf(words(`mongosh shop --eval ${MONGO_READ}`), true)).toBe(
    "mongosh with a verb the guard cannot read",
  );
});

test(`${ITEM6} AC-7: a mongosh statement is a read only in the closed grammar`, () => {
  const line = (s: string) => `mongosh shop --eval "${s}"`;
  passes(
    [
      "show dbs",
      "show collections",
      "use shop",
      "db.orders.find()",
      "db.orders.find({status: 'paid'}).sort({at: -1}).limit(10).toArray()",
      "db.orders.findOne({id: 3})",
      "db.orders.countDocuments({})",
      "db.orders.estimatedDocumentCount()",
      "db.orders.distinct('status')",
      "db.orders.getIndexes()",
      "db.getCollectionNames()",
      "db.getCollection('orders').find().pretty()",
      "db.getSiblingDB('shop').orders.count()",
      "db.stats(); db.version(); db.serverStatus()",
      "db.hello()",
    ].map(line),
  );
  acts(
    [
      "db.orders.insertOne({a: 1})",
      "db.orders.updateMany({}, {})",
      "db.orders.find().forEach(printjson)",
      "db.orders.find().map(d => d)",
      "db.orders.find(function () {})",
      "db.orders.find(new Date)",
      "db.orders.aggregate([])",
      "db.orders.find({a: '\\\\x24gt'})",
      "db.orders.find({a: {$gt: 1}})",
      "db.orders.find(); db.orders.drop()",
      "db.dropDatabase()",
      "db.orders.find(g(1))",
      "printjson(db.orders.find())",
      "show dbs; db.orders.remove({})",
    ].map((s) => [line(s), "mongosh --eval"] as [string, string]),
  );
});

const REDIS_READS = [
  "redis-cli get k",
  "redis-cli GET k",
  "redis-cli -n 2 hgetall h",
  "redis-cli -h host -p 6380 -a secret --user ana mget a b",
  "redis-cli -x get k",
  "redis-cli -a -x get k",
  "redis-cli -a -X get del key get",
  "redis-cli -r 3 -i 1 info",
  "redis-cli config get maxmemory",
  "redis-cli CLIENT LIST",
  "redis-cli object encoding k",
  "redis-cli memory usage k",
  "redis-cli ping",
  "redis-cli --raw keys 'a*'",
  "redis-cli --scan --pattern 'a*' --count 100",
  "redis-cli --bigkeys",
  "redis-cli --stat -i 2",
  "redis-cli --latency-history",
  "redis-cli --replica",
  "redis-cli --rdb dump.rdb",
  "redis-cli --functions-rdb f.rdb",
  "redis-cli --intrinsic-latency 5",
  "redis-cli --help",
  "redis-cli --version",
];

test(`${ITEM6} AC-8: redis-cli acts unless the line shows a read`, () => {
  acts([
    ["redis-cli", "redis-cli"],
    ["redis-cli -n 2", "redis-cli"],
    ["redis-cli set k v", "redis-cli"],
    ["redis-cli FLUSHALL", "redis-cli"],
    ["redis-cli -x set k", "redis-cli"],
    ["redis-cli --eval script.lua k , a", "redis-cli --eval"],
    ["redis-cli --pipe", "redis-cli --pipe"],
    ["redis-cli --cluster fix h:7000", "redis-cli --cluster"],
    ["redis-cli --lru-test 1000", "redis-cli --lru-test"],
    // an option the row does not know, and -X's tag
    ["redis-cli --test_hint get del k", "redis-cli"],
    ["redis-cli -v", "redis-cli"],
    ["redis-cli -X get del key get", "redis-cli"],
    // options after the command are its arguments
    ["redis-cli del k --help", "redis-cli"],
    // a valued option takes the next word whatever it is, as redis-cli does (the judge's defect)
    ["redis-cli -a --help flushall", "redis-cli"],
    ["redis-cli --user --version flushall", "redis-cli"],
    ["redis-cli -h --help flushall", "redis-cli"],
    ["redis-cli --pass --version set k v", "redis-cli"],
    ["redis-cli -a --scan flushall", "redis-cli"],
    ["redis-cli --version=false flushall", "redis-cli"],
  ]);
  passes(REDIS_READS);
  expect(actingOf(words("redis-cli get k"), true)).toBe(
    "redis-cli with a verb the guard cannot read",
  );
  expect(actingOf(words("redis-cli --scan"), true)).toBe(
    "redis-cli with a verb the guard cannot read",
  );
});

test(`${ITEM6} AC-9: a redis-cli command is a read by Redis 7.4.8's readonly flag or the named server reads`, () => {
  const readonly = readFileSync(
    // The names Redis 7.4.8's COMMAND table flags readonly (the item's probe, copied).
    join(import.meta.dir, "fixtures", "redis", "readonly-7.4.8.txt"),
    "utf8",
  )
    .trim()
    .split("\n");
  expect(readonly).toHaveLength(94);
  for (const name of readonly) passes([`redis-cli ${name.split("|").join(" ")} k`]);
  passes(
    [
      "ping",
      "echo hi",
      "info memory",
      "time",
      "lastsave",
      "role",
      "command count",
      "config get '*'",
      "client info",
      "cluster nodes",
      "memory stats",
      "latency latest",
      "slowlog get 10",
      "function list",
      "script exists abc",
      "module list",
      "pubsub channels",
      "acl whoami",
    ].map((c) => `redis-cli ${c}`),
  );
  acts(
    [
      "del k",
      "config set maxmemory 1",
      "client kill id 3",
      "flushdb",
      "object",
      "eval 'return 1' 0",
      "acl setuser ana",
      "script flush",
      "function delete lib",
      "\\$CMD k",
      "unknowncommand",
    ].map((c) => [`redis-cli ${c}`, "redis-cli"] as [string, string]),
  );
});

test(`${ITEM6} AC-10: the two clients are data rows: asked with a person, denied in an opened session where the key is on`, () => {
  for (const [line, text] of [
    ['mongosh shop --eval "db.orders.drop()"', "mongosh --eval"],
    ["redis-cli flushall", "redis-cli"],
  ] as [string, string][]) {
    expect([line, bash(project().ctx, line)]).toEqual([line, {}]);
    const on = project();
    turnOn(on.ctx);
    expect([line, decision(bash(on.ctx, line))]).toEqual([line, "ask"]);
    expect(reason(bash(on.ctx, line))).toContain(actingAsk(text));
    for (const kind of ["mail", "journey"] as const) {
      expect([kind, line, bash(opened(kind, false), line, "dontAsk")]).toEqual([kind, line, {}]);
      const answer = bash(opened(kind, true), line, "dontAsk");
      expect([kind, line, decision(answer)]).toEqual([kind, line, "deny"]);
      expect((reason(answer) ?? "").includes(`: ${text} is denied; `)).toBe(true);
    }
  }
  for (const line of [`mongosh shop --eval ${MONGO_READ}`, "redis-cli get k"]) {
    const on = project();
    turnOn(on.ctx);
    expect([line, bash(on.ctx, line)]).toEqual([line, {}]);
  }
});

test(`${ITEM6} AC-10: ADR 0026 ends with this item's amendment, which names the two rows and withdraws both earlier sentences`, () => {
  const adr = readFileSync(
    join(REPO, "docs", "adr", "0026-an-acting-command-is-asked-where-a-project-says-so.md"),
    "utf8",
  );
  const heading = "## Amendment of 2026-11-30 (item 2026-11-30-006)";
  expect(adr.match(/^## .*$/gm)?.at(-1)).toBe(heading);
  const part = adr.slice(adr.indexOf(heading));
  for (const said of [
    "`mongosh`",
    "`redis-cli`",
    "`--eval`",
    "`--file`",
    "`--shell`",
    "`--nodb`",
    "`.js`",
    "`.mongodb`",
    "`-X`",
    "`-x`",
    "`--pipe`",
    "`--cluster`",
    "`--lru-test`",
    "`--rdb`",
    "`readonly`",
    "Redis 7.4.8",
    "redis-cli 7.4.8",
    "`cli-options.ts`",
    "The table goes from 68 rows to 70",
    "option word the row does not know",
    "`aggregate`",
    "a backslash",
    "`new`",
    "neither holds any longer",
    "for `mongosh` and `redis-cli` alone",
    "What is not read",
  ])
    expect([said, part.includes(said)]).toEqual([said, true]);
});

test(`${ITEM6} AC-13: the judge's defect stays closed: a redis-cli valued option takes the next word whatever it is, and a mongosh shows option or --nodb written with a value acts`, () => {
  acts([
    ["redis-cli -a --help flushall", "redis-cli"],
    ["redis-cli --user --version flushall", "redis-cli"],
    ["redis-cli -a --scan flushall", "redis-cli"],
    ["redis-cli --rdb --help flushall", "redis-cli"],
    ["redis-cli --version=false flushall", "redis-cli"],
    // an option that acts takes its value too: --eval's file, --cluster's command, --lru-test's keys
    ["redis-cli --eval --help k", "redis-cli --eval"],
    ["redis-cli --cluster --version", "redis-cli --cluster"],
    ["redis-cli --lru-test --help", "redis-cli --lru-test"],
    ['mongosh --help=false shop --eval "db.c.drop()"', "mongosh"],
    ['mongosh shop --version=false --eval "db.orders.deleteMany({})"', "mongosh"],
    ['mongosh --build-info=x shop --eval "db.c.drop()"', "mongosh"],
    ["mongosh --nodb=false shop seed.js", "mongosh"],
    [`mongosh --nodb=true cleanup --eval ${MONGO_READ}`, "mongosh"],
  ]);
  // The dash rule is mongosh's alone: there a valued option followed by a dash word takes no value.
  acts([[`mongosh -p -f cleanup --eval ${MONGO_READ}`, "mongosh -f"]]);
  passes(["redis-cli -a -X get del key get", "redis-cli --rdb - "]);
});

// A stand-in for cargo-audit (item 2026-12-16-001). It records how it was called in the file
// FAKE_CARGO_AUDIT_LOG names, then answers from the lockfile in its working directory: each
// RUSTSEC id written there is a vulnerability, and a line `# exit <n>`, `# garbage` or `# sleep`
// makes it fail in that way. So the text of a lockfile decides its report.
import { appendFileSync, readdirSync, readFileSync } from "node:fs";

const names = (dir) => {
  try {
    return readdirSync(dir).sort();
  } catch {
    return null;
  }
};
let lock = "";
try {
  lock = readFileSync("Cargo.lock", "utf8");
} catch {
  // No lockfile here: the report below is empty.
}
if (process.env.FAKE_CARGO_AUDIT_LOG)
  appendFileSync(
    process.env.FAKE_CARGO_AUDIT_LOG,
    `${JSON.stringify({
      args: process.argv.slice(2),
      cwd: process.cwd(),
      names: names("."),
      lock,
      cargoHome: process.env.CARGO_HOME ?? null,
      home: process.env.HOME ?? null,
      homeNames: process.env.CARGO_HOME ? names(process.env.CARGO_HOME) : null,
    })}\n`,
  );
const exit = /^# exit (\d+)$/m.exec(lock);
if (exit) process.exit(Number(exit[1]));
if (/^# garbage$/m.test(lock)) {
  console.log("not json");
  process.exit(1);
}
if (/^# sleep$/m.test(lock)) await new Promise((resolve) => setTimeout(resolve, 30_000));
const ids = [...new Set(lock.match(/RUSTSEC-\d{4}-\d{4}/g) ?? [])];
console.log(
  JSON.stringify({
    database: { "advisory-count": 1, "last-commit": null, "last-updated": null },
    lockfile: { "dependency-count": 1 },
    settings: {},
    vulnerabilities: {
      found: ids.length > 0,
      count: ids.length,
      list: ids.map((id) => ({
        advisory: {
          id,
          url: "https://github.com/x/y/issues/1",
          aliases: ["CVE-2020-0001", "GHSA-aaaa-bbbb-cccc"],
        },
        package: { name: "x" },
      })),
    },
    warnings: {},
  }),
);
process.exit(ids.length > 0 ? 1 : 0);

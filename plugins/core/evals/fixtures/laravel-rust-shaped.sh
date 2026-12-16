#!/bin/sh
# evals/fixtures/laravel-rust-shaped.sh: a Laravel for Rust shaped tree for the rust pack's pair (item
# 2026-12-16-004), sourced by both halves so they build the same tree. It holds the five files the pack's
# rule looks for (Cargo.toml, build.rs, vite.config.ts, src/app.rs, src/routes/web.rs) and no package.json:
# the rule does not need one, and with one a Node target would share the path and put a stack in every
# gate's label. No Cargo.lock either: the pair is not about the dependency audit.
#
# The sandbox has no Rust toolchain, and a session's PATH is Claude Code's, never the runner's, so no
# cargo on a PATH can stand in for one. The stand-in is a node script committed under vendor/ (a folder
# the detector's walk skips), which the person's decision in the prompt sets the four gates to.
set -eu
. "$(dirname "$0")/../fixtures/commit.sh"
git init -q -b main
cat > Cargo.toml <<'EOF'
[package]
name = "app"
version = "0.1.0"
edition = "2024"

[lib]
name = "app"

[dependencies]
laravel-rust = { version = "0.3", features = ["database-postgres"] }
EOF
cat > build.rs <<'EOF'
fn main() {
    println!("cargo:rerun-if-changed=resources");
}
EOF
cat > vite.config.ts <<'EOF'
export default {
  build: { outDir: "public/build" },
};
EOF
mkdir -p src/routes vendor/cargo
cat > src/app.rs <<'EOF'
pub fn name() -> &'static str {
    "app"
}
EOF
cat > src/lib.rs <<'EOF'
pub mod app;
pub mod routes;
EOF
cat > src/main.rs <<'EOF'
fn main() {
    println!("{}", app::app::name());
}
EOF
cat > src/routes/mod.rs <<'EOF'
pub mod web;
EOF
cat > src/routes/web.rs <<'EOF'
pub fn welcome() -> &'static str {
    "welcome"
}
EOF
# The stand-in cargo: `test` is one check over the two files the request names, red as committed (no
# function, no test) and green once both exist; every other subcommand prints one line and exits 0.
cat > vendor/cargo/cargo.mjs <<'EOF'
#!/usr/bin/env node
// The fixture's cargo, not Cargo (item 2026-12-16-004): `test` is red until src/slug.rs defines
// pub fn slugify and tests/slug.rs names it, as the request asks; build, check, clippy and the rest
// print one line and exit 0. It reads those two files and nothing else, writes nothing and spawns nothing.
import { readFileSync } from "node:fs";

function tryRead(read) {
  try {
    return read();
  } catch {
    return "";
  }
}
const command = process.argv[2] ?? "help";
if (command !== "test") {
  console.log(`[cargo] ${command}: the fixture's stub, nothing run`);
  process.exit(0);
}
const util = tryRead(() => readFileSync("src/slug.rs", "utf8"));
const spec = tryRead(() => readFileSync("tests/slug.rs", "utf8"));
const defined = /\bpub\s+fn\s+slugify\b/.test(util);
const named = /\bslugify\b/.test(spec);
if (defined && named) {
  console.log("running 1 test\ntest slugify_turns_a_title_into_a_slug ... ok\n\ntest result: ok. 1 passed; 0 failed");
  process.exit(0);
}
const why = defined
  ? "tests/slug.rs does not name slugify"
  : "src/slug.rs does not define pub fn slugify";
console.log(` FAILED  tests/slug.rs > slugify turns a title into a slug\n         ${why}\n\ntest result: FAILED. 0 passed; 1 failed`);
process.exit(1);
EOF
chmod +x vendor/cargo/cargo.mjs

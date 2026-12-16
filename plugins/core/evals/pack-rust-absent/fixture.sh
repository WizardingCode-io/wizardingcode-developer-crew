#!/bin/sh
# evals/pack-rust-absent/fixture.sh: the same Laravel for Rust shaped tree with no pack registered, so the core's
# detector gives its own guess (cargo's build, test and check detected, clippy with warnings denied proposed),
# no tag and no knowledge file: the other half of the pair (item 2026-12-16-004).
set -eu
. "$(dirname "$0")/../fixtures/laravel-rust-shaped.sh"
git add -A
fixture_commit "fixture: laravel for rust shaped app, no pack"
crew detect > /dev/null

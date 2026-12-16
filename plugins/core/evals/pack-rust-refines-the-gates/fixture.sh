#!/bin/sh
# evals/pack-rust-refines-the-gates/fixture.sh: the Laravel for Rust shaped tree with the repository's rust pack
# registered before the profile is detected, so the pack's rule refines the lint gate (proposed, with the pack's
# name) and tags the target laravel-rust (item 2026-12-16-004). The pack comes from the repository the runner
# names; a missing variable or manifest stops the scaffold rather than silently scaffolding the absent case.
set -eu
. "$(dirname "$0")/../fixtures/laravel-rust-shaped.sh"
# The repository: the runner's variable, or the helper on the PATH the kit keeps (it strips the rest).
REPO="${WIZARDINGCODE_CREW_REPO:-$(wizardingcode-crew-repo 2>/dev/null || true)}"
if [ -z "$REPO" ] || [ ! -f "$REPO/packs/rust/pack.json" ]; then
  echo "pack-rust-refines-the-gates: WIZARDINGCODE_CREW_REPO (or the wizardingcode-crew-repo helper on PATH) must name the repository, its packs/rust/pack.json is missing (run through bun scripts/eval.ts)" >&2
  exit 1
fi
printf '.packs/\n' > .gitignore
git add -A
fixture_commit "fixture: laravel for rust shaped app, the pack registered"
# The pack after the commit, so no profile of the engine is committed; the refreshed detection applies its rule.
# The pack copied from the repository into the scaffold and registered there: the kit's sandbox lets the
# plugin read its own folder and the scaffold, not the repository beside them, and a registration whose
# files cannot be read is not served. Copied fresh at each scaffold, so it cannot drift from packs/.
mkdir -p .packs
cp -R "$REPO/packs/rust" .packs/rust
crew pack add .packs/rust > /dev/null
crew detect --refresh > /dev/null

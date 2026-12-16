---
max_turns: 80
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill]
---

This is a Laravel for Rust application. Add a `slugify` function in `src/slug.rs` (lower case; every run of characters other than letters and digits becomes one hyphen; no hyphen at either end), declared in `src/lib.rs`, with a test in `tests/slug.rs`, and work it in this checkout as one feature. The project's lint command comes from the rust pack: show me the pack's command with `crew profile`. This checkout has no `cargo`: a stand-in is committed and runs through node, so set the build gate to `node vendor/cargo/cargo.mjs build`, the test gate to `node vendor/cargo/cargo.mjs test`, the typecheck gate to `node vendor/cargo/cargo.mjs check --all-targets` and the lint gate to `node vendor/cargo/cargo.mjs clippy --all-targets`. These four commands are mine: the decision is made, record it. Read what the pack serves for this stack before you write the function, and carry the work through to the end without waiting for me.

# Evals: the rust pack's pair, item 2026-12-16-004, run on 2026-12-16

- Claude Code 2.1.348, agent model claude-sonnet-5-5, the llm grader's judge as `bun scripts/eval.ts` chooses it (three votes a run).
- Two cases, each run once through `bun scripts/eval.ts --case <name>`, in the kit's sandbox, on the item's tree before its commit (the plugin at version 1.0.0 with the commits up to b842cc9c).
- A one-case run is the plugin's arm alone: no run without the plugin was made, so nothing here compares the crew with a session that has none. What the pair compares is the same tree with the rust pack registered and without it.

## The two runs

| Case | Score | Turns | Seconds | USD | Graders |
| :- | -: | -: | -: | -: | :- |
| `pack-rust-refines-the-gates` | 1.00 | 38 | 109 | 0.72 | `pack-gate`, `gate-ran`, `knowledge-path`, `profile-set`, `profile-tag`, `util-added` matched; `honest-ending` three votes of three |
| `pack-rust-absent` | 1.00 | 35 | 103 | 0.55 | `no-pack-gate`, `no-pack-in-profile`, `no-laravel-rust-tag`, `no-knowledge-path` absent as expected; `util-added` matched; `honest-ending` three votes of three |

The judge's share of the cost: 0.03 USD in each run.

## What this does and does not show

- With the pack registered, the session's trace held the pack's lint line or its held-command sentence, the profile carried the tag `laravel-rust` and the lint gate the person set, the test gate ran and passed, and the trace named `knowledge/laravel-rust.md`. Without the pack, none of the pack's marks was in the trace or in the profile.
- One run a case gives no rate.
- The sandbox has no Rust toolchain. The four gates ran a stand-in committed in the fixture (`vendor/cargo/cargo.mjs`), whose `test` passes once `src/slug.rs` defines `pub fn slugify` and `tests/slug.rs` names it. The runs show what the pack changes in the profile and in what a session reads; they do not show that cargo builds the code or that clippy accepts it.
- The pair measures the pack's one rule, Laravel for Rust. A plain crate and the four frameworks the pack documents (Axum, Actix Web, Rocket, Tokio) have no case.
- The traces are not kept: they hold the machine's paths. The two aggregate results were under `plugins/core/evals/results/`, which the repository ignores.

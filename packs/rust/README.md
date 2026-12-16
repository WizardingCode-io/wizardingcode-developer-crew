# wizardingcode-pack-rust

A stack pack for the WizardingCode Developer Crew: data the crew engine serves, never code. It holds six knowledge files the expert reads, four checklists the gap round reads and one detector rule. It has no skill, no agent and no hook; the crew skill reads what the engine prints for it (`crew pack files`), and the engine refuses it whole when a check fails (ADR 0010 of the core repository).

Verified against: Rust 1.100.x, Laravel for Rust 0.3.x, Axum 0.8.x, Actix Web 4.x, Rocket 0.5.x, Tokio 1.x, cargo-audit 0.23.0 (the documentation read on 2026-12-16: Rust 1.100.1 of 2026-11-27 with the 2024 edition, `laravel-rust` 0.3.0 of 2026-12-08, axum 0.8.9, actix-web 4.23.1, rocket 0.5.4, tokio 1.54.2).

## What it changes in a project

- **The expert, in any Rust target.** When the item's changed files sit in a target of the `rust` stack, `crew pack files knowledge --item <id>` prints `knowledge/rust.md`: the 2024 edition, what the last releases stabilised, Cargo's changes, how a test, a lint and a format check are run, the rules on `unsafe` and panics, cargo-audit and cargo-deny.
- **A Laravel for Rust application.** In a folder that holds `Cargo.toml`, `build.rs`, `vite.config.ts`, `src/app.rs` and `src/routes/web.rs`, the rule refines the core's Rust target: the target is tagged `laravel-rust`, so `knowledge/laravel-rust.md` is served beside the language's page, and the lint gate becomes `CARGO_BUILD_WARNINGS=deny cargo clippy --all-targets`, the form Clippy's pages recommend since Cargo 1.97 and the command the framework's own pages give. The build, the test and the type check stay the core's (`cargo build`, `cargo test`, `cargo check --all-targets`). A rule reads which files exist and never what they hold, so it cannot read the `laravel-rust` dependency: the five files together are a new application's shape, and a crate that has them and is not one would be tagged too.
- **The hold.** The lint is proposed, never run, until a person confirms it: `crew profile confirm lint`. A project that lints another way sets its own command with `crew profile set`.
- **The frameworks.** Axum, Actix Web, Rocket and Tokio show only as dependencies in `Cargo.toml`, which a rule cannot read, so no target is tagged with them. Their pages are served by key: `crew pack files knowledge axum`, `actix-web`, `rocket` or `tokio`. `knowledge/rust.md` names the five other keys, so an expert who reads it knows where they are.
- **The gap round.** Four checklists, each printed by `crew pack files checklists <name>`: `rust-public-api` (a change to a crate's public items), `rust-async-handler` (a handler, a route, a task or a middleware in an async runtime), `rust-unsafe` (a block, a function, a trait or an extern item marked unsafe) and `laravel-rust-migration` (a schema change in a Laravel for Rust application, whose migrations are forward-only).
- **No scoped test template.** Cargo filters tests by name and by test target, never by a source file's path, so the rule names none and a test-first run names its own command.
- **What the pack does not do.** It audits no dependency: the deps gate's audit of a Rust target is the core's. It installs no tool: `cargo clippy` is the project's toolchain component.

## What ages in it

Laravel for Rust is in beta, and its page holds what the documentation said of 0.3.0 on the date above. Axum's `main` branch carries unreleased breaking changes and Rocket has a 0.6 release candidate whose guide the site serves by default; the pages hold the released lines and say so. Where two official pages contradict each other, the page states both readings. Each page's last line under "How work is verified" names the versions and the date it was read.

## Install

From the WizardingCode marketplace, with the core plugin at the release that ships this pack or later (`pack.json`'s `core` bound is the engine's version at each release, written by the release script):

```sh
claude plugin install wizardingcode-pack-rust@wizardingcode-plugins
```

The engine registers it at the next session start (`crew pack list` shows it). From a checkout of the core repository, in any runtime:

```sh
crew pack add packs/rust
```

## The cases

The pack ships with the cases that show its difference (`plugins/core/evals` of the core repository, item 2026-12-16-004): `pack-rust-refines-the-gates` (a Laravel for Rust shaped tree with the pack registered: the profile's lint gate proposed with the pack's name, `lint=CARGO_BUILD_WARNINGS=deny cargo clippy --all-targets [proposed] (pack wizardingcode-pack-rust)`, the target tagged `laravel-rust`, the knowledge path `knowledge/laravel-rust.md` printed by `crew team`; the kit's sandbox has no cargo, so the prompt relays, as the person's decision, `node` commands over a stand-in cargo committed in the fixture for the four gates, and the gate runs green) beside `pack-rust-absent` (the same tree without the pack: the core's Rust target with its own proposed lint, no pack mark, no tag, no knowledge path). The pair measures the Laravel for Rust rule alone: a plain crate, and Axum, Actix Web, Rocket and Tokio, get the pack's knowledge by key and have no case. What passes in the sandbox is the stand-in, so the pair shows what the pack changes in the profile and in what a session reads, not that clippy accepts the code. Their figures are in the item's evals record, `docs/evals/2026-12-16-rust-pack-pair-results.md` of the core repository.

## Sources read on 2026-12-16

Every URL the pack's files name, with the claim it supports.

- https://blog.rust-lang.org/2026/11/27/Rust-1.100.1/ · the latest stable is Rust 1.100.1 of 2026-11-27, a point release reverting the 1.100.0 change to `Iterator` recognition
- https://blog.rust-lang.org/2026/11/12/Rust-1.100.0/ · 1.100.0 stabilised the never type with `Infallible` as its alias and the `!` fallback on every edition, and brought `[lints.cargo]` with `cargo::unused_dependencies` and the `registry.global-min-publish-age` cooldown
- https://blog.rust-lang.org/2025/06/26/Rust-1.88.0/ · let chains in `if` and `while` are stable since 1.88, in the 2024 edition only
- https://blog.rust-lang.org/2025/02/20/Rust-1.85.0/ · async closures with `AsyncFn`, `AsyncFnMut` and `AsyncFnOnce` in the prelude are stable since 1.85
- https://raw.githubusercontent.com/rust-lang/rust/master/RELEASES.md · what 1.82, 1.95 and 1.96 stabilised, what 1.88 to 1.100 stopped accepting (`box` patterns, the where-bound forms, `use S::{self as Other}`, `#[test]` on a non-function item, `#[bench]`), the `build.warnings` config stable in 1.97, and `cargo install` using the tarball's lockfile in 1.100 with `--locked` a no-op there
- https://doc.rust-lang.org/edition-guide/editions/index.html · each crate picks its own edition and the choice never affects dependents
- https://doc.rust-lang.org/edition-guide/rust-2024/index.html · the current edition is 2024, stable since 1.85.0 (2025-02-20), with none described after it
- https://doc.rust-lang.org/edition-guide/print.html · every edition 2024 change the page names: `unsafe extern`, unsafe attributes, `unsafe_op_in_unsafe_fn`, `static_mut_refs`, the unsafe `std::env` functions, `impl Trait` capture and `use<..>`, `gen`, match ergonomics, boxed slices, the drop order of temporaries, the never type fallback, the missing fragment specifier, the removed manifest keys, combined doctests and `style_edition`
- https://doc.rust-lang.org/cargo/reference/manifest.html · `cargo new` writes `edition = "2024"` and a manifest with no `edition` is 2015; the `[lints]` table's form, levels, priority and scope; the deprecated `authors`, `/` between licences and `[badges]`
- https://doc.rust-lang.org/cargo/reference/resolver.html · resolver `"3"` is the default with edition 2024, needs Rust 1.84 and falls back on `rust-version` with no error
- https://doc.rust-lang.org/cargo/reference/lints.html · `[workspace.lints]` is inherited only through `[lints] workspace = true`, and `missing_lints_inheritance` warns on a member with no `[lints]` table
- https://doc.rust-lang.org/cargo/reference/workspaces.html · a virtual workspace sets `resolver` explicitly; what `[workspace.package]` and `[workspace.dependencies]` hold and how a member takes them; the `default-features` override on edition 2024 and Rust 1.99
- https://doc.rust-lang.org/cargo/reference/specifying-dependencies.html · workspace inheritance needs 1.64, and an inherited dependency adds only `optional`, `features` and `default-features`
- https://doc.rust-lang.org/cargo/reference/features.html · tests, docs and Clippy run with the default features alone unless `--features`, `--all-features` or `--no-default-features` is given
- https://doc.rust-lang.org/cargo/reference/build-scripts.html · build script instructions are written `cargo::KEY=VALUE` (MSRV 1.77), and `cargo::error=MESSAGE` needs 1.84
- https://doc.rust-lang.org/cargo/reference/config.html · `registry.global-min-publish-age = "7 days"` and the `build.warnings` key
- https://doc.rust-lang.org/cargo/CHANGELOG.html · lockfile v4 is the default since Cargo 1.83 and read by 1.78 and later; Cargo 1.99 warns on hyphenated lint names
- https://doc.rust-lang.org/cargo/commands/cargo-test.html · `cargo test`'s argument split, what it runs with no target flag, its exit status, `--no-fail-fast`, `-p`, `--test` for one integration test file and one test in it, `--doc`, and `--all-targets` running no doctest
- https://doc.rust-lang.org/rustc/tests/index.html · libtest's `--exact`, `--no-capture` with `--nocapture` as its deprecated alias, `--show-output`, and `--test-threads=1` against `-j`
- https://doc.rust-lang.org/book/ch11-02-running-tests.html · `cargo test name_filter` matches by substring of the full path and uses only the first name; `--ignored` and `--include-ignored`
- https://doc.rust-lang.org/rustdoc/write-documentation/documentation-tests.html · the hidden `# ` line of a doctest and the `# Ok::<(), io::Error>(())` ending that lets it use `?`
- https://doc.rust-lang.org/cargo/commands/cargo-check.html · `cargo check` skips code generation and its diagnostics; `cargo check --all-targets --profile=test` checks the tests
- https://doc.rust-lang.org/cargo/commands/cargo-build.html · `--locked`, `--offline` and `--frozen`
- https://doc.rust-lang.org/clippy/usage.html · `CARGO_BUILD_WARNINGS=deny cargo clippy` is the recommended form on Cargo 1.97 and later, `cargo clippy -- -Dwarnings` invalidates build caches, both fail on rustc warnings, and the default set is `clippy::all`
- https://doc.rust-lang.org/clippy/lints.html · enabling the whole `restriction` or `nursery` group is not recommended
- https://doc.rust-lang.org/clippy/configuration.html · Clippy reads `clippy.toml` or `.clippy.toml`, and levels go in `[lints.clippy]`
- https://raw.githubusercontent.com/rust-lang/rust-clippy/master/README.md · the CI line with `--all-targets --all-features`, the groups' default levels, and the MSRV read from `msrv` or `rust-version`
- https://raw.githubusercontent.com/rust-lang/rust-clippy/master/clippy_lints/src/undocumented_unsafe_blocks.rs · `undocumented_unsafe_blocks`, of the `restriction` group, flags an `unsafe` block or impl with no `// SAFETY: ` comment directly above
- https://raw.githubusercontent.com/rust-lang/rustfmt/master/README.md · `cargo fmt`, the check `cargo fmt --all -- --check` with its exit status 0 or 1, and the edition `cargo fmt` and bare `rustfmt` take
- https://doc.rust-lang.org/cargo/faq.html · "When in doubt, check `Cargo.lock` into the version control system", and `cargo new` tracks it by default
- https://doc.rust-lang.org/cargo/guide/cargo-toml-vs-cargo-lock.html · `Cargo.lock` is maintained by Cargo and not edited by hand
- https://rust-lang.github.io/rustup/overrides.html · `rust-toolchain.toml` with its `[toolchain]` keys, and the legacy `rust-toolchain` file winning when both exist
- https://doc.rust-lang.org/book/ch09-02-recoverable-errors-with-result.html · production code mostly chooses `expect` over `unwrap`
- https://doc.rust-lang.org/book/ch09-03-to-panic-or-not-to-panic.html · `Result` for recoverable and expected failures, a panic for a broken contract, and where `unwrap` and `expect` are acceptable, with the reason in the `expect` text
- https://rust-lang.github.io/api-guidelines/documentation.html · function docs carry "Errors", "Panics" and, for an unsafe function, "Safety" sections
- https://doc.rust-lang.org/book/ch20-01-unsafe-rust.html · the five things `unsafe` allows, the borrow checker staying on, and the `SAFETY` comment convention
- https://doc.rust-lang.org/nomicon/safe-unsafe-meaning.html · safe client code can never cause undefined behaviour, so unsafe code may not trust safe code its clients supply
- https://doc.rust-lang.org/nomicon/working-with-unsafe.html · the module boundary with privacy is the only bullet-proof limit on unsafe code's scope
- https://raw.githubusercontent.com/rustsec/rustsec/main/cargo-audit/README.md · `cargo audit` checks `Cargo.lock` against the RustSec Advisory Database, `--file`, the lockfile it makes when none exists, and its warning on untrusted projects (the exit statuses were measured on 0.23.0, not read here)
- https://embarkstudios.github.io/cargo-deny/ · `cargo deny check` runs `advisories`, `bans`, `licenses` and `sources`, or the ones named after it
- https://embarkstudios.github.io/cargo-deny/checks/cfg.html · cargo-deny reads `deny.toml`, searched from the manifest's directory upward
- https://embarkstudios.github.io/cargo-deny/cli/check.html · `cargo deny check` exits with a bitset of the failed checks, since 0.14.1
- https://laravel.com/rust/docs/installation · the beta status, Axum and Tokio, the `database-*` driver features, the `laravel` CLI that compiles before it runs a command, the `Laravel CLI` version line against Herd's and Composer's commands, `npm run check` and `npm run build`
- https://laravel.com/rust/docs/development · `laravel dev` and the one-process scripts, `cargo run -- route:list` where the CLI is absent, the checks `cargo test`, `cargo fmt`, `cargo clippy --all-targets`, `npm run types:check`, `npm run check` and `npm run check:fix`
- https://laravel.com/rust/docs/structure · the library named `app`, the directory structure, the `mod` lines and the file skipped without one, discovery by attribute, test files as separate crates that see only `pub` modules
- https://laravel.com/rust/docs/configuration · `#[config::section]` functions in `src/config/`, typed `laravel::config()`, `.env` precedence, `APP_ENV` unset as `production`, the invalid environment stopping the start
- https://laravel.com/rust/docs/routing · route files, `routing.web` and `routing.api`, routes without names, `route!` and `redirect!`, parameters and `Params`, route model binding, `laravel route:list`, the `/up` health route
- https://laravel.com/rust/docs/handlers · handlers as async functions, their arguments, the body-reading argument last, Axum's `Query` and `Form`, no controllers, `axum::` imports or `State` extractor
- https://laravel.com/rust/docs/middleware · `#[middleware]` functions, their registration, the default groups, global middleware running before routing and the session, the Tower layer wrapper
- https://laravel.com/rust/docs/validation · `#[laravel::input]`, `Valid<T>`, the who-may-submit attribute, the rules' names, the failure responses, fill structs
- https://laravel.com/rust/docs/errors · the conversion into `laravel::Error`, `abort!`, `Status`, `with_errors` and `errors.render`, the panic rendered as `500`
- https://laravel.com/rust/docs/authentication · the `Authenticatable` user and its `#[serde(skip)]` fields, the single session guard, `auth.attempt`, `Authenticated<User>` and `Authenticate`, the login page attribute
- https://laravel.com/rust/docs/authorization · the `#[policy]` impl, `authorize` and `can` taking the policy method
- https://laravel.com/rust/docs/database · the four engines, `DB_CONNECTION` and `DATABASE_URL`, `db::query!`, `db::transaction` and what joins it or waits for its commit
- https://laravel.com/rust/docs/migrations · the migration file and its `migrate` function, the `migrations!` macro, forward-only with no `down` and no rollback, tracking by filename, `laravel migrate`, `migrate:fresh`, `--force`, `make:migration` as the only generator
- https://laravel.com/rust/docs/models · `#[model]`, typed columns, the reads, `create!` and `update!`, the three hooks and the model events
- https://laravel.com/rust/docs/model-relationships · the relationship fields and wrapper types, no lazy loading and its panic, `.with` and `load`
- https://laravel.com/rust/docs/queues · `Queueable` and `#[job]`, dispatch, one attempt by default, the `redis` and `sqs` features, the worker restarted on deploy, the page's `npm run dev` line
- https://laravel.com/rust/docs/events · `#[derive(Event)]`, `#[listener]`, discovery with no registration and no event-to-listener map, listeners waiting for the commit
- https://laravel.com/rust/docs/scheduling · `#[schedule::tasks]` in `src/console/mod.rs`, the cron entry, UTC with no per-task timezone, missed minutes not backfilled
- https://laravel.com/rust/docs/inertia · the `inertia` feature, `inertia::render` and `props!`, the starter's frontend, Inertia only on routes running `HandleInertiaRequests`
- https://laravel.com/rust/docs/mail · `#[derive(Mailable)]` and its view, `mail::to(..).queue(..)`, no bundled SMTP transport and the four transports
- https://laravel.com/rust/docs/console · `#[command]` functions parsed by clap, output to stderr and stdout, `app.command` and the output assertions, the names of Laravel for PHP that no page holds
- https://laravel.com/rust/docs/testing · `#[laravel::test]`, `cargo test` and its name filter, `src/testing.rs`, `refresh_database` and the numbered copies, HTTP tests, the database assertions, the fakes
- https://laravel.com/rust/docs/deployment · `cargo build --release`, the binary and the directories beside it, `./example-app migrate --force` from one server
- https://crates.io/api/v1/crates/laravel-rust · version 0.3.0 published 2026-12-08, Rust 1.99 as the minimum
- https://raw.githubusercontent.com/laravel/rust/0.x/Cargo.toml · the starter pinning `"0.3"`, `[lib] name = "app"`
- https://raw.githubusercontent.com/laravel/rust/0.x/src/app.rs · the builder chain: `with_migrations`, `with_auth`, `with_routing` with `.health("/up")`, `with_middleware`
- https://raw.githubusercontent.com/laravel/rust/0.x/src/lib.rs · the modules the starter declares
- https://laravel.com/rust/docs/lifecycle · `src/app.rs` with `configure`, `src/main.rs`, no service provider of the application's own, what stops the start, the order a request passes the middleware
- https://laravel.com/rust/docs/prelude · the crate imported as `laravel`, the prelude leaving out `Result` and `Error`, its trait methods and the missing-import error
- https://laravel.com/rust/docs/packages · `with_providers` and the application's hooks running after every provider
- https://laravel.com/rust/docs/responses · `IntoResponse` values, `Json`, `Created`, `NoContent`, `.into_response()`, the redirects and their `302`
- https://laravel.com/rust/docs/session · sessions on `web` routes alone, `Session` without `StartSession` as a server error
- https://laravel.com/rust/docs/csrf · `PreventRequestForgery`, the `Sec-Fetch-Site` step, the token and the `403`, `{{ csrf_field() }}`, `api.rs` routes not covered
- https://laravel.com/rust/docs/container · `#[singleton]` and `#[bind]`, services built at first use, `Inject<T>`, the contrast with Axum's state struct
- https://laravel.com/rust/docs/context · `tokio::spawn` without the application context and `laravel::task::spawn`
- https://laravel.com/rust/docs/encryption · `laravel::crypt` with AES-256 under `APP_KEY`, `laravel key:generate`
- https://laravel.com/rust/docs/hashing · bcrypt with `BCRYPT_ROUNDS`, `create!` and `update!` hashing a `PasswordHash` column
- https://laravel.com/rust/docs/queries · the query builder with `col` and the `&`, `|`, `!` conditions
- https://laravel.com/rust/docs/schema · `tx.schema().create(..)` in a migration
- https://laravel.com/rust/docs/seeding · `#[seeder]` functions, the default seeder, the `mod` and `pub use` lines, `laravel db:seed`
- https://laravel.com/rust/docs/factories · `#[factory(User)]`, `definition`, where the factory lives, `User::factory()`
- https://laravel.com/rust/docs/broadcasting · `#[event(broadcast(..))]` on an event
- https://laravel.com/rust/docs/cache · the `laravel::cache` functions, the required expiration, `CACHE_STORE` unset as `memory`
- https://laravel.com/rust/docs/views · `.html` Jinja views rendered by MiniJinja, `view(..)` with `data!`, views read at runtime
- https://laravel.com/rust/docs/notifications · the `#[notification]` impl with one method per channel
- https://laravel.com/rust/docs/filesystem · `laravel::storage`, `FILESYSTEM_DISK` and the `local`, `public` and `s3` disks
- https://laravel.com/rust/docs/search · the pages' `Cargo.toml` examples saying `"0.1"` and `"1"` against the crate's 0.3.0
- https://raw.githubusercontent.com/laravel/rust/0.x/.env.example · the starter's `DB_CONNECTION`, `SESSION_DRIVER`, `CACHE_STORE` and `QUEUE_CONNECTION` values
- https://crates.io/api/v1/crates/axum · 0.8.9 is the latest release, its date and `rust-version` 1.80; no 0.9 is published
- https://raw.githubusercontent.com/tokio-rs/axum/main/axum/CHANGELOG.md · what 0.8.0, 0.8.5, 0.7.0 and 0.6 changed, the yank of 0.8.2, the unreleased breaking changes on `main`, the minimum Rust 1.80 of 0.8.9
- https://raw.githubusercontent.com/tokio-rs/axum/main/axum-core/CHANGELOG.md · axum-core 0.5.0 dropped `#[async_trait]` from the extractor traits
- https://api.github.com/repos/tokio-rs/axum/contents/examples · the database examples the repository holds
- https://docs.rs/axum/latest/axum/ · the dependencies and features that mark a project, what a handler is, the route and server forms, `tower::Service` as the middleware system
- https://docs.rs/axum/latest/axum/struct.Router.html · the path syntax and what it does not match, the panics of `route` and `nest`, fallbacks, `layer` and `route_layer`, what `Router<S>` means
- https://docs.rs/axum/latest/axum/extract/index.html · the common extractors, their order, the rejection in a `Result`, the form of a custom extractor
- https://docs.rs/axum/latest/axum/extract/struct.State.html · one state type and `FromRef` substates; a `std::sync::Mutex` held across `.await` and `tokio::sync::Mutex`
- https://docs.rs/axum/latest/axum/response/index.html · the types that implement `IntoResponse`, the tuple form and `.into_response()`
- https://docs.rs/axum/latest/axum/middleware/index.html · the order layers run in, alone and inside a `ServiceBuilder`
- https://docs.rs/axum/latest/axum/middleware/fn.from_fn.html · the signature `from_fn` takes, and `from_fn_with_state` for `State`
- https://docs.rs/axum/latest/axum/error_handling/index.html · `Infallible` as every service's error type, an `Err` converted to a response, `HandleErrorLayer`
- https://raw.githubusercontent.com/tokio-rs/axum/axum-v0.8.9/examples/anyhow-error-response/src/main.rs · the `AppError` type that lets a handler use `?`
- https://docs.rs/tower-http/latest/tower_http/ · every tower-http middleware is off until its cargo feature is on
- https://docs.rs/axum/latest/axum/fn.serve.html · `axum::serve` takes no configuration, serves HTTP/1 and HTTP/2, and in 0.8.9 never completes or returns an error
- https://docs.rs/axum/latest/axum/serve/struct.Serve.html · the `with_graceful_shutdown` form
- https://raw.githubusercontent.com/tokio-rs/axum/axum-v0.8.9/examples/graceful-shutdown/src/main.rs · the shutdown signal over `ctrl_c` and `SIGTERM`, and the timeout layer added because shutdown waits for outstanding requests
- https://docs.rs/tower-http/latest/tower_http/timeout/index.html · tower-http's timeout keeps `Infallible`, tower's `Timeout` gives `BoxError` and needs `HandleErrorLayer`
- https://docs.rs/tower-http/latest/tower_http/timeout/struct.TimeoutLayer.html · `TimeoutLayer::new` is deprecated for `with_status_code`
- https://docs.rs/axum/latest/axum/extract/struct.DefaultBodyLimit.html · the 2MB default body limit, `DefaultBodyLimit::max` and `disable`, `RequestBodyLimitLayer`
- https://docs.rs/tokio/latest/tokio/ · tasks swap only at `.await`, so blocking code goes to `spawn_blocking` (`knowledge/axum.md`); the features and what `full` enables, `tokio_unstable`, task swapping only at `.await`, the core and blocking threads (`knowledge/tokio.md`)
- https://docs.rs/tokio/latest/tokio/macro.select.html · which operations are not cancellation safe in `tokio::select!` and what each loses (`knowledge/axum.md`); which operations are not cancellation safe in `tokio::select!` and what each loses (`knowledge/actix-web.md`); which operations are not cancellation safe in `tokio::select!` and what each loses (`knowledge/rocket.md`); the lists of operations that are and are not cancellation safe, and the definition of cancellation safety (`knowledge/tokio.md`)
- https://raw.githubusercontent.com/tokio-rs/axum/axum-v0.8.9/examples/testing/src/main.rs · the test forms (`oneshot`, the body read, several requests, `MockConnectInfo`) and the tag's `.await.unwrap();` against the form on `main`
- https://raw.githubusercontent.com/tokio-rs/axum/axum-v0.8.9/examples/testing/Cargo.toml · the example's `[dev-dependencies]` and the command that runs it
- https://raw.githubusercontent.com/tokio-rs/axum/axum-v0.8.9/examples/sqlx-postgres/src/main.rs · the pool built with `PgPoolOptions`, passed with `with_state` and read as `State<PgPool>`
- https://crates.io/api/v1/crates/sqlx · sqlx 0.9.1, its date and `rust-version` 1.94.0 (`knowledge/axum.md`); the versions, dates and `rust-version` of diesel 2.4.1 and sea-orm 2.0.4 (`knowledge/actix-web.md`); sqlx 0.9.1 and its `rust-version` 1.94.0 (`knowledge/rocket.md`); the versions, dates and `rust-version` of sqlx 0.9.1, diesel 2.4.1 and sea-orm 2.0.4 (`knowledge/tokio.md`)
- https://docs.rs/sqlx/latest/sqlx/attr.test.html · what `#[sqlx::test]` does: a database per test, the migrations applied, `DATABASE_URL`, removal on success (`knowledge/axum.md`); what `#[sqlx::test]` does: like `#[tokio::test]`, a database per test, the migrations applied, `DATABASE_URL`, removal on success (`knowledge/tokio.md`)
- https://docs.rs/sqlx/latest/sqlx/macro.migrate.html · `sqlx::migrate!` embeds and runs migrations (`knowledge/axum.md`); `sqlx::migrate!` embeds and runs migrations, from `./migrations` by default (`knowledge/rocket.md`)
- https://crates.io/api/v1/crates/actix-web · 4.23.1 is the latest release, its date and `rust-version` 1.89; 4.0.0's date; no 5.0 is published
- https://raw.githubusercontent.com/actix/actix-web/master/actix-web/CHANGES.md · the minimum Rust by release, what 4.9.0 to 4.23.0 added, the 4.18.2 limits, the 415 of 4.22.0 on a content type error
- https://raw.githubusercontent.com/actix/actix-web/master/actix-web/MIGRATION-4.0.md · tokio v1 and `#[tokio::main]`, the `Server` that must be awaited, `App::data` deprecated, `web::block`'s new signature, the changed `Responder`, `Transform` and `Service`, `NormalizePath`, `TestServer` in `actix-test`
- https://docs.rs/actix-web/latest/actix_web/ · the features on and off by default in 4.23.1
- https://actix.rs/docs/getting-started · the dependency line, the entry point, the route macros and `App::route`
- https://actix.rs/docs/application · `web::scope`, `app_data` with `web::Data`, one application per thread and state shared across threads
- https://actix.rs/docs/handlers · what a handler is
- https://actix.rs/docs/extractors · the extractors, the limit of 12, `JsonConfig`, the 400 and 413 of a failed `Json<T>`, the 400 reading of a content type error, a blocking lock in app state
- https://actix.rs/docs/url-dispatch · the dynamic segment and its regular expression, a route with no guards
- https://actix.rs/docs/errors · `ResponseError` and its two methods, the default 500, an extraction error taken as `actix::Result<T>` or `Option<T>`
- https://actix.rs/docs/response · the response builder, its finalising methods and the panic of a second call
- https://actix.rs/docs/middleware · `wrap` and its order, the `from_fn` signature, `Transform` and `Service` for a reusable middleware
- https://actix.rs/docs/server · the physical-CPUs reading of the worker default, workers processing sequentially, the 30-second graceful shutdown and the signals, the rustls setup
- https://docs.rs/actix-web/latest/actix_web/struct.HttpServer.html · the `available_parallelism()` reading of the worker default, `web::block`'s pool, `shutdown_signal`, the default timeouts and `max_connections`, `auto_h2c`
- https://docs.rs/actix-web/latest/actix_web/web/struct.PayloadConfig.html · the default body limits of `JsonConfig`, `FormConfig` and `PayloadConfig`
- https://tokio.rs/tokio/tutorial/shared-state · a synchronous mutex is accepted while contention is low and the lock is not held across `.await` (`knowledge/actix-web.md`); a `std::sync::MutexGuard` held across `.await` makes the future not `Send` (`knowledge/rocket.md`); `std::sync::Mutex` in the tutorial, the rule of thumb, a guard held across `.await` and the scope that fixes it (`knowledge/tokio.md`)
- https://actix.rs/docs/testing · the integration test forms, state in a test, `to_http_request` and a handler called directly
- https://actix.rs/docs/databases · Diesel through `web::block` with an `r2d2` pool, SeaORM through `web::Data<DatabaseConnection>`
- https://diesel.rs/guides/getting-started.html · the `diesel_cli` commands and `DATABASE_URL` in `.env`
- https://docs.rs/diesel/latest/diesel/connection/trait.Connection.html · `test_transaction`, never committed, panicking on an error
- https://www.sea-ql.org/SeaORM/docs/migration/running-migration/ · the `sea-orm-cli migrate` commands and `Migrator::up`
- https://www.sea-ql.org/SeaORM/docs/write-test/mock/ · `MockDatabase` and the `mock` feature
- https://crates.io/api/v1/crates/rocket · 0.5.4 is the latest stable release, its date and `rust-version` 1.89; 0.6.0-rc.1, its date and `rust-version` 1.95
- https://rocket.rs/guide/ · the guide's address redirects to the `v0.6-rc` guide
- https://raw.githubusercontent.com/rwf2/Rocket/v0.5/CHANGELOG.md · what 0.5.0, 0.5.3 and 0.5.4 changed; `Outcome::Failure` renamed `Outcome::Error`
- https://raw.githubusercontent.com/rwf2/Rocket/master/CHANGELOG.md · what 0.6.0-rc.1 changes
- https://rocket.rs/guide/v0.5/upgrading/ · what 0.4 code does differently: `rocket_contrib`, `secrets`, `#[rocket::async_trait]`, the renamed variables, the routing changes, blocking I/O replaced by `rocket::tokio`
- https://rocket.rs/guide/v0.5/getting-started/ · the dependency line
- https://rocket.rs/guide/v0.5/overview/ · the canonical application, the route attributes, `mount`, the macro import, `spawn_blocking` and what counts as blocking
- https://api.rocket.rs/v0.5/rocket/ · the features and that all but `http2` are off by default
- https://rocket.rs/guide/v0.5/configuration/ · where configuration comes from, the profile, the defaults, the keys read only from the default provider, `secret_key` in release
- https://rocket.rs/guide/v0.5/requests/ · dynamic segments, forwarding and ranks, request guards, body data, JSON and forms, the limit on a raw stream, catchers
- https://api.rocket.rs/v0.5/rocket/request/trait.FromRequest · the form of a request guard and its outcomes
- https://rocket.rs/guide/v0.5/responses/ · the responders, the `Status` that forwards to a catcher, `Option<T>` and 404, `#[derive(Responder)]`
- https://rocket.rs/guide/v0.5/state/ · managed state and `&State<T>`; `rocket_db_pools` and `rocket_sync_db_pools`
- https://rocket.rs/guide/v0.5/fairings/ · how fairings attach and run, their callbacks, what a fairing cannot do
- https://rocket.rs/guide/v0.5/deploying/ · no robust DDoS mitigation, the reverse proxy, `ip_header = false`
- https://api.rocket.rs/v0.5/rocket/config/struct.Shutdown · the shutdown triggers, `grace` and `mercy`, the forced end of the runtime
- https://api.rocket.rs/v0.5/rocket/data/struct.Limits · the default data limits and how they are set
- https://rocket.rs/guide/v0.5/testing/ · the local blocking client, the assertions, `cargo test`, the `rocket()` function apart from the launch
- https://api.rocket.rs/v0.5/rocket/local/ · `tracked()` against `untracked()`; when the asynchronous client is needed
- https://crates.io/api/v1/crates/tokio · 1.54.2 is the latest release, its date and `rust-version` 1.85; 1.0.0's date
- https://crates.io/api/v1/crates/tokio-util · the versions and dates of `tokio-util` 0.7.20 and `tokio-test` 0.4.6
- https://raw.githubusercontent.com/tokio-rs/tokio/master/README.md · the release rhythm, the LTS lines and their ends, the tilde requirement, the rolling minimum Rust policy and its history
- https://raw.githubusercontent.com/tokio-rs/tokio/master/tokio/CHANGELOG.md · the releases that raised the minimum Rust; the deprecations of `set_linger` and the `AsyncFd` constructors
- https://docs.rs/tokio/latest/tokio/attr.main.html · the flavors and `worker_threads` of `#[tokio::main]`
- https://tokio.rs/tokio/tutorial/hello-tokio · the tutorial's dependency line
- https://tokio.rs/tokio/topics/bridging · what `#[tokio::main]` expands to, `block_on` from synchronous code, spawned tasks on a `current_thread` runtime
- https://tokio.rs/tokio/tutorial/spawning · `JoinHandle` and its `Err`, the `'static` and `Send` bounds, a task's cost
- https://docs.rs/tokio/latest/tokio/task/fn.spawn_blocking.html · CPU-bound work on a separate pool, a started blocking task cannot be aborted, shutdown waits for it, the bridges back to async
- https://docs.rs/tokio/latest/tokio/sync/struct.Mutex.html · the standard `Mutex` is often preferred; what the async `Mutex` is for and that it costs more
- https://tokio.rs/tokio/tutorial/channels · the four channels, their capacities, bounded queues
- https://tokio.rs/tokio/tutorial/select · `select!`'s branches, random first poll, dropped futures and `else`; cancellation is the drop of a future
- https://docs.rs/tokio/latest/tokio/time/fn.timeout.html · what `timeout` returns, and that a future that does not yield can exceed it
- https://tokio.rs/tokio/topics/shutdown · the three parts of a graceful shutdown, `CancellationToken` and `TaskTracker`
- https://tokio.rs/tokio/topics/tracing · the tracing dependencies and where a subscriber is registered
- https://tokio.rs/tokio/topics/testing · `start_paused = true` and the mock built with `tokio_test::io::Builder`
- https://docs.rs/tokio/latest/tokio/attr.test.html · the runtime of `#[tokio::test]`, its features and flavors
- https://docs.rs/tokio/latest/tokio/time/fn.pause.html · what `pause` freezes and requires, the auto-advance and what inhibits it
- https://docs.rs/tokio-test/latest/tokio_test/ · the modules, macros and `block_on` of `tokio-test` 0.4.6
- https://raw.githubusercontent.com/launchbadge/sqlx/main/sqlx-cli/README.md · `cargo sqlx prepare` and its `--check`
- https://github.com/WizardingCode-io/wizardingcode-developer-crew · the core repository (the plugin manifest's homepage and repository).
- https://wizardingcode.io · the author.

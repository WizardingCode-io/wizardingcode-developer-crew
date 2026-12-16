# Rust public API

A change to what a crate exposes: a function, a type, a trait, a feature, an error type, the MSRV. The kind where the feature set, the error type's traits and the docs' sections get forgotten because the crate's own tests compiled.

## Assumed by good practice
- A function that might fail returns `Result`; a panic is kept for a broken contract and is documented in the API.
- An error type implements `std::error::Error`, `Send` and `Sync`, is never `()`, and its `Display` message is lowercase with no trailing punctuation.
- A public function's docs carry an "Errors" section, a "Panics" section and, for an unsafe function, a "Safety" section; their examples use `?`, not `unwrap`.
- Features are additive, since Cargo unifies them across a build: a `std` feature, never a `no_std` one.
- Names follow the API Guidelines: `snake_case` for functions, `UpperCamelCase` for types and traits, no `get_` prefix on a getter, `as_` for a free conversion, `to_` for an expensive one, `into_` for a consuming one.
- Public types are `Send` and `Sync` where possible, proved at compile time with a `fn assert_send<T: Send>() {}` call.
- The change is exercised from `tests/`, where each file is its own crate that uses only the public API, and by the doctests `cargo test --doc` runs.

## Decisions only the user can make
- Whether a breaking change to a public item is acceptable, and in which version it ships.
- Whether `rust-version` may rise: Cargo takes it as a minor SemVer change, and reports an error for every target on an older toolchain.

## Proposals
- An MSRV check in CI with `cargo hack check --rust-version --workspace --all-targets --ignore-private`, the Cargo Book's own line.
- A `dep:name` entry in `[features]` for an optional dependency, so its name is not an implicit feature of the crate.
- `#[trait_variant::make(...)]` on a public trait that holds an `async fn`, to generate the `Send` variant.
- The `_unchecked` suffix on a function that opts out of validating its arguments.

## Warnings
- An `async fn` in a public trait: the trait is not object-safe, and the compiler warns that auto trait bounds cannot be specified.
- In edition 2024 a return-position `impl Trait` captures every in-scope generic parameter, lifetimes included, unless a `use<..>` bound is written.
- Mutually exclusive features; where one pair is unavoidable, `compile_error!` catches it.
- Tests, docs and Clippy run with the default features alone unless told otherwise, so an item behind a feature goes unchecked without `--features` or `--all-features`.

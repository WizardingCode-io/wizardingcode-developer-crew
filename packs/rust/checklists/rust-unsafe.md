# Rust unsafe code

A block, a function, a trait or an extern item marked `unsafe`. The kind where the invariant stays in the author's head and off the page, because the code ran once without a crash.

## Assumed by good practice
- Each unsafe operation carries a comment starting with `SAFETY` that says how the rules are upheld, and an unsafe function one that says what the caller must do.
- An unsafe function's docs carry a "Safety" section that lists the invariants the caller upholds.
- The unsafe code sits behind a module boundary with privacy, which the Nomicon calls the only bullet-proof way to limit its scope.
- No safe caller can cause undefined behaviour, so the unsafe code trusts no safe code its clients supply, a wrong `Ord` included.
- In edition 2024 an unsafe operation inside an `unsafe fn` has its own `unsafe { }` block, an `extern` block is written `unsafe extern`, and `no_mangle`, `export_name` and `link_section` are written `#[unsafe(...)]`.
- A raw pointer is made with `&raw const` or `&raw mut`, never from a reference to a `static mut`, which edition 2024 denies by default.

## Decisions only the user can make
- Whether the crate may hold unsafe code at all, where `unsafe_code = "forbid"` is its lint or the workspace's.
- Whether an unsafe function may enter the public API, which puts its invariants on every caller.

## Proposals
- Clippy's `undocumented_unsafe_blocks`, picked alone from the `restriction` group, to flag an `unsafe` block or impl with no `// SAFETY: ` comment directly above.
- `cargo +nightly miri test` over the tests that reach the unsafe code, since Miri finds undefined behaviour only in code that runs.
- An atomic such as `AtomicU64` in place of a `static mut`, the Edition Guide's own replacement.
- A `safe` or `unsafe` marker on each item of an `unsafe extern` block, which edition 2024 allows.

## Warnings
- A wrong `unsafe impl Send` or `unsafe impl Sync` can cause undefined behaviour.
- `unsafe` does not turn off the borrow checker, and undefined behaviour includes a dangling or unaligned pointer dereferenced, the aliasing rules broken, a data race and an invalid value such as a `bool` that is not 0 or 1.
- In edition 2024 `std::env::set_var`, `std::env::remove_var` and `CommandExt::before_exec` are unsafe.

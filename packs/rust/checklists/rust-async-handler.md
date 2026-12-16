# Rust async handler

A handler, a route, a task or a middleware in an async runtime: Tokio under Axum, Actix Web, Rocket or Laravel for Rust. The kind where the blocking call, the cancellation point and the body limit get forgotten because one request answered.

## Assumed by good practice
- Blocking or CPU-bound work leaves the async task, since tasks swap only at `.await` points: `tokio::task::spawn_blocking`, `web::block` in Actix Web, `rocket::tokio::task::spawn_blocking` in Rocket, `task::spawn_blocking` in Laravel for Rust.
- No `std::sync::Mutex` guard is held across an `.await`; `tokio::sync::Mutex` is the one made to be held across it, and the standard one is fine while contention stays low.
- The code is correct when it ends at any `.await`, since a dropped future is cancelled there and never starts again.
- The argument that reads the body comes last in Axum and in Laravel for Rust (`Valid<T>` or `Request`, only one of them); in Actix Web only the first extractor that reads the body succeeds.
- A failure returns as a response through the framework's own type: `IntoResponse` in Axum, `ResponseError` in Actix Web, a `Responder` in Rocket, `laravel::Result` in Laravel for Rust.
- It is tested through the framework's own entry: `tower::ServiceExt::oneshot` on Axum's `Router`, `test::init_service` and `test::call_service` in Actix Web, `Client::tracked` in Rocket, `app.get(...)` in a `#[laravel::test]`.
- A spawned task is `'static` and `Send`; in Laravel for Rust it starts with `laravel::task::spawn`, since one started with `tokio::spawn` has no application context.

## Decisions only the user can make
- How long a request may take and what the caller gets beyond it (Laravel for Rust answers `503` after 30 seconds by default).
- How large a body the route accepts, where the defaults are 2MB for Axum's `Json`, 2MB for Actix Web's `JsonConfig`, 1MiB for Rocket's `json` and 2 MB read into memory in Laravel for Rust.
- Whether work started in the background may be lost when the process dies, or must go to a queue.

## Proposals
- A timeout on the route: tower-http's `TimeoutLayer::with_status_code` in Axum, `Timeout::after` in Laravel for Rust.
- `#[debug_handler]` on a handler whose signature fails to compile, in Axum (feature `macros`) and in Laravel for Rust (`laravel::routing::debug_handler`).
- A `CancellationToken` and a `TaskTracker` from `tokio-util` for the tasks that must finish at shutdown.
- A bounded `mpsc::channel` between the handler and a worker task, since an unbounded queue ends by filling the memory.

## Warnings
- `std::thread::sleep`, `std::fs` or another blocking call in a handler: in Actix Web it stops that worker from processing new requests, in Rocket it can cause stalls or deadlocks.
- `tokio::time::timeout` polls the future before it checks the timeout, so a future that does not yield exceeds it without an error.
- In `tokio::select!` the calls `read_exact`, `read_to_end`, `read_to_string` and `write_all` lose data when their branch is dropped.
- In Axum 0.8 a path written `/:id` or `/*rest` panics; the syntax is `/{id}` and `/{*rest}`.

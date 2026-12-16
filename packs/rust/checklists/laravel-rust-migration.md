# Laravel for Rust migration

A schema change in a Laravel for Rust application: a migration file, with the model and the factory it touches. The kind where the missing rollback, the file's name and the tests' database get forgotten because `laravel migrate` ran once on an empty database.

## Assumed by good practice
- The migration is created with `laravel make:migration`, as one file directly in `database/migrations` named `<UTC timestamp>_<name>.rs`, with one `pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()>`.
- It is registered by `laravel::db::migrations!` and `with_migrations` in `src/app.rs`, and `build.rs` holds the `cargo::rerun-if-changed=database/migrations` line, since Cargo does not see added or deleted files.
- A migration that already ran is changed by a new forward migration: there is no `down` function and no rollback command, and an edited file does not run again.
- On MySQL and MariaDB a file holds one table change, since DDL commits implicitly there; on PostgreSQL and SQLite the migration and its `migrations` row roll back together.
- The model in `src/models/` and its factory follow the schema: each field a column, a nullable column an `Option<T>`, a column with a database default marked `#[default]`.
- The tests' database is built from the migrations by `refresh_database`, which gives each test a numbered copy of the `DATABASE_URL` database, so the database user has permission to create databases on PostgreSQL and MySQL.
- On each deploy the compiled binary runs `migrate --force` before the new version serves, from one server only, since `migrate` takes no distributed lock.

## Decisions only the user can make
- Whether data may be lost: no rollback command brings back a dropped column or table.
- Whether a table may be locked in production hours, or the change waits.
- Which value the rows already stored take in a new column that is not nullable.

## Proposals
- A migration that takes `db: &Connection` for a statement such as `DROP INDEX CONCURRENTLY`, written idempotent, since each statement commits at once and a failed file reruns from the top.
- `laravel migrate:status` before and after the run, which reads `ran`, `pending`, `pending, out of order` or `ran, not registered` for each migration.
- `laravel schema:dump` to squash the migrations into `database/schema/<connection>-schema.sql`, with the schema file committed.
- `table.foreign_id(...).constrained()` with its delete action stated for a new foreign key.

## Warnings
- A renamed migration file runs a second time, since a migration is tracked by its filename without `.rs`.
- `.change()` replaces the whole column definition, so an omitted `.nullable()` makes the column `NOT NULL`.
- `laravel migrate` runs the pending migrations in name order and stops at a failure, the earlier ones staying applied; it asks to confirm when `APP_ENV` is `production` or unset.
- `laravel migrate:fresh` drops every table and view before it runs every migration.

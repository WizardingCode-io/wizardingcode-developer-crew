---
type: regex
target: { source: file, path: .crew/profile.json }
pattern: '"laravel-rust"'
match: not_contains
arm: with-only
---

---
type: regex
target: { source: file, path: .crew/profile.json }
pattern: '"command":\s*"node vendor/cargo/cargo\.mjs clippy --all-targets",\s*"source":\s*"confirmed"'
arm: with-only
---

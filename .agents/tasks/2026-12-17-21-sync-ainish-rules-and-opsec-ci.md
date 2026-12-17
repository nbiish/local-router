---
task_format: ainish/task/v1
slug: sync-ainish-rules-and-opsec-ci
date: 2026-12-17
status: done
branch: chore/sync-ainish-rules-and-opsec-ci
plan: .agents/plans/2026-12-17-21-sync-ainish-rules-and-opsec-ci.md
---

# Task: Sync `ainish-coder` Rules & Distributed OpSec PR CI Bundle

## Threat Model
- **Assets:** Repository PR CI integrity, OpSec rulebook consistency, and signed `.agents/` rules deployment manifest.
- **Failure Mode:** Drift between `local-router`'s local `scripts/opsec-gate.mjs` / `.gitleaks.toml` and `ainish-coder`'s distributed `.github/scripts/opsec/` causing false-positive gate failures on test fixtures.
- **Control:** Sync `SELF_RULE_FILES`, `config/opsec-rules.json`, and `.gitleaks.toml` allowlists and verify both gates + unit suites pass fail-closed.

## Summary of Changes
- Committed `ainish-coder` (`9ecc2c3a7`) rules-sync updates: `.agents/ainish-deploy.{json,sig}`, `.agents/bin/ainish-rules-sync`, `.agents/skills/{browser-use,computer-use,llms.txt}` (removed retired `aiRPC`), `.gitignore`, `.github/scripts/opsec/`, and `.github/workflows/opsec-pr-gate.yml`.
- Updated `scripts/opsec-gate.mjs` `SELF_RULE_FILES`, `config/opsec-rules.json`, and `.gitleaks.toml` to align with the distributed `.github/scripts/opsec/` paths.

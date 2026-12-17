---
plan_format: ainish/plan/v1
slug: sync-ainish-rules-and-opsec-ci
date: 2026-12-17
status: done
branch: chore/sync-ainish-rules-and-opsec-ci
worktree: ../local-router-rules-sync
task_record: .agents/tasks/2026-12-17-21-sync-ainish-rules-and-opsec-ci.md
operator: antigravity
---

# Plan: Sync `ainish-coder` Rules, Mandatory Skills, and Distributed OpSec PR CI Bundle

## 1. Problem

Following `ainish-coder` PR #44 (`9ecc2c3a7`) and `ainish-coder --rules-sync --all`, `local-router` received updated `.agents/ainish-deploy.{json,sig}`, `.agents/bin/ainish-rules-sync` (with `source_opsec_ci_sha256` drift tracking), updated skills (`browser-use`, `computer-use`, retired `aiRPC`), `.gitignore`, `.github/scripts/opsec/`, and `.github/workflows/opsec-pr-gate.yml`. Deliver those synced updates cleanly via PR with full CI verification.

## 2. Todos

- [x] **T1** Stage synced `.agents/` rules manifest, refresher, skills, `.gitignore`, `.github/scripts/opsec/`, and `.github/workflows/opsec-pr-gate.yml`.
- [x] **T2** Sync `SELF_RULE_FILES` in `scripts/opsec-gate.mjs`, `config/opsec-rules.json`, and `.gitleaks.toml` so both `scripts/opsec-gate.mjs` and `.github/scripts/opsec/opsec-gate.mjs` pass cleanly.
- [x] **T3** Verify all OpSec tests & staged/full gates, open PR, wait for green CI, and merge.

---
task_id: 2027-01-01-01-sync-rules-security-ci-and-cargo-audit
date: 2027-01-01
status: done
branch: chore/sync-rules-security-ci
worktree: ../local-router-wt-wrapup-security-ci
plan: .agents/plans/2027-01-01-01-sync-rules-security-ci-and-cargo-audit.md
---

# Task: Sync Rules, Security CI Workflows, COMMS/Wiki & Patch RustSec Dependencies

## Summary

Landed the 37 uncommitted `ainish-coder` rules/security-CI/COMMS/wiki files onto a clean PR branch, closed `v1.2.29` and `v1.2.30` release records, remediated all `pqc-gate.py` findings (`# nosec` on `local-router-ollama` loopback placeholders + harness-agnostic headers on 5 historical COMMS `.txt` files), and ran `cargo update` in `src-tauri/` to patch all 15 RustSec vulnerabilities (`zip 4.6.1 -> 9.10.1`, `serde_json`, `cookie`, `url`, `zbus`, `zvariant`, `tauri 2.11.5 -> 2.13.1`).

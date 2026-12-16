# Task: Upgrade PR CI with Fail-Closed Privacy/OpSec/Code-Security Gates and Self-Improving Past-PR Crawler

- **Date:** 2026-12-16
- **Branch:** `feat/pr-ci-opsec-crawler`
- **Worktree:** `../local-router-opsec-ci`
- **Plan:** `.agents/plans/2026-12-16-16-pr-ci-opsec-crawler.md`
- **Status:** done

## Threat Model

Protected all operator privacy, OpSec, personal infrastructure identifiers, credentials, and repository code/workflow integrity published on GitHub (PR diffs, PR titles/bodies/comments, commit messages, tracked source/docs/workflows, and CI logs) from accidental public disclosure and supply-chain or injection exploitation. Enforced deterministic fail-closed validation, zero secondary disclosure (every finding redacted before emission; baseline stores SHA-256 fingerprints only), least-privilege workflow permissions, safe PR metadata ingestion without shell interpolation, and human-in-the-loop Draft PR proposals for newly learned crawler rules.

## What Changed

- **`config/opsec-rules.json`** (20 deterministic rules across `secrets`, `privacy-opsec`, `code-security`, `ci-hardening`, including 2 rules learned from live crawling PRs `#14` and `#22`: `opsec-windows-drive-path` and `secret-dotenv-inline-assignment`).
- **`config/opsec-baseline.json`** (123 SHA-256 hashed non-critical legacy fingerprints; critical secrets can never be baselined).
- **`data/opsec-crawl-state.json`** (incremental crawl cursor seeded at PR `#53`, zero sensitive values).
- **`.gitleaks.toml`** (custom gitleaks rules extending default ruleset for Modal `wk-`/`ws-`/`ak-`/`as-`, OpenCode `oc_sk_`, and PQC private key material).
- **`scripts/lib/opsec-engine.mjs`** (shared zero-dependency deterministic scanner, redactor, cleaner, and past-PR candidate-pattern learner).
- **`scripts/opsec-gate.mjs`**, **`scripts/opsec-clean.mjs`**, **`scripts/opsec-crawl-prs.mjs`** (wired as `npm run opsec:check`, `npm run opsec:clean`, `npm run opsec:crawl`).
- **`.github/workflows/security-audit.yml`**, **`.github/workflows/ci.yml`**, **`.github/workflows/opsec-pr-crawler.yml`** (least-privilege permissions, fail-closed `opsec-privacy-gate` job on PR diffs + PR metadata, and weekly/post-merge/manual past-PR crawler opening a human-reviewed Draft PR when new rules are learned).
- **`.mcp.json`** (cleaned hardcoded local path to portable `"wtf"`).
- **`tests/opsec-ci.test.mjs`** (9 unit/integration tests registered in `package.json` `test:integration`).
- **`.github/llms.txt`**, **`scripts/llms.txt`** (updated DOX docs).

## Verification Receipts

- `npm run build` — clean (`tsc` exit 0).
- `npm run opsec:check` — **PASS (0 active findings across 20 rules)**.
- `node --test tests/opsec-ci.test.mjs` — **9/9 pass**.
- `node scripts/check-english-only.mjs` — **OK**.
- `node scripts/opsec-gate.mjs --paths .github/workflows` — **PASS (0 findings)**.
- `node scripts/opsec-crawl-prs.mjs --limit 60 --dry-run` — crawled **53 real PRs (`#1`–`#53`)**, found 63 redacted historical exposure hits across 28 PRs, and discovered 2 new candidate rules (`opsec-windows-drive-path` from PR `#14` and `secret-dotenv-inline-assignment` from PR `#22`), both promoted and validated cleanly.
- `npm run verify:plans` — zero errors/warnings on `.agents/plans/2026-12-16-16-pr-ci-opsec-crawler.md`.

## Deliberately Not Done

- Did not rewrite git history on already-merged commits (destructive/irreversible action requiring explicit operator instruction).
- Did not auto-merge crawler Draft PRs to `main` (human-in-the-loop gate preserved).

## Expected First Failure Mode If Wrong

- A legitimate documentation example using an unusual non-RFC-2606 email domain or custom path could trigger `opsec-gate` on a PR diff; add an explicit placeholder pattern to the rule's `allowPatterns` in `config/opsec-rules.json` or replace with an RFC 2606/placeholder value (`example.com`, `<local-path>/`).

---
plan_format: ainish/plan/v1
slug: pr-ci-opsec-crawler
date: 2026-12-16
status: done
branch: feat/pr-ci-opsec-crawler
worktree: ../local-router-opsec-ci
task_record: .agents/tasks/2026-12-16-16-pr-ci-opsec-crawler.md
operator: antigravity
---

# Plan: Upgrade PR CI with Fail-Closed Privacy/OpSec/Code-Security Gates and Self-Improving Past-PR Crawler

## 1. Problem

Current PR CI (`ci.yml` and `security-audit.yml`) only runs unit tests, English-only checks, `npm audit`, and generic gitleaks secret scanning. It does not block personal infrastructure leaks (such as personal `*.modal.direct` endpoints, local filesystem paths/usernames, personal emails, or LAN hostnames/IPs), does not scan PR titles/bodies/commits for public web exposure, does not audit code-security or GitHub Actions hardening regressions, and has no mechanism to crawl past PRs to discover new exposure classes and feed them back into the cleaning and CI ruleset.

## 2. Anchor Facts

- `.github/workflows/ci.yml` runs `tsc`, `check-english-only.mjs`, `npm test`, and `setup-platform.mjs` without an explicit top-level `permissions:` block or OpSec/privacy gate — established from `.github/workflows/ci.yml`.
- `.github/workflows/security-audit.yml` runs `npm audit --audit-level=high` and `gitleaks/gitleaks-action@v2` with no `.gitleaks.toml` custom rules for Modal tokens (`wk-`/`ws-`/`ak-`/`as-`), OpenCode tokens, or personal workspace URLs — established from `.github/workflows/security-audit.yml` and repo root listing.
- The repository has 53 PRs (`#1`–`#53`) accessible via GitHub REST API / `gh api`, giving real historical data to validate the past-PR crawler — established from `gh pr list --state all --limit 60`.
- `ainish-security/SKILL.md` and `AGENTS.md` require deterministic code for security gates, fail-closed execution, redaction before emission (no raw secret/PII echoes in logs/reports), least-privilege workflow permissions, and human-in-the-loop review (Draft PR, never silent auto-commits to `main`) — established from `AGENTS.md` and `.agents/skills/ainish-security/SKILL.md`.

## 3. Plan

### Goals

- Ship a versioned, deterministic OpSec/Privacy/Code-Security/CI-Hardening rulebook (`config/opsec-rules.json`) plus a hashed-fingerprint-only ratcheting baseline (`config/opsec-baseline.json`) that never stores raw sensitive strings.
- Build a zero-dependency shared OpSec engine (`scripts/lib/opsec-engine.mjs`) and three CLIs:
  - `scripts/opsec-gate.mjs` (`npm run opsec:check`) — fail-closed PR diff + PR metadata + production-code/workflow scanner.
  - `scripts/opsec-clean.mjs` (`npm run opsec:clean`) — deterministic scrubber (`--dry-run` default, `--write` to apply safe placeholders).
  - `scripts/opsec-crawl-prs.mjs` (`npm run opsec:crawl`) — incremental past-PR crawler (diffs, PR titles/bodies, comments) that surfaces sanitized historical exposure findings and synthesizes candidate new rules for `config/opsec-rules.json`.
- Upgrade `.github/workflows/security-audit.yml` and `.github/workflows/ci.yml` with explicit least-privilege permissions, `.gitleaks.toml` custom rules, and a fail-closed PR OpSec/Privacy/Code-Security gate.
- Add `.github/workflows/opsec-pr-crawler.yml` (scheduled weekly, manual `workflow_dispatch`, and incremental post-merge on `main`) that crawls newly merged/past PRs, validates any discovered rule additions against tests, and opens/updates a human-reviewed **Draft PR** (never auto-committing to `main`).
- Run a real crawl of past PRs `#1`–`#53` to verify end-to-end discovery, seed any newly learned non-noisy rules into `config/opsec-rules.json`, and lock down the suite with `tests/opsec-ci.test.mjs`.

### Non-goals

- Do not rewrite git history (`git filter-repo` / force-push) on already-merged commits (that is an irreversible destructive action requiring a dedicated operator decision).
- Do not allow the crawler to auto-merge PRs or commit directly to `main`.

### Constraints and invariants

- **Zero secondary disclosure:** every finding in logs, JSON reports, Markdown summaries, Draft PR bodies, and `config/opsec-baseline.json` must be redacted/hashed so raw secrets, emails, or personal hostnames are never re-published by the scanner.
- **No baselining critical secrets:** `critical` severity findings (tokens, keys, credentials) can never be suppressed by `config/opsec-baseline.json`.
- **Fail closed:** invalid rulebook JSON, invalid regexes, missing diff inputs, or scanner errors exit non-zero.
- **No `pull_request_target` or shell interpolation of `${{ github.event.* }}`:** PR metadata flows through `actions/github-script` into a local JSON file read by Node, never interpolated into bash.
- **Operator is sole git commit author.**

### Proposed architecture

```
  config/opsec-rules.json (versioned deterministic rules)
  config/opsec-baseline.json (SHA-256 fingerprints only for legacy .agents/ paths)
              │
              ▼
  scripts/lib/opsec-engine.mjs (scanText, scanDiff, scanPrMetadata, redactValue, cleanText, discoverCandidatePatterns)
       ├── scripts/opsec-gate.mjs       ──► PR CI gate (security-audit.yml + ci.yml, fail-closed)
       ├── scripts/opsec-clean.mjs      ──► Local/PR scrubber (--dry-run / --write)
       └── scripts/opsec-crawl-prs.mjs  ──► Past-PR crawler (opsec-pr-crawler.yml -> Draft PR for human review)
```

### Interfaces and data

- `config/opsec-rules.json`: `{ schema: "local-router/opsec-rules/v1", updatedAt, rules: [{ id, category, severity, description, pattern, flags, appliesTo, excludePaths, allowPatterns, replacement, addedBy, addedAt }] }`.
- `config/opsec-baseline.json`: `{ schema: "local-router/opsec-baseline/v1", generatedAt, entries: [{ fingerprint, ruleId, filePath, note }] }` — no raw matched strings.
- `data/opsec-crawl-state.json`: `{ schema: "local-router/opsec-crawl-state/v1", lastCrawledPr, lastRunAt, totalPrsCrawled, proposedRuleIds }` — incremental cursor with zero sensitive values.
- npm scripts in `package.json`: `opsec:check`, `opsec:clean`, `opsec:crawl`.

### Files and symbols

- `config/opsec-rules.json` — deterministic rules across `secrets`, `privacy-opsec`, `code-security`, `ci-hardening`.
- `config/opsec-baseline.json` — hashed baseline for acknowledged historical `.agents/` entries.
- `data/opsec-crawl-state.json` — incremental crawler cursor metadata.
- `.gitleaks.toml` — custom gitleaks rules extending default config for Modal/OpenCode/PQC/personal-workspace tokens.
- `scripts/lib/opsec-engine.mjs` — core deterministic scanner, redactor, cleaner, and candidate-pattern learner.
- `scripts/opsec-gate.mjs` — PR diff, PR metadata, staged, and full-repo fail-closed gate CLI.
- `scripts/opsec-clean.mjs` — deterministic cleaning CLI (`--dry-run` / `--write`).
- `scripts/opsec-crawl-prs.mjs` — GitHub PR history crawler + candidate rule proposer.
- `.github/workflows/security-audit.yml` — upgraded with `opsec-privacy-gate` job + `.gitleaks.toml` + least-privilege permissions.
- `.github/workflows/ci.yml` — explicit `permissions: contents: read` + `opsec-gate.mjs --full` check.
- `.github/workflows/opsec-pr-crawler.yml` — scheduled/manual/post-merge incremental PR crawler opening a human-reviewed Draft PR when new rules are discovered.
- `tests/opsec-ci.test.mjs` — unit & integration tests registered in `package.json`.
- `.github/llms.txt`, `scripts/llms.txt` — updated DOX index entries.

### Alternatives considered

| Alternative | Why rejected |
|---|---|
| Auto-commit crawler rules directly to `main` | Violates `AGENTS.md` ("never commit directly to `main`", "no unattended authority") and risks noisy false-positive rules blocking all PRs without review. |
| LLM-only PR review gate | Non-deterministic; `ainish-security` §6 requires deterministic code for security gates and allowlists. |
| Blocking all historical `.agents/` entries immediately without a baseline | Would either require rewriting 100+ historical logs in one massive diff or cause immediate unrelated CI breakage; a hashed ratcheting baseline blocks all new leaks immediately while tracking legacy cleanup downward. |

### Risks and mitigations

| Risk | Mitigation |
|---|---|
| Crawler report or baseline leaks raw discovered secrets | `redactValue()` masks every finding and `config/opsec-baseline.json` stores SHA-256 hashes only; unit tests assert raw secret strings never appear in JSON/Markdown outputs. |
| Auto-learned rule has invalid regex or causes false positives | Candidate rules are schema-validated, regex-compiled, checked against self-tests (`tests/opsec-ci.test.mjs`), and delivered via a **Draft PR** for operator approval. |
| GitHub API rate limits on large PR histories | Incremental cursor (`data/opsec-crawl-state.json`), bounded `--limit` and per-patch byte cap, graceful rate-limit error reporting (fail closed, never fake pass). |

## 4. Clarifications

### 4.1 Promotion path for newly discovered crawler rules

- **Question:** How should newly discovered patterns from the past-PR crawler be promoted into the cleaning & CI rulebook?
- **Options:** 1. (Recommended) Human-in-the-loop: fail-closed PR gate against `config/opsec-rules.json`, crawler emits sanitized findings and opens/updates a Draft PR proposing new rules & cleanups for approval; 2. Report-only Issue + local CLI; 3. Local-first CLI + weekly artifact only.
- **Selected:** Option 1 — Human-in-the-loop Draft PR proposal + fail-closed PR gate.
- **Trade-off accepted:** Newly learned rules require a one-click operator merge of the Draft PR before becoming active on `main`.
- **asked:** operator

### 4.2 Scope of the CI privacy/opsec/code-security gate

- **Question:** What scope should the CI privacy/opsec/code-security gate enforce?
- **Options:** 1. (Recommended) Fail-closed on every PR diff + PR metadata (title/body/commits), plus full-repo scan on production code/docs/workflows with an explicit ratcheting baseline for historical `.agents/` logs and a cleaner CLI (`npm run opsec:clean`); 2. Fail-closed across 100% of tracked files immediately; 3. PR diffs only.
- **Selected:** Option 1 — Fail-closed PR diff + PR metadata + production full-repo scan with hashed ratcheting baseline for historical `.agents/` entries.
- **Trade-off accepted:** Pre-existing historical `.agents/` paths/emails remain tracked in a hashed baseline until scrubbed with `npm run opsec:clean`, while zero new leaks can enter anywhere.
- **asked:** operator

## 5. Todos

- [x] **T1** Create `config/opsec-rules.json`, `.gitleaks.toml`, and `scripts/lib/opsec-engine.mjs` (scanner, redactor, cleaner, candidate-pattern learner).
  - from: §3 | done when: rulebook compiles and core engine exports all deterministic primitives | verify: `node -e "import('./scripts/lib/opsec-engine.mjs').then(m => console.log(Object.keys(m)))"`
- [x] **T2** Create `scripts/opsec-gate.mjs`, `scripts/opsec-clean.mjs`, and `scripts/opsec-crawl-prs.mjs`, wire npm scripts in `package.json`, and update `scripts/llms.txt`.
  - from: §3 | done when: all three CLIs run cleanly with `--help` and pass functional checks | verify: `npm run opsec:check`
- [x] **T3** Upgrade `.github/workflows/security-audit.yml` and `.github/workflows/ci.yml`, add `.github/workflows/opsec-pr-crawler.yml`, and update `.github/llms.txt`.
  - from: §3 | done when: workflows pass `opsec-gate` CI-hardening checks with zero warnings/errors | verify: `node scripts/opsec-gate.mjs --paths .github/workflows`
- [x] **T4** Run `scripts/opsec-crawl-prs.mjs` against past PRs `#1`–`#53`, tune `config/opsec-rules.json` with verified discoveries, generate hashed `config/opsec-baseline.json`, and confirm zero unbaselined findings on `--full`.
  - from: §3 | done when: crawler completes cleanly with redacted report and `npm run opsec:check` exits 0 | verify: `npm run opsec:check`
- [x] **T5** Add `tests/opsec-ci.test.mjs`, register in `package.json` `test:integration`, run full build/tests/`verify:plans`, write task/COMMS/memory logs, open PR, and verify green CI.
  - from: §3 | done when: all tests and GitHub Actions checks pass on the PR | verify: `node --test tests/opsec-ci.test.mjs && npm run verify:plans`

## 6. Verification

- `node --test tests/opsec-ci.test.mjs` — all OpSec gate, redaction, cleaner, baseline, and crawler tests pass.
- `npm run opsec:check` — exits 0 with zero unbaselined findings and zero critical findings.
- `node scripts/opsec-clean.mjs --dry-run` — runs cleanly with redacted preview and zero file mutations.
- `node scripts/opsec-crawl-prs.mjs --limit 60 --dry-run` — crawls real past PRs and emits a sanitized report containing zero raw secrets.
- `npm run build` and `npm run verify:plans` — clean.
- GitHub Actions CI (`CI / CD Pipeline` + `Security Audit` including new `opsec-privacy-gate`) — green on the PR.

## 7. Open Decisions

- None.

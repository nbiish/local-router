# CI/CD, Git Worktrees, Merge Governance, and Enterprise SDLC Security

Depth for `../../SKILL.md` §5, §8, §9, §12. Defines the Fortune-500 AppSec / DevSecOps
operating baseline enforced across all repositories enrolled with `ainish-coder --rules`.
Standards verified `2026-12-24`.

---

## 1. OWASP Top 10 CI/CD Security Risks (`CICD-SEC-1` – `CICD-SEC-10`)

| ID | Risk | Mandatory `ainish-coder` Control |
|---|---|---|
| `CICD-SEC-1` | Insufficient Flow Control | Protected `main` via GitHub Rulesets; PR-only delivery; CODEOWNERS on `.github/workflows/`, `.agents/skills/`, `AGENTS.md`, `config/opsec-rules.json`; linear/merge-queue checks; zero direct push |
| `CICD-SEC-2` | Inadequate IAM | Short-lived OIDC federation (zero long-lived PATs/deploy keys); separate human vs. bot identities; no shared runner credentials |
| `CICD-SEC-3` | Dependency Chain Abuse | Committed lockfiles verified by SHA-256 (`ainish-context audit lock`); publish-age cooldown (`dependabot.yml` `cooldown: 7d`, npm `min-release-age`, pnpm `minimumReleaseAge`); `dependency-review-action` on PRs |
| `CICD-SEC-4` | Poisoned Pipeline Execution (PPE) | Ban `pull_request_target` (`ci-pull-request-target`); ban `${{ github.event.* }}` shell interpolation (`ci-script-injection-expr`); pass PR metadata via `github-script` temp files; run untrusted PR code with `contents: read` only |
| `CICD-SEC-5` | Insufficient PBAC | Top-level `permissions: contents: read` (or `{}`); grant write scopes strictly per-job (`security-events: write`, `id-token: write`, `attestations: write`); ban `permissions: write-all` |
| `CICD-SEC-6` | Insufficient Credential Hygiene | `pqc-secrets` runtime-only memory decryption; `gitleaks` + `opsec-gate.mjs` on staged diffs, PR diffs, commit messages, and PR metadata; zero secondary disclosure (redacted previews + SHA-256 baselines only; critical secrets non-baselinable) |
| `CICD-SEC-7` | Insecure System Configuration | Ephemeral GitHub-hosted runners (`ubuntu-latest`) with explicit `timeout-minutes`; `actionlint` static verification on `.github/workflows/*.yml`; non-mutating worktree-safe hooks |
| `CICD-SEC-8` | Ungoverned 3rd-Party Services | Pin EVERY third-party GitHub Action to an immutable 40-char commit SHA (`ci-unpinned-github-action`); refresh pins automatically via Dependabot with 7-day cooldown; ban `curl|sh` (`ci-pipe-to-shell`) |
| `CICD-SEC-9` | Improper Artifact Integrity Validation | CycloneDX 1.6 SBOM (CISA/NSA Minimum Elements v2.1) + interim CBOM; SLSA v1.2 Build Provenance (`actions/attest-build-provenance`); FIPS 204 ML-DSA-65 detached signatures; Cosign `>= 3.1.3` keyless OIDC |
| `CICD-SEC-10` | Insufficient Logging & Visibility | SARIF 2.1.0 uploads to GitHub Code Scanning; redacted `$GITHUB_STEP_SUMMARY` reports; append-only hash-chained `.agents/audit/contract-history.jsonl`; weekly OpenSSF Scorecard monitoring |

---

## 2. Five-Ring Fortune-500 Defense-in-Depth Pipeline

```
Ring 0 (Policy)     -> AGENTS.md (<=160 lines, ML-DSA-65 signed) + ainish-security skill + OWASP/NIST/SLSA matrix
Ring 1 (Worktree)   -> $(git rev-parse --git-common-dir)/hooks/{pre-commit,commit-msg,pre-push} (non-mutating, </dev/null)
Ring 2 (PR Gate)    -> opsec-pr-gate.yml: opsec-gate.mjs --pr --sarif + gitleaks + pqc-gate.py + actionlint
Ring 3 (SCA & SAST) -> security-supply-chain.yml: dependency-review + pip/npm/cargo/go audit + CodeQL/Semgrep + Trivy
Ring 4 (Provenance) -> security-provenance-and-posture.yml: SBOM/CBOM + SLSA 1.2 + OpenSSF Scorecard + --security-posture
```

### Private-Repo SAST Licensing Policy (Zero Paywall Breakage)
- `github/codeql-action` runs automatically when `github.event.repository.visibility == 'public' || vars.AINISH_ENABLE_CODEQL == 'true'`.
- On private consumer repositories without GitHub Advanced Security (GHAS), `opsec-gate.mjs --pr --sarif` + changed-file **Semgrep OSS** (`p/owasp-top-ten`, `p/secrets`, `p/ci`) + ecosystem locked audits run at `$0` license cost so security gates never red-fail on licensing.

### Worktree & Platform Containment Rules
- **Single hook authority:** Install all local hooks into `$(git rev-parse --git-common-dir)/hooks` so every linked git worktree enforces identical pre-commit, commit-msg, and pre-push controls.
- **No silent auto-mutation:** Hooks MUST fail closed and report violations; never auto-edit tracked files and run `git add` silently inside `pre-commit`.
- **Cross-platform safety:** Always resolve `REPO_TOP="$(git rev-parse --show-toplevel)"`, detach stdin (`</dev/null`, preventing WSL `SIGTTIN` hangs), and enforce LF line endings on all POSIX shell entrypoints.

---

## 3. Framework Crosswalk (NIST SSDF · OWASP ASVS 5.0 · SLSA 1.2 · OpenSSF Scorecard)

| Domain | NIST SSDF (SP 800-218 / 218A) | OWASP ASVS 5.0 / Top 10:2025 | SLSA 1.2 / Scorecard | Verification Surface |
|---|---|---|---|---|
| Prepare Organization | `PO.1–PO.5` | ASVS V1 / `A06` Insecure Design | Source Track L1–L4 | `AGENTS.md`, `SECURITY.md`, `CODEOWNERS`, `--security-posture` |
| Protect Software | `PS.1–PS.3` | `A03` Supply Chain, `A08` Integrity | Build Track L2–L3, `Pinned-Dependencies` | SHA-pinned Actions, lockfile manifest, SLSA provenance, ML-DSA-65 |
| Produce Well-Secured Software | `PW.1–PW.9` | `A01`, `A04`, `A05`, `A10`, `API1–10` | `SAST`, `Vulnerabilities`, `Token-Permissions` | `opsec-gate.mjs --sarif`, `pqc-gate.py`, CodeQL/Semgrep, SCA, Trivy |
| Respond to Vulnerabilities | `RV.1–RV.3` | `A09` Logging & Alerting | `Security-Policy`, `Dependency-Update-Tool` | `SECURITY.md`, Dependabot 7d cooldown, `opsec-pr-crawler.yml`, SARIF |

---

## 4. Repository Posture Audit (`ainish-coder --security-posture`)

Run `ainish-coder --security-posture [--json] [--export-ruleset <file.json>]` to verify:
1. All `.github/workflows/*.yml` have explicit top-level `permissions:` and 40-char SHA-pinned `uses:`.
2. Worktree-safe `git-common-dir` hooks (`pre-commit`, `commit-msg`, `pre-push`) are installed.
3. Governance files (`SECURITY.md`, `.github/CODEOWNERS`, `.github/dependabot.yml`, `.gitleaks.toml`) exist.
4. Optional read-only GitHub Ruleset / branch-protection check via `gh api` (topology-aware for solo vs. multi-maintainer repositories; never mutates remote settings unattended — use `--export-ruleset` for human review).

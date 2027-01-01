# Security Policy

## Reporting a Vulnerability (Coordinated Vulnerability Disclosure)

Do **not** open a public GitHub issue for suspected security vulnerabilities, exposed
credentials, cryptographic flaws, or CI/CD pipeline bypasses.

1. Report privately via **GitHub Security Advisories** (`Security -> Advisories -> Report a vulnerability`) in this repository.
2. Include the affected file/commit, reproduction steps, blast-radius assessment, and any suggested mitigation.

## Response Targets

- **Critical / Active Secret Exposure:** Acknowledge within 24 hours; immediate key revocation & rotation.
- **High Severity (OWASP A01–A10 / CICD-SEC / ASI):** Acknowledge within 72 hours; remediation PR prioritized.
- **Medium / Low Severity:** Triaged within 7 business days.

## Cryptographic & Supply-Chain Posture

- **Secrets:** Stored exclusively in `pqc-secrets` (FIPS 203 ML-KEM-768 + AES-256-GCM); never committed in files, logs, or PR metadata.
- **Integrity:** FIPS 204 ML-DSA-65 detached signatures, 40-char SHA-pinned GitHub Actions, and fail-closed OpSec/PQC PR gates.

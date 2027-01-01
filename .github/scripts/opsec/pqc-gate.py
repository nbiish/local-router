#!/usr/bin/env python3
"""
Zero-Trust & PQC Security Gate Verifier.
Run this script to analyze your code and configuration for compliance with the 
post-quantum cryptography (PQC) and containment mandates.
"""

import os
import re
import sys
import hashlib

# Banned patterns that indicate classical cryptographic defaults or missing validations.
# Source of truth for allowed/forbidden sets: .agents/skills/pqc-secrets/SKILL.md §3
# (verified 2026-08-08). A `# nosec` or `# no-gate` inline comment on the flagged
# line suppresses a finding — that is the audit/migration escape hatch.
BANNED_PATTERNS = {
    # -- Classical asymmetric signatures in JWT / token configs -------------
    "RSA Signatures": (r"(?i)algorithms\s*=\s*\[\s*['\"]RS(?:256|384|512)['\"]\s*\]",
        "RS* JWT algs are deprecated (NIST IR 8547: risk-acceptance after 2030, disallowed after 2035). Use ML-DSA-65 (FIPS 204) or an approved hybrid."),
    "RSA-PSS Signatures": (r"(?i)algorithms\s*=\s*\[\s*['\"]PS(?:256|384|512)['\"]\s*\]",
        "PS* (RSA-PSS) JWT algs are deprecated. Use ML-DSA-65 (FIPS 204) or an approved hybrid."),
    "ECDSA Signatures": (r"(?i)algorithms\s*=\s*\[\s*['\"]ES(?:256|384|512)['\"]\s*\]",
        "ES* (ECDSA) JWT algs are deprecated. Use ML-DSA-65 (FIPS 204) or an approved hybrid; ES256 (P-256, 112-bit) enters risk-acceptance-only after 2030."),
    "EdDSA Signatures": (r"(?i)algorithms\s*=\s*\[\s*['\"]EdDSA['\"]\s*\]",
        "EdDSA (Ed25519) is quantum-vulnerable; NIST IR 8547 disallows after 2035. Use ML-DSA-65 (FIPS 204)."),

    # -- Classical signing / hash primitives in code ------------------------
    "Ed25519 Keypair Generation": (r"(?i)(ed25519|Ed25519)(?:PrivateKey|SigningKey|Keypair)?\.?(?:generate|new|from_seed)\s*\(",
        "Ed25519 key generation detected in a signing path. Secrets/signing ops require ML-DSA-65. Transport-only uses (SSH/TLS) are fine — mark with '# nosec' if so."),
    "MD5 Usage": (r"(?i)(hashlib\.md5|md5\.new|createHash\(\s*['\"]md5)",
        "MD5 is collision-broken and forbidden everywhere. Use SHA3-256."),
    "SHA-1 Signing": (r"(?i)(hashlib\.sha1|createHash\(\s*['\"]sha1|sha1WithRSA|withRSAEncryption.*sha1)",
        "SHA-1 is collision-broken and forbidden everywhere (allowed only for parsing legacy artifacts — mark '# nosec'). Use SHA3-256/512."),
    "AES-CBC Mode": (r"(?i)(AES\.new\([^)]*AES\.MODE_CBC|AES/CBC/PKCS5[Pp]adding|Cipher\.getInstance\(\s*['\"]AES/CBC)",
        "AES-CBC is unauthenticated and forbidden for at-rest encryption. Use AES-256-GCM (SP 800-38D)."),
    "AES-ECB Mode": (r"(?i)(AES\.MODE_ECB|AES/ECB/)",
        "AES-ECB leaks plaintext structure and is forbidden. Use AES-256-GCM."),
    "RSA Key Generation": (r"(?i)(RSA\.generate|generate_private_key\(\s*public_exponent\s*=|te?lsa.*genrsa|rsa\.generate_private_key)",
        "RSA keygen in a signing/secrets path is forbidden (transport-only x509 excepted — mark '# nosec'). Use ML-DSA-65 for signing; ML-KEM-768 for key establishment."),
    "P-256 ECDH Key Agreement": (r"(?i)(ec\.generate_private_key\(\s*ec\.SECP256R1|ECDH\s*\(\s*ec\.SECP256R1)",
        "Classical-only P-256 key agreement is quantum-vulnerable (112-bit; deprecated after 2030, disallowed after 2035 per NIST IR 8547). Use ML-KEM-768, or an X25519+ML-KEM-768 hybrid with an SP 800-227-approved combiner."),

    # -- Structural / secrets hygiene ---------------------------------------
    "Unsanitized Path Usage": (r"(?<![.\w])(?<!safe_path\()open\s*\(\s*[^,\)]*path(?!\s*,\s*['\"][rwa]['\"])(?!\s*,\s*encoding=)",
        "File path opened without safe_path verification."),
    "Hardcoded Secret Pattern": (r"(?i)(api_key|client_secret|password)\s*=\s*['\"][a-zA-Z0-9_\-]{16,}['\"]",
        "Hardcoded credential detected. Load from secure environment/vault."),
}

# Directories to exclude from automated compliance scanning
EXCLUDED_DIRECTORIES = {
    ".git", ".venv", "__pycache__", "node_modules", "pliny-research",
    ".signals-creepersweeper", "scrolls-lab", ".scrolls-ceremony", ".agents", ".signals", "docs", ".gitnexus", ".claude"
}
SCANNED_SUFFIXES = (".py", ".ts", ".js", ".toml", ".yml", ".yaml", ".json")
EXCLUDED_FILES = {"security_gate.py", "pqc-gate.py", "scan_secrets.sh", "security_scan.sh", "sanitize.py", "sanitize-settings.sh", "opsec-rules.json", "gitleaks.dist.toml"}

def verify_canonical_agents_contract(directory: str = ".") -> bool:
    """Verifies AGENTS.md integrity against .agents/canonical/AGENTS.md.sha256 if present."""
    agents_path = os.path.join(directory, "AGENTS.md")
    hash_path = os.path.join(directory, ".agents", "canonical", "AGENTS.md.sha256")
    
    if not os.path.isfile(agents_path) or not os.path.isfile(hash_path):
        return True  # If not root or no snapshot yet, skip
        
    try:
        with open(agents_path, "rb") as f:
            actual_hash = hashlib.sha256(f.read()).hexdigest().lower()
        with open(hash_path, "r", encoding="utf-8") as f:
            # sha256sum format is "<digest>  <filename>"; compare only the digest.
            parts = f.read().split()
            expected_hash = parts[0].lower() if parts else ""
            
        if actual_hash != expected_hash:
            print(f"[\033[91mFAIL\033[0m] AGENTS.md integrity mismatch with .agents/canonical/AGENTS.md.sha256!")
            print(f"       Expected: {expected_hash}")
            print(f"       Actual:   {actual_hash}")
            print(f"       Run 'ainish-coder --restore-rules' to restore the pristine canonical contract.")
            return False
    except Exception as e:
        print(f"Error checking AGENTS.md integrity: {e}")
        return False
        
    return True

def verify_shell_lf_and_comms_hygiene(directory: str = ".") -> bool:
    """Verifies POSIX shell entrypoints have LF line endings (no CRLF) and COMMS ledgers have no legacy `| agent:` tags."""
    ok = True
    for sub in ("bin", "src", "scripts"):
        sub_dir = os.path.join(directory, sub)
        if not os.path.isdir(sub_dir):
            continue
        for root, _, files in os.walk(sub_dir):
            if "target" in root.split(os.sep):
                continue
            for f in files:
                if f.endswith(".sh") or (root.endswith("bin") and f in ("ainish-coder", "ainish-context", "pqc-secrets", "auto-thinking-classify")):
                    p = os.path.join(root, f)
                    try:
                        with open(p, "rb") as fp:
                            if b"\r\n" in fp.read():
                                print(f"[\033[91mFAIL\033[0m] {p} contains CRLF (\\r\\n) bytes; POSIX entrypoints require LF (\\n).")
                                ok = False
                    except Exception:
                        pass
    comms_dir = os.path.join(directory, ".agents", "comms")
    if os.path.isdir(comms_dir):
        for f in os.listdir(comms_dir):
            # Both naming schemes are live (`-team.txt` grandfathered, `-team.md` current); the
            # live board is a working file. If this predicate stops matching, the check silently
            # stops enforcing anything rather than failing.
            if f.endswith(("-team.txt", "-team.md")) and not f.endswith((".live.txt", ".live.md")):
                p = os.path.join(comms_dir, f)
                try:
                    with open(p, "r", encoding="utf-8", errors="ignore") as fp:
                        for idx, line in enumerate(fp, 1):
                            if line.startswith("### [") and "| agent:" in line:
                                print(f"[\033[91mFAIL\033[0m] {p}:{idx} contains legacy '| agent:' tag; COMMS headers must be harness-agnostic.")
                                ok = False
                except Exception:
                    pass
    return ok

def verify_skill_front_matter(directory: str = ".") -> bool:
    """Every distributable skill pack must be loadable by a harness catalog.

    A malformed YAML front matter silently removes a skill from agent catalogs
    (this is how `pqc-secrets` stayed invisible), so it is a compliance failure,
    not a formatting nit. Dependency-free checks catch the common case (an
    unquoted ': ' inside a scalar); PyYAML validates the rest when installed.
    """
    skills_dir = os.path.join(directory, ".agents", "skills")
    if not os.path.isdir(skills_dir):
        return True

    try:
        import yaml  # optional, full validation when available
    except Exception:
        yaml = None

    ok = True
    for name in sorted(os.listdir(skills_dir)):
        path = os.path.join(skills_dir, name, "SKILL.md")
        if not os.path.isfile(path):
            continue
        try:
            with open(path, "r", encoding="utf-8") as fp:
                text = fp.read()
        except Exception as exc:
            print(f"[\033[91mFAIL\033[0m] {path}: unreadable ({exc}).")
            ok = False
            continue
        if not text.startswith("---"):
            print(f"[\033[91mFAIL\033[0m] {path}: missing YAML front matter.")
            ok = False
            continue
        parts = text.split("---", 2)
        if len(parts) < 3:
            print(f"[\033[91mFAIL\033[0m] {path}: unterminated YAML front matter.")
            ok = False
            continue

        front = parts[1]
        fields = {}
        for line_no, line in enumerate(front.splitlines(), 2):
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            if line[0].isspace():
                continue  # nested block; PyYAML validates it below when present
            match = re.match(r"^([A-Za-z0-9_-]+):\s*(.*)$", line)
            if not match:
                print(f"[\033[91mFAIL\033[0m] {path}:{line_no}: not a 'key: value' line.")
                ok = False
                continue
            key, value = match.group(1), match.group(2).strip()
            fields[key] = value
            if value[:1] not in ("'", '"') and ": " in value:
                print(
                    f"[\033[91mFAIL\033[0m] {path}:{line_no}: unquoted ': ' in '{key}' "
                    "breaks YAML (quote the value or use an em dash)."
                )
                ok = False

        for required in ("name", "description"):
            if not fields.get(required):
                print(f"[\033[91mFAIL\033[0m] {path}: front matter has no '{required}'.")
                ok = False

        if yaml is not None:
            try:
                parsed = yaml.safe_load(front)
                if not isinstance(parsed, dict):
                    raise ValueError("front matter is not a mapping")
            except Exception as exc:
                print(f"[\033[91mFAIL\033[0m] {path}: YAML parse error: {str(exc).splitlines()[0]}")
                ok = False
    return ok


def verify_compliance(directory: str = "."):
    print("Checking repository for Zero-Trust and PQC compliance...")
    failed = False
    
    if not verify_canonical_agents_contract(directory):
        failed = True
    if not verify_shell_lf_and_comms_hygiene(directory):
        failed = True
    if not verify_skill_front_matter(directory):
        failed = True
    
    for root, dirs, files in os.walk(directory):
        # Prune excluded directories dynamically
        dirs[:] = [d for d in dirs if d not in EXCLUDED_DIRECTORIES]
        if any(exc in root.split(os.sep) for exc in EXCLUDED_DIRECTORIES):
            continue
            
        for file in files:
            if file in EXCLUDED_FILES or not file.endswith(SCANNED_SUFFIXES):
                continue
                
            path = os.path.join(root, file)
            # Skip the gate script itself during checking
            try:
                with open(path, "r", encoding="utf-8", errors="ignore") as f:
                    content = f.read()
                    
                lines = content.splitlines()
                for name, (pattern, guidance) in BANNED_PATTERNS.items():
                    compiled_re = re.compile(pattern)
                    for line_no, line in enumerate(lines, 1):
                        if "# nosec" in line or "# no-gate" in line:
                            continue
                        if compiled_re.search(line):
                            print(f"[\033[91mFAIL\033[0m] {path}:{line_no} - {name} detected.")
                            print(f"       Guidance: {guidance}")
                            failed = True
            except Exception as e:
                print(f"Error reading {path}: {e}")
                failed = True
                
    if not failed:
        print("[\033[92mPASS\033[0m] No banned classical signatures or unverified open paths detected.")
        sys.exit(0)
    else:
        sys.exit(1)

if __name__ == "__main__":
    verify_compliance(sys.argv[1] if len(sys.argv) > 1 else ".")

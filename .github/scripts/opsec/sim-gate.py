#!/usr/bin/env python3
"""Standalone zero-dependency SIM & harness-contract PR CI gate for consumer repositories.

Distributed to enrolled repositories at `.github/scripts/opsec/sim-gate.py` by
`ainish-coder --rules` (`src/deploy_opsec_ci.sh`). Validates any present
`.agents/context-harness/sim.json`, `.agents/context-harness/SIM.md`, and
`.agents/context-harness/waivers.json` using Python 3 stdlib only (no
`src/context/engine.py` required).

Behavior (fail-closed on corruption/tamper, clean pass on fresh repos):
  - Absent `sim.json`: PASS cleanly (repo has not seeded SIM yet).
  - Present `sim.json`: validates JSON, `ainish-rag/sim/v1|v2` schema, monotonic
    `next_id`, safe repo-relative `files`, no bidi/control chars, no literal
    secrets, and `SIM.md` non-empty presence & header/problem consistency.
  - Present `sim.json` (`v2`) with `sim.json.sig`: verifies sha256 digest match
    and performs real FIPS 204 ML-DSA-65 verification against pinned
    `.agents/context-harness/sim-signer.mldsa65.pub` whenever `cryptography>=47`
    is installed (fails closed on mismatch/tamper; warns honestly if verifier
    library is absent rather than claiming cryptographic verification).
  - Present `waivers.json`: validates `ainish-rag/sim-waivers/v1` schema,
    non-wildcard repo-relative paths, `reason >= 16` chars, and ISO-8601 expiry.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

SUPPORTED_FORMATS = ("ainish-rag/sim/v1", "ainish-rag/sim/v2")
SIM_SIG_FORMAT = "ainish-rag/sim-sig/v2"
WAIVERS_FORMAT = "ainish-rag/sim-waivers/v1"
PROBLEM_ID_RE = re.compile(r"^P[1-9][0-9]*$")
BIDI_OR_CTL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]")
WIN_DRIVE_RE = re.compile(r"^[A-Za-z]:")
CRED_PATTERNS = (
    re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----"),
    re.compile(r"\b(?:ghp|gho)_[A-Za-z0-9]{20,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b"),
    re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
)
MAX_WAIVER_DAYS = 14


def _is_int(v: Any) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _check_text(label: str, v: Any, *, required: bool = True, max_len: int = 800) -> List[str]:
    errs: List[str] = []
    if not isinstance(v, str):
        return [f"{label} must be a string"]
    if required and not v.strip():
        errs.append(f"{label} is required")
    if len(v) > max_len:
        errs.append(f"{label} exceeds {max_len} chars")
    if BIDI_OR_CTL_RE.search(v):
        errs.append(f"{label} contains forbidden bidi/control characters")
    if any(p.search(v) for p in CRED_PATTERNS):
        errs.append(f"{label} matches credential/token literal pattern")
    return errs


def _check_safe_path(label: str, v: Any) -> List[str]:
    errs = _check_text(label, v, required=True, max_len=240)
    if errs or not isinstance(v, str):
        return errs
    p = v.strip()
    if p.startswith(("/", "\\")) or WIN_DRIVE_RE.match(p):
        errs.append(f"{label} must be repo-relative: {p!r}")
    if "\\" in p or any(seg == ".." for seg in p.split("/")):
        errs.append(f"{label} contains forbidden separator or parent traversal: {p!r}")
    return errs


def validate_sim_doc(data: Any) -> List[str]:
    errs: List[str] = []
    if not isinstance(data, dict):
        return ["sim.json root must be a JSON object"]
    fmt = data.get("format")
    if fmt not in SUPPORTED_FORMATS:
        errs.append(f"format must be one of {', '.join(SUPPORTED_FORMATS)}")
    next_id = data.get("next_id")
    if not _is_int(next_id) or int(next_id) < 1:
        errs.append("next_id must be an integer >= 1")
    problems = data.get("problems")
    if not isinstance(problems, list):
        return errs + ["problems must be a list"]

    seen_ids = set()
    max_num = 0
    for idx, prob in enumerate(problems):
        p_label = f"problems[{idx}]"
        if not isinstance(prob, dict):
            errs.append(f"{p_label} must be an object")
            continue
        pid = prob.get("id")
        if not isinstance(pid, str) or not PROBLEM_ID_RE.match(pid):
            errs.append(f"{p_label}.id must match P<n>")
        else:
            if pid in seen_ids:
                errs.append(f"duplicate problem id {pid}")
            seen_ids.add(pid)
            max_num = max(max_num, int(pid[1:]))
        errs.extend(_check_text(f"{p_label}.name", prob.get("name"), max_len=240))
        attempts = prob.get("attempts")
        if not isinstance(attempts, list) or not attempts:
            errs.append(f"{p_label}.attempts must be a non-empty list")
            continue
        for aidx, att in enumerate(attempts):
            al = f"{p_label}.attempts[{aidx}]"
            if not isinstance(att, dict):
                errs.append(f"{al} must be an object")
                continue
            for field in ("what", "rationale", "domain", "benchmark", "policy", "recorded_at"):
                errs.extend(_check_text(f"{al}.{field}", att.get(field)))
            if not isinstance(att.get("accepted"), bool):
                errs.append(f"{al}.accepted must be boolean")
            for int_f in ("round", "passed", "total", "harness_generation"):
                iv = att.get(int_f)
                if not _is_int(iv) or int(iv) < 0:
                    errs.append(f"{al}.{int_f} must be int >= 0")
            if _is_int(att.get("passed")) and _is_int(att.get("total")) and att["passed"] > att["total"]:
                errs.append(f"{al}.passed exceeds total")
            files = att.get("files")
            if not isinstance(files, list):
                errs.append(f"{al}.files must be a list")
            else:
                for fi, fp in enumerate(files):
                    errs.extend(_check_safe_path(f"{al}.files[{fi}]", fp))
            for lf in ("predicted", "fixed", "missed"):
                if not isinstance(att.get(lf), list):
                    errs.append(f"{al}.{lf} must be a list")
            if fmt == "ainish-rag/sim/v2":
                fixed_s = {str(x) for x in (att.get("fixed") or []) if isinstance(x, str)}
                missed_s = {str(x) for x in (att.get("missed") or []) if isinstance(x, str)}
                if fixed_s & missed_s:
                    errs.append(f"{al}.fixed and missed must be disjoint in sim/v2")

    if _is_int(next_id) and max_num > 0 and int(next_id) <= max_num:
        errs.append(f"next_id ({next_id}) must exceed highest problem id (P{max_num})")
    return errs


def verify_v2_sig(harness_dir: Path, sim_bytes: bytes) -> Tuple[str, str]:
    sig_file = harness_dir / "sim.json.sig"
    if not sig_file.is_file():
        return "pending", "sim/v2 detached signature absent (pending operator sim-sign)"
    try:
        env = json.loads(sig_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return "invalid_sig", "sim.json.sig is unreadable or invalid JSON"
    if not isinstance(env, dict) or env.get("format") != SIM_SIG_FORMAT:
        return "invalid_sig", "sim.json.sig format must be ainish-rag/sim-sig/v2"
    if env.get("alg") != "ML-DSA-65" or env.get("standard") != "FIPS 204":
        return "invalid_sig", "sim.json.sig must declare FIPS 204 ML-DSA-65"
    actual_sha = hashlib.sha256(sim_bytes).hexdigest().lower()
    if str(env.get("sha256") or "").strip().lower() != actual_sha:
        return "invalid_sig", "sim.json bytes digest does not match sim.json.sig"
    anchor = harness_dir / "sim-signer.mldsa65.pub"
    if not anchor.is_file():
        return "invalid_sig", "missing pinned sim-signer.mldsa65.pub anchor"
    try:
        pub_doc = json.loads(anchor.read_text(encoding="utf-8"))
        pub_raw = base64.b64decode(str(pub_doc.get("public_key") or "").encode("ascii"), validate=True)
        sig_raw = base64.b64decode(str(env.get("signature") or "").encode("ascii"), validate=True)
    except Exception:
        return "invalid_sig", "invalid base64 in sim-signer.mldsa65.pub or sim.json.sig"
    actual_fp = hashlib.sha256(pub_raw).hexdigest()[:32]
    if str(env.get("public_key_fingerprint") or "").strip().lower() != actual_fp:
        return "invalid_sig", "pinned signer anchor fingerprint mismatch"
    try:
        from cryptography.hazmat.primitives.asymmetric import mldsa  # type: ignore

        pk = mldsa.MLDSA65PublicKey.from_public_bytes(pub_raw)
        pk.verify(sig_raw, sim_bytes)
        return "ok", ""
    except ImportError:
        return "unverified", "host lacks cryptography>=47 ML-DSA-65 verifier (sha256 matched; crypto unverified)"
    except Exception:
        return "invalid_sig", "FIPS 204 ML-DSA-65 cryptographic signature verification failed"


def validate_waivers(harness_dir: Path) -> List[str]:
    wpath = harness_dir / "waivers.json"
    if not wpath.is_file():
        return []
    try:
        doc = json.loads(wpath.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ["waivers.json is invalid JSON"]
    if not isinstance(doc, dict) or doc.get("format") != WAIVERS_FORMAT or not isinstance(doc.get("waivers"), list):
        return [f"waivers.json must declare format {WAIVERS_FORMAT} and a waivers list"]
    errs: List[str] = []
    now_dt = datetime.now(timezone.utc)
    for idx, entry in enumerate(doc["waivers"]):
        if not isinstance(entry, dict):
            errs.append(f"waivers[{idx}] must be an object")
            continue
        wid = str(entry.get("id") or "").strip()
        wbranch = str(entry.get("branch") or "").strip()
        reason = str(entry.get("reason") or "").strip()
        approved = str(entry.get("approved_by") or "").strip()
        exp_raw = str(entry.get("expires_at") or "").strip()
        paths = entry.get("paths")
        if not wid or not approved or not wbranch or wbranch == "*" or len(reason) < 16:
            errs.append(f"waivers[{idx}] missing id/branch/approved_by or reason < 16 chars")
        if not isinstance(paths, list) or not paths or any(
            not isinstance(p, str) or p.startswith("/") or ".." in p.split("/") or "*" in p for p in paths
        ):
            errs.append(f"waivers[{idx}] must declare explicit non-wildcard repo-relative paths")
        try:
            exp_dt = datetime.fromisoformat(exp_raw.replace("Z", "+00:00"))
            if exp_dt.tzinfo is None:
                exp_dt = exp_dt.replace(tzinfo=timezone.utc)
            if (exp_dt - now_dt).total_seconds() > MAX_WAIVER_DAYS * 86400 + 3600:
                errs.append(f"waivers[{idx}] exceeds max {MAX_WAIVER_DAYS}-day validity horizon")
        except ValueError:
            errs.append(f"waivers[{idx}] has invalid ISO-8601 expires_at")
    return errs


def run_gate(repo_root: Path, *, require_signed: bool = False) -> Dict[str, Any]:
    root = repo_root.resolve()
    harness = root / ".agents" / "context-harness"
    sim_file = harness / "sim.json"
    sim_md = harness / "SIM.md"
    errors: List[str] = []
    warnings: List[str] = []
    sig_status = "absent"

    if sim_file.is_file():
        try:
            raw_bytes = sim_file.read_bytes()
            data = json.loads(raw_bytes.decode("utf-8"))
        except (OSError, ValueError, UnicodeDecodeError) as exc:
            errors.append(f"unreadable sim.json: {exc}")
            data = None
            raw_bytes = b""
        if data is not None:
            errors.extend(validate_sim_doc(data))
            if not sim_md.is_file() or not sim_md.read_text(encoding="utf-8", errors="replace").strip():
                errors.append("SIM.md is missing or empty beside present sim.json")
            else:
                md_text = sim_md.read_text(encoding="utf-8", errors="replace")
                for p in data.get("problems") or []:
                    pid = str(p.get("id") or "")
                    if pid and f"## {pid}:" not in md_text:
                        errors.append(f"SIM.md is out of sync (missing heading for {pid})")
            if data.get("format") == "ainish-rag/sim/v2":
                sig_status, sig_detail = verify_v2_sig(harness, raw_bytes)
                if sig_status == "invalid_sig":
                    errors.append(f"SIM v2 signature invalid: {sig_detail}")
                elif sig_status in ("pending", "unverified"):
                    if require_signed:
                        errors.append(f"SIM v2 requires verified signature ({sig_status}: {sig_detail})")
                    else:
                        warnings.append(f"SIM v2 signature state={sig_status}: {sig_detail}")
            else:
                sig_status = "unsigned-v1"
                if require_signed:
                    errors.append("SIM v1 is unsigned (--require-signed requires signed v2)")

    errors.extend(validate_waivers(harness))
    return {
        "format": "ainish-coder/sim-gate/v1",
        "ok": not errors,
        "sim_present": sim_file.is_file(),
        "signature_status": sig_status,
        "errors": errors,
        "warnings": warnings,
    }


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Standalone zero-dep SIM & waivers CI gate")
    parser.add_argument("repo", nargs="?", default=".", help="Repository root (default: .)")
    parser.add_argument("--base", default="", help="Optional git base ref (accepted for CLI parity)")
    parser.add_argument("--require-signed", action="store_true", help="Require verified FIPS 204 v2 signature")
    parser.add_argument("--json", action="store_true", help="Emit JSON verdict")
    args = parser.parse_args(argv)
    res = run_gate(Path(args.repo), require_signed=bool(args.require_signed))
    if args.json:
        print(json.dumps(res, indent=2))
    elif res["ok"]:
        state = "absent" if not res["sim_present"] else f"valid (sig={res['signature_status']})"
        print(f"sim-gate: PASS ({state})")
        for w in res["warnings"]:
            print(f"  WARN: {w}")
    else:
        print("sim-gate: FAIL", file=sys.stderr)
        for e in res["errors"]:
            print(f"  - {e}", file=sys.stderr)
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

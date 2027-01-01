#!/usr/bin/env node
/**
 * opsec-gate.mjs — Fail-closed Privacy, OpSec, Code Security, and CI Hardening gate.
 *
 * Modes:
 *   --full                         Scan all tracked files (respects hashed baseline for non-critical legacy entries)
 *   --no-baseline                  Ignore baseline (strict zero-tolerance audit)
 *   --staged                       Scan staged git diff (pre-commit hook use)
 *   --pr --base <ref> --head <ref> Scan PR diff (no baseline!), commit messages, PR metadata, and workflow files
 *   --pr-meta-file <json>          JSON file with { title, body, comments } (written by github-script, never shell)
 *   --paths <p1,p2>                Scan only specific paths/prefixes
 *   --update-baseline              Write/tighten config/opsec-baseline.json (SHA-256 fingerprints only; refuses criticals)
 *   --json                         Emit machine-readable redacted JSON report
 *   --markdown                     Emit redacted Markdown summary (suitable for $GITHUB_STEP_SUMMARY)
 *   --out-md <file>                Also write Markdown summary to file
 *
 * Exit codes:
 *   0  zero active findings
 *   1  one or more active findings, or fail-closed scanner/config error
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  BASELINE_SCHEMA,
  formatFindingsMarkdown,
  formatFindingsSarif,
  loadBaseline,
  loadRulebook,
  normalizeRelPath,
  scanPrMetadata,
  scanText,
  scanUnifiedDiff
} from './opsec-engine.mjs';

const ROOT = process.cwd();
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_RULES_PATH = fs.existsSync(path.join(SCRIPT_DIR, 'opsec-rules.json'))
  ? path.join(SCRIPT_DIR, 'opsec-rules.json')
  : path.join(ROOT, 'config', 'opsec-rules.json');
const DEFAULT_BASELINE_PATH = fs.existsSync(path.join(SCRIPT_DIR, 'opsec-baseline.json'))
  ? path.join(SCRIPT_DIR, 'opsec-baseline.json')
  : path.join(ROOT, 'config', 'opsec-baseline.json');

const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|icns|bmp|woff2?|ttf|otf|eot|zip|gz|tgz|bz2|xz|7z|exe|dll|so|dylib|node|wasm|pdf|pkcs|der|pem|keystore|sqlite|db|class|jar|pyc|o|a|rlib)$/i;
const BINARY_PATHS = new Set(['bin/pqc-secrets.linux-x64', 'bin/pqc-secrets.darwin-arm64']);
const SELF_RULE_FILES = new Set([
  'config/opsec-rules.json',
  'config/opsec-baseline.json',
  'config/gitleaks.dist.toml',
  '.github/scripts/opsec/opsec-rules.json',
  '.github/scripts/opsec/opsec-baseline.json',
  '.github/scripts/opsec/opsec-ci.test.mjs',
  'scripts/opsec/opsec-ci.test.mjs',
  '.gitleaks.toml',
  'gitleaks.toml',
  'tests/opsec-ci.test.mjs'
]);

function parseArgs(argv) {
  const opts = {
    mode: 'full',
    base: '',
    head: 'HEAD',
    prMetaFile: '',
    paths: [],
    noBaseline: false,
    updateBaseline: false,
    json: false,
    markdown: false,
    outMd: '',
    sarifOut: '',
    rulesPath: DEFAULT_RULES_PATH,
    baselinePath: DEFAULT_BASELINE_PATH
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--full') opts.mode = 'full';
    else if (a === '--staged') opts.mode = 'staged';
    else if (a === '--pr') opts.mode = 'pr';
    else if (a === '--base') opts.base = argv[++i] || '';
    else if (a === '--head') opts.head = argv[++i] || 'HEAD';
    else if (a === '--pr-meta-file') opts.prMetaFile = argv[++i] || '';
    else if (a === '--paths') {
      const val = argv[++i] || '';
      opts.paths.push(...val.split(',').map((s) => normalizeRelPath(s.trim())).filter(Boolean));
    }
    else if (a === '--no-baseline') opts.noBaseline = true;
    else if (a === '--update-baseline') opts.updateBaseline = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--markdown') opts.markdown = true;
    else if (a === '--out-md') opts.outMd = argv[++i] || '';
    else if (a === '--sarif') opts.sarifOut = argv[++i] || '';
    else if (a === '--rules') opts.rulesPath = path.resolve(argv[++i] || DEFAULT_RULES_PATH);
    else if (a === '--baseline') opts.baselinePath = path.resolve(argv[++i] || DEFAULT_BASELINE_PATH);
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/opsec-gate.mjs [--full|--staged|--pr --base <ref> --head <ref>] [--pr-meta-file <json>] [--paths <p1,p2>] [--no-baseline] [--update-baseline] [--json|--markdown] [--out-md <file>]');
      process.exit(0);
    }
  }
  return opts;
}

function isBinaryFile(rel, buf) {
  if (BINARY_EXT.test(rel) || BINARY_PATHS.has(rel)) return true;
  return buf.subarray(0, 8192).includes(0);
}

function listTrackedFiles(pathPrefixes = []) {
  const out = execFileSync('git', ['ls-files'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const files = out.split(/\r?\n/).map(normalizeRelPath).filter(Boolean);
  if (pathPrefixes.length === 0) return files;
  return files.filter((f) => pathPrefixes.some((p) => f === p || f.startsWith(`${p.replace(/\/+$/, '')}/`)));
}

function scanFiles(files, rules, baselineFingerprints, includeBaselined = false) {
  const findings = [];
  for (const rel of files) {
    if (SELF_RULE_FILES.has(rel)) continue;
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue;
    const buf = fs.readFileSync(abs);
    if (isBinaryFile(rel, buf)) continue;
    const text = buf.toString('utf8');
    findings.push(...scanText(text, { filePath: rel, rules, baselineFingerprints, includeBaselined }));
  }
  return findings;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { rules } = loadRulebook(opts.rulesPath);
  const baseline = opts.noBaseline
    ? { entries: [], fingerprints: new Set() }
    : loadBaseline(opts.baselinePath);

  let findings = [];

  if (opts.updateBaseline) {
    const files = listTrackedFiles(opts.paths);
    const allFindings = scanFiles(files, rules, new Set(), true);
    const criticals = allFindings.filter((f) => f.severity === 'critical');
    if (criticals.length > 0) {
      console.error(`Refusing to baseline ${criticals.length} critical finding(s):`);
      for (const c of criticals) {
        console.error(`  [${c.ruleId}] ${c.filePath}:${c.line} ${c.redactedPreview}`);
      }
      process.exit(1);
    }
    const seen = new Set();
    const entries = [];
    for (const f of allFindings) {
      if (seen.has(f.fingerprint)) continue;
      seen.add(f.fingerprint);
      entries.push({
        fingerprint: f.fingerprint,
        ruleId: f.ruleId,
        filePath: f.filePath,
        note: 'acknowledged legacy entry (hashed only — ratchet down with npm run opsec:clean)'
      });
    }
    entries.sort((a, b) => a.filePath.localeCompare(b.filePath) || a.ruleId.localeCompare(b.ruleId) || a.fingerprint.localeCompare(b.fingerprint));
    fs.mkdirSync(path.dirname(opts.baselinePath), { recursive: true });
    fs.writeFileSync(
      opts.baselinePath,
      JSON.stringify(
        {
          schema: BASELINE_SCHEMA,
          generatedAt: new Date().toISOString(),
          entries
        },
        null,
        2
      ) + '\n',
      'utf8'
    );
    console.log(`Updated ${path.relative(ROOT, opts.baselinePath)} with ${entries.length} hashed non-critical fingerprint(s).`);
    process.exit(0);
  }

  if (opts.mode === 'staged') {
    const diff = execFileSync('git', ['diff', '--cached', '--unified=0'], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024
    });
    findings = scanUnifiedDiff(diff, { rules }).filter((f) => !SELF_RULE_FILES.has(f.filePath));
  } else if (opts.mode === 'pr') {
    if (!opts.base) {
      throw new Error('--pr mode requires --base <ref>');
    }
    // 1. Strict diff scan: ZERO baseline exemptions for newly added lines in a PR.
    const diff = execFileSync('git', ['diff', '--unified=0', `${opts.base}...${opts.head}`], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024
    });
    findings.push(...scanUnifiedDiff(diff, { rules }).filter((f) => !SELF_RULE_FILES.has(f.filePath)));

    // 2. Commit messages in PR range.
    const commitMsgs = execFileSync('git', ['log', '--format=%B%n---', `${opts.base}..${opts.head}`], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024
    })
      .split(/\n---\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    // 3. PR title/body/comments from file if provided.
    let prMeta = { title: '', body: '', comments: [] };
    if (opts.prMetaFile) {
      const parsedMeta = JSON.parse(fs.readFileSync(path.resolve(opts.prMetaFile), 'utf8'));
      prMeta = {
        title: String(parsedMeta?.title || ''),
        body: String(parsedMeta?.body || ''),
        comments: Array.isArray(parsedMeta?.comments) ? parsedMeta.comments.map(String) : []
      };
    }
    findings.push(...scanPrMetadata({ ...prMeta, commits: commitMsgs }, { rules }));

    // 4. Full workflow & rule-integrity audit on current tree.
    const workflowFiles = listTrackedFiles(['.github/workflows']);
    findings.push(...scanFiles(workflowFiles, rules, baseline.fingerprints));
  } else {
    const files = listTrackedFiles(opts.paths);
    findings = scanFiles(files, rules, baseline.fingerprints);
  }

  // Deduplicate identical findings across overlapping phases
  const unique = [];
  const seenKey = new Set();
  for (const f of findings) {
    const key = `${f.ruleId}\0${f.filePath}\0${f.line}\0${f.fingerprint}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    unique.push(f);
  }

  const active = unique.filter((f) => !f.baselined);
  const md = formatFindingsMarkdown(active);

  if (opts.outMd) {
    fs.mkdirSync(path.dirname(path.resolve(opts.outMd)), { recursive: true });
    fs.writeFileSync(path.resolve(opts.outMd), md + '\n', 'utf8');
  }
  if (opts.sarifOut) {
    const sarif = formatFindingsSarif(active);
    fs.mkdirSync(path.dirname(path.resolve(opts.sarifOut)), { recursive: true });
    fs.writeFileSync(path.resolve(opts.sarifOut), JSON.stringify(sarif, null, 2) + '\n', 'utf8');
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: active.length === 0,
          mode: opts.mode,
          activeCount: active.length,
          findings: active
        },
        null,
        2
      )
    );
  } else if (opts.markdown) {
    console.log(md);
  } else {
    if (active.length === 0) {
      console.log(`opsec-gate [${opts.mode}]: PASS (0 active findings across ${rules.length} rules).`);
    } else {
      console.error(`opsec-gate [${opts.mode}]: FAIL (${active.length} active finding(s)):`);
      for (const f of active) {
        console.error(
          `  [${f.severity.toUpperCase()}] (${f.category}/${f.ruleId}) ${f.filePath}:${f.line} — ${f.redactedPreview}`
        );
      }
      const cleanRel = normalizeRelPath(path.relative(ROOT, path.join(SCRIPT_DIR, 'opsec-clean.mjs')));
      console.error(`\nRun \`node ${cleanRel} --dry-run\` to preview safe replacements for privacy/opsec findings.`);
    }
  }

  process.exitCode = active.length > 0 ? 1 : 0;
}

try {
  main();
} catch (err) {
  console.error(`opsec-gate failed closed: ${String(err?.message || err)}`);
  process.exit(1);
}

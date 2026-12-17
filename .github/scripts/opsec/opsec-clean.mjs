#!/usr/bin/env node
/**
 * opsec-clean.mjs — Deterministic privacy/opsec scrubber driven by config/opsec-rules.json.
 *
 * Defaults to --dry-run (prints redacted summary only, modifies nothing).
 * Pass --write to apply deterministic replacements in place.
 *
 * Usage:
 *   node scripts/opsec-clean.mjs [--dry-run|--write] [--paths <p1,p2>] [--categories privacy-opsec,secrets]
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { cleanText, loadRulebook, normalizeRelPath } from './opsec-engine.mjs';

const ROOT = process.cwd();
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_RULES_PATH = fs.existsSync(path.join(SCRIPT_DIR, 'opsec-rules.json'))
  ? path.join(SCRIPT_DIR, 'opsec-rules.json')
  : path.join(ROOT, 'config', 'opsec-rules.json');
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
const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|icns|bmp|woff2?|ttf|otf|eot|zip|gz|tgz|bz2|xz|7z|exe|dll|so|dylib|node|wasm|pdf|pkcs|der|pem|keystore|sqlite|db|class|jar|pyc|o|a|rlib)$/i;
const BINARY_PATHS = new Set(['bin/pqc-secrets.linux-x64', 'bin/pqc-secrets.darwin-arm64']);

function parseArgs(argv) {
  const opts = {
    write: false,
    paths: [],
    categories: ['privacy-opsec', 'secrets'],
    rulesPath: DEFAULT_RULES_PATH,
    json: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--write') opts.write = true;
    else if (a === '--dry-run') opts.write = false;
    else if (a === '--json') opts.json = true;
    else if (a === '--paths') {
      const val = argv[++i] || '';
      opts.paths.push(...val.split(',').map((s) => normalizeRelPath(s.trim())).filter(Boolean));
    } else if (a === '--categories') {
      const val = argv[++i] || '';
      opts.categories = val.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (a === '--rules') {
      opts.rulesPath = path.resolve(argv[++i] || DEFAULT_RULES_PATH);
    } else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/opsec-clean.mjs [--dry-run|--write] [--paths <p1,p2>] [--categories privacy-opsec,secrets] [--json]');
      process.exit(0);
    }
  }
  return opts;
}

function listTargetFiles(pathPrefixes) {
  const out = execFileSync('git', ['ls-files'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const files = out.split(/\r?\n/).map(normalizeRelPath).filter(Boolean);
  if (pathPrefixes.length === 0) return files;
  return files.filter((f) => pathPrefixes.some((p) => f === p || f.startsWith(`${p.replace(/\/+$/, '')}/`)));
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { rules } = loadRulebook(opts.rulesPath);
  const files = listTargetFiles(opts.paths);

  const report = [];
  let totalReplacements = 0;

  for (const rel of files) {
    if (SELF_RULE_FILES.has(rel) || BINARY_EXT.test(rel) || BINARY_PATHS.has(rel)) continue;
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    const stat = fs.statSync(abs);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue;
    const buf = fs.readFileSync(abs);
    if (buf.subarray(0, 8192).includes(0)) continue;

    const original = buf.toString('utf8');
    const { cleaned, changes } = cleanText(original, {
      filePath: rel,
      rules,
      categories: opts.categories
    });
    if (changes.length === 0) continue;

    totalReplacements += changes.length;
    report.push({ filePath: rel, count: changes.length, changes });
    if (opts.write && cleaned !== original) {
      fs.writeFileSync(abs, cleaned, 'utf8');
    }
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          mode: opts.write ? 'write' : 'dry-run',
          filesAffected: report.length,
          totalReplacements,
          files: report
        },
        null,
        2
      )
    );
    return;
  }

  const label = opts.write ? 'CLEANED' : 'DRY-RUN';
  console.log(`opsec-clean [${label}]: ${totalReplacements} replacement(s) across ${report.length} file(s).`);
  for (const file of report.slice(0, 40)) {
    console.log(`  ${file.filePath} (${file.count})`);
    for (const c of file.changes.slice(0, 5)) {
      console.log(`    L${c.line} [${c.ruleId}] ${c.redactedBefore} -> ${c.replacement}`);
    }
    if (file.changes.length > 5) {
      console.log(`    ... +${file.changes.length - 5} more`);
    }
  }
  if (!opts.write && totalReplacements > 0) {
    console.log('\nRe-run with --write (optionally scoped with --paths) to apply these replacements.');
  }
}

try {
  main();
} catch (err) {
  console.error(`opsec-clean failed closed: ${String(err?.message || err)}`);
  process.exit(1);
}

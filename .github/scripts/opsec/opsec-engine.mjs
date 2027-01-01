/**
 * opsec-engine.mjs — Deterministic privacy, OpSec, code-security, and CI-hardening engine.
 *
 * Design invariants (AGENTS.md + ainish-security/SKILL.md):
 *   1. Deterministic code makes every allow/deny decision — never probabilistic text.
 *   2. Fail closed on malformed rulebooks, invalid regexes, or parse errors.
 *   3. Zero secondary disclosure: raw sensitive matches are NEVER emitted into logs,
 *      JSON reports, Markdown summaries, or baseline files. Every preview is redacted
 *      and every baseline entry stores a SHA-256 fingerprint only.
 *   4. Critical secrets can NEVER be baselined.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const RULES_SCHEMA = 'local-router/opsec-rules/v1';
export const BASELINE_SCHEMA = 'local-router/opsec-baseline/v1';
export const CRAWL_STATE_SCHEMA = 'local-router/opsec-crawl-state/v1';

const VALID_CATEGORIES = new Set(['secrets', 'privacy-opsec', 'code-security', 'ci-hardening']);
const VALID_SEVERITIES = new Set(['critical', 'high', 'medium', 'low']);
const MAX_LINE_SCAN_CHARS = 16_384;

// ── Glob matching (zero-dependency, deterministic) ──────────────────────────

function globToRegExp(glob) {
  let out = '^';
  let i = 0;
  while (i < glob.length) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 3;
        } else {
          out += '.*';
          i += 2;
        }
      } else {
        out += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      out += '[^/]';
      i += 1;
    } else if ('.+^$()|[]\\{}'.includes(ch)) {
      out += `\\${ch}`;
      i += 1;
    } else {
      out += ch;
      i += 1;
    }
  }
  out += '$';
  return new RegExp(out);
}

export function normalizeRelPath(filePath) {
  return String(filePath || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

export function matchesAnyGlob(relPath, globs) {
  if (!Array.isArray(globs) || globs.length === 0) return false;
  const normalized = normalizeRelPath(relPath);
  return globs.some((g) => {
    if (g === '**') return normalized !== 'pr-metadata';
    if (g === 'pr-metadata') return normalized === 'pr-metadata';
    return globToRegExp(g).test(normalized);
  });
}

// ── Redaction & Fingerprinting (Zero Secondary Disclosure) ──────────────────

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');
}

export function fingerprintFinding(ruleId, filePath, matchedValue) {
  const canonical = `${ruleId}\0${normalizeRelPath(filePath)}\0${String(matchedValue || '').trim()}`;
  return `sha256:${sha256Hex(canonical).slice(0, 24)}`;
}

/**
 * Redact a matched value before it can ever touch stdout, CI logs, JSON, or PR bodies.
 * Always preserves enough structural shape for triage while stripping sensitive payloads.
 */
export function redactValue(raw, category = 'secrets') {
  const s = String(raw || '').trim();
  const tag = sha256Hex(s).slice(0, 8);
  if (!s) return `[empty:${tag}]`;

  if (category === 'secrets') {
    const prefix = s.slice(0, Math.min(4, Math.floor(s.length / 4)));
    return `${prefix}***[REDACTED len=${s.length} h=${tag}]`;
  }

  // Personal email: keep first char + TLD only
  if (s.includes('@') && !s.includes('/') && !s.includes('\\')) {
    const [local, domain] = s.split('@');
    const tld = domain?.split('.').slice(-1)[0] || '***';
    return `${(local || '').slice(0, 1)}***@***.${tld} [h=${tag}]`;
  }

  // Local path: redact username/volume segment
  if (/^(\/(?:Users|Volumes|home)\/|[A-Za-z]:\\Users\\)/.test(s)) {
    const redacted = s
      .replace(/^(\/(?:Users|Volumes|home)\/)([^/]+)(\/?)/, '$1[REDACTED]$3')
      .replace(/^([A-Za-z]:\\Users\\)([^\\]+)(\\?)/, '$1[REDACTED]$3');
    return `${redacted} [h=${tag}]`;
  }

  // Hostname / URL with workspace prefix (e.g. user--ep-foo.modal.direct)
  if (s.includes('--') && s.includes('.modal.direct')) {
    const idx = s.indexOf('--');
    return `[REDACTED]${s.slice(idx)} [h=${tag}]`;
  }

  // IPv4 / LAN hostname
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) {
    const parts = s.split('.');
    return `${parts[0]}.${parts[1]}.x.x [h=${tag}]`;
  }

  if (s.length <= 8) return `***[REDACTED h=${tag}]`;
  return `${s.slice(0, 3)}***${s.slice(-3)} [h=${tag}]`;
}

// ── Rulebook loading & validation (fail closed) ─────────────────────────────

export function validateRule(rule) {
  if (!rule || typeof rule !== 'object') {
    throw new Error('OpSec rule must be an object');
  }
  if (typeof rule.id !== 'string' || !/^[a-z0-9][a-z0-9-]{2,64}$/.test(rule.id)) {
    throw new Error(`Invalid rule id: ${String(rule.id)}`);
  }
  if (!VALID_CATEGORIES.has(rule.category)) {
    throw new Error(`Rule "${rule.id}": invalid category "${rule.category}"`);
  }
  if (!VALID_SEVERITIES.has(rule.severity)) {
    throw new Error(`Rule "${rule.id}": invalid severity "${rule.severity}"`);
  }
  if (typeof rule.pattern !== 'string' || rule.pattern.length === 0 || rule.pattern.length > 1000) {
    throw new Error(`Rule "${rule.id}": invalid pattern length`);
  }
  const flags = typeof rule.flags === 'string' ? rule.flags : 'g';
  if (!/^[gimsuy]*$/.test(flags)) {
    throw new Error(`Rule "${rule.id}": invalid regex flags "${flags}"`);
  }
  // Ensure global flag for iterative matchAll/exec scanning
  const scanFlags = flags.includes('g') ? flags : `${flags}g`;
  let regex;
  try {
    regex = new RegExp(rule.pattern, scanFlags);
  } catch (err) {
    throw new Error(`Rule "${rule.id}": regex compilation failed: ${err.message}`);
  }
  const allowRegexes = (Array.isArray(rule.allowPatterns) ? rule.allowPatterns : []).map((p) => {
    try {
      return new RegExp(p, 'i');
    } catch (err) {
      throw new Error(`Rule "${rule.id}": allowPattern compilation failed: ${err.message}`);
    }
  });
  return {
    ...rule,
    flags: scanFlags,
    regex,
    allowRegexes,
    appliesTo: Array.isArray(rule.appliesTo) && rule.appliesTo.length > 0 ? rule.appliesTo : ['**'],
    excludePaths: Array.isArray(rule.excludePaths) ? rule.excludePaths : []
  };
}

export function loadRulebook(rulebookPath) {
  const abs = path.resolve(rulebookPath);
  const raw = fs.readFileSync(abs, 'utf8');
  const parsed = JSON.parse(raw);
  if (parsed?.schema !== RULES_SCHEMA || !Array.isArray(parsed.rules)) {
    throw new Error(`Invalid OpSec rulebook schema at ${abs}`);
  }
  const seen = new Set();
  const compiled = parsed.rules.map((rule) => {
    const c = validateRule(rule);
    if (seen.has(c.id)) {
      throw new Error(`Duplicate OpSec rule id "${c.id}"`);
    }
    seen.add(c.id);
    return c;
  });
  return { raw: parsed, rules: compiled };
}

export function loadBaseline(baselinePath) {
  if (!baselinePath || !fs.existsSync(baselinePath)) {
    return { entries: [], fingerprints: new Set() };
  }
  const parsed = JSON.parse(fs.readFileSync(path.resolve(baselinePath), 'utf8'));
  if (parsed?.schema !== BASELINE_SCHEMA || !Array.isArray(parsed.entries)) {
    throw new Error(`Invalid OpSec baseline schema at ${baselinePath}`);
  }
  const fingerprints = new Set();
  for (const entry of parsed.entries) {
    if (typeof entry?.fingerprint === 'string' && entry.fingerprint.startsWith('sha256:')) {
      fingerprints.add(entry.fingerprint);
    }
  }
  return { entries: parsed.entries, fingerprints };
}

// ── Scanning (Files, Diffs, PR Metadata) ────────────────────────────────────

function ruleAppliesToFile(rule, filePath) {
  const rel = normalizeRelPath(filePath);
  if (!matchesAnyGlob(rel, rule.appliesTo)) return false;
  if (matchesAnyGlob(rel, rule.excludePaths)) return false;
  return true;
}

function isAllowedMatch(rule, matchText, lineText) {
  if (lineText.includes('opsec-ignore-line')) return true;
  for (const allowRe of rule.allowRegexes) {
    if (allowRe.test(matchText) || allowRe.test(lineText)) return true;
  }
  return false;
}

/**
 * Scan a full text buffer line by line.
 * Never returns raw matched secret/PII strings in findings.
 */
export function scanText(text, { filePath, rules, baselineFingerprints = new Set(), includeBaselined = false } = {}) {
  const rel = normalizeRelPath(filePath || 'unknown');
  const applicable = rules.filter((r) => ruleAppliesToFile(r, rel));
  if (applicable.length === 0) return [];

  const findings = [];
  const lines = String(text ?? '').split(/\r?\n/);

  // Track multi-line workflow checks (e.g., missing top-level permissions in .github/workflows/*.yml)
  if (rel.startsWith('.github/workflows/') && /\.ya?ml$/i.test(rel)) {
    const hasTopPermissions = /^permissions\s*:/m.test(text);
    if (!hasTopPermissions) {
      const fp = fingerprintFinding('ci-missing-permissions', rel, 'missing-top-level-permissions');
      const baselined = baselineFingerprints.has(fp);
      if (!baselined || includeBaselined) {
        findings.push({
          ruleId: 'ci-missing-permissions',
          category: 'ci-hardening',
          severity: 'high',
          description: 'GitHub Actions workflow lacks an explicit top-level permissions: block (least privilege)',
          filePath: rel,
          line: 1,
          fingerprint: fp,
          redactedPreview: 'missing top-level permissions:',
          baselined,
          suggestedReplacement: null
        });
      }
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (!rawLine) continue;
    const line = rawLine.length > MAX_LINE_SCAN_CHARS ? rawLine.slice(0, MAX_LINE_SCAN_CHARS) : rawLine;

    for (const rule of applicable) {
      rule.regex.lastIndex = 0;
      let m;
      while ((m = rule.regex.exec(line)) !== null) {
        const matched = m[0];
        if (!matched) {
          rule.regex.lastIndex += 1;
          continue;
        }
        if (isAllowedMatch(rule, matched, line)) continue;

        const fp = fingerprintFinding(rule.id, rel, matched);
        // Critical secrets can NEVER be suppressed by a baseline.
        const baselined = rule.severity !== 'critical' && baselineFingerprints.has(fp);
        if (baselined && !includeBaselined) continue;

        findings.push({
          ruleId: rule.id,
          category: rule.category,
          severity: rule.severity,
          owasp: rule.owasp || null,
          cwe: rule.cwe || null,
          description: rule.description,
          filePath: rel,
          line: i + 1,
          fingerprint: fp,
          redactedPreview: redactValue(matched, rule.category),
          baselined,
          suggestedReplacement: rule.replacement ?? null
        });
      }
    }
  }

  return findings;
}

/**
 * Scan added lines (+) of a unified git diff.
 * PR diff mode NEVER uses the historical baseline — every newly introduced violation fails closed.
 */
export function scanUnifiedDiff(diffText, { rules } = {}) {
  const findings = [];
  const lines = String(diffText ?? '').split(/\r?\n/);
  let currentFile = null;
  let currentLine = 0;

  for (const rawLine of lines) {
    if (rawLine.startsWith('+++ b/')) {
      currentFile = normalizeRelPath(rawLine.slice(6).trim());
      continue;
    }
    if (rawLine.startsWith('+++ /dev/null')) {
      currentFile = null;
      continue;
    }
    const hunk = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      currentLine = Number.parseInt(hunk[1], 10);
      continue;
    }
    if (!currentFile) continue;

    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      const addedContent = rawLine.slice(1);
      const applicable = rules.filter((r) => ruleAppliesToFile(r, currentFile));
      const bounded = addedContent.length > MAX_LINE_SCAN_CHARS
        ? addedContent.slice(0, MAX_LINE_SCAN_CHARS)
        : addedContent;

      for (const rule of applicable) {
        rule.regex.lastIndex = 0;
        let m;
        while ((m = rule.regex.exec(bounded)) !== null) {
          const matched = m[0];
          if (!matched) {
            rule.regex.lastIndex += 1;
            continue;
          }
          if (isAllowedMatch(rule, matched, bounded)) continue;
          findings.push({
            ruleId: rule.id,
            category: rule.category,
            severity: rule.severity,
            description: rule.description,
            filePath: currentFile,
            line: currentLine,
            fingerprint: fingerprintFinding(rule.id, currentFile, matched),
            redactedPreview: redactValue(matched, rule.category),
            baselined: false,
            suggestedReplacement: rule.replacement ?? null
          });
        }
      }
      currentLine += 1;
    } else if (!rawLine.startsWith('-')) {
      currentLine += 1;
    }
  }

  return findings;
}

/**
 * Scan public PR metadata (title, body, commit messages, comments) for web-exposed leaks.
 */
export function scanPrMetadata({ title = '', body = '', commits = [], comments = [] }, { rules } = {}) {
  const chunks = [];
  if (title) chunks.push(`# PR Title\n${title}`);
  if (body) chunks.push(`# PR Body\n${body}`);
  for (const c of commits || []) {
    if (c) chunks.push(`# Commit\n${c}`);
  }
  for (const cm of comments || []) {
    if (cm) chunks.push(`# Comment\n${cm}`);
  }
  if (chunks.length === 0) return [];
  return scanText(chunks.join('\n'), {
    filePath: 'pr-metadata',
    rules,
    baselineFingerprints: new Set()
  });
}

// ── Deterministic Cleaner ───────────────────────────────────────────────────

/**
 * Deterministically scrub matches for rules that define a safe `replacement`.
 * Returns { cleaned, changes: [{ ruleId, line, redactedBefore, replacement }] }.
 */
export function cleanText(text, { filePath, rules, categories = ['privacy-opsec', 'secrets'] } = {}) {
  const rel = normalizeRelPath(filePath || 'unknown');
  const categorySet = new Set(categories);
  const applicable = rules.filter(
    (r) => categorySet.has(r.category) && typeof r.replacement === 'string' && ruleAppliesToFile(r, rel)
  );
  if (applicable.length === 0) {
    return { cleaned: text, changes: [] };
  }

  const lines = String(text ?? '').split(/\r?\n/);
  const changes = [];
  const outLines = lines.map((line, idx) => {
    let updated = line;
    for (const rule of applicable) {
      rule.regex.lastIndex = 0;
      let changedInRule = false;
      const next = updated.replace(rule.regex, (matched) => {
        if (isAllowedMatch(rule, matched, updated)) return matched;
        changedInRule = true;
        changes.push({
          ruleId: rule.id,
          line: idx + 1,
          redactedBefore: redactValue(matched, rule.category),
          replacement: rule.replacement
        });
        return rule.replacement;
      });
      if (changedInRule) updated = next;
    }
    return updated;
  });

  return {
    cleaned: outLines.join('\n'),
    changes
  };
}

// ── Past-PR Pattern Discovery (Self-Improving Rule Learner) ─────────────────

/**
 * Meta-detectors that spot classes of public web exposure in past PRs that may not
 * yet have a dedicated rule in `config/opsec-rules.json`, and synthesize safe,
 * general, deterministic rule proposals (never embedding raw secrets/PII in a rule!).
 */
const CANDIDATE_DISCOVERY_PROBES = [
  {
    id: 'opsec-personal-vercel-or-fly-preview',
    category: 'privacy-opsec',
    severity: 'medium',
    description: 'Personal cloud deployment preview URL (*.vercel.app / *.fly.dev / *.railway.app / *.workers.dev)',
    detectRegex: /\b[a-z0-9][a-z0-9-]{2,40}\.(?:workers\.dev|fly\.dev|railway\.app)\b/gi,
    proposedPattern: '\\b[a-z0-9][a-z0-9-]{2,40}\\.(?:workers\\.dev|fly\\.dev|railway\\.app)\\b',
    proposedFlags: 'gi',
    appliesTo: ['**', 'pr-metadata'],
    excludePaths: ['tests/**'],
    allowPatterns: ['(example|your-|placeholder|sample|demo)'],
    replacement: '<your-app>.example.invalid'
  },
  {
    id: 'opsec-mac-address',
    category: 'privacy-opsec',
    severity: 'medium',
    description: 'Hardware MAC address exposed in docs, logs, or PR text',
    detectRegex: /\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/gi,
    proposedPattern: '\\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\\b',
    proposedFlags: 'gi',
    appliesTo: ['**', 'pr-metadata'],
    excludePaths: ['tests/**', 'package-lock.json', 'src-tauri/Cargo.lock'],
    allowPatterns: ['00:00:00:00:00:00', 'ff:ff:ff:ff:ff:ff'],
    replacement: '<mac-redacted>'
  },
  {
    id: 'opsec-ssh-public-key',
    category: 'privacy-opsec',
    severity: 'medium',
    description: 'SSH public key with embedded user@host comment exposed in PR or repo',
    detectRegex: /\bssh-(?:ed25519|rsa)\s+[A-Za-z0-9+/=]{32,}(?:\s+\S+)?/g,
    proposedPattern: '\\bssh-(?:ed25519|rsa)\\s+[A-Za-z0-9+/=]{32,}',
    proposedFlags: 'g',
    appliesTo: ['**', 'pr-metadata'],
    excludePaths: ['tests/**'],
    allowPatterns: ['(example|placeholder|dummy|test)'],
    replacement: '<ssh-pubkey-redacted>'
  },
  {
    id: 'opsec-cloudflare-tunnel-id',
    category: 'privacy-opsec',
    severity: 'high',
    description: 'Cloudflare Tunnel UUID / cfargotunnel.com endpoint exposed publicly',
    detectRegex: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.cfargotunnel\.com\b/gi,
    proposedPattern: '\\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.cfargotunnel\\.com\\b',
    proposedFlags: 'gi',
    appliesTo: ['**', 'pr-metadata'],
    excludePaths: ['tests/**'],
    allowPatterns: ['00000000-0000-0000-0000-000000000000'],
    replacement: '<tunnel-id>.cfargotunnel.com'
  },
  {
    id: 'secret-jwt-literal',
    category: 'secrets',
    severity: 'critical',
    description: "Hardcoded JWT bearer/session token (eyJ...eyJ...)",
    detectRegex: /\beyJ[A-Za-z0-9_-]{12,}\.eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{16,}\b/g,
    proposedPattern: '\\beyJ[A-Za-z0-9_-]{12,}\\.eyJ[A-Za-z0-9_-]{12,}\\.[A-Za-z0-9_-]{16,}\\b',
    proposedFlags: 'g',
    appliesTo: ['**', 'pr-metadata'],
    excludePaths: ['tests/**'],
    allowPatterns: ['(example|placeholder|dummy|fake|test)'],
    replacement: '<JWT_REDACTED>'
  },
  {
    id: 'secret-dotenv-inline-assignment',
    category: 'secrets',
    severity: 'critical',
    description: 'Inline API_KEY/SECRET/TOKEN assignment with literal high-entropy value',
    detectRegex: /\b[A-Z0-9_]*(?:API_KEY|ACCESS_KEY|TOKEN_SECRET|PRIVATE_KEY|CLIENT_SECRET)\s*=\s*['"]?(?!\$|<|process\.env\.|YOUR_|your_|REDACTED|TEST|FAKE|DUMMY|EXAMPLE|changeme|placeholder|choose-a-)[A-Za-z0-9._~+/-]{24,}['"]?/g,
    proposedPattern: '\\b[A-Z0-9_]*(?:API_KEY|ACCESS_KEY|TOKEN_SECRET|PRIVATE_KEY|CLIENT_SECRET)\\s*=\\s*[\'"]?(?!\\$|<|process\\.env\\.|YOUR_|your_|REDACTED|TEST|FAKE|DUMMY|EXAMPLE|changeme|placeholder|choose-a-)[A-Za-z0-9._~+/-]{24,}[\'"]?',
    proposedFlags: 'g',
    appliesTo: ['**', 'pr-metadata'],
    excludePaths: ['tests/**', 'package-lock.json', 'src-tauri/Cargo.lock', '.agents/skills/**'],
    allowPatterns: ['(example|placeholder|dummy|fake|test|redacted|xxxx|your-|your_|_here|choose-a-|process\\.env\\.|\\$\\{|REPLACE|sample|mock)'],
    replacement: '<ENV_SECRET_REDACTED>'
  },
  {
    id: 'opsec-windows-drive-path',
    category: 'privacy-opsec',
    severity: 'medium',
    description: 'Local Windows non-system drive workspace path (e.g. D:\\...\\)',
    detectRegex: /\b[D-Z]:\\[A-Za-z0-9._ -]{2,32}\\[A-Za-z0-9._ \\-]{2,64}/g,
    proposedPattern: '\\b[D-Z]:\\\\[A-Za-z0-9._ -]{2,32}\\\\[A-Za-z0-9._ \\\\-]{2,64}',
    proposedFlags: 'g',
    appliesTo: ['src/**', 'docs/**', 'README.md', 'SETUP.md', 'pr-metadata'],
    excludePaths: ['tests/**', 'scripts/opsec-*.mjs', 'scripts/lib/opsec-engine.mjs'],
    allowPatterns: ['D:\\\\a\\\\', '(example|placeholder|sample)'],
    replacement: '<windows-local-path>'
  }
];

/**
 * Inspect crawled PR records (`{ number, title, body, patches: [{ filePath, patch }], comments }`)
 * to discover exposure patterns not yet covered by `existingRules`.
 * Returns `{ proposedRules, discoveryEvidence }` with EVERY match redacted.
 */
export function discoverCandidatePatterns(prRecords, existingRules, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const existingIds = new Set(existingRules.map((r) => r.id));
  const proposedMap = new Map();
  const discoveryEvidence = [];

  for (const pr of prRecords || []) {
    const surfaces = [
      { source: `PR#${pr.number}:metadata`, text: `${pr.title || ''}\n${pr.body || ''}` },
      ...((pr.comments || []).map((c, idx) => ({ source: `PR#${pr.number}:comment#${idx + 1}`, text: c }))),
      ...((pr.patches || []).map((p) => ({
        source: `PR#${pr.number}:${normalizeRelPath(p.filePath)}`,
        filePath: normalizeRelPath(p.filePath),
        // Only inspect added lines in patches so removed leaks don't re-trigger
        text: String(p.patch || '')
          .split(/\r?\n/)
          .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
          .map((l) => l.slice(1))
          .join('\n')
      })))
    ];

    for (const probe of CANDIDATE_DISCOVERY_PROBES) {
      if (existingIds.has(probe.id)) continue;
      const allowRes = (probe.allowPatterns || []).map((p) => new RegExp(p, 'i'));

      for (const surface of surfaces) {
        if (!surface.text) continue;
        if (surface.filePath && matchesAnyGlob(surface.filePath, probe.excludePaths || [])) continue;

        const lines = surface.text.split(/\r?\n/);
        for (const line of lines) {
          const bounded = line.length > MAX_LINE_SCAN_CHARS ? line.slice(0, MAX_LINE_SCAN_CHARS) : line;
          probe.detectRegex.lastIndex = 0;
          let m;
          while ((m = probe.detectRegex.exec(bounded)) !== null) {
            const matched = m[0];
            if (!matched) {
              probe.detectRegex.lastIndex += 1;
              continue;
            }
            if (allowRes.some((re) => re.test(matched) || re.test(bounded))) continue;

            discoveryEvidence.push({
              ruleId: probe.id,
              category: probe.category,
              severity: probe.severity,
              prNumber: pr.number,
              source: surface.source,
              redactedPreview: redactValue(matched, probe.category)
            });

            if (!proposedMap.has(probe.id)) {
              const candidateRule = {
                id: probe.id,
                category: probe.category,
                severity: probe.severity,
                description: probe.description,
                pattern: probe.proposedPattern,
                flags: probe.proposedFlags,
                appliesTo: probe.appliesTo,
                excludePaths: probe.excludePaths,
                allowPatterns: probe.allowPatterns,
                replacement: probe.replacement,
                addedBy: `crawler:PR#${pr.number}`,
                addedAt: today
              };
              // Fail closed: validate before proposing
              validateRule(candidateRule);
              proposedMap.set(probe.id, candidateRule);
            }
          }
        }
      }
    }
  }

  return {
    proposedRules: Array.from(proposedMap.values()),
    discoveryEvidence
  };
}

// ── Formatting (strictly redacted) ──────────────────────────────────────────

export function formatFindingsMarkdown(findings, { title = 'OpSec, Privacy & Code Security Gate' } = {}) {
  const active = findings.filter((f) => !f.baselined);
  const byCategory = new Map();
  for (const f of active) {
    byCategory.set(f.category, (byCategory.get(f.category) || 0) + 1);
  }

  const lines = [`## ${title}`, ''];
  if (active.length === 0) {
    lines.push('✅ **PASS** — 0 unbaselined findings across secrets, privacy/opsec, code security, and CI hardening.');
    return lines.join('\n');
  }

  lines.push(`❌ **FAIL** — ${active.length} unbaselined finding(s) detected (all matched values redacted):`, '');
  lines.push('| Category | Count |');
  lines.push('|---|---|');
  for (const [cat, count] of byCategory.entries()) {
    lines.push(`| \`${cat}\` | ${count} |`);
  }
  lines.push('', '| Severity | Rule | Location | Redacted Preview |', '|---|---|---|---|');
  for (const f of active.slice(0, 60)) {
    lines.push(
      `| \`${f.severity}\` | \`${f.ruleId}\` | \`${f.filePath}:${f.line}\` | \`${f.redactedPreview.replace(/\|/g, '\\|')}\` |`
    );
  }
  if (active.length > 60) {
    lines.push('', `_…and ${active.length - 60} more finding(s). Run \`npm run opsec:check\` locally for full redacted list._`);
  }
  lines.push('', '> Run `npm run opsec:clean -- --dry-run` to preview deterministic redactions for privacy/opsec findings.');
  return lines.join('\n');
}

/**
 * Emit strictly redacted SARIF 2.1.0 JSON for native GitHub Code Scanning / Security tab upload.
 * Zero secondary disclosure: matched raw values are NEVER written to SARIF output.
 */
export function formatFindingsSarif(findings, { toolVersion = '2.0.0' } = {}) {
  const active = findings.filter((f) => !f.baselined);
  const sevMap = { critical: 'error', high: 'error', medium: 'warning', low: 'note' };
  const rulesById = new Map();
  const results = [];

  for (const f of active) {
    if (!rulesById.has(f.ruleId)) {
      const tags = [f.category];
      if (f.owasp) tags.push(`OWASP:${f.owasp}`);
      if (f.cwe) tags.push(f.cwe);
      rulesById.set(f.ruleId, {
        id: f.ruleId,
        name: f.ruleId,
        shortDescription: { text: f.description || f.ruleId },
        defaultConfiguration: { level: sevMap[f.severity] || 'warning' },
        properties: {
          tags,
          'security-severity': f.severity === 'critical' ? '9.5' : (f.severity === 'high' ? '7.5' : (f.severity === 'medium' ? '5.0' : '3.0'))
        }
      });
    }
    const uri = normalizeRelPath(f.filePath === 'pr-metadata' ? 'README.md' : f.filePath);
    results.push({
      ruleId: f.ruleId,
      level: sevMap[f.severity] || 'warning',
      message: {
        text: `[${f.severity.toUpperCase()}] ${f.description || f.ruleId} (redacted: ${f.redactedPreview})`
      },
      partialFingerprints: {
        primaryLocationLineHash: f.fingerprint
      },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri },
            region: { startLine: Math.max(1, Number(f.line) || 1) }
          }
        }
      ]
    });
  }

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'ainish-opsec-gate',
            version: toolVersion,
            informationUri: 'https://github.com/nbiish/ainish-coder',
            rules: Array.from(rulesById.values())
          }
        },
        results
      }
    ]
  };
}

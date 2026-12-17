#!/usr/bin/env node
/**
 * opsec-crawl-prs.mjs — Past-PR Privacy, OpSec & Code-Security Crawler and Rule Learner.
 *
 * Crawls historical GitHub PRs (metadata, comments, and bounded patch diffs) via
 * GITHUB_TOKEN + GitHub REST API (or `gh api` locally when no token is in env):
 *   1. Audits past PRs against `config/opsec-rules.json` to build a strictly redacted
 *      inventory of web-exposed items that may need follow-up scrubbing/rotation.
 *   2. Runs `discoverCandidatePatterns()` to detect NEW exposure classes not yet
 *      represented in `config/opsec-rules.json` and proposes validated deterministic rules.
 *   3. With `--propose-rules`, appends validated new rules to `config/opsec-rules.json`
 *      and updates the incremental cursor in `data/opsec-crawl-state.json` so CI can
 *      open/update a human-reviewed Draft PR (never auto-commits to main).
 *
 * Zero Secondary Disclosure:
 *   Raw matched values are NEVER printed, logged, or stored in state/reports/PR bodies.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  CRAWL_STATE_SCHEMA,
  discoverCandidatePatterns,
  loadRulebook,
  normalizeRelPath,
  scanPrMetadata,
  scanUnifiedDiff,
  validateRule
} from './opsec-engine.mjs';

const ROOT = process.cwd();
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_RULES_PATH = fs.existsSync(path.join(SCRIPT_DIR, 'opsec-rules.json'))
  ? path.join(SCRIPT_DIR, 'opsec-rules.json')
  : path.join(ROOT, 'config', 'opsec-rules.json');
const DEFAULT_STATE_PATH = fs.existsSync(path.join(SCRIPT_DIR, 'opsec-rules.json'))
  ? path.join(SCRIPT_DIR, 'opsec-crawl-state.json')
  : path.join(ROOT, 'data', 'opsec-crawl-state.json');
const MAX_PATCH_BYTES = 128 * 1024;
const MAX_FILES_PER_PR = 80;

function parseArgs(argv) {
  const opts = {
    repo: process.env.GITHUB_REPOSITORY || '',
    limit: 60,
    sincePr: 0,
    incremental: false,
    proposeRules: false,
    dryRun: false,
    outJson: '',
    outMd: '',
    rulesPath: DEFAULT_RULES_PATH,
    statePath: DEFAULT_STATE_PATH
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--repo') opts.repo = argv[++i] || '';
    else if (a === '--limit') opts.limit = Math.max(1, Math.min(200, Number.parseInt(argv[++i] || '60', 10) || 60));
    else if (a === '--since-pr') opts.sincePr = Math.max(0, Number.parseInt(argv[++i] || '0', 10) || 0);
    else if (a === '--incremental') opts.incremental = true;
    else if (a === '--propose-rules') opts.proposeRules = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--out-json') opts.outJson = argv[++i] || '';
    else if (a === '--out-md') opts.outMd = argv[++i] || '';
    else if (a === '--rules') opts.rulesPath = path.resolve(argv[++i] || DEFAULT_RULES_PATH);
    else if (a === '--state') opts.statePath = path.resolve(argv[++i] || DEFAULT_STATE_PATH);
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/opsec-crawl-prs.mjs [--repo owner/name] [--limit 60] [--since-pr N] [--incremental] [--propose-rules] [--dry-run] [--out-md <file>] [--out-json <file>]');
      process.exit(0);
    }
  }
  return opts;
}

function detectRepoSlug() {
  try {
    const remote = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    const match = remote.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i);
    if (match) return match[1];
  } catch {
    // fall through
  }
  throw new Error('Unable to determine GitHub repo slug; pass --repo owner/name or set GITHUB_REPOSITORY');
}

function loadCrawlState(statePath) {
  if (!fs.existsSync(statePath)) {
    return {
      schema: CRAWL_STATE_SCHEMA,
      lastCrawledPr: 0,
      lastRunAt: null,
      totalPrsCrawled: 0,
      proposedRuleIds: []
    };
  }
  const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  return {
    schema: CRAWL_STATE_SCHEMA,
    lastCrawledPr: Number(parsed?.lastCrawledPr || 0),
    lastRunAt: parsed?.lastRunAt || null,
    totalPrsCrawled: Number(parsed?.totalPrsCrawled || 0),
    proposedRuleIds: Array.isArray(parsed?.proposedRuleIds) ? parsed.proposedRuleIds : []
  };
}

async function githubApiGet(endpoint) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  if (token) {
    const res = await fetch(`https://api.github.com${endpoint}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'local-router-opsec-crawler/1.0'
      },
      signal: AbortSignal.timeout(25_000)
    });
    if (!res.ok) {
      throw new Error(`GitHub API ${endpoint} returned HTTP ${res.status}`);
    }
    return res.json();
  }

  // Fallback to authenticated local `gh api` (no shell interpolation, arg array only,
  // suppress stderr progress/event hints so stdout stays clean JSON).
  const raw = execFileSync('gh', ['api', endpoint], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 32 * 1024 * 1024
  });
  return JSON.parse(raw);
}

async function fetchPrList(repo, limit, sincePr) {
  const prs = [];
  const perPage = Math.min(100, limit);
  const maxPages = Math.ceil(limit / perPage);

  for (let page = 1; page <= maxPages; page += 1) {
    const batch = await githubApiGet(
      `/repos/${repo}/pulls?state=all&sort=created&direction=desc&per_page=${perPage}&page=${page}`
    );
    if (!Array.isArray(batch) || batch.length === 0) break;
    for (const pr of batch) {
      if (pr.number <= sincePr) continue;
      prs.push(pr);
      if (prs.length >= limit) break;
    }
    if (batch.length < perPage || prs.length >= limit) break;
  }

  return prs.sort((a, b) => a.number - b.number);
}

async function fetchPrRecord(repo, prSummary) {
  const num = prSummary.number;
  const [filesRaw, issueCommentsRaw, reviewCommentsRaw] = await Promise.all([
    githubApiGet(`/repos/${repo}/pulls/${num}/files?per_page=${MAX_FILES_PER_PR}`).catch(() => []),
    githubApiGet(`/repos/${repo}/issues/${num}/comments?per_page=100`).catch(() => []),
    githubApiGet(`/repos/${repo}/pulls/${num}/comments?per_page=100`).catch(() => [])
  ]);

  const patches = (Array.isArray(filesRaw) ? filesRaw : [])
    .slice(0, MAX_FILES_PER_PR)
    .filter((f) => typeof f?.patch === 'string' && f.patch.length > 0)
    .map((f) => ({
      filePath: normalizeRelPath(f.filename),
      patch: f.patch.length > MAX_PATCH_BYTES ? f.patch.slice(0, MAX_PATCH_BYTES) : f.patch
    }));

  const comments = [
    ...(Array.isArray(issueCommentsRaw) ? issueCommentsRaw : []),
    ...(Array.isArray(reviewCommentsRaw) ? reviewCommentsRaw : [])
  ]
    .map((c) => String(c?.body || ''))
    .filter(Boolean);

  return {
    number: num,
    state: prSummary.state,
    merged: Boolean(prSummary.merged_at),
    title: String(prSummary.title || ''),
    body: String(prSummary.body || ''),
    patches,
    comments
  };
}

function buildMarkdownReport(summary) {
  const lines = [
    '# Past-PR OpSec, Privacy & Code-Security Crawl Report',
    '',
    `- **Repository:** \`${summary.repo}\``,
    `- **PRs crawled:** ${summary.prsCrawled} (${summary.prRange})`,
    `- **Existing-rule findings (redacted):** ${summary.totalFindings} across ${summary.prsWithFindings} PR(s)`,
    `- **New candidate rules discovered:** ${summary.proposedRules.length}`,
    ''
  ];

  if (summary.proposedRules.length > 0) {
    lines.push('## Newly Discovered Candidate Rules', '');
    lines.push('| Rule ID | Category | Severity | Discovered In | Description |');
    lines.push('|---|---|---|---|---|');
    for (const r of summary.proposedRules) {
      lines.push(`| \`${r.id}\` | \`${r.category}\` | \`${r.severity}\` | \`${r.addedBy}\` | ${r.description} |`);
    }
    lines.push('');
  }

  if (summary.findingsByRule.length > 0) {
    lines.push('## Historical PR Exposure Summary (All Values Redacted)', '');
    lines.push('| Rule ID | Category | Severity | Hits | Affected PRs (sample) |');
    lines.push('|---|---|---|---|---|');
    for (const row of summary.findingsByRule) {
      const prSample = row.prs.slice(0, 10).map((n) => `#${n}`).join(', ')
        + (row.prs.length > 10 ? ` (+${row.prs.length - 10})` : '');
      lines.push(`| \`${row.ruleId}\` | \`${row.category}\` | \`${row.severity}\` | ${row.count} | ${prSample} |`);
    }
    lines.push('');
  } else {
    lines.push('✅ No historical exposure hits found in crawled PR range.', '');
  }

  lines.push(
    '> All raw matches are redacted before emission. Candidate rules are delivered via Draft PR for human review — never auto-merged to `main`.'
  );
  return lines.join('\n');
}

export function analyzeCrawledPrRecords(prRecords, existingRules) {
  const ruleStats = new Map();
  const prHits = [];

  for (const pr of prRecords) {
    const metaFindings = scanPrMetadata(
      { title: pr.title, body: pr.body, comments: pr.comments },
      { rules: existingRules }
    );
    const patchFindings = [];
    for (const p of pr.patches || []) {
      const syntheticDiff = `+++ b/${p.filePath}\n${p.patch}`;
      patchFindings.push(...scanUnifiedDiff(syntheticDiff, { rules: existingRules }));
    }
    const combined = [...metaFindings, ...patchFindings];
    if (combined.length > 0) {
      prHits.push({ prNumber: pr.number, count: combined.length });
    }
    for (const f of combined) {
      const entry = ruleStats.get(f.ruleId) || {
        ruleId: f.ruleId,
        category: f.category,
        severity: f.severity,
        count: 0,
        prs: new Set()
      };
      entry.count += 1;
      entry.prs.add(pr.number);
      ruleStats.set(f.ruleId, entry);
    }
  }

  const { proposedRules, discoveryEvidence } = discoverCandidatePatterns(prRecords, existingRules);

  const findingsByRule = Array.from(ruleStats.values())
    .map((e) => ({
      ruleId: e.ruleId,
      category: e.category,
      severity: e.severity,
      count: e.count,
      prs: Array.from(e.prs).sort((a, b) => a - b)
    }))
    .sort((a, b) => b.count - a.count || a.ruleId.localeCompare(b.ruleId));

  return {
    totalFindings: findingsByRule.reduce((acc, r) => acc + r.count, 0),
    prsWithFindings: prHits.length,
    findingsByRule,
    proposedRules,
    discoveryEvidence
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const repo = opts.repo || detectRepoSlug();
  const { raw: rawRulebook, rules: existingRules } = loadRulebook(opts.rulesPath);
  const state = loadCrawlState(opts.statePath);
  const effectiveSince = opts.incremental ? Math.max(opts.sincePr, state.lastCrawledPr) : opts.sincePr;

  const prSummaries = await fetchPrList(repo, opts.limit, effectiveSince);
  const prRecords = [];
  for (const pr of prSummaries) {
    prRecords.push(await fetchPrRecord(repo, pr));
  }

  const analysis = analyzeCrawledPrRecords(prRecords, existingRules);
  const maxPr = prRecords.length > 0 ? prRecords[prRecords.length - 1].number : state.lastCrawledPr;
  const prRange = prRecords.length > 0
    ? `#${prRecords[0].number}..#${prRecords[prRecords.length - 1].number}`
    : 'none (up to date)';

  const summary = {
    repo,
    crawledAt: new Date().toISOString(),
    prsCrawled: prRecords.length,
    prRange,
    ...analysis
  };

  // Propose newly discovered rules into config/opsec-rules.json + update cursor (unless --dry-run)
  if (opts.proposeRules && !opts.dryRun) {
    if (analysis.proposedRules.length > 0) {
      const existingIds = new Set(rawRulebook.rules.map((r) => r.id));
      let added = 0;
      for (const candidate of analysis.proposedRules) {
        if (existingIds.has(candidate.id)) continue;
        validateRule(candidate);
        rawRulebook.rules.push(candidate);
        existingIds.add(candidate.id);
        added += 1;
      }
      if (added > 0) {
        rawRulebook.updatedAt = new Date().toISOString();
        fs.writeFileSync(opts.rulesPath, JSON.stringify(rawRulebook, null, 2) + '\n', 'utf8');
      }
    }

    const nextState = {
      schema: CRAWL_STATE_SCHEMA,
      lastCrawledPr: Math.max(state.lastCrawledPr, maxPr),
      lastRunAt: summary.crawledAt,
      totalPrsCrawled: state.totalPrsCrawled + prRecords.length,
      proposedRuleIds: Array.from(
        new Set([...state.proposedRuleIds, ...analysis.proposedRules.map((r) => r.id)])
      ).sort()
    };
    fs.mkdirSync(path.dirname(opts.statePath), { recursive: true });
    fs.writeFileSync(opts.statePath, JSON.stringify(nextState, null, 2) + '\n', 'utf8');
  }

  const markdown = buildMarkdownReport(summary);

  if (opts.outJson) {
    fs.mkdirSync(path.dirname(path.resolve(opts.outJson)), { recursive: true });
    fs.writeFileSync(path.resolve(opts.outJson), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  }
  if (opts.outMd) {
    fs.mkdirSync(path.dirname(path.resolve(opts.outMd)), { recursive: true });
    fs.writeFileSync(path.resolve(opts.outMd), markdown + '\n', 'utf8');
  }

  console.log(markdown);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  main().catch((err) => {
    console.error(`opsec-crawl-prs failed closed: ${String(err?.message || err)}`);
    process.exit(1);
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  RULES_SCHEMA,
  cleanText,
  discoverCandidatePatterns,
  fingerprintFinding,
  formatFindingsMarkdown,
  loadRulebook,
  redactValue,
  scanPrMetadata,
  scanText,
  scanUnifiedDiff,
  validateRule
} from './opsec-engine.mjs';
import { analyzeCrawledPrRecords } from './opsec-crawl-prs.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.cwd();
const RULES_PATH = fs.existsSync(path.join(SCRIPT_DIR, 'opsec-rules.json'))
  ? path.join(SCRIPT_DIR, 'opsec-rules.json')
  : path.join(ROOT, 'config', 'opsec-rules.json');

test('rulebook loads, matches schema, and compiles every regex cleanly', () => {
  const { raw, rules } = loadRulebook(RULES_PATH);
  assert.equal(raw.schema, RULES_SCHEMA);
  assert.ok(rules.length >= 18, `expected >= 18 rules, got ${rules.length}`);
  for (const rule of rules) {
    assert.ok(rule.regex instanceof RegExp, `${rule.id} regex must compile`);
  }

  assert.throws(
    () => validateRule({ id: 'bad-re', category: 'secrets', severity: 'critical', pattern: '[unclosed', flags: 'g' }),
    /regex compilation failed/
  );
  assert.throws(
    () => validateRule({ id: 'bad-cat', category: 'unknown', severity: 'high', pattern: 'foo', flags: 'g' }),
    /invalid category/
  );
});

test('secrets detection catches real tokens and redacts them with zero secondary disclosure', () => {
  const { rules } = loadRulebook(RULES_PATH);
  const fakeModalToken = 'wk-' + 'AbCdEf1234567890XyZ';
  const fakeOpenRouter = 'sk-or-v1-' + '1234567890abcdef1234567890abcdef';
  const sample = [
    `const a = "${fakeModalToken}";`,
    `const b = "${fakeOpenRouter}";`,
    'const prose = "marker-as-trailing-user-turn";'
  ].join('\n');

  const findings = scanText(sample, { filePath: 'src/demo.ts', rules });
  assert.equal(findings.length, 2, 'must catch both tokens and ignore hyphenated English prose');
  assert.ok(findings.every((f) => f.severity === 'critical'));

  const md = formatFindingsMarkdown(findings);
  assert.equal(md.includes(fakeModalToken), false);
  assert.equal(md.includes(fakeOpenRouter), false);
  assert.equal(redactValue(fakeModalToken, 'secrets').includes(fakeModalToken), false);
});

test('critical secrets can NEVER be suppressed by a baseline', () => {
  const { rules } = loadRulebook(RULES_PATH);
  const token = 'oc_sk_' + 'LiveTokenValue9876543210';
  const fp = fingerprintFinding('secret-provider-api-key', 'src/demo.ts', token);
  const findings = scanText(`const k = "${token}";`, {
    filePath: 'src/demo.ts',
    rules,
    baselineFingerprints: new Set([fp])
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].baselined, false);
});

test('privacy/opsec rules block personal endpoints, paths, emails, and LAN hosts while allowing placeholders', () => {
  const { rules } = loadRulebook(RULES_PATH);
  const leakText = [
    'const ep = "https://personx--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1";',
    'const p = "/Users/jdoe/private/repo";',
    'const em = "jdoe@university.edu";',
    'const lan = "box.attlocal.net";',
    'const tunnel = "my-secret-box.trycloudflare.com";'
  ].join('\n');

  const leakFindings = scanText(leakText, { filePath: 'docs/guide.md', rules });
  const ruleIds = new Set(leakFindings.map((f) => f.ruleId));
  assert.ok(ruleIds.has('opsec-personal-modal-endpoint'));
  assert.ok(ruleIds.has('opsec-local-filesystem-path'));
  assert.ok(ruleIds.has('opsec-personal-email'));
  assert.ok(ruleIds.has('opsec-private-lan-hostname'));
  assert.ok(ruleIds.has('opsec-ephemeral-tunnel-host'));

  const safeText = [
    'const ep = "https://<your-workspace>--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1";',
    'const gw = "https://inference.us-west.modal.direct/v1";',
    'const em = "10566304+user@users.noreply.github.com";',
    'const em2 = "alice@example.com";',
    'const loopback = "http://127.0.0.1:11434";'
  ].join('\n');
  assert.deepEqual(scanText(safeText, { filePath: 'docs/guide.md', rules }), []);
});

test('code-security, ci-hardening, PR diff, cleaner, and past-PR crawler work deterministically', () => {
  const { rules } = loadRulebook(RULES_PATH);
  const badWorkflow = [
    'name: Bad',
    'on:',
    '  pull_request_target:',
    'permissions: write-all',
    'jobs:',
    '  j:',
    '    steps:',
    '      - run: echo "${{ github.event.pull_request.title }}"'
  ].join('\n');
  const wfIds = new Set(scanText(badWorkflow, { filePath: '.github/workflows/bad.yml', rules }).map((f) => f.ruleId));
  assert.ok(wfIds.has('ci-pull-request-target'));
  assert.ok(wfIds.has('ci-permissions-write-all'));
  assert.ok(wfIds.has('ci-script-injection-expr'));

  const diff = [
    'diff --git a/README.md b/README.md',
    '--- a/README.md',
    '+++ b/README.md',
    '@@ -1,1 +1,2 @@',
    ' ok',
    '+https://personx--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1'
  ].join('\n');
  assert.equal(scanUnifiedDiff(diff, { rules }).length, 1);

  const metaFindings = scanPrMetadata({ title: 'PR', body: 'Path: /Users/jdoe/work' }, { rules });
  assert.ok(metaFindings.some((f) => f.ruleId === 'opsec-local-filesystem-path'));

  const { cleaned } = cleanText('Contact: jdoe@university.edu', { filePath: 'docs/a.md', rules });
  assert.equal(cleaned, 'Contact: <email-redacted>');

  const fakeJwt = [
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
    'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
    'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
  ].join('.');
  const prRecords = [{ number: 7, title: 'T', body: fakeJwt, comments: [], patches: [] }];
  const { proposedRules, discoveryEvidence } = discoverCandidatePatterns(prRecords, rules);
  assert.ok(proposedRules.some((r) => r.id === 'secret-jwt-literal'));
  assert.equal(discoveryEvidence.some((e) => e.redactedPreview.includes(fakeJwt)), false);
  assert.ok(analyzeCrawledPrRecords(prRecords, rules).proposedRules.length >= 1);
});

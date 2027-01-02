import test from 'node:test';
import assert from 'node:assert/strict';

const {
  parseResetHeaders,
  parseResetHint,
  looksLikeWindowExhaustion,
  decideCooldown
} = await import('../build/usage-policy.js');

const {
  usagePolicyFor,
  PROVIDER_USAGE_POLICIES,
  setProviderUsagePolicyOverride,
  setProviderUsagePolicyOverrides,
  effectiveSubscriptionLimitFor,
  sanitizeProviderSubscriptionLimitOverride
} = await import('../build/usage-policy-table.js');

// ---------------------------------------------------------------------------
// Reset evidence: three tiers, strongest first
// ---------------------------------------------------------------------------

test('Retry-After in seconds is a published reset', () => {
  const evidence = parseResetHeaders({ 'Retry-After': '120' });
  assert.equal(evidence.seconds, 120);
  assert.equal(evidence.source, 'header');
  assert.equal(evidence.inferred, false);
});

test('Retry-After as an HTTP-date becomes a positive delta', () => {
  const when = new Date(Date.now() + 90_000).toUTCString();
  const evidence = parseResetHeaders({ 'retry-after': when });
  assert.ok(evidence.seconds >= 85 && evidence.seconds <= 95, `expected ~90s, got ${evidence.seconds}`);
  assert.equal(evidence.source, 'header');
});

test('x-ratelimit-reset accepts compact units, epochs (sec and ms), clamps extremes, and bare seconds', () => {
  assert.equal(parseResetHeaders({ 'x-ratelimit-reset-requests': '1m30s' }), null,
    'compound forms are not guessed at — falls through rather than inventing a value');
  assert.equal(parseResetHeaders({ 'x-ratelimit-reset-requests': '30s' }).seconds, 30);
  assert.equal(parseResetHeaders({ 'x-ratelimit-reset-requests': '6h' }).seconds, 21600);
  assert.equal(parseResetHeaders({ 'x-ratelimit-reset': '45' }).seconds, 45);
  const epochSec = Math.floor(Date.now() / 1000) + 60;
  const fromEpochSec = parseResetHeaders({ 'x-ratelimit-reset': String(epochSec) });
  assert.ok(fromEpochSec.seconds >= 55 && fromEpochSec.seconds <= 65, `epoch sec should become ~60s, got ${fromEpochSec.seconds}`);
  // OpenRouter and several free-tier gateways send epoch milliseconds (13 digits).
  // Treating them as epoch seconds previously parked models for ~56,000 years.
  const epochMs = Date.now() + 60_000;
  const fromEpochMs = parseResetHeaders({ 'x-ratelimit-reset': String(epochMs) });
  assert.ok(fromEpochMs.seconds >= 55 && fromEpochMs.seconds <= 65, `epoch ms should become ~60s, got ${fromEpochMs.seconds}`);
  // Extreme or malformed future headers clamp to 24h max so models always recover.
  const clamped = parseResetHeaders({ 'Retry-After': '999999999' });
  assert.equal(clamped.seconds, 86400);
});

test('no rate-limit header means no header evidence', () => {
  assert.equal(parseResetHeaders({ 'content-type': 'application/json' }), null);
  assert.equal(parseResetHeaders({}), null);
});

test('a body hint is recognised and marked weaker than a header', () => {
  // The exact shape measured live on OpenRouter's free tier, 2026-11-18.
  const hint = parseResetHint('baidu/ernie-5.5-flash-preview:free is temporarily rate-limited upstream. Please retry shortly');
  assert.ok(hint, 'the real body must be recognised');
  assert.equal(hint.source, 'body-hint');
  assert.equal(hint.inferred, true, 'a vague hint is a guess and must say so');
});

test('an explicit body duration is not a guess', () => {
  const hint = parseResetHint('Rate limit exceeded. Please retry in 45 seconds.');
  assert.equal(hint.seconds, 45);
  assert.equal(hint.inferred, false, 'a stated number is evidence, not inference');
});

test('window-exhaustion wording is distinguishable from a burst limit', () => {
  assert.equal(looksLikeWindowExhaustion('You have hit your usage limit for this plan'), true);
  assert.equal(looksLikeWindowExhaustion('limit resets at 14:00'), true);
  assert.equal(looksLikeWindowExhaustion('temporarily rate-limited upstream. Please retry shortly'), false);
});

// ---------------------------------------------------------------------------
// Cooldown decisions
// ---------------------------------------------------------------------------

test('a published header always beats a plan window', () => {
  const decision = decideCooldown({
    policy: { class: 'subscription', windowMinutes: 300, note: 'glm' },
    errorType: 'upstream_http_rate_limit',
    headers: { 'Retry-After': '30' },
    bodyText: 'usage limit reached',
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800
  });
  assert.equal(decision.seconds, 30, 'the provider told us 30s; do not park for 5 hours');
  assert.equal(decision.evidence.source, 'header');
});

test('a subscription window exhaustion parks for the window, not five minutes', () => {
  const decision = decideCooldown({
    policy: { class: 'subscription', windowMinutes: 300, note: 'glm coding plan' },
    errorType: 'upstream_http_rate_limit',
    bodyText: 'You have reached your usage limit. It resets later.',
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800
  });
  assert.equal(decision.seconds, 18_000, '5-hour window = 18000s');
  assert.equal(decision.evidence.source, 'window');
  assert.match(decision.reason, /subscription window/i);
});

test('a burst hint on a subscription is capped at the window but stays short', () => {
  const decision = decideCooldown({
    policy: { class: 'subscription', windowMinutes: 300, note: 'glm' },
    errorType: 'upstream_http_rate_limit',
    bodyText: 'temporarily rate-limited upstream. please retry shortly',
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800
  });
  assert.equal(decision.seconds, 60, 'a burst hint is minutes, not the whole window');
});

test('nothing known falls back to the class default and admits it was a guess', () => {
  const decision = decideCooldown({
    policy: { class: 'free', note: 'unknown allowance' },
    errorType: 'upstream_http_unavailable',
    bodyText: 'bad gateway',
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800
  });
  assert.equal(decision.seconds, 300);
  assert.equal(decision.evidence.source, 'default');
  assert.equal(decision.evidence.inferred, true);
});

test('auth failures get the auth default, never the retry default', () => {
  const decision = decideCooldown({
    policy: { class: 'paid', note: 'metered' },
    errorType: 'upstream_http_auth',
    bodyText: 'invalid api key',
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800
  });
  assert.equal(decision.seconds, 1800);
});

test('upstream_http_quota without header parks for the longer quota cooldown instead of 5m burst default', () => {
  const decision = decideCooldown({
    policy: { class: 'free', note: 'opencode-zen free tier' },
    errorType: 'upstream_http_quota',
    bodyText: '{"type":"error","error":{"type":"FreeUsageLimitError","message":"Free usage limit reached"}}',
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800,
    defaultQuotaSeconds: 1800
  });
  assert.equal(decision.seconds, 1800);
  assert.equal(looksLikeWindowExhaustion('FreeUsageLimitError: Free usage limit reached'), true);
});

test('the same inputs always produce the same cooldown (determinism)', () => {
  const input = {
    policy: { class: 'paid', note: 'x' },
    errorType: 'upstream_http_rate_limit',
    headers: { 'Retry-After': '17' },
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800
  };
  assert.deepEqual(decideCooldown(input), decideCooldown(input));
});

// ---------------------------------------------------------------------------
// The provider table reflects what the operator stated
// ---------------------------------------------------------------------------

test('subscription providers (zai, github-copilot, antigravity, openai) carry rolling 5h window policies', () => {
  const subscriptions = Object.entries(PROVIDER_USAGE_POLICIES)
    .filter(([, policy]) => policy.class === 'subscription')
    .map(([name]) => name);
  assert.deepEqual(subscriptions, ['zai', 'github-copilot', 'antigravity', 'openai']);
  assert.equal(usagePolicyFor('zai').windowMinutes, 300, 'five-hour cool time');
  assert.equal(usagePolicyFor('github-copilot').windowMinutes, 300, 'five-hour cool time');
  assert.equal(usagePolicyFor('antigravity').windowMinutes, 300, 'five-hour cool time');
  assert.equal(usagePolicyFor('antigravity').resetPublished, true);
  assert.equal(usagePolicyFor('openai').windowMinutes, 300, 'five-hour rolling cool time for OpenAI ChatGPT/Codex');

  // ISO-8601 reset timestamp in body hint parses deterministically
  const futureIso = new Date(Date.now() + 90 * 60 * 1000).toISOString();
  const parsed = parseResetHint(`Antigravity Gemini Models 5h limit exhausted (0% remaining; resets ${futureIso}).`);
  assert.ok(parsed);
  assert.equal(parsed.inferred, false);
  assert.ok(parsed.seconds >= 88 * 60 && parsed.seconds <= 91 * 60);
});

test('Xiaomi is a token allowance, not a rolling window', () => {
  const policy = usagePolicyFor('xiaomi-mimo');
  assert.equal(policy.class, 'paid');
  assert.equal(policy.windowMinutes, undefined,
    'a designated token limit is a spend problem, not a window to wait out');
});

test('free tiers are recorded as unknown allowance rather than guessed', () => {
  for (const name of ['kilo', 'cline', 'opencode-zen']) {
    const policy = usagePolicyFor(name);
    assert.equal(policy.class, 'free');
    assert.equal(policy.windowMinutes, undefined);
    assert.match(policy.note, /undocumented|unknown/i, `${name} must admit the allowance is unknown`);
  }
});

test('local backends stay available so online and local usage can combine', () => {
  for (const name of ['ollama', 'unsloth', 'llama-cpp', 'llamacpp']) {
    assert.equal(usagePolicyFor(name).class, 'local', `${name} must remain a usable provider`);
  }
});

test('an unknown provider is unknown, not a silent subscription', () => {
  const policy = usagePolicyFor('brand-new-provider');
  assert.equal(policy.class, 'unknown');
  assert.match(policy.note, /no usage row/i);
});

test('provider aliases resolve to their canonical row', () => {
  assert.equal(usagePolicyFor('wafer').class, 'paid');
  assert.equal(usagePolicyFor('WAFER-SERVERLESS').class, 'paid');
  assert.equal(usagePolicyFor('xiaomi').class, 'paid');
  assert.equal(usagePolicyFor('llama_cpp').class, 'local');
});

test('Z.ai RPM burst code 1302 gets 60s burst hint, rolling window re-probes 15m->30m, and 404/quota escalate cleanly with caps', () => {
  const zaiPolicy = usagePolicyFor('zai');
  assert.equal(zaiPolicy.reprobeMinutes, 15);
  assert.equal(zaiPolicy.maxReprobeMinutes, 30);

  // Z.ai RPM/concurrency burst code 1302 -> 60s short burst, NOT rolling-window park.
  const burst = decideCooldown({
    policy: zaiPolicy,
    errorType: 'upstream_http_rate_limit',
    bodyText: '{"error":{"code":"1302","message":"Rate limit reached for requests"}}',
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800
  });
  assert.equal(burst.seconds, 60);
  assert.equal(burst.evidence.source, 'body-hint');

  // Z.ai rolling-window exhaustion -> 15m -> ~21m -> 30m cap.
  const w0 = decideCooldown({
    policy: zaiPolicy,
    errorType: 'upstream_http_rate_limit',
    bodyText: 'You have reached your usage limit for this plan.',
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800,
    reprobeStreak: 0
  });
  const w2 = decideCooldown({
    policy: zaiPolicy,
    errorType: 'upstream_http_rate_limit',
    bodyText: 'You have reached your usage limit for this plan.',
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800,
    reprobeStreak: 2
  });
  assert.equal(w0.seconds, 15 * 60);
  assert.equal(w2.seconds, 30 * 60);

  // Retired free 404 escalates 30m -> 60m -> 120m -> 240m cap (never permanently deletes).
  const nf0 = decideCooldown({
    policy: usagePolicyFor('openrouter'),
    errorType: 'upstream_model_not_found',
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800,
    reprobeStreak: 0
  });
  const nf4 = decideCooldown({
    policy: usagePolicyFor('openrouter'),
    errorType: 'upstream_model_not_found',
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800,
    reprobeStreak: 4
  });
  assert.equal(nf0.seconds, 1800);
  assert.equal(nf4.seconds, 4 * 3600);

  // Unpublished quota / 402 escalates up to 2h cap so topped-up balances or daily resets recover.
  const q4 = decideCooldown({
    policy: usagePolicyFor('xiaomi-mimo'),
    errorType: 'upstream_http_quota',
    defaultRetrySeconds: 300,
    defaultAuthSeconds: 1800,
    defaultQuotaSeconds: 1800,
    reprobeStreak: 4
  });
  assert.equal(q4.seconds, 2 * 3600);
});

test('operator-configured per-provider subscription limits drive window cooldowns and graceful re-probes', () => {
  try {
    // Reject invalid bounds and prototype keys
    assert.equal(sanitizeProviderSubscriptionLimitOverride({ enabled: true, windowHours: 0 }), null);
    assert.equal(sanitizeProviderSubscriptionLimitOverride({ enabled: true, windowHours: -2 }), null);
    assert.equal(sanitizeProviderSubscriptionLimitOverride({ enabled: true, windowHours: 1000 }), null);
    assert.equal(sanitizeProviderSubscriptionLimitOverride({ enabled: 'yes', windowHours: 5 }), null);
    setProviderUsagePolicyOverrides({ __proto__: { enabled: true, windowHours: 5 } });

    // Enable a 4-hour subscription limit on a normally metered provider (xiaomi-mimo)
    setProviderUsagePolicyOverride('xiaomi-mimo', { enabled: true, windowHours: 4 });
    const policy = usagePolicyFor('xiaomi-mimo');
    assert.equal(policy.class, 'subscription');
    assert.equal(policy.windowMinutes, 240);
    assert.equal(policy.operatorConfigured, true);

    const eff = effectiveSubscriptionLimitFor('xiaomi-mimo');
    assert.equal(eff.enabled, true);
    assert.equal(eff.windowHours, 4);
    assert.equal(eff.isOverride, true);

    // Strike 1 quota or generic 429 without burst hint parks for the full 4h window
    const firstPark = decideCooldown({
      policy,
      errorType: 'upstream_http_rate_limit',
      bodyText: 'Too Many Requests',
      defaultRetrySeconds: 300,
      defaultAuthSeconds: 1800,
      reprobeStreak: 0
    });
    assert.equal(firstPark.seconds, 4 * 3600);
    assert.equal(firstPark.evidence.source, 'window');

    // Short burst hint ("retry shortly") still stays 60s rather than parking for 4h
    const burst = decideCooldown({
      policy,
      errorType: 'upstream_http_rate_limit',
      bodyText: 'temporarily rate-limited upstream. Please retry shortly',
      defaultRetrySeconds: 300,
      defaultAuthSeconds: 1800,
      reprobeStreak: 0
    });
    assert.equal(burst.seconds, 60);
    assert.equal(burst.evidence.source, 'body-hint');

    // Half-open re-probe after the 4h window fails (model still not ready yet) ->
    // fails gracefully with a shorter bounded recovery re-probe (15% of 240m = 36m)
    const reprobeFail = decideCooldown({
      policy,
      errorType: 'upstream_http_quota',
      bodyText: 'quota still exhausted',
      defaultRetrySeconds: 300,
      defaultAuthSeconds: 1800,
      reprobeStreak: 1
    });
    assert.equal(reprobeFail.seconds, 36 * 60);
    assert.equal(reprobeFail.evidence.source, 'window');
    assert.match(reprobeFail.reason, /not ready yet/i);

    // Disabling subscription limits on a default subscription provider (zai) clears its window
    setProviderUsagePolicyOverride('zai', { enabled: false, windowHours: 5 });
    const zaiOff = usagePolicyFor('zai');
    assert.equal(zaiOff.class, 'paid');
    assert.equal(zaiOff.windowMinutes, undefined);
    assert.equal(effectiveSubscriptionLimitFor('zai').enabled, false);
  } finally {
    setProviderUsagePolicyOverrides({});
  }
});

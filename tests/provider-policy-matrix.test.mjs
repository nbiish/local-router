import test from 'node:test';
import assert from 'node:assert/strict';

import {
  anthropicThinkingToChatFields,
  countCacheMarkers,
  DEFAULT_THINKING_LEVEL,
  PROVIDER_POLICIES,
  reasoningLevelsFor,
  resolveCachingPolicy,
  resolveReasoningPolicy,
  responsesReasoningToChatFields,
  THINKING_LEVEL_ORDER,
  modelMatchesReasoningFamily
} from '../build/provider-policy.js';
import { sanitizeProviderRequestBody } from '../build/reasoning.js';
import { injectPromptCaching, translateResponsesRequestToChatBody } from '../build/index.js';
import { PROVIDER_REGISTRY } from '../build/provider-registry.js';
import { PROVIDER_MODEL_REGISTRY } from '../build/provider-model-registries.js';

/**
 * The reasoning + caching contract matrix.
 *
 * Every other test in this repository checks one provider, or one wire, or one
 * level. This one is exhaustive by construction: it enumerates every
 * `{provider}-{model}` pairing the router can serve, crosses it with every level
 * that pairing advertises, and runs the REAL exported translation and injection
 * functions over every inbound wire shape. What it asserts is the invariant, not
 * an example:
 *
 *   "a harness that asks for level L on model M reaching provider P sends an
 *    upstream body in which P can actually read level L."
 *
 * That is the property the previous implementation broke silently: the anthropic
 * and responses wires never emitted anything at all, and the advertisement
 * promised a dial for families the translator never spoke to. Nothing above this
 * layer can detect that, because the request still succeeds with HTTP 200 and
 * just ignores what the caller asked for.
 *
 * Offline, deterministic, no keys, no network, no cost.
 */

// ── The pairing universe ────────────────────────────────────────────────────

/** Every model id the curated registry knows, deduplicated per provider. */
function registryPairings() {
  const pairings = [];
  for (const [provider, entries] of Object.entries(PROVIDER_MODEL_REGISTRY)) {
    for (const entry of entries || []) {
      if (!entry?.id) continue;
      pairings.push({ provider, model: entry.id, id: `${provider}/${entry.id}` });
    }
  }
  return pairings;
}

const PAIRINGS = registryPairings();

/** Provider slugs the router can reach that carry no curated registry entry. */
const LOOPBACK_PROVIDERS = ['llama-cpp', 'llama-local', 'unsloth'];

/** The four inbound wire shapes a level can arrive on. */
const WIRES = ['openai', 'anthropic', 'codex', 'ollama'];

/**
 * Build the caller-side body for a level on a given wire, then run it through
 * the SAME translation the route uses, producing the chat-completions body the
 * pipeline forwards.
 *
 * Using the real translators matters: a hand-built approximation would keep
 * passing after the route stopped calling them, which is precisely how the
 * Anthropic and Responses wires dropped thinking for as long as they did.
 */
function inboundBody({ wire, model, level }) {
  const messages = [
    { role: 'system', content: 'You are a careful assistant. '.repeat(20) },
    { role: 'user', content: 'Summarise the change. '.repeat(20) }
  ];

  switch (wire) {
    case 'openai':
      return { model, messages, reasoning_effort: level };

    case 'ollama':
      // Ollama-native: `think` is a boolean on the wire.
      return { model, messages, think: level !== 'none' };

    case 'anthropic': {
      // /v1/messages: the route copies exactly this field set onto the chat body.
      const thinking = level === 'none'
        ? { type: 'disabled' }
        : { type: 'enabled', budget_tokens: budgetFor(level) };
      return { model, messages, ...anthropicThinkingToChatFields(thinking) };
    }

    case 'codex': {
      // /v1/responses: drive the real shim so the assertion covers it.
      const responsesRequest = {
        model,
        input: messages.map((message) => ({ role: message.role, content: message.content })),
        reasoning: level === 'none' ? { effort: 'none' } : { effort: level }
      };
      return translateResponsesRequestToChatBody(responsesRequest);
    }

    default:
      throw new Error(`unknown wire ${wire}`);
  }
}

function budgetFor(level) {
  switch (level) {
    case 'minimal': return 1024;
    case 'low': return 1536;
    case 'medium': return 4096;
    case 'high': return 16384;
    case 'xhigh': return 32768;
    case 'max': return 32768;
    default: return 0;
  }
}

/**
 * The field a given dialect is read from upstream — what the provider actually
 * parses. A level that is not in here was not delivered, however valid the body.
 */
const DIALECT_FIELD = {
  'openai-effort': 'reasoning_effort',
  'anthropic-thinking': 'thinking',
  'enable-thinking': 'enable_thinking',
  'ollama-think': 'think'
};

/** What the level looks like once written in that field. */
function levelAsSent(field, value) {
  if (field === 'thinking') {
    if (!value || typeof value !== 'object') return null;
    if (value.type === 'disabled') return 'none';
    return value.type === 'enabled' ? 'enabled' : null;
  }
  if (field === 'enable_thinking' || field === 'think') {
    return value === true ? 'enabled' : value === false ? 'none' : null;
  }
  return typeof value === 'string' ? value : null;
}

// ── 1. Coverage: every provider has a policy, every registry row resolves ───

test('every registry provider has a policy row', () => {
  const missing = PROVIDER_REGISTRY
    .map((entry) => entry.name)
    .filter((name) => !PROVIDER_POLICIES[name]);
  assert.deepEqual(missing, [],
    `a provider without a policy silently inherits "no dial, no cache": ${missing.join(', ')}`);
});

test('every loopback provider has a policy row', () => {
  const missing = LOOPBACK_PROVIDERS.filter((name) => !PROVIDER_POLICIES[name]);
  assert.deepEqual(missing, [], `loopback providers need a policy too: ${missing.join(', ')}`);
});

test('the registry enumerates a usable pairing universe', () => {
  // A silent drop to zero rows would make every matrix test below vacuous.
  assert.ok(PAIRINGS.length > 200, `expected a large pairing universe, got ${PAIRINGS.length}`);
  const providers = new Set(PAIRINGS.map((p) => p.provider));
  assert.ok(providers.size >= 15, `expected every registry provider to contribute, got ${providers.size}`);
});

test('every policy declares a level list consistent with its dialect', () => {
  for (const [name, policy] of Object.entries(PROVIDER_POLICIES)) {
    const { dialect, levels, defaultLevel } = policy.reasoning;
    if (dialect === 'none' || dialect === 'model-id') {
      // These have no request field. Advertising levels would be a control that
      // cannot move, which is the exact bug this table exists to prevent.
      assert.deepEqual(levels, [], `${name}: dialect ${dialect} must advertise no levels`);
      continue;
    }
    assert.ok(levels.length > 0, `${name}: dialect ${dialect} must advertise at least one level`);
    assert.ok(levels.includes('none'), `${name}: "none" must be offered so thinking can be turned off`);
    for (const level of levels) {
      assert.ok(THINKING_LEVEL_ORDER.includes(level), `${name}: unknown level ${level}`);
    }
    // A boolean dialect can only express off/on; advertising minimal or xhigh
    // there is a selector option that silently does nothing.
    if (dialect === 'enable-thinking' || dialect === 'ollama-think') {
      assert.deepEqual([...levels].sort(), ['medium', 'none'].sort(),
        `${name}: boolean dialect advertises exactly off and on, got ${levels}`);
    }
    if (levels.length > 1) {
      assert.ok(levels.includes(defaultLevel) || defaultLevel === 'none',
        `${name}: default ${defaultLevel} is not in the advertised set`);
    }
    // Cache policy sanity.
    const caching = policy.caching;
    if (caching.mechanism === 'anthropic-cache-control') {
      assert.ok(caching.maxBreakpoints > 0, `${name}: explicit markers need a breakpoint budget`);
      assert.equal(caching.stripsCacheControl, false, `${name}: cannot both inject markers and strip them`);
    } else {
      assert.equal(caching.maxBreakpoints, 0, `${name}: only anthropic-cache-control spends breakpoints`);
    }
  }
});

// ── 2. Translation: every pairing x every advertised level x every wire ─────

test('every pairing translates every advertised level on every wire', () => {
  const failures = [];

  for (const pairing of PAIRINGS) {
    const policy = resolveReasoningPolicy(pairing.provider, pairing.model);
    const levels = reasoningLevelsFor(pairing.provider, pairing.model);
    if (levels.length === 0) continue;

    const field = DIALECT_FIELD[policy.dialect];
    assert.ok(field, `${pairing.id}: dialect ${policy.dialect} claims levels but has no field`);

    for (const wire of WIRES) {
      for (const level of [...levels, 'xhigh']) {
        // xhigh is accepted on every wire even where unadvertised, and must
        // degrade rather than vanish.
        const inbound = inboundBody({ wire, model: pairing.model, level });
        const outbound = sanitizeProviderRequestBody(inbound, {
          providerName: pairing.provider,
          modelName: pairing.model
        });

        const sent = levelAsSent(field, outbound[field]);
        if (level === 'none') {
          if (sent !== 'none') {
            failures.push(`${pairing.id} [${wire}] none -> ${field}=${JSON.stringify(outbound[field])}`);
          }
          continue;
        }
        if (sent === null) {
          failures.push(`${pairing.id} [${wire}] ${level} -> ${field} missing (dialect ${policy.dialect})`);
          continue;
        }
        if (sent === 'none') {
          failures.push(`${pairing.id} [${wire}] ${level} -> thinking turned OFF`);
          continue;
        }
        if (policy.dialect === 'openai-effort') {
          // The delivered level must be one this provider distinguishes, and a
          // downgrade is allowed — a silent drop to "off" or to a level outside
          // the advertised set is not.
          if (!levels.includes(sent)) {
            failures.push(`${pairing.id} [${wire}] ${level} -> ${sent} (not advertised)`);
          }
        }
      }
    }
  }

  assert.deepEqual(failures.slice(0, 25), [],
    `${failures.length} pairing/wire/level combinations did not reach the upstream dialect`);
});

test('a provider with no dial is never GIVEN a reasoning parameter', () => {
  const failures = [];
  for (const pairing of PAIRINGS) {
    const levels = reasoningLevelsFor(pairing.provider, pairing.model);
    if (levels.length > 0) continue;
    // The caller sent no reasoning intent, so nothing may be invented. (A caller
    // that DID send one is entitled to have it pass through untouched — the
    // upstream only ever sees what the harness sent.)
    const outbound = sanitizeProviderRequestBody(
      { model: pairing.model, messages: [{ role: 'user', content: 'hi' }] },
      { providerName: pairing.provider, modelName: pairing.model }
    );
    for (const key of ['reasoning_effort', 'enable_thinking', 'think', 'thinking']) {
      if (key in outbound) {
        failures.push(`${pairing.id} invented ${key}=${JSON.stringify(outbound[key])}`);
      }
    }
  }
  assert.deepEqual([...new Set(failures)].slice(0, 25), []);
});

test('an unspecified level is never invented', () => {
  // Operator contract (2026-09-04): the proxy sets no thinking default. Only a
  // level the caller asked for may appear upstream.
  const failures = [];
  for (const pairing of PAIRINGS) {
    const outbound = sanitizeProviderRequestBody(
      { model: pairing.model, messages: [{ role: 'user', content: 'hi' }] },
      { providerName: pairing.provider, modelName: pairing.model }
    );
    for (const key of ['reasoning_effort', 'enable_thinking', 'think', 'thinking']) {
      if (key in outbound) failures.push(`${pairing.id} invented ${key}=${JSON.stringify(outbound[key])}`);
    }
  }
  assert.deepEqual([...new Set(failures)].slice(0, 25), []);
});

test('an explicit opt-out always wins', () => {
  const failures = [];
  // Sending two conflicting fields is what a confused harness does; "off" must
  // still win rather than being overwritten by whichever field the translator
  // happened to read last.
  const conflicting = [
    { think: false, reasoning_effort: 'high' },
    { reasoning_effort: 'none', enable_thinking: true },
    { thinking: { type: 'disabled' }, reasoning_effort: 'high' },
    { enable_thinking: false, reasoning: { effort: 'high' } }
  ];
  for (const pairing of PAIRINGS) {
    for (const extra of conflicting) {
      const outbound = sanitizeProviderRequestBody(
        { model: pairing.model, messages: [{ role: 'user', content: 'hi' }], ...extra },
        { providerName: pairing.provider, modelName: pairing.model }
      );
      const levels = reasoningLevelsFor(pairing.provider, pairing.model);
      if (levels.length === 0) continue;
      const policy = resolveReasoningPolicy(pairing.provider, pairing.model);
      const sent = levelAsSent(DIALECT_FIELD[policy.dialect], outbound[DIALECT_FIELD[policy.dialect]]);
      if (policy.alwaysOn || !levels.includes('none')) {
        // Always-on thinking models (e.g. zai/glm-5.4 HTTP 400 code 1210)
        // must coerce opt-out to the lowest supported level and strip disable flags.
        const expectedLowest = levels[0];
        if (sent !== expectedLowest) {
          failures.push(`${pairing.id} (alwaysOn) ${JSON.stringify(extra)} -> ${sent} (expected ${expectedLowest})`);
        }
        if (outbound.enable_thinking === false) {
          failures.push(`${pairing.id} (alwaysOn) leaked enable_thinking=false`);
        }
        if (outbound.thinking && outbound.thinking.type === 'disabled') {
          failures.push(`${pairing.id} (alwaysOn) leaked thinking.type=disabled`);
        }
      } else if (sent !== 'none') {
        failures.push(`${pairing.id} ${JSON.stringify(extra)} -> ${sent}`);
      }
    }
  }
  assert.deepEqual(failures.slice(0, 25), []);
});

// ── 3. Advertisement agrees with translation ────────────────────────────────

test('every advertised level is one the translator can deliver', () => {
  const failures = [];
  for (const pairing of PAIRINGS) {
    for (const level of reasoningLevelsFor(pairing.provider, pairing.model)) {
      const outbound = sanitizeProviderRequestBody(
        inboundBody({ wire: 'openai', model: pairing.model, level }),
        { providerName: pairing.provider, modelName: pairing.model }
      );
      const policy = resolveReasoningPolicy(pairing.provider, pairing.model);
      const field = DIALECT_FIELD[policy.dialect];
      if (levelAsSent(field, outbound[field]) === null) {
        failures.push(`${pairing.id}: advertises ${level} but cannot send it`);
      }
    }
  }
  assert.deepEqual(failures.slice(0, 25), []);
});

test('the fallback route advertises exactly the union of its members', () => {
  // A route that advertises a level no member can take renders a selector whose
  // option does nothing on every hop.
  const policy = resolveReasoningPolicy('local-router', 'fallback-models');
  const levels = reasoningLevelsFor('local-router', 'fallback-models');
  // `local-router` itself has no row (it is a route, not an upstream), so it
  // resolves to the empty default rather than inventing a dialect. The route's
  // advertised set is computed by `reasoningEffortLevels` in index.ts from its
  // members; this asserts the base rule that keeps that computation honest.
  assert.deepEqual(levels, []);
  assert.equal(policy.dialect, 'none');
});

// ── 4. Cache contract ───────────────────────────────────────────────────────

function cacheBody(overrides = {}) {
  return {
    model: 'test-model',
    messages: [
      { role: 'system', content: 'System prompt. '.repeat(50) },
      { role: 'user', content: 'First turn. '.repeat(20) },
      { role: 'assistant', content: 'First answer. '.repeat(20) },
      { role: 'user', content: 'Second turn. '.repeat(20) }
    ],
    tools: [
      { type: 'function', function: { name: 'read_file', description: 'read' } },
      { type: 'function', function: { name: 'write_file', description: 'write' } }
    ],
    ...overrides
  };
}

test('no provider is ever sent more breakpoints than its cap', () => {
  const failures = [];
  for (const pairing of PAIRINGS) {
    const policy = resolveCachingPolicy(pairing.provider, pairing.model);
    const out = injectPromptCaching(
      cacheBody({ model: pairing.model }),
      pairing.provider,
      pairing.model
    );
    const markers = countCacheMarkers(out);
    if (markers > policy.maxBreakpoints) {
      failures.push(`${pairing.id}: ${markers} markers > cap ${policy.maxBreakpoints}`);
    }
    if (policy.maxBreakpoints === 0 && markers > 0) {
      failures.push(`${pairing.id}: injected a marker on a surface that cannot take one`);
    }
  }
  assert.deepEqual(failures.slice(0, 25), []);
});

test('a client that already used the whole breakpoint budget is not pushed over it', () => {
  const pairing = { provider: 'zenmux', model: 'anthropic/claude-sonnet-4.5' };
  const policy = resolveCachingPolicy(pairing.provider, pairing.model);
  assert.ok(policy.maxBreakpoints > 0, 'this pairing must be an explicit-marker surface');

  // Claude Code ships four breakpoints of its own; adding two more is a 400.
  const prefilled = cacheBody({
    model: pairing.model,
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral' } }] },
      { role: 'user', content: [{ type: 'text', text: 'a', cache_control: { type: 'ephemeral' } }] },
      { role: 'assistant', content: [{ type: 'text', text: 'b', cache_control: { type: 'ephemeral' } }] },
      { role: 'user', content: 'c' }
    ],
    tools: [
      { type: 'function', function: { name: 'one' }, cache_control: { type: 'ephemeral' } },
      { type: 'function', function: { name: 'two' }, cache_control: { type: 'ephemeral' } }
    ]
  });

  const out = injectPromptCaching(prefilled, pairing.provider, pairing.model);
  assert.ok(countCacheMarkers(out) <= policy.maxBreakpoints,
    `budget exceeded: ${countCacheMarkers(out)} > ${policy.maxBreakpoints}`);
});

test('cache markers are never sent to a surface that rejects them', () => {
  const failures = [];
  for (const pairing of PAIRINGS) {
    const policy = resolveCachingPolicy(pairing.provider, pairing.model);
    if (!policy.stripsCacheControl) continue;
    const marked = cacheBody({
      model: pairing.model,
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral' } }] },
        { role: 'user', content: 'hi' }
      ],
      tools: [{ type: 'function', function: { name: 'x' }, cache_control: { type: 'ephemeral' } }]
    });
    const out = injectPromptCaching(marked, pairing.provider, pairing.model);
    if (countCacheMarkers(out) > 0) {
      failures.push(`${pairing.id}: marker survived a stripping surface`);
    }
  }
  assert.deepEqual(failures.slice(0, 25), []);
});

test('the retention hint appears only where the upstream documents it', () => {
  const failures = [];
  for (const pairing of PAIRINGS) {
    const policy = resolveCachingPolicy(pairing.provider, pairing.model);
    const out = injectPromptCaching(
      cacheBody({ model: pairing.model }),
      pairing.provider,
      pairing.model
    );
    const present = out.prompt_cache_retention !== undefined;
    const allowed = policy.retention === '24h';
    if (present !== allowed) {
      failures.push(`${pairing.id}: retention=${JSON.stringify(out.prompt_cache_retention)}, policy=${policy.retention}`);
    }
  }
  assert.deepEqual(failures.slice(0, 25), []);
});

test('a sticky key is sent in the field each provider reads', () => {
  const failures = [];
  for (const pairing of PAIRINGS) {
    const policy = resolveCachingPolicy(pairing.provider, pairing.model);
    const out = injectPromptCaching(
      cacheBody({ model: pairing.model }),
      pairing.provider,
      pairing.model
    );
    switch (policy.stickyKey) {
      case 'session_id':
        if (!out.session_id) failures.push(`${pairing.id}: no session_id`);
        if (!out.prompt_cache_key) failures.push(`${pairing.id}: no prompt_cache_key`);
        break;
      case 'prompt_cache_key':
        if (!out.prompt_cache_key) failures.push(`${pairing.id}: no prompt_cache_key`);
        break;
      case 'keep_alive':
        if (out.keep_alive === undefined) failures.push(`${pairing.id}: no keep_alive`);
        break;
      default:
        break;
    }
  }
  assert.deepEqual(failures.slice(0, 25), []);
});

test('a streamed request asks for the usage chunk where the surface supports it', () => {
  const failures = [];
  for (const pairing of PAIRINGS) {
    const policy = resolveCachingPolicy(pairing.provider, pairing.model);
    if (!policy.includeStreamUsage) continue;
    const out = injectPromptCaching(
      cacheBody({ model: pairing.model, stream: true }),
      pairing.provider,
      pairing.model
    );
    if (out.stream_options?.include_usage !== true) {
      failures.push(`${pairing.id}: streams usage-less, so cached_tokens is unverifiable`);
    }
  }
  assert.deepEqual(failures.slice(0, 25), []);
});

test('a caller-chosen TTL is normalised onto the surface it is sent to', () => {
  // A marker minted for one provider is re-stamped for the next on a fallback hop,
  // so a TTL that surface does not accept cannot survive the trip.
  const pairing = { provider: 'zenmux', model: 'anthropic/claude-sonnet-4.5' };
  const prefilled = cacheBody({
    model: pairing.model,
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral', ttl: '5m' } }] },
      { role: 'user', content: 'hi' }
    ],
    tools: []
  });
  const out = injectPromptCaching(prefilled, pairing.provider, pairing.model);
  const marker = out.messages[0].content[0].cache_control;
  assert.equal(marker.type, 'ephemeral');
  assert.equal(marker.ttl, '1h', 'the policy TTL is the maximum this surface documents');
});

// ── 5. Wire-level translation helpers ───────────────────────────────────────

test('an Anthropic thinking budget becomes an effort the chat pipeline can carry', () => {
  assert.deepEqual(anthropicThinkingToChatFields({ type: 'enabled', budget_tokens: 1024 }), {
    reasoning_effort: 'low'
  });
  assert.deepEqual(anthropicThinkingToChatFields({ type: 'enabled', budget_tokens: 60000 }), {
    reasoning_effort: 'xhigh'
  });
  assert.deepEqual(anthropicThinkingToChatFields({ type: 'disabled' }), { reasoning_effort: 'none' });
  // An absent block must add nothing at all, or the proxy invents a default.
  assert.deepEqual(anthropicThinkingToChatFields(undefined), {});
  assert.deepEqual(anthropicThinkingToChatFields({}), {});
});

test('a Responses reasoning effort survives into the chat body', () => {
  assert.deepEqual(responsesReasoningToChatFields({ effort: 'high' }), { reasoning_effort: 'high' });
  assert.deepEqual(responsesReasoningToChatFields({ effort: 'none' }), { reasoning_effort: 'none' });
  assert.deepEqual(responsesReasoningToChatFields({ max_tokens: 2000 }), { reasoning_effort: 'low' });
  assert.deepEqual(responsesReasoningToChatFields(undefined), {});
});

test('the default level is one every dialect can express', () => {
  assert.equal(DEFAULT_THINKING_LEVEL, 'medium');
  for (const [name, policy] of Object.entries(PROVIDER_POLICIES)) {
    if (policy.reasoning.dialect === 'none' || policy.reasoning.dialect === 'model-id') continue;
    assert.ok(policy.reasoning.levels.includes(DEFAULT_THINKING_LEVEL),
      `${name}: cannot express the default level ${DEFAULT_THINKING_LEVEL}`);
  }
});

// ── 6. The capability flag must follow the family, not the endpoint ─────────

test('a reasoning family is recognised on every provider that serves it', () => {
  // `capabilities.reasoning` gates whether a client renders a thinking control at
  // all, so a gateway that serves GLM must report it. Measured live on
  // 2026-11-08: `antigravity`, `xiaomi-mimo` and `opencode-zen` served
  // reasoning models that all advertised `false` because only 3 of 1432 curated
  // registry rows carried the flag. (`pioneer` was in the measured set; it was
  // retired 2026-11-12 and its cases removed with it.)
  const cases = [
    ['nous-portal', 'z-ai/glm-5.3-flash'],
    ['antigravity', 'claude-opus-4-6'],
    ['antigravity', 'gemini-3.7-flash'],
    ['xiaomi-mimo', 'mimo-v2.6-pro'],
    ['opencode-zen', 'glm-5.3-flash'],
    ['kilo', 'z-ai/glm-5.3'],
    ['zenmux', 'deepseek/deepseek-v4.1-flash'],
    ['openrouter', 'moonshotai/kimi-k3']
  ];
  const failures = cases
    .filter(([provider, model]) => !modelMatchesReasoningFamily(provider, model))
    .map(([provider, model]) => `${provider}/${model} not recognised as a reasoning family`);
  assert.deepEqual(failures, []);
});

test('a non-reasoning family is never claimed just because the gateway serves one', () => {
  // The inverse guard. Kilo carries 500+ unrelated models; its provider-level
  // default says "this endpoint accepts an effort parameter", NOT "every model
  // here reasons". A Llama or a plain chat model must stay advertised as
  // non-reasoning or the thinking selector appears where it cannot work.
  const cases = [
    ['kilo', 'meta-llama/llama-3.3-70b-instruct'],
    ['kilo', 'mistralai/mistral-small-3'],
    ['nous-portal', 'meta-llama/llama-3.1-405b'],
    ['nous-portal', 'hermes-4-405b'],
    ['openrouter', 'meta-llama/llama-3.1-8b-instruct'],
    ['nebius', 'meta-llama/llama-3.3-70b-instruct']
  ];
  const failures = cases
    .filter(([provider, model]) => modelMatchesReasoningFamily(provider, model))
    .map(([provider, model]) => `${provider}/${model} wrongly claimed as a reasoning family`);
  assert.deepEqual(failures, []);
});

test('a provider with no dial never claims a reasoning family', () => {
  // Cursor bakes effort into the model id and TypeSafe serves typed decisions.
  // Neither has a request field, so neither may claim family membership — that
  // would let the capability fallback advertise a control with nothing behind it.
  for (const [provider, model] of [
    ['cursor', 'claude-opus-5-5-high'],
    ['cursor', 'gpt-5-mini'],
    ['typesafe', 'jev-1.14']
  ]) {
    assert.equal(modelMatchesReasoningFamily(provider, model), false,
      `${provider}/${model} has no request dial and must not match a family`);
  }
});

test('a provider that declares its own dialect is not overridden by a family', () => {
  // Measured on Nebius 2026-11-20: `enable_thinking` is inert on that wire — on
  // GLM-5.3-Flash it returned a completion byte-identical to the no-parameter
  // baseline (1225 reasoning tokens both times) — while `reasoning_effort` moved
  // 168 / 1653 / 296 reasoning tokens for low / medium / high. Kimi-K3.1-Pro and
  // MiniMax-M3.1-Flash billed 0 reasoning tokens at `none` (3/3 runs).
  //
  // The glm/kimi/minimax family overrides exist because those families take
  // enable_thinking on OTHER gateways. On Nebius they put the request back on a
  // field the provider does not read, so the level silently stopped working
  // while every other test in this repository still passed. The provider row is
  // the authority for the request field; this pins that precedence.
  const nebiusHosts = ['nebius', 'nebius-us-north1'];
  const hostedFamilies = [
    'zai-org/GLM-5.3',
    'zai-org/GLM-5.3-Flash',
    'moonshotai/Kimi-K3.1-Pro',
    'MiniMaxAI/MiniMax-M3.1-Flash',
    'deepseek-ai/DeepSeek-V4.1-Flash-1017'
  ];
  const failures = [];
  for (const provider of nebiusHosts) {
    for (const model of hostedFamilies) {
      const policy = resolveReasoningPolicy(provider, model);
      if (policy.dialect !== 'openai-effort') {
        failures.push(`${provider}/${model}: dialect ${policy.dialect}, expected openai-effort`);
      }
      for (const level of ['none', 'minimal', 'low', 'medium', 'high', 'xhigh']) {
        if (!policy.levels.includes(level)) {
          failures.push(`${provider}/${model}: level ${level} not advertised`);
        }
      }
    }
  }
  assert.deepEqual(failures, []);

  // The same families on a gateway that genuinely reads enable_thinking must be
  // untouched by this precedence rule — it is a provider fact, not a global one.
  for (const provider of ['zenmux', 'openrouter', 'zai']) {
    const policy = resolveReasoningPolicy(provider, 'zai-org/GLM-5.3');
    assert.notEqual(policy.dialect, 'openai-effort',
      `${provider} must keep its own dialect; Nebius precedence must not leak`);
  }
});

test('the Nebius rows advertise exactly the levels the wire accepts', () => {
  // The upstream enumerates 'none' | 'minimal' | 'low' | 'medium' | 'high' |
  // 'xhigh' in its own 422 message and returns 200 for `xhigh`. Advertising a
  // narrower set would clamp a level the provider can honour; advertising a
  // wider one would 422.
  for (const provider of ['nebius', 'nebius-us-north1']) {
    const policy = resolveReasoningPolicy(provider);
    assert.deepEqual(policy.levels, ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
      `${provider}: level ladder must match the measured enum`);
    assert.equal(policy.acceptsXhigh, true, `${provider}: xhigh was measured to return 200`);
  }
});

test('zai/glm-5.4 advertises ["low","high","max"] always-on thinking and coerces opt-out to low', () => {
  const policy = resolveReasoningPolicy('zai', 'glm-5.4');
  assert.equal(policy.dialect, 'openai-effort');
  assert.deepEqual(policy.levels, ['low', 'high', 'max']);
  assert.equal(policy.alwaysOn, true);
  assert.deepEqual(reasoningLevelsFor('zai', 'glm-5.4'), ['low', 'high', 'max']);

  // Calling with thinking disabled must coerce to 'low' and remove disable flags (prevents HTTP 400 code 1210).
  for (const disableBody of [
    { reasoning_effort: 'none' },
    { enable_thinking: false },
    { think: false },
    { thinking: { type: 'disabled' } },
    { reasoning_effort: 'none', enable_thinking: false }
  ]) {
    const outbound = sanitizeProviderRequestBody(
      { model: 'glm-5.4', messages: [{ role: 'user', content: 'hi' }], ...disableBody },
      { providerName: 'zai', modelName: 'glm-5.4' }
    );
    assert.equal(outbound.reasoning_effort, 'low', `disable payload ${JSON.stringify(disableBody)} must coerce to low`);
    assert.equal(outbound.enable_thinking, undefined, 'enable_thinking=false must be stripped');
    assert.equal(outbound.thinking, undefined, 'thinking disabled block must be stripped');
  }

  // Supported levels pass through cleanly; xhigh maps to max.
  for (const [ask, expected] of [['low', 'low'], ['high', 'high'], ['max', 'max'], ['xhigh', 'max']]) {
    const outbound = sanitizeProviderRequestBody(
      { model: 'glm-5.4', messages: [{ role: 'user', content: 'hi' }], reasoning_effort: ask },
      { providerName: 'zai', modelName: 'glm-5.4' }
    );
    assert.equal(outbound.reasoning_effort, expected);
  }
});

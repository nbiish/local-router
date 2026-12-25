/**
 * model-metadata.ts — provider-agnostic extraction of model limits.
 *
 * Providers publish the same two numbers under incompatible shapes:
 * OpenAI-style `context_length`, Gemini's `inputTokenLimit`, Copilot's
 * `capabilities.limits.max_context_window_tokens`, Ollama's
 * `model_info.<architecture>.context_length`, vLLM's `max_model_len`, and
 * OpenRouter's `top_provider.context_length`. Missing one shape silently
 * pins a model to the shared default window, so every known shape is read
 * here in one place and covered by tests.
 */

import modelSpecsJson from './model-specs.json';

export type NumberRecord = Record<string, unknown>;

export interface AuthoritativeModelSpec {
  context: number;
  output: number;
  tools: boolean;
  vision: boolean;
  reasoning: boolean;
  source?: string;
}

const AUTHORITATIVE_SPECS: Record<string, AuthoritativeModelSpec> =
  ((modelSpecsJson as any)?.models || {}) as Record<string, AuthoritativeModelSpec>;

const AUTHORITATIVE_SPECS_BY_LENGTH: Array<[string, AuthoritativeModelSpec]> = Object.entries(AUTHORITATIVE_SPECS)
  .sort((a, b) => b[0].length - a[0].length);

/**
 * Look up an authoritative entry in `src/model-specs.json` for a presented or
 * upstream model id (handles namespaces, `:free`/`:batch`/`:tee`, `-1214`
 * snapshots, `v41` vs `v4.1`, and `~` gateway prefixes).
 */
export function lookupAuthoritativeModelSpec(modelId: string): AuthoritativeModelSpec | undefined {
  const raw = String(modelId || '').trim().toLowerCase();
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/^~/, '')
    .replace(/\[1m\]$/, '')
    .replace(/(?::(?:cloud|free|latest|batch|tee|thinking|fast|nitro|floor|us))+$/, '')
    .replace(/(?:-(?:paid|free|batch|tee|ultra-fast|fast|highspeed|legal))+$/, '')
    .replace(/-\d{4}$/, '');

  const candidates = new Set<string>([cleaned]);
  const slashIdx = cleaned.lastIndexOf('/');
  if (slashIdx >= 0) candidates.add(cleaned.slice(slashIdx + 1));
  for (const c of Array.from(candidates)) {
    candidates.add(c.replace(/v(\d+)\.(\d+)/g, 'v$1$2'));
    candidates.add(c.replace(/v(\d)(\d)(?=-|$)/g, 'v$1.$2'));
  }

  for (const key of candidates) {
    if (AUTHORITATIVE_SPECS[key]) return AUTHORITATIVE_SPECS[key];
  }
  // Longest-key-first suffix/infix match for provider-prefixed presented IDs
  // (e.g. `openrouter-glm-latest-free`, `kilo-deepseek-deepseek-v4.1-flash-1214-paid`).
  const dotted = cleaned.replace(/v(\d+)-(\d+)/g, 'v$1.$2').replace(/v(\d)(\d)(?=-|$)/g, 'v$1.$2');
  for (const [specKey, spec] of AUTHORITATIVE_SPECS_BY_LENGTH) {
    if (
      dotted === specKey ||
      dotted.endsWith(`-${specKey}`) ||
      dotted.endsWith(`/${specKey}`) ||
      (specKey.length >= 6 && dotted.includes(`-${specKey}-`))
    ) {
      return spec;
    }
  }
  return undefined;
}

/**
 * Cap inflated gateway `outputTokens` (e.g. OpenRouter/Kilo advertising 90% of
 * 1M context = 943,718 or vLLM advertising `output === context = 1,048,576`)
 * against the authoritative ceiling in `src/model-specs.json` when available.
 */
export function resolveAuthoritativeMaxOutputTokens(
  modelId: string,
  reportedOutputTokens: number | undefined,
  contextLength: number | undefined,
  defaultOutputTokens: number
): number {
  const spec = lookupAuthoritativeModelSpec(modelId);
  const reported = typeof reportedOutputTokens === 'number' && Number.isFinite(reportedOutputTokens) && reportedOutputTokens > 0
    ? Math.trunc(reportedOutputTokens)
    : 0;
  if (!spec) return reported || defaultOutputTokens;
  if (!reported || reported === defaultOutputTokens) return spec.output;
  // Gateway inflation guard: only clamp when the gateway advertised an output
  // ceiling >= 80% of the context window (e.g. 943,718 on 1M or output === ctx),
  // which exceeds the authoritative model card ceiling and causes upstream 400s.
  if (reported > spec.output) {
    const ctx = typeof contextLength === 'number' && contextLength > 0 ? contextLength : spec.context;
    if (reported >= Math.floor(ctx * 0.8)) {
      return spec.output;
    }
  }
  return reported;
}

function isRecord(value: unknown): value is NumberRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function readPath(raw: NumberRecord, path: string): unknown {
  let value: unknown = raw;
  for (const segment of path.split('.')) {
    if (!isRecord(value)) return undefined;
    value = value[segment];
  }
  return value;
}

function readKeys(raw: NumberRecord, keys: string[]): number | undefined {
  for (const key of keys) {
    const direct = positive(raw[key]);
    if (direct !== undefined) return direct;
  }
  return undefined;
}

function readPaths(raw: NumberRecord, paths: string[]): number | undefined {
  for (const path of paths) {
    const value = positive(readPath(raw, path));
    if (value !== undefined) return value;
  }
  return undefined;
}

/**
 * Ollama reports per-architecture keys such as
 * `model_info["llama.context_length"]`, so the key name is not stable.
 */
function readOllamaModelInfo(raw: NumberRecord): { context?: number; output?: number } {
  const info = raw.model_info;
  if (!isRecord(info)) return {};
  let context: number | undefined;
  let output: number | undefined;
  for (const [key, value] of Object.entries(info)) {
    const numeric = positive(value);
    if (numeric === undefined) continue;
    if (/(^|\.)context_length$/i.test(key)) context ??= numeric;
    if (/(^|\.)max_output_tokens$/i.test(key)) output ??= numeric;
  }
  return { context, output };
}

export function readContextHint(raw: NumberRecord): number | undefined {
  return readKeys(raw, [
    'contextLength',
    'context_length',
    'max_model_len',
    'max_context_length',
    'max_context_window',
    'context_window',
    'context_window_tokens',
    'max_sequence_length',
    'max_seq_len',
    'max_input_tokens',
    'inputTokenLimit',
    'context_size',
    'n_ctx',
    'contextWindow',
    'max_context_window_tokens'
  ])
    ?? readPaths(raw, [
      'top_provider.context_length',
      'top_provider.context_window',
      'model_info.context_length',
      'capabilities.limits.max_context_window_tokens',
      'capabilities.limits.max_prompt_tokens',
      'limits.context_length',
      'limits.context_window',
      'limits.max_context_length',
      'limits.max_context_window',
      'token_limits.context',
      'info.context_length',
      'wafer.context_length'
    ])
    ?? readOllamaModelInfo(raw).context;
}

export function readOutputHint(raw: NumberRecord): number | undefined {
  return readKeys(raw, [
    'outputTokens',
    'max_output_tokens',
    'max_output_length',
    'output_token_limit',
    'max_completion_tokens',
    'max_tokens_out',
    'outputTokenLimit',
    // `max_tokens` is the OpenAI completion cap and what ZenMux publishes as the
    // model's ceiling (deepseek-v4.1-flash advertises 384000). Without it the
    // entry kept the 4096 default, and a client sizing its request from
    // max_output_tokens sent a fifth of what the model allows.
    'max_tokens',
    'maxOutputTokens'
  ])
    ?? readPaths(raw, [
      'top_provider.max_completion_tokens',
      'limits.max_output_tokens',
      'limits.max_completion_tokens',
      'capabilities.limits.max_output_tokens',
      // ZenMux/OpenAI-shape catalogs nest the ceiling under the model's own
      // capabilities block.
      'capabilities.max_output_tokens',
      'capabilities.max_tokens',
      'info.max_output_tokens',
      'wafer.max_output_tokens'
    ])
    ?? readOllamaModelInfo(raw).output;
}

/**
 * Canonical alias key for matching a live model id to a known registry row.
 * Snapshot suffixes (`-1017`), plan suffixes (`:free`, `:batch`) and display
 * markers (`[1m]`, `~`) differ between a provider's list and the curated
 * registry while describing the same model.
 */
export function normalizeModelAlias(modelId: string): string {
  return String(modelId || '')
    .trim()
    .toLowerCase()
    .replace(/^~/, '')
    .replace(/\[1m\]$/, '')
    .replace(/:(cloud|free|latest|batch)$/, '')
    .replace(/-(?:ultra-fast|fast|free|batch|latest|highspeed|legal)$/, '')
    .replace(/-\d{4}$/, '');
}

function aliasKeys(modelId: string): string[] {
  const normalized = normalizeModelAlias(modelId);
  if (!normalized) return [];
  const keys = new Set<string>([normalized]);
  const withoutNamespace = normalized.replace(/^[a-z0-9._-]+\//, '');
  if (withoutNamespace !== normalized) keys.add(withoutNamespace);
  // Match undotted major.minor tokens across providers (e.g. Cursor's
  // `deepseek-v41-flash-1017` <-> canonical `deepseek-v4.1-flash`).
  for (const key of Array.from(keys)) {
    const compactVersion = key.replace(/v(\d+)\.(\d+)/g, 'v$1$2');
    if (compactVersion !== key) keys.add(compactVersion);
  }
  return Array.from(keys);
}

/**
 * Find the registry/cache row that describes a live model id. Exact ids win;
 * otherwise aliases are compared with and without the vendor namespace.
 *
 * Metadata ONLY: callers must never take the matched row's `model`/`identity`
 * fields — alias matching deliberately pairs case and build-suffix twins
 * (`DeepSeek-V4-Pro` ~ `deepseek-v4-pro`), which are distinct upstream ids.
 */
export function pickBaselineModel<T extends { model: string }>(baselines: T[], modelId: string): T | undefined {
  const exact = baselines.find((row) => row.model === modelId);
  if (exact) return exact;

  const wanted = aliasKeys(modelId);
  if (wanted.length === 0) return undefined;
  for (const row of baselines) {
    const rowKeys = aliasKeys(row.model);
    if (rowKeys.some((key) => wanted.includes(key))) return row;
  }
  return undefined;
}

/**
 * Fill default-window metadata from curated registry rows.
 *
 * A provider that publishes no limits leaves a cached model at the shared
 * default (64K), and that stale default would otherwise survive every refresh
 * because the cache is the mapping baseline. Only defaults are replaced, so a
 * genuine provider-specific limit is never overwritten.
 */
export function reconcileModelMetadata<T extends {
  model: string;
  contextLength?: number;
  outputTokens?: number;
}>(options: {
  models: T[];
  registryRows: Array<{ model: string; contextLength?: number; outputTokens?: number }>;
  defaultContextLength: number;
  defaultOutputTokens: number;
}): { models: T[]; changed: number } {
  const { models, registryRows, defaultContextLength, defaultOutputTokens } = options;
  let changed = 0;

  const next = models.map((model) => {
    const row = pickBaselineModel(registryRows, model.model);
    if (!row) return model;
    const patch: Partial<T> = {};
    const contextIsDefault = !model.contextLength || model.contextLength === defaultContextLength;
    const outputIsDefault = !model.outputTokens || model.outputTokens === defaultOutputTokens;
    if (contextIsDefault && row.contextLength && row.contextLength !== model.contextLength) {
      (patch as Record<string, unknown>).contextLength = row.contextLength;
    }
    if (outputIsDefault && row.outputTokens && row.outputTokens !== model.outputTokens) {
      (patch as Record<string, unknown>).outputTokens = row.outputTokens;
    }
    if (Object.keys(patch).length === 0) return model;
    changed += 1;
    return { ...model, ...patch };
  });

  return { models: next, changed };
}

/**
 * Authoritative provider preference order when reconciling missing/default
 * context or output limits across providers serving the same model family.
 * Providers that publish explicit metadata (OpenRouter, ZenMux, Nous Portal,
 * first-party APIs) take precedence over opaque gateways.
 */
export const PREFERRED_METADATA_PROVIDERS: readonly string[] = [
  'openrouter',
  'zenmux',
  'nous-portal',
  'deepseek',
  'zai',
  'nebius',
  'xiaomi-mimo',
  'kilo',
  'cline',
  'commandcode',
  'wafer-serverless'
];

const MAX_VALID_TOKEN_LIMIT = 100_000_000;

function validPositiveTokenLimit(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const rounded = Math.trunc(value);
  return rounded > 0 && rounded <= MAX_VALID_TOKEN_LIMIT ? rounded : undefined;
}

function matchingAliasRows<T extends { model: string }>(rows: readonly T[], modelId: string): T[] {
  const exact: T[] = [];
  const alias: T[] = [];
  const wanted = aliasKeys(modelId);
  const wantedSet = new Set(wanted);
  for (const row of rows) {
    if (row.model === modelId) {
      exact.push(row);
      continue;
    }
    if (wantedSet.size > 0 && aliasKeys(row.model).some((key) => wantedSet.has(key))) {
      alias.push(row);
    }
  }
  return [...exact, ...alias];
}

function providerSortRank(provider: string): number {
  const idx = PREFERRED_METADATA_PROVIDERS.indexOf(provider);
  return idx >= 0 ? idx : PREFERRED_METADATA_PROVIDERS.length;
}

/**
 * Fill default/missing context and output limits across the cached catalog.
 *
 * Precedence per field (contextLength / outputTokens independently):
 *   1. Same-provider curated registry row (`registryByProvider[model.provider]`)
 *   2. Same-provider live-cached non-default alias siblings (e.g. `z-ai/glm-5.3-free` <- `z-ai/glm-5.3`)
 *   3. Cross-provider curated registry rows (`registryByProvider[*]`)
 *   4. Cross-provider live-cached non-default alias siblings (ordered by `PREFERRED_METADATA_PROVIDERS`)
 *
 * Invariants:
 *   - Only replaces missing (`<= 0`) or shared-default (`defaultContextLength` / `defaultOutputTokens`)
 *     fields; genuine provider-published limits are never overwritten.
 *   - Never copies URLs, endpoints, pricing, provider slugs, or upstream model IDs across providers.
 */
export function reconcileCrossProviderMetadata<T extends {
  provider: string;
  model: string;
  contextLength?: number;
  outputTokens?: number;
  supportsImages?: boolean;
  supportsReasoning?: boolean;
}>(options: {
  models: readonly T[];
  registryByProvider: Readonly<Record<string, ReadonlyArray<{
    model: string;
    contextLength?: number;
    outputTokens?: number;
    supportsImages?: boolean;
    supportsReasoning?: boolean;
  }>>>;
  defaultContextLength: number;
  defaultOutputTokens: number;
}): { models: T[]; changed: number } {
  const { models, registryByProvider, defaultContextLength, defaultOutputTokens } = options;

  const isNonDefaultContext = (v: unknown): number | undefined => {
    const n = validPositiveTokenLimit(v);
    return n !== undefined && n !== defaultContextLength ? n : undefined;
  };
  const isNonDefaultOutput = (v: unknown): number | undefined => {
    const n = validPositiveTokenLimit(v);
    return n !== undefined && n !== defaultOutputTokens ? n : undefined;
  };

  // Pre-group live cached models by provider and build deterministically ordered cross-provider pools.
  const cachedByProvider = new Map<string, T[]>();
  for (const model of models) {
    const list = cachedByProvider.get(model.provider) || [];
    list.push(model);
    cachedByProvider.set(model.provider, list);
  }

  const orderedRegistryProviders = Object.keys(registryByProvider).sort((a, b) => {
    const diff = providerSortRank(a) - providerSortRank(b);
    return diff !== 0 ? diff : a.localeCompare(b);
  });
  const orderedCachedProviders = Array.from(cachedByProvider.keys()).sort((a, b) => {
    const diff = providerSortRank(a) - providerSortRank(b);
    return diff !== 0 ? diff : a.localeCompare(b);
  });

  const allRegistryRows: Array<{ provider: string; model: string; contextLength?: number; outputTokens?: number }> = [];
  for (const provider of orderedRegistryProviders) {
    for (const row of registryByProvider[provider] || []) {
      allRegistryRows.push({ provider, ...row });
    }
  }
  const allCachedRows: T[] = [];
  for (const provider of orderedCachedProviders) {
    for (const row of cachedByProvider.get(provider) || []) {
      allCachedRows.push(row);
    }
  }

  let changed = 0;
  const next = models.map((model) => {
    const contextIsDefault = !model.contextLength || model.contextLength <= 0 || model.contextLength === defaultContextLength;
    const outputIsDefault = !model.outputTokens || model.outputTokens <= 0 || model.outputTokens === defaultOutputTokens;

    let resolvedContext: number | undefined;
    let resolvedOutput: number | undefined;
    let sameProviderPinnedContext = false;
    let sameProviderPinnedOutput = false;
    let upgradeImages = false;
    let upgradeReasoning = false;

    // 1. Same-provider curated registry (limits + factual capability upgrades)
    const sameRegMatches = matchingAliasRows(registryByProvider[model.provider] || [], model.model);
    for (const row of sameRegMatches) {
      const ctx = validPositiveTokenLimit(row.contextLength);
      if (ctx !== undefined && !sameProviderPinnedContext) {
        sameProviderPinnedContext = true;
        if (contextIsDefault) resolvedContext = ctx;
      }
      const out = validPositiveTokenLimit(row.outputTokens);
      if (out !== undefined && !sameProviderPinnedOutput) {
        sameProviderPinnedOutput = true;
        if (outputIsDefault) resolvedOutput = out;
      }
      if (row.supportsImages === true && model.supportsImages === false) {
        upgradeImages = true;
      }
      if (row.supportsReasoning === true && model.supportsReasoning === false) {
        upgradeReasoning = true;
      }
    }

    if (!contextIsDefault && !outputIsDefault && !upgradeImages && !upgradeReasoning) return model;

    // 2. Same-provider non-default cached siblings
    if ((contextIsDefault && resolvedContext === undefined && !sameProviderPinnedContext)
      || (outputIsDefault && resolvedOutput === undefined && !sameProviderPinnedOutput)) {
      const sameCacheMatches = matchingAliasRows(
        (cachedByProvider.get(model.provider) || []).filter((candidate) => candidate.model !== model.model),
        model.model
      );
      for (const row of sameCacheMatches) {
        if (contextIsDefault && resolvedContext === undefined && !sameProviderPinnedContext) {
          resolvedContext = isNonDefaultContext(row.contextLength);
        }
        if (outputIsDefault && resolvedOutput === undefined && !sameProviderPinnedOutput) {
          resolvedOutput = isNonDefaultOutput(row.outputTokens);
        }
      }
    }

    // 3. Cross-provider curated registry
    if ((contextIsDefault && resolvedContext === undefined && !sameProviderPinnedContext)
      || (outputIsDefault && resolvedOutput === undefined && !sameProviderPinnedOutput)) {
      const crossRegMatches = matchingAliasRows(
        allRegistryRows.filter((row) => row.provider !== model.provider),
        model.model
      );
      for (const row of crossRegMatches) {
        if (contextIsDefault && resolvedContext === undefined && !sameProviderPinnedContext) {
          resolvedContext = isNonDefaultContext(row.contextLength);
        }
        if (outputIsDefault && resolvedOutput === undefined && !sameProviderPinnedOutput) {
          resolvedOutput = isNonDefaultOutput(row.outputTokens);
        }
      }
    }

    // 4. Cross-provider non-default cached siblings
    if ((contextIsDefault && resolvedContext === undefined && !sameProviderPinnedContext)
      || (outputIsDefault && resolvedOutput === undefined && !sameProviderPinnedOutput)) {
      const crossCacheMatches = matchingAliasRows(
        allCachedRows.filter((row) => row.provider !== model.provider),
        model.model
      );
      for (const row of crossCacheMatches) {
        if (contextIsDefault && resolvedContext === undefined && !sameProviderPinnedContext) {
          resolvedContext = isNonDefaultContext(row.contextLength);
        }
        if (outputIsDefault && resolvedOutput === undefined && !sameProviderPinnedOutput) {
          resolvedOutput = isNonDefaultOutput(row.outputTokens);
        }
      }
    }

    const patch: Partial<T> = {};
    if (contextIsDefault && resolvedContext !== undefined && resolvedContext !== model.contextLength) {
      (patch as Record<string, unknown>).contextLength = resolvedContext;
    }
    if (outputIsDefault && resolvedOutput !== undefined && resolvedOutput !== model.outputTokens) {
      (patch as Record<string, unknown>).outputTokens = resolvedOutput;
    }
    if (upgradeImages) {
      (patch as Record<string, unknown>).supportsImages = true;
    }
    if (upgradeReasoning) {
      (patch as Record<string, unknown>).supportsReasoning = true;
    }
    if (Object.keys(patch).length === 0) return model;
    changed += 1;
    return { ...model, ...patch };
  });

  return { models: next, changed };
}

export type ModelVariantKind =
  | 'confidential-tee'
  | 'batch'
  | 'free'
  | 'thinking'
  | 'us'
  | 'cloud';

export type ModelPricingPer1M = {
  input?: number;
  output?: number;
};

const SYNC_CHAT_ENDPOINT_RE = /\/(chat\/completions|completions|messages|responses)\/?$/i;
const BATCH_ENDPOINT_RE = /\/batches\/?$/i;

/** Read upstream `endpoints` list (e.g. `["/api/v1/batches"]`). */
export function readEndpointsHint(raw: NumberRecord): string[] | undefined {
  const value = raw.endpoints;
  if (!Array.isArray(value)) return undefined;
  const cleaned = value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return cleaned.length > 0 ? Array.from(new Set(cleaned)) : undefined;
}

/** Read upstream human-friendly model title (e.g. `"DeepSeek: DeepSeek V4.1 Flash 1214 (TEE)"`). */
export function readUpstreamNameHint(raw: NumberRecord): string | undefined {
  const value = raw.name;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parsePerTokenUsdToPer1M(value: unknown): number | undefined {
  const num = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : NaN;
  if (!Number.isFinite(num) || num < 0) return undefined;
  // Round to 4 decimals so `$0.00000055 * 1_000_000` is cleanly `0.55`.
  return Math.round(num * 1_000_000 * 10000) / 10000;
}

/** Read upstream per-token USD pricing converted to per-1M tokens. */
export function readPricingPer1M(raw: NumberRecord): ModelPricingPer1M | undefined {
  const pricing = raw.pricing;
  if (!isRecord(pricing)) return undefined;
  const input = parsePerTokenUsdToPer1M(pricing.prompt);
  const output = parsePerTokenUsdToPer1M(pricing.completion);
  if (input === undefined && output === undefined) return undefined;
  return {
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {})
  };
}

/** True when upstream advertises `/batches` and no synchronous chat/completion route. */
export function isBatchOnlyEndpointList(endpoints?: readonly string[]): boolean {
  if (!Array.isArray(endpoints) || endpoints.length === 0) return false;
  const hasBatch = endpoints.some((ep) => BATCH_ENDPOINT_RE.test(ep));
  const hasSync = endpoints.some((ep) => SYNC_CHAT_ENDPOINT_RE.test(ep));
  return hasBatch && !hasSync;
}

/** Deterministic variant classification from upstream model ID and endpoint list. */
export function inferModelVariant(modelId: string, endpoints?: readonly string[]): ModelVariantKind | undefined {
  if (isBatchOnlyEndpointList(endpoints)) return 'batch';
  const match = String(modelId || '').trim().match(/:([a-z0-9_-]+)$/i);
  if (!match) return undefined;
  const tag = match[1].toLowerCase();
  if (tag === 'tee') return 'confidential-tee';
  if (tag === 'batch') return 'batch';
  if (tag === 'free') return 'free';
  if (tag === 'thinking') return 'thinking';
  if (tag === 'us') return 'us';
  if (tag === 'cloud' || tag.endsWith('-cloud')) return 'cloud';
  return undefined;
}

/** Build the full upstream Batch API URL from a provider base URL and endpoint hint. */
export function resolveBatchEndpointUrl(
  baseUrl: string | undefined,
  modelId: string,
  endpoints?: readonly string[]
): string | undefined {
  const isBatch = isBatchOnlyEndpointList(endpoints)
    || /:batch$/i.test(String(modelId || '').trim());
  if (!isBatch) return undefined;
  const batchPath = Array.isArray(endpoints)
    ? endpoints.find((ep) => BATCH_ENDPOINT_RE.test(ep))
    : undefined;
  return resolveEndpointUrl(baseUrl, batchPath || '/api/v1/batches') ?? '/api/v1/batches';
}

/**
 * Resolve any provider-advertised relative endpoint path (e.g. `/api/v1/batches`,
 * `/api/alpha/extractions`, `/api/v1/images`, `/v1/videos`, or a future path)
 * against the provider's configured base URL without doubling `/api/v1` or `/v1`.
 * Refuses absolute/off-origin URLs so discovery metadata can never steer keys off-box.
 */
export function resolveEndpointUrl(
  baseUrl: string | undefined,
  endpointPath: string
): string | undefined {
  const rawPath = String(endpointPath || '').trim();
  if (!rawPath || !rawPath.startsWith('/') || rawPath.startsWith('//')) return undefined;
  if (/[\\\r\n\0]/.test(rawPath)) return undefined;

  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!cleanBase) return rawPath;

  let parsed: URL;
  try {
    parsed = new URL(cleanBase);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;

  const basePath = parsed.pathname.replace(/\/+$/, '');
  let joinedPath: string;
  if (/^\/api\//i.test(rawPath)) {
    if (/^\/api(\/|$)/i.test(basePath)) {
      joinedPath = rawPath;
    } else if (/^\/api\/v1(\/|$)/i.test(rawPath) && /\/v1$/i.test(basePath)) {
      joinedPath = `${basePath}${rawPath.slice('/api/v1'.length)}`;
    } else {
      joinedPath = rawPath;
    }
  } else if (/^\/v1(\/|$)/i.test(rawPath) && /\/v1$/i.test(basePath)) {
    joinedPath = `${basePath}${rawPath.slice('/v1'.length)}`;
  } else if (basePath && rawPath.startsWith(`${basePath}/`)) {
    joinedPath = rawPath;
  } else {
    joinedPath = `${basePath}${rawPath}`;
  }

  return `${parsed.origin}${joinedPath}`;
}

/** Resolve every advertised upstream endpoint path into a `{ [path]: fullUrl }` map. */
export function resolveEndpointUrls(
  baseUrl: string | undefined,
  endpoints?: readonly string[]
): Record<string, string> | undefined {
  if (!Array.isArray(endpoints) || endpoints.length === 0) return undefined;
  const out: Record<string, string> = {};
  for (const ep of endpoints) {
    const resolved = resolveEndpointUrl(baseUrl, ep);
    if (resolved) out[ep] = resolved;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const KNOWN_ENDPOINT_DESCRIPTIONS: Readonly<Record<string, string>> = {
  '/chat/completions': 'Synchronous chat completions',
  '/completions': 'Legacy text completions',
  '/messages': 'Anthropic Messages wire format',
  '/responses': 'OpenAI Responses API',
  '/batches': 'Async Batch API (discounted, not sync chat)',
  '/embeddings': 'Vector embeddings',
  '/images': 'Image generation',
  '/images/generations': 'Image generation',
  '/images/edits': 'Image editing',
  '/videos': 'Video generation',
  '/audio/speech': 'Text-to-speech synthesis (TTS)',
  '/audio/transcriptions': 'Speech-to-text transcription (STT)',
  '/audio/translations': 'Audio translation',
  '/rerank': 'Document reranking (RAG)',
  '/extractions': 'Structured extraction',
  '/decisions': 'Typed decision models (System One)'
};

const LOCAL_ROUTER_PROXY_PATHS: readonly RegExp[] = [
  /\/chat\/completions$/i,
  /\/completions$/i,
  /\/messages$/i,
  /\/responses$/i,
  /\/batches$/i,
  /\/embeddings$/i,
  /\/images(?:\/generations|\/edits)?$/i,
  /\/videos$/i,
  /\/audio\/(?:speech|transcriptions|translations)$/i,
  /\/rerank$/i,
  /\/extractions$/i,
  /\/decisions$/i
];

export function describeEndpointPath(endpointPath: string): string {
  const normalized = String(endpointPath || '').trim().toLowerCase().replace(/\/+$/, '');
  const stripped = normalized.replace(/^\/(?:api\/)?(?:v\d+|alpha)(?=\/)/i, '');
  if (KNOWN_ENDPOINT_DESCRIPTIONS[stripped]) return KNOWN_ENDPOINT_DESCRIPTIONS[stripped];
  const lastSeg = stripped.split('/').filter(Boolean).pop() || normalized.replace(/^\/+/, '');
  return lastSeg
    ? `${lastSeg.charAt(0).toUpperCase()}${lastSeg.slice(1).replace(/[-_]+/g, ' ')} endpoint (discovered)`
    : 'Discovered upstream endpoint';
}

export type DiscoveredEndpointSummary = {
  path: string;
  count: number;
  description: string;
  proxySupported: boolean;
  providers: string[];
};

/**
 * Build a live, sorted census of every endpoint advertised by any cached model
 * across all providers, including newly introduced upstream endpoints.
 */
export function collectDiscoveredEndpointPaths(
  models: ReadonlyArray<{ provider: string; endpoints?: readonly string[] }>
): DiscoveredEndpointSummary[] {
  const stats = new Map<string, { count: number; providers: Set<string> }>();
  for (const model of models) {
    if (!Array.isArray(model.endpoints)) continue;
    for (const rawPath of model.endpoints) {
      const ep = String(rawPath || '').trim();
      if (!ep) continue;
      let entry = stats.get(ep);
      if (!entry) {
        entry = { count: 0, providers: new Set<string>() };
        stats.set(ep, entry);
      }
      entry.count += 1;
      if (model.provider) entry.providers.add(model.provider);
    }
  }
  return Array.from(stats.entries())
    .map(([epPath, info]) => ({
      path: epPath,
      count: info.count,
      description: describeEndpointPath(epPath),
      proxySupported: LOCAL_ROUTER_PROXY_PATHS.some((re) => re.test(epPath)),
      providers: Array.from(info.providers).sort()
    }))
    .sort((a, b) => b.count - a.count || a.path.localeCompare(b.path));
}

export type ModelDesignationEntry = {
  tag: string;
  label: string;
  detail: string;
};

/** Concise reference for upstream model suffix designations surfaced in the UI. */
export const MODEL_DESIGNATION_GLOSSARY: readonly ModelDesignationEntry[] = [
  { tag: ':tee', label: 'Confidential Enclave (TEE)', detail: 'Hardware-encrypted, zero-retention compute; separate paid rate (NOT :free).' },
  { tag: ':batch', label: 'Batch API only', detail: 'Async /batches endpoint (discounted); not synchronous /v1/chat/completions.' },
  { tag: ':free', label: 'Free tier', detail: 'Upstream free-tier quota variant (may be rate-limited).' },
  { tag: ':thinking', label: 'Thinking', detail: 'Reasoning-focused model variant.' },
  { tag: ':us', label: 'US region', detail: 'Pinned to US-hosted inference capacity.' },
  { tag: ':cloud', label: 'Cloud-hosted', detail: 'Remote cloud-served variant (e.g. Ollama cloud tags).' },
  { tag: ':fast / :nitro / :floor', label: 'Routing modifiers', detail: 'Speed-, throughput-, or lowest-price-biased upstream routing variants.' }
];

/** Clear human-readable suffix explaining opaque upstream tags like `:tee` and `:batch`. */
export function formatModelVariantDisplaySuffix(
  variant: ModelVariantKind | undefined,
  batchEndpoint?: string
): string {
  if (variant === 'confidential-tee') {
    return '— Confidential Enclave (TEE, encrypted & zero-retention, paid)';
  }
  if (variant === 'batch') {
    return batchEndpoint
      ? `— Batch API only (${batchEndpoint})`
      : '— Batch API only (/batches)';
  }
  if (variant === 'free') return '— Free tier';
  if (variant === 'thinking') return '— Thinking variant';
  if (variant === 'us') return '— US region';
  if (variant === 'cloud') return '— Cloud-hosted';
  return '';
}

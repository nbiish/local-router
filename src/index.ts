import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import dotenv from 'dotenv';
import { Readable, Transform, Writable } from 'stream';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile as execFileCallback, execFileSync } from 'child_process';
import { promisify } from 'util';
import { WebSocket, WebSocketServer } from 'ws';
import { ProxyProvider } from './types';
import {
  OAuthProviderId,
  OAuthProviderState,
  OAuthProviderSummary,
  clearOAuthCredentials,
  fetchOAuthProviderModels,
  getOAuthAccessToken,
  getLogoutMarker,
  getOAuthState,
  getOAuthStatus,
  getOAuthUpstreamHeaders,
  initAntigravityLogin,
  enableNonBlockingHostOAuthMode,
  warmHostOAuthSessionsAsync,
  isOAuthProvider,
  isLocalRouterPlaceholderKey,
  listOAuthProviders,
  refreshOAuthToken,
  startCopilotLogin,
  cancelCopilotLogin
} from './oauth-providers';

/** Bridge helper for places that have a `string` and need to check
 *  whether it's one of our OAuth provider slugs. */
function isOAuthProviderName(name: string): boolean {
  return isOAuthProvider(name);
}

/** Safe wrapper around `getOAuthState` for code paths that might receive
 *  a non-OAuth slug (the underlying helper throws on unknown ids). */
function getOAuthStateSafe(name: string): OAuthProviderState | undefined {
  if (!isOAuthProviderName(name)) return undefined;
  return getOAuthState(name as OAuthProviderId);
}
import { hasExplicitThinkingRequest, sanitizeProviderRequestBody, sanitizeProviderRequestBodyWithTrace, stripReasoningMetadata, ThinkingLevel, DEFAULT_THINKING_LEVEL } from './reasoning';
import {
  anthropicThinkingToChatFields,
  countCacheMarkers,
  dropUnsupportedRequestFields,
  modelMatchesReasoningFamily,
  reasoningLevelsFor,
  requestedThinkingLevel,
  resolveCachingPolicy,
  resolveReasoningPolicy,
  responsesReasoningToChatFields,
  THINKING_LEVEL_ORDER
} from './provider-policy';
import {
  defaultChildPathEnv,
  getPqcBinPath
} from './pqc-bin-path';
import {
  effectiveSubscriptionLimitFor,
  setProviderUsagePolicyOverrides,
  usagePolicyFor
} from './usage-policy-table';
import {
  BUILTIN_PQC_ALGORITHM,
  BUILTIN_PQC_ENGINE_NAME,
  canBuiltinEngineHandleDir,
  deleteBuiltinPqcEntries,
  ensureBuiltinPqcKeypair,
  getBuiltinFallbackStoreDir,
  listBuiltinPqcNames,
  readBuiltinPqcEntries,
  setBuiltinPqcEntries,
  verifyBuiltinPqcBundle
} from './pqc-builtin-engine';
import {
  orderChainByCostThenCapability,
  type TopologyCandidate
} from './fallback-topology';
import { loadExpertLogs, LogEntryTracker, createUsageSpyStream } from './expert-logs';
import { durability, installCrashGuards, installShutdown, trackInFlight } from './durability';
import { maybeAutoStartManagedBridge, stopBridgeTunnel } from './bridge-tunnel';
import antigravityProvider from './providers/antigravity';
import cursorProvider from './providers/cursor';
import githubCopilotProvider from './providers/github-copilot';
import modalProxyProvider from './providers/modal-proxy';
import ollamaProvider from './providers/ollama';
import openaiProvider, {
  getOpenAIResolvedBaseUrl,
  isOpenAICodexOAuthMode,
  registerOpenAIStaticKeyResolver
} from './providers/openai';
import {
  chatBodyToCodexResponsesBody,
  codexResponsesStreamToChatResponse
} from './providers/openai-codex-wire';
import { rotateKnownLogs } from './log-rotation';
import { TrajectoryTracker, TrajectoryChain, TrajectoryExcludedTarget, TrajectoryRecord, TrajectoryReceipt, TrajectoryStage, migrateLegacyTracesIfNeeded, recordModalityTrajectory, resolveTrajectoryClient, storeReceipt } from './trajectories';
import {
  buildSelfHealedRetryBody,
  compactTranslationTrace,
  createToolCallIdRestoreTransform,
  restoreToolCallIdsInText,
  translateContextForTarget
} from './context-translator';
import { scrubSensitiveText } from './trace-crypto';
import { healthRegistry, selectForcedLastPassMembers } from './health-registry';
import { buildWraparoundExecutionPlan, buildEscalatingWraparoundPlan, buildMultiPassExecutionPlan, DEFAULT_FALLBACK_ROUNDS } from './execution-plan';
import {
  filterEligibleFallbackModels,
  estimateRequestContext,
  requestRequiresMultimodal,
  MAX_OUTPUT_HEADROOM_TOKENS,
  ModelCapabilitySpecs
} from './routing-capabilities';
import {
  buildResponseCreatedEvent,
  chatCompletionToResponsesResponse,
  createResponsesFakeResponse,
  cryptoRandomId,
  formatResponsesSseEvent
} from './responses-stream';
import { attachSseKeepalive, markNonTerminal } from './sse-keepalive';
import { ensureOllamaBackend, probeOllamaBackend, pullOllamaCloudModels } from './ollama-backend';
import {
  filterOllamaCloudPullTags,
  isOllamaCloudPresentedIdBlocked
} from './ollama-cloud-catalog';
import {
  gatewayModelCatalogDisplay,
  gatewayPresentedModelId,
  gatewayPresentedModelSegment,
  resolveGatewayPresentedLegacyId
} from './gateway-provider-catalog';
import { registerConfigApiRoutes } from './routes/config-api';
import {
  PROVIDER_MODEL_REGISTRY,
  providerHasNoLiveModelList
} from './provider-model-registries';
import {
  collectDiscoveredEndpointPaths,
  formatModelVariantDisplaySuffix,
  inferModelVariant,
  isBatchOnlyEndpointList,
  lookupAuthoritativeModelSpec,
  type ModelPricingPer1M,
  type ModelVariantKind,
  pickBaselineModel,
  readContextHint,
  readEndpointsHint,
  readOutputHint,
  readPricingPer1M,
  readUpstreamNameHint,
  reconcileCrossProviderMetadata,
  reconcileModelMetadata,
  resolveAuthoritativeMaxOutputTokens,
  resolveBatchEndpointUrl,
  resolveEndpointUrl,
  resolveEndpointUrls
} from './model-metadata';
import {
  evaluateInboundAccess,
  getRequestKeyAttribution,
  inboundAccessControl,
  inboundCors,
  inboundUpgradeRejectionResponse,
  noteMachineAccessKey,
  noteVaultAccessKey
} from './inbound-auth';
import { deriveMachineBridgeAccessKey } from './pqc-entitlement';
import {
  classifyAuxiliaryBundleKey,
  isInboundAccessKeyName,
  providerKeyAliases,
  resolveProvidersForKey,
  stripToolPrefix,
  suggestKeyName,
  unquoteSecretValue
} from './pqc-key-resolver';
import { catalogProviderSummaries } from './provider-registry';
import {
  getModalProxyApiKey,
  getModalProxyBaseUrl,
  MODAL_PROXY_TEMPLATE_URL
} from './providers/modal-proxy';
import {
  loadCurationConfigs,
  loadRouterSettings,
  legacyRouterSettingsPath,
  routerSettingsLocation,
  routerSettingsPath,
  saveRouterSettings,
  seedRouterSettings,
  loadAgentProxyConfig,
  AgentProxyConfig,
  FallbackSyncMeta,
  RouterSettings
} from './config-persistence';
import { syncSystemAgentEnv } from './agent-env-sync';
import {
  FALLBACK_SYNC_BLOB_NAME,
  loadSyncSettings,
  nextFallbackSyncMeta,
  normalizeFallbackSyncMeta,
  syncFallbackWithAccount
} from './fallback-cloud-sync';
import { ensureDevicePqcIdentity } from './pqc-entitlement';
import { describeConfigLocation } from './config-paths';
import { normalizeGatewayChatCompletionBody } from './gateway-response';
import {
  DEFAULT_FALLBACK_ORDERED_IDS,
  buildDefaultFallbackModelIds,
  buildDefaultFallbackModelsText,
  PRESET_FALLBACK_ROUTES,
  OBSOLETE_PRESET_ROUTE_IDS
} from './routing-defaults';
import {
  DEFAULT_OLLAMA_API_KEY,
  ensureDefaultOllamaApiKey,
  isOllamaPlaceholderKey,
  isRealOllamaComApiKey,
  resolveOllamaApiKey
} from './ollama-keys';
import { assertSafeUpstreamUrl, safeFetch } from './ssrf-guard';
import {
  COPILOT_BALANCED_AUTO_NOTE,
  detectCopilotCliStatus,
  isAntigravityCliConfiguredSync,
  resolveCliBinary,
  runAntigravityCliBridge,
  runCopilotCliBridge,
  runCursorCliBridge,
  warmCliSubscriptionBridgesAsync
} from './cli-subscription-bridge';
import { localBackendKeyEgressAllowed } from './local-backends';
import {
  advertisedDecisionModels,
  decisionProvider,
  decisionProviderOrder,
  decisionProvidersForModel,
  isDecisionModelId,
  LATEST_DECISION_MODEL,
  resolveDecisionModel
} from './decisions/catalog';
import { DecisionService } from './decisions/service';
import { registerDecisionRoutes } from './decisions/routes';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';

export type ProviderModel = {
  id: string;
  provider: string;
  model: string;
  display: string;
  contextLength: number;
  outputTokens: number;
  supportsTools: boolean;
  supportsImages: boolean;
  supportsCache: boolean;
  supportsReasoning: boolean;
  tier?: string;
  sourceUrl?: string;
  /** Upstream human title (e.g. "DeepSeek: DeepSeek V4.1 Flash 1214 (TEE)"). */
  upstreamName?: string;
  /** Upstream supported endpoint paths when published (e.g. ["/api/v1/batches"]). */
  endpoints?: string[];
  /** Every advertised upstream endpoint path resolved to its origin-safe full URL. */
  endpointUrls?: Record<string, string>;
  /** Full upstream Batch API URL when the model supports asynchronous batch inference. */
  batchEndpoint?: string;
  /** Human-meaningful classification of opaque upstream tags (:tee, :batch, :free, etc.). */
  variant?: ModelVariantKind;
  /** Upstream per-1M token USD pricing when published. */
  pricingPer1M?: ModelPricingPer1M;
  /** For fallback routes (`local-router/*`), live config of the currently serving chain member. */
  servingModel?: FallbackServingSummary;
  /**
   * Pinned decision-model row: always served while its provider key is
   * configured, never governed by curation toggles or catalog contents.
   */
  alwaysAvailable?: boolean;
};

type ProviderSource = 'catalog' | 'custom';

export type ProviderSummary = {
  name: string;
  endpoint: string;
  keyEnvVar: string;
  defaultTool: string;
  source?: ProviderSource;
  displayName?: string;
};

export type CustomProviderRecord = {
  name: string;
  displayName?: string;
  endpoint: string;
  keyEnvVar: string;
  defaultTool: string;
  createdAt: string;
  /** Registered model names for this provider. Loopback local backends
   *  (llama.cpp `llama-server`, Unsloth) keep their models discoverable
   *  even while the backend is offline — connection state is a health
   *  concern, not a configuration concern. */
  models?: string[];
};

export type ProviderModelParseResult =
  | { ok: true; models: ProviderModel[] }
  | { ok: false; error: string };

type FallbackModel = {
  id: string;
  models: string[];
  disabledModels?: string[];
};

type FallbackModelParseResult =
  | { ok: true; model: FallbackModel }
  | { ok: false; error: string };

export type { FallbackModel, FallbackModelParseResult };

type ModelTarget = {
  providerName: string;
  actualModel: string;
  presentedModel?: string;
};

/** Type guard: narrow an unknown candidate field to a resolved ModelTarget. */
function isModelTarget(value: unknown): value is ModelTarget {
  return typeof value === 'object' && value !== null
    && 'providerName' in value && typeof value.providerName === 'string'
    && 'actualModel' in value && typeof value.actualModel === 'string';
}

type AttemptFailure = {
  errorType: 'unknown_model' | 'provider_not_found' | 'provider_config' | 'upstream_http' | 'upstream_parse_error' | 'upstream_http_quota' | 'upstream_http_payment_required' | 'upstream_http_auth' | 'upstream_http_rate_limit' | 'upstream_http_unavailable' | 'upstream_http_invalid_request' | 'upstream_route_not_found' | 'upstream_model_not_found' | 'empty_completion' | 'mid_stream_error' | 'decision_model_requires_decisions_api' | 'batch_model_requires_batch_api' | 'embedding_dimension_mismatch' | 'proxy_runtime' | 'health_cooldown';
  providerName?: string;
  actualModel?: string;
  status?: number;
  /** Response headers, kept for reset parsing (`Retry-After`, `x-ratelimit-reset*`). */
  responseHeaders?: Record<string, string | undefined>;
  message: string;
  responseText?: string;
  /** For health_cooldown skips: `cooldown:<errorType>`, recorded verbatim. */
  cooldownReason?: string;
  /**
   * The JSON body the router actually sent, kept on the FAILURE path too.
   *
   * A router-authored 400 is only diagnosable against what was sent, and the
   * failure path is exactly where that evidence is needed. It is not persisted
   * on the error object beyond the attempt: the trajectory writes it to a
   * content-addressed receipt and drops the raw value.
   */
  outboundBody?: string;
  /** Output ceiling imposed when the ask exceeded the target model. */
  clampedTokens?: { requested: number; clamped: number };
  /** Fields dropped because the target's schema would have rejected them. */
  droppedFields?: string[];
  /** Thinking level coerced by an always-on reasoning model policy (e.g. zai/glm-5.4 none -> low). */
  reasoningCoerced?: { from: string; to: string; reason: string };
  /** In-situ cross-model context translation summary (non-zero deltas only). */
  contextTranslation?: Record<string, unknown>;
  /** Optional fields stripped/adapted during an in-situ recoverable schema-400 self-heal retry. */
  autoHealedFields?: string[];
};

type AttemptSuccess = {
  providerName: string;
  actualModel: string;
  /** Presented/catalog model id that answered (e.g. `opencode-zen-hy4-flash-free`). */
  servedModelId?: string;
  requestBody: any;
  /**
   * The exact JSON string sent upstream, for the trajectory receipt. Absent for
   * the CLI `auto` bridges, which shell out instead of POSTing a body.
   */
  outboundBody?: string;
  response: globalThis.Response;
  /**
   * Output-token ceiling the router had to impose because the client asked for
   * more than the target model supports. Present only when a clamp happened, so
   * a reader can never mistake a clamp for the caller's own budget.
   */
  clampedTokens?: { requested: number; clamped: number };
  /** Fields dropped because this surface's schema would have rejected them. */
  droppedFields?: string[];
  /** Thinking level coerced by an always-on reasoning model policy (e.g. zai/glm-5.4 none -> low). */
  reasoningCoerced?: { from: string; to: string; reason: string };
  /** In-situ cross-model context translation summary (non-zero deltas only). */
  contextTranslation?: Record<string, unknown>;
  /** Optional fields stripped/adapted during an in-situ recoverable schema-400 self-heal retry. */
  autoHealedFields?: string[];
  /** Bidirectional map to restore rewritten portable tool_call_ids on responses. */
  toolCallIdReverseMap?: Map<string, string>;
};

type AttemptResult =
  | { ok: true; value: AttemptSuccess }
  | { ok: false; error: AttemptFailure };

type CompletionOutputFormat = 'openai' | 'ollama_chat' | 'ollama_generate' | 'openai_responses';

dotenv.config();

const app = express();
const DEFAULT_PORT = 11434;
const DEFAULT_CONTEXT_LENGTH = 64000;
const CATALOG_MIGRATION_VERSION = 2;
const DEFAULT_OUTPUT_TOKENS = 4096;
const FALLBACK_PROVIDER_NAME = 'local-router';
const FALLBACK_PROVIDER_LEGACY_NAMES = ['fvs-code', 'fallback'];
const FALLBACK_PRIMARY_ATTEMPTS = 3;
// Attempt deadlines (see attemptModel). A streaming attempt is bounded by how
// long its first byte takes, not by how long the whole answer takes: the old
// whole-response 15 s deadline cut healthy long generations mid-body.
export const STREAM_FIRST_BYTE_TIMEOUT_MS = Number(process.env.LOCAL_ROUTER_STREAM_FIRST_BYTE_MS) > 0
  ? Number(process.env.LOCAL_ROUTER_STREAM_FIRST_BYTE_MS)
  : 30000;
export const NON_STREAM_TIMEOUT_MS = 120000;
// Silence tolerated between two upstream bytes once a stream is flowing. A
// provider that thinks for 60 s before its first token is slow, not dead; one
// that has sent nothing at all for minutes is gone.
export const STREAM_IDLE_TIMEOUT_MS = Number(process.env.LOCAL_ROUTER_STREAM_IDLE_MS) > 0
  ? Number(process.env.LOCAL_ROUTER_STREAM_IDLE_MS)
  : 120000;
export const LOCAL_ROUTER_CONFIG_DIR = path.join(os.homedir(), '.config', 'local-router');
const LEGACY_FVS_CONFIG_DIR = path.join(os.homedir(), '.config', 'fvs-code');
const FALLBACK_MODELS_PATH = path.join(LOCAL_ROUTER_CONFIG_DIR, 'fallback-models.json');
const LEGACY_FALLBACK_MODELS_PATH = path.join(LEGACY_FVS_CONFIG_DIR, 'fallback-models.json');
const SYSTEM_PROMPT_PATH = path.join(LOCAL_ROUTER_CONFIG_DIR, 'system-prompt.json');
const LEGACY_SYSTEM_PROMPT_PATH = path.join(LEGACY_FVS_CONFIG_DIR, 'system-prompt.json');
const THINKING_CONFIG_PATH = path.join(LOCAL_ROUTER_CONFIG_DIR, 'thinking-config.json');
const LEGACY_THINKING_CONFIG_PATH = path.join(LEGACY_FVS_CONFIG_DIR, 'thinking-config.json');
const PROVIDER_MODELS_PATH = path.join(LOCAL_ROUTER_CONFIG_DIR, 'provider-models.json');
const LEGACY_PROVIDER_MODELS_PATH = path.join(LEGACY_FVS_CONFIG_DIR, 'provider-models.json');
const MODEL_SOURCE_CONFIG_PATH = path.join(LOCAL_ROUTER_CONFIG_DIR, 'model-source-config.json');
const LEGACY_MODEL_SOURCE_CONFIG_PATH = path.join(LEGACY_FVS_CONFIG_DIR, 'model-source-config.json');
const ENDPOINT_MODELS_CACHE_PATH = path.join(LOCAL_ROUTER_CONFIG_DIR, 'endpoint-models-cache.json');
const LEGACY_ENDPOINT_MODELS_CACHE_PATH = path.join(LEGACY_FVS_CONFIG_DIR, 'endpoint-models-cache.json');
const CUSTOM_PROVIDERS_PATH = path.join(LOCAL_ROUTER_CONFIG_DIR, 'custom-providers.json');
const WAFER_CONFIG_PATH = path.join(LOCAL_ROUTER_CONFIG_DIR, 'wafer-config.json');
const RESERVED_PROVIDER_SLUGS = new Set([
  FALLBACK_PROVIDER_NAME,
  ...FALLBACK_PROVIDER_LEGACY_NAMES,
  'provider'
]);
const PROVIDER_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const PROVIDER_KEY_ENV_PATTERN = /^[A-Z0-9_]+_API_KEY$/;
const MAX_PROVIDER_SLUG_LENGTH = 48;
const SYSTEM_FALLBACK_ROUTE_ID = 'fallback-models';

/**
 * Purpose-scoped system routes.
 *
 * `fallback-models` is the generic chat chain: every step is a chat model and any of them can
 * answer any prompt. Embeddings and typed decisions are different request shapes and cannot be
 * served by a chat chain, so each gets its own named route. Tools call one stable id
 * (`local-router/fallback-embedding`, `local-router/fallback-decision`) instead of hard-coding a
 * provider, which is what lets the routing move underneath them.
 */
const EMBEDDING_FALLBACK_ROUTE_ID = 'fallback-embedding';
const DECISION_FALLBACK_ROUTE_ID = 'fallback-decision';
const IMAGE_FALLBACK_ROUTE_ID = 'fallback-image';
const VIDEO_FALLBACK_ROUTE_ID = 'fallback-video';
const AUDIO_TTS_FALLBACK_ROUTE_ID = 'fallback-audio-tts';
const AUDIO_STT_FALLBACK_ROUTE_ID = 'fallback-audio-stt';
const RERANK_FALLBACK_ROUTE_ID = 'fallback-rerank';
const PRIVATE_TEE_ROUTE_ID = 'private-tee';

/**
 * Seed steps for `fallback-embedding`.
 *
 * The fallback axis is the PROVIDER, not the model. That is the whole design constraint and it is
 * easy to get wrong.
 *
 * Measured 2026-11-06 at `dimensions: 768`, same input, cosine similarity against
 * `openai/text-embedding-3-small`:
 *
 *   zenmux / openrouter / nous-portal  text-embedding-3-small   1.000000  interchangeable
 *   nous-portal                        qwen3-embedding-8b       0.036898  different space
 *   openrouter                         text-embedding-3-large   0.006612  different space
 *
 * Qwen is the cheapest model measured ($0.010/1M vs $0.020) and large is the highest quality, and
 * both are deliberately excluded: a vector from another embedding space is accepted silently by a
 * retrieval index and then scores neighbours wrongly, which no caller can detect. Every step below
 * is the SAME model, so any of them may answer without the caller ever learning which did.
 *
 * `dimensions` still matters — the providers' defaults differ (1536 vs 3072) — which is why the
 * handler holds a whole chain to the caller's pinned width.
 *
 * ORDER: OpenRouter leads, ZenMux is second. This is a deliberate operator pin, not a cost
 * ordering (both bill $0.020/1M) and not an accident of catalog order. Because the seed is
 * one-shot, the same pin is re-applied to an existing chain on every boot by
 * `enforceEmbeddingProviderOrder`, so a chain written by an older build — or reordered in the UI to
 * put ZenMux first — still starts on OpenRouter. The pin only reorders steps that are present; a
 * step an operator removed stays removed, because otherwise a failing provider could never be
 * taken out of the chain.
 */
const EMBEDDING_FALLBACK_SEED: readonly string[] = [
  'openrouter/openai/text-embedding-3-small',
  'zenmux/openai/text-embedding-3-small',
  'nous-portal/openai/text-embedding-3-small'
];

/** The provider that must lead `fallback-embedding`, and the one it must precede. */
const EMBEDDING_LEADING_PROVIDER = 'openrouter';
const EMBEDDING_TRAILING_PROVIDER = 'zenmux';

/**
 * Seed steps for `fallback-decision`.
 *
 * `typesafe/jev-1.14` is the only typed decision model that exists; the decisions API serves
 * `jev-1.13`/`jev-1.14` aliases and nothing else, and OpenRouter's catalog lists a single TypeSafe
 * entry. So this route is not a cost ladder — it is a stable name for the model, so callers never
 * bake in "which jev build is current". Provider failover (OpenRouter → ZenMux) already happens
 * inside the decisions transport and records both attempts.
 */
const DECISION_FALLBACK_SEED: readonly string[] = [LATEST_DECISION_MODEL];


/** Maps persisted upstream-style paths to presented catalog aliases. */
const UPSTREAM_MODEL_ID_ALIASES: Record<string, string> = {
  'nebius/zai-org/GLM-5.1': 'zai-code-pass-glm-5.1',
  'modal/zai-org/GLM-5.1-FP8': 'modal-glm-5.1-fp8',
  'nvidia-nim/stepfun-ai/step-3.7-flash': 'nvidia-nim-step-3.7-flash',
  // Nebius retired the bare `DeepSeek-V4-Pro` id (404, measured 2026-11-20) in
  // favour of the dated `-0813` snapshot. The legacy key stays so a persisted
  // chain written before the rename still resolves; the new key covers chains
  // written against the dated id.
  'nebius/deepseek-ai/DeepSeek-V4-Pro': 'nebius-deepseek-v4-pro-0813',
  'nebius/deepseek-ai/DeepSeek-V4-Pro-0813': 'nebius-deepseek-v4-pro-0813',
  'opencode/deepseek-v4-pro': 'opencode-go-deepseek-v4-pro',
  'opencode-go/deepseek-v4-pro': 'opencode-go-deepseek-v4-pro',
  'opencode/minimax-m3': 'opencode-go-minimax-m3',
  'opencode-go/minimax-m3': 'opencode-go-minimax-m3',
  'opencode/minimax-m3-free': 'opencode-zen-minimax-m3-free',
  'opencode-go/minimax-m3-free': 'opencode-zen-minimax-m3-free',
  'opencode-code/minimax-m3-free': 'opencode-zen-minimax-m3-free',
  'opencode/kimi-k2.6': 'opencode-go-kimi-k2.7-code',
  'opencode-go/kimi-k2.6': 'opencode-go-kimi-k2.7-code',
  'opencode/kimi-k2.7-code': 'opencode-go-kimi-k2.7-code',
  'opencode-go/kimi-k2.7-code': 'opencode-go-kimi-k2.7-code',
  'opencode/glm-5.1': 'opencode-go-glm-5.1',
  'opencode-go/glm-5.1': 'opencode-go-glm-5.1',
  'opencode/deepseek-v4-flash': 'opencode-go-deepseek-v4-flash',
  'opencode-go/deepseek-v4-flash': 'opencode-go-deepseek-v4-flash',
  'opencode/qwen3.7-max': 'opencode-go-qwen3.7-max',
  'opencode-go/qwen3.7-max': 'opencode-go-qwen3.7-max',
  'opencode/mimo-v2.5-pro': 'opencode-go-mimo-v2.5-pro',
  'opencode-go/mimo-v2.5-pro': 'opencode-go-mimo-v2.5-pro',
  'opencode/mimo-v2.5': 'opencode-go-mimo-v2.5',
  'opencode-go/mimo-v2.5': 'opencode-go-mimo-v2.5',
  'opencode-minimax-m3': 'opencode-go-minimax-m3',
  'opencode-minimax-m3-free': 'opencode-zen-minimax-m3-free',
  'opencode-code-minimax-m3': 'opencode-go-minimax-m3',
  'opencode-code-minimax-m3-free': 'opencode-zen-minimax-m3-free',
  'opencode-code-kimi-k2.6': 'opencode-go-kimi-k2.7-code',
  'opencode-code-kimi-k2.7-code': 'opencode-go-kimi-k2.7-code',
  'opencode-code-glm-5.1': 'opencode-go-glm-5.1',
  'opencode-code-deepseek-v4-pro': 'opencode-go-deepseek-v4-pro',
  'opencode-code-deepseek-v4-flash': 'opencode-go-deepseek-v4-flash',
  'opencode-code-qwen3.7-max': 'opencode-go-qwen3.7-max',
  'opencode-code-mimo-v2.5-pro': 'opencode-go-mimo-v2.5-pro',
  'opencode-code-mimo-v2.5': 'opencode-go-mimo-v2.5',
  'opencode-kimi-k2.6': 'opencode-go-kimi-k2.7-code',
  'opencode-kimi-k2.7-code': 'opencode-go-kimi-k2.7-code',
  'opencode-glm-5.1': 'opencode-go-glm-5.1',
  'opencode-deepseek-v4-pro': 'opencode-go-deepseek-v4-pro',
  'opencode-deepseek-v4-flash': 'opencode-go-deepseek-v4-flash',
  'opencode-qwen3.7-max': 'opencode-go-qwen3.7-max',
  'opencode-mimo-v2.5-pro': 'opencode-go-mimo-v2.5-pro',
  'opencode-mimo-v2.5': 'opencode-go-mimo-v2.5',
  'xiaomi-mimo/mimo-v2.5': 'xiaomi-mimo-mimo-v2.5',
  'zenmux/xiaomi/mimo-v2.5': 'zenmux-mimo-v2.5',
  'zenmux/xiaomi/mimo-v2.5-pro': 'zenmux-mimo-v2.5-pro',
  'nebius/nvidia/Nemotron-3-Ultra-550b-a55b': 'nebius-nemotron-3-ultra-550b-a55b',
  'openrouter-presets/@preset/chain-of-draft': 'openrouter-chain-of-draft',
  'openrouter/@preset/chain-of-draft': 'openrouter-chain-of-draft',
  'wafer-serverless/deepseek-v4-flash': 'wafer-ai-deepseek-v4-flash',
  'wafer-serverless/MiniMax-M3': 'wafer-ai-minimax-m3',
  'wafer-serverless/minimax-m3': 'wafer-ai-minimax-m3',
  'openrouter-presets/openrouter/free': 'openrouter-free',
  'openrouter/openrouter/free': 'openrouter-free',
  'openrouter-presets/deepseek/deepseek-v4-flash': 'openrouter-deepseek-v4-flash',
  'openrouter/deepseek/deepseek-v4-flash': 'openrouter-deepseek-v4-flash',
  'zenmux/deepseek/deepseek-v4-flash': 'zenmux-deepseek-v4-flash',
  'kilo/openrouter/free': 'kilo-openrouter-free',
  'kilo/nvidia/nemotron-3-ultra-550b-a55b:free': 'kilo-nvidia-nemotron-3-ultra-550b-a55b-free',
  'kilo/deepseek/deepseek-v4-flash': 'kilo-deepseek-deepseek-v4-flash-paid',
  'cline/deepseek/deepseek-v4-flash': 'cline-deepseek-deepseek-v4-flash-free',
  'cline/deepseek/deepseek-v4-pro': 'cline-deepseek-deepseek-v4-pro-paid',
  'cline/deepseek/deepseek-chat': 'cline-deepseek-deepseek-chat-paid',
  'cline/z-ai/glm-5.1': 'cline-z-ai-glm-5.1-paid',
  'cline/qwen/qwen3.7-max': 'cline-qwen-qwen3.7-max-paid',
  'cline/stepfun/step-3.7-flash': 'cline-stepfun-step-3.7-flash-paid',
  'cline/xiaomi/mimo-v2.5-pro': 'cline-xiaomi-mimo-v2.5-pro-paid',
  'cline/moonshotai/kimi-k2.6': 'cline-moonshotai-kimi-k2.6-paid',
  'kilo/deepseek/deepseek-v4-pro': 'kilo-deepseek-deepseek-v4-pro-paid',
  'kilo/deepseek/deepseek-chat': 'kilo-deepseek-deepseek-chat-paid',
  'kilo/z-ai/glm-5.1': 'kilo-z-ai-glm-5.1-paid',
  'kilo/qwen/qwen3.7-max': 'kilo-qwen-qwen3.7-max-paid',
  'kilo/minimax/minimax-m3': 'kilo-minimax-minimax-m3-paid',
  'kilo/stepfun/step-3.7-flash': 'kilo-stepfun-step-3.7-flash-paid',
  'kilo/xiaomi/mimo-v2.5-pro': 'kilo-xiaomi-mimo-v2.5-pro-paid',
  'kilo/xiaomi/mimo-v2.5': 'kilo-xiaomi-mimo-v2.5-paid',
  'kilo/moonshotai/kimi-k2.7-code': 'kilo-moonshotai-kimi-k2.7-code-paid'
};

const DEFAULT_FALLBACK_MODELS_TEXT = buildDefaultFallbackModelsText();

const parsedFallbackBaseRetrySeconds = Number.parseInt(
  process.env.LOCAL_ROUTER_FALLBACK_BASE_RETRY_SECONDS || process.env.FVS_FALLBACK_BASE_RETRY_SECONDS || '2',
  10
);
const FALLBACK_BASE_RETRY_SECONDS = Number.isInteger(parsedFallbackBaseRetrySeconds) && parsedFallbackBaseRetrySeconds >= 0
  ? parsedFallbackBaseRetrySeconds
  : 2;
const PROVIDER_PRESENTATION_PREFIXES: Record<string, string> = {
  'wafer-serverless': 'wafer-ai',
  'openrouter-presets': 'openrouter'
};

/**
 * Legacy provider slugs → canonical provider names. `openrouter-presets` was
 * renamed to `openrouter` (2026-08-18); `pioneer` was renamed to `fastino`
 * (2026-11-12). Persisted overrides, routing configs, and older API calls may
 * still reference the legacy slug.
 */
const LEGACY_PROVIDER_SLUG_ALIASES: Record<string, string> = {
  'openrouter-presets': 'openrouter',
  'pioneer': 'fastino'
};

export function canonicalProviderSlug(providerName: string): string {
  const trimmed = String(providerName || '').trim();
  return LEGACY_PROVIDER_SLUG_ALIASES[trimmed] || trimmed;
}
function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(__filename) === fs.realpathSync(path.resolve(entry));
  } catch {
    return false;
  }
}

// Serve only when run as the process entrypoint (node build/index.js,
// tsx src/index.ts, bin/local-router.js child). Library consumers — e.g.
// tests importing build/index.js for pure helpers — bind nothing so the
// importing process can exit when its work is done.
export const shouldServe = isMainModule() || process.env.LOCAL_ROUTER_FORCE_SERVE === 'true';

// Crash guards go in BEFORE anything else that can fail, so a fault during boot
// or catalog seeding is observed rather than silently ending the process. A
// library consumer (tests importing pure helpers) must not install handlers on
// its own process, since that would swallow the importer's failures.
let bootCompleted = false;
if (shouldServe) installCrashGuards(() => bootCompleted);

const parsedPort = Number.parseInt(process.env.PORT || String(DEFAULT_PORT), 10);
export const PORT = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
  ? parsedPort
  : DEFAULT_PORT;

app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
// Inbound access control (2026-11-25), applied before every route:
//   - inboundCors replaces the old wildcard cors(): public (tunnel) responses
//     carry no CORS headers; loopback responses reflect only the router's own
//     loopback origins, so a webpage can never read loopback admin JSON.
app.use(inboundCors);
// In-flight accounting goes FIRST: a request counted here is counted before any
// async handler can start, so shutdown's drain is accurate and `/api/health`
// never under-reports concurrency.
if (shouldServe) {
  app.use((req: Request, res: Response, next: NextFunction) => trackInFlight(req, res, next));
}
// Public (tunnel / non-loopback) requests: inference allowlist only, valid
// access key required, admin/config/dashboard 403 regardless of key, unknown
// paths 403. Loopback is never gated. Sits BEFORE express.json so rejected
// request bodies are never parsed, and before the rate limiters.
app.use(inboundAccessControl);
app.use(express.json({ limit: '10mb' }));

// Stricter rate limiting for config mutations and OAuth login.
const oauthLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many OAuth login attempts, please try again later.' }
});
const configMutationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many config mutation requests, please try again later.' }
});

// Apply stricter limits to sensitive endpoints.
app.use('/api/oauth/login', oauthLoginLimiter);
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
    return configMutationLimiter(req as any, res as any, next as any);
  }
  next();
});

// In-memory Key Store
const keyStore: Record<string, string> = {};
/** Providers whose keys were saved through the UI this process (source: memory). */
const uiSavedProviderKeys = new Set<string>();
const modelStore: Record<string, ProviderModel[]> = {};
const persistedProviderModelOverrides = new Set<string>();
let customProviderStore: CustomProviderRecord[] = [];
const fallbackModelStore: Record<string, FallbackModel> = {};
const modelSourceConfig: {
  catalogMigrationVersion?: number;
  source: 'custom' | 'endpoints';
  filterConfigured: boolean;
  curationEnabled: boolean;
  curatedEndpointModelKeys: string[];
  /** `provider::model` keys archived out of the config lists (federated). */
  archivedModelKeys: string[];
  defaultCurationConfig?: string;
  operatorClearedProviders: string[];
} = {
  source: 'custom',
  filterConfigured: true,
  curationEnabled: false,
  curatedEndpointModelKeys: [],
  archivedModelKeys: [],
  operatorClearedProviders: []
};
const MAX_CURATED_ENDPOINT_MODEL_KEYS = 5000;
let endpointModelsCache: ProviderModel[] = [];
const DEFAULT_CHAIN_OF_DRAFT_PROMPT = `Think step by step, but only keep a minimum draft for each thinking step, with 5 words at most. Return the answer after your thinking.`;
const systemPromptConfig: { enabled: boolean; prompt: string; thinkingLevel: ThinkingLevel } = {
  enabled: false,
  prompt: DEFAULT_CHAIN_OF_DRAFT_PROMPT,
  thinkingLevel: DEFAULT_THINKING_LEVEL
};
const SECRET_FIELD_PATTERN = /(authorization|api[_-]?key|token|secret|password|cookie|set-cookie)/i;
function sanitizeDiagnosticText(value: string, maxLength = 180) {
  return scrubSensitiveText(value, maxLength);
}

const PROVIDER_NAME_COLLATOR = new Intl.Collator('en', { sensitivity: 'base' });

function compareProviderNames(a: string, b: string): number {
  const al = a.toLowerCase();
  const bl = b.toLowerCase();
  return al < bl ? -1 : al > bl ? 1 : PROVIDER_NAME_COLLATOR.compare(a, b);
}

let catalogProviderSummariesCache: ProviderSummary[] | null = null;

function readCatalogProviderSummaries(): ProviderSummary[] {
  // In-code registry (src/provider-registry.ts) — providers.txt was removed
  // from the project 2026-08-20. Static per process; sorted alphabetically once.
  if (catalogProviderSummariesCache) return catalogProviderSummariesCache;
  catalogProviderSummariesCache = [...(catalogProviderSummaries() as ProviderSummary[])].sort((a, b) =>
    compareProviderNames(a.name, b.name)
  );
  return catalogProviderSummariesCache;
}

function readCustomProviderSummaries(): ProviderSummary[] {
  return customProviderStore.map((record) => ({
    name: record.name,
    endpoint: record.endpoint,
    keyEnvVar: record.keyEnvVar,
    defaultTool: record.defaultTool || 'OpenAI Compatible',
    displayName: record.displayName,
    source: 'custom' as const
  }));
}

function allProviderSummaries(): ProviderSummary[] {
  const catalog = readCatalogProviderSummaries();
  if (customProviderStore.length === 0) return catalog;
  return [...catalog, ...readCustomProviderSummaries()].sort((a, b) =>
    compareProviderNames(a.name, b.name)
  );
}

function isCustomProvider(providerName: string): boolean {
  return customProviderStore.some((record) => record.name === providerName);
}

function catalogProviderNames(): Set<string> {
  return new Set(readCatalogProviderSummaries().map((provider) => provider.name));
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = String(hostname || '').trim().toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1';
}

/**
 * Custom providers whose endpoint is a local loopback service (llama.cpp
 * `llama-server`, Unsloth, and similar local backends registered by the
 * Local Router service shims) require no API key — the local HTTP endpoint
 * has no auth, so they count as configured and are probed on refresh.
 */
function isLocalLoopbackProvider(providerName: string): boolean {
  const record = customProviderStore.find((entry) => entry.name === providerName);
  if (!record) return false;
  try {
    const parsed = new URL(record.endpoint);
    return parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

function normalizeCustomProviderEndpoint(rawEndpoint: string): { ok: true; endpoint: string } | { ok: false; error: string } {
  const trimmed = String(rawEndpoint || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'endpoint is required.' };
  }

  let normalized = trimmed.replace(/\/+$/, '');
  if (!normalized.endsWith('/v1')) {
    normalized = `${normalized}/v1`;
  }

  try {
    const parsed = new URL(normalized);
    const loopbackHttp = parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname);
    if (parsed.protocol !== 'https:' && !loopbackHttp) {
      return { ok: false, error: 'endpoint must use https:// (http:// is allowed only for localhost/127.0.0.1).' };
    }
  } catch {
    return { ok: false, error: 'endpoint must be a valid URL.' };
  }

  return { ok: true, endpoint: normalized };
}

function suggestKeyEnvVarForSlug(slug: string): string {
  const normalized = slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const base = normalized || 'CUSTOM';
  return `${base}_API_KEY`;
}

function validateCustomProviderSlug(slug: string): { ok: true; slug: string } | { ok: false; error: string } {
  const trimmed = String(slug || '').trim().toLowerCase();
  if (!trimmed) {
    return { ok: false, error: 'provider id (slug) is required.' };
  }
  if (trimmed.length > MAX_PROVIDER_SLUG_LENGTH) {
    return { ok: false, error: `provider id must be at most ${MAX_PROVIDER_SLUG_LENGTH} characters.` };
  }
  if (!PROVIDER_SLUG_PATTERN.test(trimmed)) {
    return { ok: false, error: 'provider id must be lowercase letters, numbers, and hyphens.' };
  }
  if (RESERVED_PROVIDER_SLUGS.has(trimmed)) {
    return { ok: false, error: `provider id "${trimmed}" is reserved.` };
  }
  if (catalogProviderNames().has(trimmed)) {
    return { ok: false, error: `provider id "${trimmed}" already exists in the provider registry.` };
  }
  return { ok: true, slug: trimmed };
}

function validateCustomProviderKeyEnvVar(
  keyEnvVar: string,
  excludeProviderName?: string
): { ok: true; keyEnvVar: string } | { ok: false; error: string } {
  const trimmed = String(keyEnvVar || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'keyEnvVar is required.' };
  }
  if (!PROVIDER_KEY_ENV_PATTERN.test(trimmed)) {
    return { ok: false, error: 'keyEnvVar must match ^[A-Z0-9_]+_API_KEY$.' };
  }

  const conflict = allProviderSummaries().find((provider) => (
    provider.keyEnvVar === trimmed && provider.name !== excludeProviderName
  ));
  if (conflict) {
    return { ok: false, error: `keyEnvVar already used by provider "${conflict.name}".` };
  }

  return { ok: true, keyEnvVar: trimmed };
}

function parseCustomProviderPayload(
  body: any,
  options: { requireName: boolean; existingName?: string }
): { ok: true; record: CustomProviderRecord } | { ok: false; error: string } {
  const existingName = options.existingName;
  const slugResult = options.requireName
    ? validateCustomProviderSlug(body?.name)
    : { ok: true as const, slug: existingName || '' };

  if (!slugResult.ok) {
    return slugResult;
  }
  if (!slugResult.slug) {
    return { ok: false, error: 'provider id is required.' };
  }

  const keyEnvVarResult = validateCustomProviderKeyEnvVar(
    body?.keyEnvVar || suggestKeyEnvVarForSlug(slugResult.slug),
    existingName
  );
  if (!keyEnvVarResult.ok) {
    return keyEnvVarResult;
  }

  const endpointResult = normalizeCustomProviderEndpoint(body?.endpoint);
  if (!endpointResult.ok) {
    return endpointResult;
  }

  const displayName = String(body?.displayName || body?.display || slugResult.slug).trim() || slugResult.slug;
  const defaultTool = String(body?.defaultTool || 'OpenAI Compatible').trim() || 'OpenAI Compatible';
  const existing = customProviderStore.find((entry) => entry.name === slugResult.slug);

  const models = sanitizeCustomProviderModels(body?.models)
    ?? (existing?.models ? [...existing.models] : undefined);

  return {
    ok: true,
    record: {
      name: slugResult.slug,
      displayName,
      endpoint: endpointResult.endpoint,
      keyEnvVar: keyEnvVarResult.keyEnvVar,
      defaultTool,
      createdAt: existing?.createdAt || new Date().toISOString(),
      ...(models && models.length > 0 ? { models } : {})
    }
  };
}

/** Operator-registered model names for a custom provider (deduped strings). */
function sanitizeCustomProviderModels(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const models = [...new Set(raw
    .map((entry) => String(entry || '').trim())
    .filter(Boolean))];
  return models.length > 0 ? models : undefined;
}

// ── Standard local backends (offline-tolerant) ──────────────────────────────
// llama.cpp `llama-server`, Unsloth, and ollama are first-class loopback
// endpoints. llama.cpp + unsloth register idempotently at boot (keyless —
// the local HTTP endpoint has no auth) so the CONNECTION exists even when
// the binary is down; ollama is a built-in provider served from 11435.
// Registration state is a configuration fact, not a liveness fact: models
// stay discoverable while a backend is offline, and requests fail over
// gracefully. Deleting a standard backend through the API tombstones it so
// boot does not resurrect it.
const STANDARD_LOCAL_BACKENDS: Array<{
  slug: string;
  displayName: string;
  port: number;
  portEnvVar: string;
  keyEnvVar: string;
  /**
   * Keep known models served even while the backend is closed (proxying is
   * attempted normally). Unsloth sets this: the operator runs Unsloth Studio
   * themselves and Local Router must behave as if it is open, never start it.
   */
  offlineTolerant?: boolean;
}> = [
  { slug: 'llama-cpp', displayName: 'llama.cpp (local llama-server)', port: 8080, portEnvVar: 'LLAMA_CPP_PORT', keyEnvVar: 'LLAMA_CPP_API_KEY' },
  {
    slug: 'unsloth',
    displayName: 'Unsloth (local)',
    port: 8888,
    portEnvVar: 'UNSLOTH_PORT',
    keyEnvVar: 'UNSLOTH_API_KEY',
    // Detect-and-proxy only: Local Router never starts, shims, or supervises
    // Unsloth Studio. Its models stay known while the app is closed so tooling
    // can pre-select them; chat attempts proxy to the app's own endpoint.
    offlineTolerant: true
  }
];

function standardLocalBackend(slug: string): (typeof STANDARD_LOCAL_BACKENDS)[number] | undefined {
  return STANDARD_LOCAL_BACKENDS.find((backend) => backend.slug === slug);
}

function standardLocalBackendPort(backend: (typeof STANDARD_LOCAL_BACKENDS)[number]): number {
  const envVal = process.env[backend.portEnvVar] || (backend.slug === 'unsloth' ? process.env.UNSLOTHER_PORT : '');
  const parsed = Number.parseInt(envVal || '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : backend.port;
}

function dismissedLocalBackends(): Set<string> {
  try {
    if (!fs.existsSync(CUSTOM_PROVIDERS_PATH)) return new Set();
    const parsed = JSON.parse(fs.readFileSync(CUSTOM_PROVIDERS_PATH, 'utf8'));
    return new Set(Array.isArray(parsed?.dismissedLocalBackends) ? parsed.dismissedLocalBackends.map(String) : []);
  } catch {
    return new Set();
  }
}

function tombstoneLocalBackend(slug: string): void {
  if (!STANDARD_LOCAL_BACKENDS.some((backend) => backend.slug === slug)) return;
  const dismissed = dismissedLocalBackends();
  dismissed.add(slug);
  persistCustomProviderExtras({ dismissedLocalBackends: [...dismissed].sort() });
}

/** Persist the extras envelope (dismissed tombstones) around the provider list. */
function persistCustomProviderExtras(extras: { dismissedLocalBackends?: string[] }): void {
  try {
    const parsed = fs.existsSync(CUSTOM_PROVIDERS_PATH)
      ? JSON.parse(fs.readFileSync(CUSTOM_PROVIDERS_PATH, 'utf8'))
      : {};
    parsed.version = 1;
    parsed.providers = customProviderStore.map((record) => ({ ...record }));
    if (extras.dismissedLocalBackends) parsed.dismissedLocalBackends = extras.dismissedLocalBackends;
    const temporaryPath = `${CUSTOM_PROVIDERS_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(temporaryPath, `${JSON.stringify(parsed, null, 2)}
`, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporaryPath, CUSTOM_PROVIDERS_PATH);
  } catch (error: any) {
    console.error('Failed to persist custom provider extras:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

function ensureStandardLocalBackends(): void {
  if (process.env.LOCAL_ROUTER_AUTO_REGISTER_LOCAL_BACKENDS === 'false') return;
  const dismissed = dismissedLocalBackends();
  let registered = 0;
  for (const backend of STANDARD_LOCAL_BACKENDS) {
    if (dismissed.has(backend.slug)) continue;
    const existing = customProviderStore.find((entry) => entry.name === backend.slug);
    const port = standardLocalBackendPort(backend);
    if (!existing) {
      customProviderStore.push({
        name: backend.slug,
        displayName: backend.displayName,
        endpoint: `http://127.0.0.1:${port}/v1`,
        keyEnvVar: backend.keyEnvVar,
        defaultTool: 'OpenAI Compatible',
        createdAt: new Date().toISOString()
      });
      registered++;
    } else if (backend.slug === 'unsloth' && existing.endpoint === 'http://127.0.0.1:8000/v1' && port === 8888) {
      existing.endpoint = `http://127.0.0.1:${port}/v1`;
      existing.keyEnvVar = backend.keyEnvVar;
      registered++;
    }
  }
  if (registered > 0) {
    customProviderStore.sort((a, b) => a.name.localeCompare(b.name));
    persistCustomProviders();
    console.log(`[backends] registered ${registered} local backend endpoint(s) (offline-tolerant): ${STANDARD_LOCAL_BACKENDS.map((b) => b.slug).join(', ')}`);
  }
}

/**
 * Loopback custom providers keep their registered models discoverable even
 * while the backend is offline: connection state is a health concern, not a
 * configuration concern. Rows use the same presentation pipeline as a live
 * probe so ids stay identical when the backend comes back.
 */
// Local backend liveness cache (2026-09-20): llama.cpp / unsloth are DETECTED
// at their own endpoints (never started, never shimmed). Their models are
// listed only while the backend's /v1/models answers; rows refresh lazily
// (stale-while-revalidate, 30s TTL) plus a 15s sweep at boot. Offline
// backends contribute no catalog rows: detection state, not configuration.
interface LocalBackendRuntimeState {
  models: string[];
  checkedAt: number;
  live: boolean;
}

const localBackendRuntime: Partial<Record<string, LocalBackendRuntimeState>> = {};
const LOCAL_BACKEND_PROBE_TTL_MS = 30_000;

/**
 * Auth for probing a loopback backend. Unsloth Studio answers `/v1/models`
 * only with its bearer key; llama.cpp is normally keyless. The key is resolved
 * from the same in-memory store / PQC-backed env as chat requests — never from
 * the probe itself.
 */
function localBackendRequestHeaders(slug: string): Record<string, string> {
  const record = customProviderStore.find((entry) => entry.name === slug);
  // Never let a local backend's key leave loopback, not even on a probe.
  if (record && standardLocalBackend(slug) && !localBackendKeyEgressAllowed(record.endpoint)) {
    return {};
  }
  const key = keyStore[slug] || (record ? providerEnvKeyValue(record.keyEnvVar) : undefined);
  return key ? { Authorization: `Bearer ${key}` } : {};
}

function refreshLocalBackendRuntime(slug: string): void {
  const record = customProviderStore.find((entry) => entry.name === slug);
  if (!record) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  void fetch(`${record.endpoint}/models`, {
    signal: controller.signal,
    headers: localBackendRequestHeaders(slug)
  })
    .then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const parsed: unknown = await response.json();
      const rawIds = (parsed as { data?: unknown } | null)?.data;
      const ids = Array.isArray(rawIds)
        ? rawIds
            .map((entry) => {
              const id = (entry as { id?: unknown } | null)?.id;
              const name = (entry as { name?: unknown } | null)?.name;
              return typeof id === 'string' && id ? id : typeof name === 'string' ? name : '';
            })
            .filter(Boolean)
        : [];
      localBackendRuntime[slug] = { models: ids, checkedAt: Date.now(), live: true };
      // Remember the ids so an offline-tolerant backend (Unsloth) can keep
      // them advertised while the user's app is closed. Durable, but only on
      // change: the probe runs every 30 s.
      if (ids.length > 0) {
        const known = Array.isArray(record.models) ? record.models : [];
        const changed = ids.length !== known.length || ids.some((id, index) => known[index] !== id);
        if (changed) {
          record.models = ids;
          try {
            // Preserve the tombstone envelope: persistCustomProviders() would
            // rewrite the file without dismissedLocalBackends.
            persistCustomProviderExtras({});
          } catch { /* best-effort: listing still works from the runtime cache */ }
        }
      }
    })
    .catch(() => {
      localBackendRuntime[slug] = { models: [], checkedAt: Date.now(), live: false };
    })
    .finally(() => clearTimeout(timer));
}

function refreshStaleLocalBackends(): void {
  const now = Date.now();
  const dismissed = dismissedLocalBackends();
  const candidates = [
    ...STANDARD_LOCAL_BACKENDS.map((backend) => backend.slug),
    ...customProviderStore.map((entry) => entry.name)
  ];
  for (const slug of candidates) {
    if (dismissed.has(slug)) continue;
    if (!isLocalLoopbackProvider(slug)) continue;
    const state = localBackendRuntime[slug];
    if (!state || now - state.checkedAt > LOCAL_BACKEND_PROBE_TTL_MS) {
      refreshLocalBackendRuntime(slug);
    }
  }
}

/**
 * Loopback backend rows for llama.cpp / unsloth, detected-only: a backend
 * contributes rows ONLY while its own endpoint answers /v1/models (ids come
 * from that endpoint). When it is down, rows disappear; presentation is
 * unchanged so ids stay identical when it comes back.
 */
// Ollama backend up-transition (2026-09-20): the backend on 11435 is
// operator/tool-managed (shim shifts it there; the router never spawns it).
// When it comes up AFTER router boot, refresh the ollama provider once so its
// models appear in the providers page, configuration, and catalog without a
// manual refresh.
let ollamaBackendLastLive = false;
async function pollOllamaBackendLiveness(): Promise<void> {
  const live = await probeOllamaBackend();
  if (live && !ollamaBackendLastLive) {
    try {
      await refreshProviderEndpointModels('ollama');
      console.log('[ollama] backend detected — provider models refreshed');
    } catch { /* best-effort; the next sweep retries */ }
  }
  ollamaBackendLastLive = live;
}

function localLoopbackRegisteredModels(): ProviderModel[] {
  // Kick a lazy refresh when the cache is stale; serve the last live set.
  refreshStaleLocalBackends();
  const rows: ProviderModel[] = [];
  for (const record of customProviderStore) {
    if (!isLocalLoopbackProvider(record.name) || !Array.isArray(record.models)) continue;
    const runtime = localBackendRuntime[record.name];
    const offlineTolerant = standardLocalBackend(record.name)?.offlineTolerant === true;
    // A probed-offline backend is normally hidden until it answers again —
    // except Unsloth, which the operator runs themselves: its known models stay
    // advertised and requests keep proxying to the app's endpoint.
    if (runtime?.live === false && !offlineTolerant) continue;
    const modelNames = runtime && runtime.models.length > 0 ? runtime.models : record.models;
    for (const modelName of modelNames) {
      // Operator-assigned presented ids win: the custom-editor upsert (toggle
      // store override) is an intentional edit, and rebuilding this row with
      // `defaultPresentedModelName` used to overwrite it in
      // `providerCatalogModels` — the presented alias then missed
      // `findProviderModel`, fell through to the raw provider/model split,
      // and the alias was forwarded upstream as the wire model (plan T4).
      const override = (modelStore[canonicalProviderSlug(record.name)] || []).find((m) => m.model === modelName);
      const id = override?.id || defaultPresentedModelName(record.name, modelName);
      // Prefer whatever discovery already learned about this model. The hardcoded defaults below
      // exist only for a backend whose catalogue has not been probed yet — overwriting a
      // discovered row with them reported reasoning=false and the 4096 default for a model that
      // advertised otherwise, and every harness that gates its thinking selector on
      // capabilities.reasoning then hid the control.
      const discovered = endpointModelsCache.find(
        (entry) => entry.provider === record.name && entry.model === modelName
      );
      rows.push({
        ...(discovered || {}),
        ...(override || {}),
        id,
        provider: record.name,
        model: modelName,
        display: override?.display || discovered?.display || `${record.displayName || record.name}: ${modelName}`,
        contextLength: override?.contextLength || discovered?.contextLength || DEFAULT_CONTEXT_LENGTH,
        outputTokens: override?.outputTokens || discovered?.outputTokens || DEFAULT_OUTPUT_TOKENS,
        supportsTools: override?.supportsTools ?? discovered?.supportsTools ?? false,
        supportsImages: override?.supportsImages ?? discovered?.supportsImages ?? false,
        supportsCache: override?.supportsCache ?? discovered?.supportsCache ?? false,
        supportsReasoning: override?.supportsReasoning ?? discovered?.supportsReasoning ?? false,
        tier: override?.tier || discovered?.tier || 'local'
      });
    }
  }
  return rows;
}

function loadCustomProviders(): void {
  if (!fs.existsSync(CUSTOM_PROVIDERS_PATH)) {
    customProviderStore = [];
    return;
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(CUSTOM_PROVIDERS_PATH, 'utf8'));
    const entries = Array.isArray(parsed?.providers) ? parsed.providers : [];
    customProviderStore = entries
      .map((raw: any) => {
        const name = String(raw?.name || '').trim().toLowerCase();
        const endpointResult = normalizeCustomProviderEndpoint(raw?.endpoint || '');
        if (!name || !endpointResult.ok) {
          return null;
        }
        // Tolerant keyEnvVar (2026-09-07): hand-registered keyless loopback
        // providers may carry no/invalid keyEnvVar (e.g. apiKey "none").
        // Dropping the whole record silently DELETED the operator's
        // registered provider + models at first persist. Synthesize a valid
        // env var name instead; loopback providers never read it.
        let keyEnvVar = String(raw?.keyEnvVar || '').trim();
        if (!PROVIDER_KEY_ENV_PATTERN.test(keyEnvVar)) {
          keyEnvVar = `${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_API_KEY`;
        }
        const models = sanitizeCustomProviderModels(raw?.models);
        return {
          name,
          displayName: String(raw?.displayName || name).trim() || name,
          endpoint: endpointResult.endpoint,
          keyEnvVar,
          defaultTool: String(raw?.defaultTool || 'OpenAI Compatible').trim() || 'OpenAI Compatible',
          createdAt: String(raw?.createdAt || new Date().toISOString()),
          ...(models ? { models } : {})
        } satisfies CustomProviderRecord;
      })
      .filter((entry: CustomProviderRecord | null): entry is CustomProviderRecord => Boolean(entry));
  } catch (error: any) {
    console.error('Failed to load custom providers:', sanitizeDiagnosticText(String(error?.message || error)));
    customProviderStore = [];
  }
}

function persistCustomProviders(): void {
  ensureLocalRouterConfigDir();
  const payload = {
    version: 1,
    providers: customProviderStore
      .map((record) => ({ ...record }))
      .sort((a, b) => a.name.localeCompare(b.name))
  };
  const temporaryPath = `${CUSTOM_PROVIDERS_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600
  });
  fs.renameSync(temporaryPath, CUSTOM_PROVIDERS_PATH);
  fs.chmodSync(CUSTOM_PROVIDERS_PATH, 0o600);
}

function providerReferencedInRouting(providerName: string): string[] {
  const references: string[] = [];
  const prefix = `${providerName}/`;

  for (const route of Object.values(fallbackModelStore)) {
    for (const modelId of route.models) {
      if (modelId === providerName || modelId.startsWith(prefix)) {
        references.push(`fallback:${route.id}`);
      }
      const resolved = resolveModelTarget(modelId);
      if (resolved?.providerName === providerName) {
        references.push(`fallback:${route.id}`);
      }
    }
  }

  return Array.from(new Set(references));
}

function getProviderSummary(name: string): ProviderSummary | undefined {
  const canonicalName = canonicalProviderSlug(name);
  return allProviderSummaries().find((provider) => provider.name === canonicalName);
}

function cloneProviderModel(model: ProviderModel): ProviderModel {
  return {
    ...model
  };
}

function baselineProviderModels(rawProviderName: string): ProviderModel[] {
  const providerName = canonicalProviderSlug(rawProviderName);
  if (isCustomProvider(providerName)) {
    return [];
  }
  return endpointModelsCache
    .filter((model) => model.provider === providerName)
    .map((model) => cloneProviderModel(model));
}

function editableProviderModels(rawProviderName: string): ProviderModel[] {
  const providerName = canonicalProviderSlug(rawProviderName);
  if (!modelStore[providerName]) {
    modelStore[providerName] = baselineProviderModels(providerName);
  }
  return modelStore[providerName];
}

function rawProviderCacheModels(providerName: string): ProviderModel[] {
  // Unfiltered toggle-store section — discovery/refresh UI shows every
  // discovered model so the user can toggle any of them.
  return endpointModelsCache.filter((model) => model.provider === providerName);
}

function registeredCustomProviderModels(providerName: string): ProviderModel[] {
  const provider = customProviderStore.find((entry) => entry.name === canonicalProviderSlug(providerName));
  if (!provider?.models?.length) return [];
  // Custom providers register model NAMES only, so the specs must come from the discovered cache
  // when it has them. Returning hardcoded defaults here discarded real capability metadata: a
  // ZenMux-shaped model advertising `capabilities.reasoning=true` and `max_tokens=384000` was
  // served to clients as reasoning=false / 4096, which removed the thinking selector in every
  // harness that gates on it.
  const cached = rawProviderCacheModels(provider.name);
  return provider.models.map((model) => {
    const discovered = cached.find((entry) => entry.model === model);
    if (discovered) {
      return {
        ...discovered,
        id: discovered.id,
        provider: provider.name,
        model
      };
    }
    return {
      id: `${provider.name}/${model}`,
      provider: provider.name,
      model,
      display: `${provider.name}/${model}`,
      contextLength: DEFAULT_CONTEXT_LENGTH,
      outputTokens: DEFAULT_OUTPUT_TOKENS,
      supportsTools: false,
      supportsImages: false,
      supportsCache: false,
      supportsReasoning: false,
      tier: 'custom'
    };
  });
}

function effectiveProviderModels(rawProviderName: string): ProviderModel[] {
  const providerName = canonicalProviderSlug(rawProviderName);
  if (modelStore[providerName]) return modelStore[providerName];
  const registered = registeredCustomProviderModels(providerName);
  if (registered.length > 0) return registered;
  const section = endpointModelsCache.filter((model) => model.provider === providerName);
  if (providerName === 'ollama') return section;
  const curated = new Set(modelSourceConfig.curatedEndpointModelKeys);
  return section.filter((model) => curated.has(endpointModelCurationKey(model)));
}

/**
 * Custom-editor saves are part of the single toggle catalog: pre-check every
 * saved override model so it serves immediately (mirrors the boot migration,
 * which pre-checks persisted overrides).
 */
function ensureCuratedOverrideSelection(providerName: string): void {
  const overrides = modelStore[providerName];
  if (!overrides || overrides.length === 0) return;
  const existing = new Set(modelSourceConfig.curatedEndpointModelKeys);
  let changed = false;
  for (const model of overrides) {
    const key = endpointModelCurationKey(model);
    if (!existing.has(key)) {
      existing.add(key);
      changed = true;
    }
  }
  if (!changed) return;
  const previousAll = modelSourceConfig.curatedEndpointModelKeys;
  modelSourceConfig.curatedEndpointModelKeys = [...existing].slice(0, MAX_CURATED_ENDPOINT_MODEL_KEYS);
  reconcileOperatorClearedProviders(previousAll, modelSourceConfig.curatedEndpointModelKeys);
  persistModelSourceConfig();
}

function providerModelSource(providerName: string) {
  if (modelStore[providerName]) {
    return 'memory';
  }
  if (isCustomProvider(providerName)) {
    return 'custom';
  }
  return 'baseline';
}

/**
 * Known-catalog view for one provider: explicit overrides when present, else
 * the full cached section (registry ∪ live merges) with NO curation filter.
 * Management surfaces (provider cards, Selected Provider Models list) read
 * this — serving continues through effectiveProviderModels' curated view.
 */
function knownProviderModels(rawProviderName: string): ProviderModel[] {
  const providerName = canonicalProviderSlug(rawProviderName);
  // "Every known model" is a UNION (2026-11-12): the override store wins per
  // `provider::model` key but must not EXCLUDE cache-only discoveries —
  // shadowing hid freshly refreshed ids behind a persisted override block
  // (the wafer DeepSeek-V4-Pro / DeepSeek-V4.1-Flash-1017 gap).
  const byKey = new Map<string, ProviderModel>();
  for (const model of endpointModelsCache.filter((m) => m.provider === providerName)) {
    byKey.set(endpointModelCurationKey(model), model);
  }
  const registryEntries = PROVIDER_MODEL_REGISTRY[providerName] || [];
  if (registryEntries.length > 0) {
    for (const model of mapLiveRawModelsToCatalog(providerName, registryEntries.map((e) => ({ ...e })))) {
      const key = endpointModelCurationKey(model);
      if (!byKey.has(key)) byKey.set(key, model);
    }
  }
  for (const model of modelStore[providerName] || []) {
    byKey.set(endpointModelCurationKey(model), model);
  }
  return Array.from(byKey.values());
}

function providerSubscriptionNote(providerName: string): string | undefined {
  switch (providerName) {
    case 'antigravity':
      return 'Subscription CLI / OAuth: runs through first-party agy CLI (separate Gemini and Claude/GPT 5h + weekly quota buckets). Click Fetch live to review entitled models from agy models.';
    case 'cursor':
      return 'Subscription CLI / OAuth: runtime inference routes through cursor-auto via cursor-agent CLI. Click Fetch live to review current available models from Cursor AvailableModels.';
    case 'github-copilot':
      return COPILOT_BALANCED_AUTO_NOTE;
    case 'openai':
      return 'ChatGPT / Codex OAuth (chatgpt.com/backend-api/codex) or OPENAI_API_KEY (/v1). Click Fetch live to review current available models from your OpenAI endpoint.';
    default:
      return undefined;
  }
}

function providerConfigs() {
  return allProviderSummaries().map((provider) => {
    const rawKeyStoreKey = keyStore[provider.name];
    const hasKeyStoreKey = Boolean(rawKeyStoreKey && !isLocalRouterPlaceholderKey(rawKeyStoreKey));
    const hasMemoryKey = uiSavedProviderKeys.has(provider.name) && hasKeyStoreKey;
    const hasEnvKey = Boolean(providerEnvKeyValue(provider.keyEnvVar));
    const ollamaPlaceholder = provider.name === 'ollama'
      && isOllamaPlaceholderKey(keyStore.ollama || process.env.OLLAMA_API_KEY);
    // OAuth-based providers are "configured" when they have a valid access
    // token in the OAuth credentials store (OpenAI ChatGPT/Codex PKCE/device,
    // GitHub Copilot device flow, Google Antigravity PKCE, Cursor) OR an
    // authenticated first-party CLI subscription runtime (Copilot CLI,
    // Antigravity `agy` CLI, Cursor CLI).
    const isOauth = isOAuthProvider(provider.name);
    const oauthAccessToken = isOauth ? getOAuthState(provider.name as OAuthProviderId)?.accessToken : undefined;
    const hasOAuthKey = Boolean(oauthAccessToken);
    const cliSuppressed = isOauth && Boolean(getLogoutMarker(provider.name as OAuthProviderId));
    const hasCliSubscription = !cliSuppressed && (
      (provider.name === 'github-copilot' && (() => { const s = detectCopilotCliStatus(); return s.installed && s.authenticated; })())
      || (provider.name === 'antigravity' && process.env.LOCAL_ROUTER_ANTIGRAVITY_CLI_BRIDGE !== '0' && isAntigravityCliConfiguredSync())
      || (provider.name === 'cursor' && cursorCliAuthenticated())
    );
    const configured = provider.name === 'ollama' || hasKeyStoreKey || hasEnvKey || hasOAuthKey || hasCliSubscription;
    let configuredSource: string;
    if (provider.name === 'ollama' && ollamaPlaceholder) {
      configuredSource = 'default';
    } else if (provider.name === 'openai' && hasOAuthKey) {
      configuredSource = 'oauth';
    } else if (hasMemoryKey) {
      configuredSource = 'memory';
    } else if (pqcBundleProviders.has(provider.name)) {
      configuredSource = 'pqc';
    } else if (hasEnvKey) {
      configuredSource = 'env';
    } else if (hasOAuthKey) {
      configuredSource = 'oauth';
    } else if (hasCliSubscription) {
      configuredSource = 'cli';
    } else {
      configuredSource = 'none';
    }
    const models = knownProviderModels(provider.name);
    const isCustom = provider.source === 'custom' || isCustomProvider(provider.name);

    // Attach OAuth status for OAuth-based providers so the config UI can
    // render the correct auth control (login button vs. key text field).
    const oauthStatus = isOAuthProvider(provider.name) ? getOAuthStatus(provider.name as OAuthProviderId) : undefined;
    const subscriptionNote = providerSubscriptionNote(provider.name);
    const subscriptionLimit = effectiveSubscriptionLimitFor(provider.name);

    return {
      ...provider,
      isCustom,
      isOAuth: isOauth,
      configured,
      configuredSource,
      ollamaPlaceholder: provider.name === 'ollama' ? ollamaPlaceholder : undefined,
      modelSource: providerModelSource(provider.name),
      modelCount: models.length,
      models,
      oauthStatus,
      subscriptionLimit,
      ...(subscriptionNote ? { subscriptionNote } : {})
    };
  });
}

function providerBaseUrlEnvVar(providerName: string) {
  return `LOCAL_ROUTER_PROVIDER_${providerName.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_BASE_URL`;
}

function providerBaseUrl(summary: ProviderSummary) {
  if (summary.name === 'modal-proxy') {
    return getModalProxyBaseUrl() || summary.endpoint;
  }
  const legacyEnvVar = `FVS_PROVIDER_${summary.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_BASE_URL`;
  return process.env[providerBaseUrlEnvVar(summary.name)] || process.env[legacyEnvVar] || summary.endpoint;
}

function parseNumberCell(value: string | undefined, fallback: number) {
  if (!value) return fallback;
  const parsed = Number.parseInt(value.replace(/,/g, '').trim(), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseYesNoCell(value: string | undefined, fallback = false) {
  if (!value) return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized.startsWith('yes')) return true;
  if (normalized.startsWith('no')) return false;
  return fallback;
}

function providerPresentationPrefix(providerName: string) {
  return PROVIDER_PRESENTATION_PREFIXES[providerName] || providerName;
}

function modelAliasSegment(modelName: string) {
  const segment = modelName.split('/').filter(Boolean).pop() || modelName;
  return segment
    .replace(/^@/, '')
    .toLowerCase()
    .replace(/[^a-z0-9._+-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function defaultPresentedModelName(providerName: string, modelName: string) {
  if (providerName === 'kilo' || providerName === 'cline') {
    return gatewayPresentedModelId(providerName, modelName);
  }
  const prefix = providerPresentationPrefix(providerName);
  const segment = modelAliasSegment(modelName);
  if (segment.startsWith(`${prefix}-`)) {
    return segment;
  }
  return `${prefix}-${segment || 'model'}`;
}

/**
 * Presented ids must stay unique per provider (2026-09-04): several providers
 * publish alias ids for the same underlying model (`zai-org/GLM-5.3-Flash`,
 * `GLM-5.3-Flash`, `glm-5.3-flash`) and each alias is a distinct curated
 * entry — the operator wires them into fallback chains separately to burn
 * credits in a chosen order. When the short segment collides, fall back to
 * the provider prefix + full sanitized model name (org segment included),
 * then a numeric suffix as a last resort.
 */
function makeUniquePresentedModelName(
  providerName: string,
  modelName: string,
  usedIds: Set<string>
): string {
  const base = defaultPresentedModelName(providerName, modelName);
  if (!usedIds.has(base)) return base;

  const prefix = providerPresentationPrefix(providerName);
  const fullSegment = modelName
    .replace(/^@/, '')
    .toLowerCase()
    .replace(/[^a-z0-9._+-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const fullBase = fullSegment.startsWith(`${prefix}-`)
    ? fullSegment
    : `${prefix}-${fullSegment || 'model'}`;
  if (!usedIds.has(fullBase)) return fullBase;

  let suffix = 2;
  while (usedIds.has(`${fullBase}-${suffix}`)) suffix += 1;
  return `${fullBase}-${suffix}`;
}

function providerBaseUrlForBatch(providerName: string): string | undefined {
  const summary = getProviderSummary(providerName);
  if (!summary) return undefined;
  return providerBaseUrl(summary);
}

function providerModelDisplay(
  providerName: string,
  modelName: string,
  meta?: { variant?: ModelVariantKind; batchEndpoint?: string; endpoints?: string[] }
) {
  if (providerName === 'kilo' || providerName === 'cline') {
    return gatewayModelCatalogDisplay(providerName, modelName);
  }
  const base = `${providerPresentationPrefix(providerName)}:${modelName}`;
  const variant = meta?.variant ?? inferModelVariant(modelName, meta?.endpoints);
  const batchEndpoint = meta?.batchEndpoint
    ?? resolveBatchEndpointUrl(providerBaseUrlForBatch(providerName), modelName, meta?.endpoints);
  const suffix = formatModelVariantDisplaySuffix(variant, batchEndpoint);
  return suffix ? `${base} ${suffix}` : base;
}

function enrichModelVariantMetadata(model: ProviderModel): ProviderModel {
  const baseUrl = providerBaseUrlForBatch(model.provider);
  const variant = inferModelVariant(model.model, model.endpoints) ?? model.variant;
  const endpointUrls = resolveEndpointUrls(baseUrl, model.endpoints) ?? model.endpointUrls;
  const batchEndpoint = resolveBatchEndpointUrl(
    baseUrl,
    model.model,
    model.endpoints
  ) ?? model.batchEndpoint;
  const display = providerModelDisplay(model.provider, model.model, {
    variant,
    batchEndpoint,
    endpoints: model.endpoints
  });
  return {
    ...model,
    display,
    ...(variant ? { variant } : {}),
    ...(endpointUrls ? { endpointUrls } : {}),
    ...(batchEndpoint ? { batchEndpoint } : {})
  };
}

/**
 * Ollama's `capabilities` array, as returned by /api/show.
 *
 * `thinking` is the ONLY signal an Ollama-native client uses to decide whether to offer a
 * reasoning control: StarNet's adapter sets `supportsReasoning = true` solely when this array
 * contains `thinking`, and it never consults /v1/models on that path. Omitting it makes a
 * reasoning model read as "This model has no adjustable reasoning", which is what happened to
 * zenmux-deepseek-v4.1-flash when reached through the Ollama proxy.
 *
 * It is emitted next to the boolean so both protocols agree about the same model — which is why
 * it asks the same policy the OpenAI wire asks: a model whose effort is baked into its id (every
 * `cursor-*` row) has reasoning but no adjustable dial, and advertising one would render a
 * selector that cannot move.
 */
function modelSupportsImages(model: ProviderModel): boolean {
  if (model.supportsImages) return true;
  if (model.provider === FALLBACK_PROVIDER_NAME) {
    const route = findFallbackModel(model.model);
    if (!route) return false;
    return activeFallbackModels(route).some((step) => {
      const member = findCatalogModel(step) || findProviderModel(step);
      return member ? modelSupportsImages(member) : false;
    });
  }
  // Custom providers publish their own explicit modalities (e.g. text-only);
  // never override an explicit `supportsImages: false` on a custom provider.
  if (isCustomProvider(model.provider)) return false;
  const spec = lookupAuthoritativeModelSpec(model.model || model.id);
  return Boolean(spec?.vision);
}

function modelCapabilities(model: ProviderModel) {
  const capabilities = ['completion'];
  if (model.supportsTools) capabilities.push('tools');
  if (modelSupportsImages(model)) capabilities.push('vision');
  // Same question as `capabilities.reasoning` on the OpenAI wire — does this
  // model reason — so both wires answer it the same way. The selectable levels
  // are reported separately as `reasoning_efforts`.
  if (modelSupportsReasoning(model)) capabilities.push('thinking');
  return capabilities;
}

function modelMaxInputTokens(model: ProviderModel) {
  return model.contextLength || DEFAULT_CONTEXT_LENGTH;
}

function modelMaxOutputTokens(model: ProviderModel) {
  return resolveAuthoritativeMaxOutputTokens(
    model.model || model.id,
    model.outputTokens,
    model.contextLength,
    DEFAULT_OUTPUT_TOKENS
  );
}

/**
 * Cap the caller's output budget at what the target model can actually produce.
 *
 * A client that asks for a 943718-token completion (a Codex/`pi` max-output
 * default, not a considered budget) reaches a model that supports 131072 and the
 * provider rejects the entire request with `upstream_http_invalid_request`:
 * measured live 2026-11-20, 30 stage failures from exactly this. The request was
 * valid; the router forwarded an impossible budget. Clamping keeps the turn
 * alive, and because the adjustment is returned rather than applied silently the
 * trajectory can state that the router — not the caller — chose the ceiling.
 *
 * Only ever lowers. A caller with a smaller budget keeps it: growing their
 * request would change both latency and cost.
 */
export function clampOutputTokens(
  body: any,
  maxOutputTokens: number
): { body: any; clamped?: { requested: number; clamped: number } } {
  if (!maxOutputTokens || maxOutputTokens <= 0) return { body };
  const fields = ['max_completion_tokens', 'max_tokens'];
  for (const field of fields) {
    const raw = body?.[field];
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) continue;
    if (raw <= maxOutputTokens) return { body };
    return {
      body: { ...body, [field]: maxOutputTokens },
      clamped: { requested: raw, clamped: maxOutputTokens }
    };
  }
  return { body };
}

function stripOllamaLatestSuffix(value: string) {
  return value.endsWith(':latest') ? value.slice(0, -':latest'.length) : value;
}

function providerModelAliases(model: ProviderModel) {
  const aliases = new Set<string>([
    model.id,
    model.display,
    model.model,
    `${model.provider}/${model.model}`,
    `${model.provider}/${model.id}`,
    `${model.provider}-${model.model}`
  ]);

  if (model.provider === FALLBACK_PROVIDER_NAME) {
    aliases.add(fallbackPresentedModelId(model.model));
    for (const legacyName of FALLBACK_PROVIDER_LEGACY_NAMES) {
      aliases.add(`${legacyName}/${model.model}`);
    }
  }

  // pioneer → fastino (2026-11-12): chains, agent configs, and trajectory
  // history reference the old pioneer-* presented forms. Alias them
  // structurally (same templates, old provider name) so every lookup resolves
  // the fastino record without renaming what the operator did not touch.
  if (model.provider === 'fastino') {
    const pioneerId = defaultPresentedModelName('pioneer', model.model);
    aliases.add(pioneerId);
    aliases.add(providerModelDisplay('pioneer', model.model));
    aliases.add(`pioneer/${model.model}`);
    aliases.add(`pioneer/${pioneerId}`);
    aliases.add(`pioneer-${model.model}`);
  }

  for (const alias of [...aliases]) {
    if (alias && !alias.includes(':')) {
      aliases.add(`${alias}:latest`);
    }
  }

  return aliases;
}

function splitModelAliasEntry(entry: string): { model: string; presentedName: string } | null {
  if (entry.includes('|')) {
    return null;
  }

  const separatorIndex = entry.lastIndexOf(':');
  if (separatorIndex <= 0 || separatorIndex === entry.length - 1) {
    return null;
  }

  return {
    model: entry.slice(0, separatorIndex).trim(),
    presentedName: entry.slice(separatorIndex + 1).trim()
  };
}

function parseProviderModels(providerName: string, payload: any): ProviderModelParseResult {
  const rawModels = payload?.modelsText !== undefined ? payload.modelsText : payload?.models;
  const entries = Array.isArray(rawModels)
    ? rawModels
    : typeof rawModels === 'string'
      ? rawModels.split(/[,\r\n]+/)
      : [];

  if (entries.length === 0) {
    return { ok: false, error: 'models must be a non-empty array or comma/newline-delimited string.' };
  }

  const seenPresentedNames = new Set<string>();
  const models: ProviderModel[] = [];

  for (const entry of entries) {
    let model = '';
    let presentedName = '';
    let contextLength = DEFAULT_CONTEXT_LENGTH;
    let outputTokens = DEFAULT_OUTPUT_TOKENS;
    let supportsTools = true;
    let supportsImages = false;
    let supportsCache = false;
    let supportsReasoning = false;

    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      const parsedEntry = splitModelAliasEntry(trimmed);
      if (!parsedEntry) {
        return {
          ok: false,
          error: 'Use colon-separated model aliases: provider-required-model:presented-local-router-model.'
        };
      }
      model = parsedEntry.model;
      presentedName = parsedEntry.presentedName;
    } else if (entry && typeof entry === 'object') {
      model = typeof entry.model === 'string' ? entry.model.trim() : '';
      presentedName = typeof entry.id === 'string'
        ? entry.id.trim()
        : typeof entry.presentedName === 'string'
          ? entry.presentedName.trim()
          : '';
      contextLength = typeof entry.contextLength === 'number' ? entry.contextLength : contextLength;
      outputTokens = typeof entry.outputTokens === 'number' ? entry.outputTokens : outputTokens;
      supportsTools = typeof entry.supportsTools === 'boolean' ? entry.supportsTools : supportsTools;
      supportsImages = typeof entry.supportsImages === 'boolean' ? entry.supportsImages : supportsImages;
      supportsCache = typeof entry.supportsCache === 'boolean' ? entry.supportsCache : supportsCache;
      supportsReasoning = typeof entry.supportsReasoning === 'boolean' ? entry.supportsReasoning : supportsReasoning;
    }

    if (model.startsWith(`${providerName}/`)) {
      model = model.slice(providerName.length + 1);
    }
    if (!presentedName) {
      presentedName = defaultPresentedModelName(providerName, model);
    }

    if (!model) continue;
    if (!Number.isInteger(contextLength) || contextLength <= 0) {
      return { ok: false, error: `Context length must be a positive integer for model: ${model}` };
    }
    if (!Number.isInteger(outputTokens) || outputTokens <= 0) {
      return { ok: false, error: `Output tokens must be a positive integer for model: ${model}` };
    }
    if (model.length > 512) {
      return { ok: false, error: `Model ID is too long: ${model.slice(0, 64)}` };
    }
    if (!/^[A-Za-z0-9@._:\/+-]+$/.test(model)) {
      return { ok: false, error: `Model ID contains unsupported characters: ${model}` };
    }
    if (presentedName.length > 512) {
      return { ok: false, error: `Presented model name is too long for model: ${model}` };
    }
    if (!/^[A-Za-z0-9@._:\/+-]+$/.test(presentedName)) {
      return { ok: false, error: `Presented model name contains unsupported characters: ${presentedName}` };
    }
    if (seenPresentedNames.has(presentedName)) {
      return { ok: false, error: `Duplicate presented model name: ${presentedName}` };
    }

    seenPresentedNames.add(presentedName);
    models.push({
      id: presentedName,
      provider: providerName,
      model,
      display: providerModelDisplay(providerName, model),
      contextLength,
      outputTokens,
      supportsTools,
      supportsImages,
      supportsCache,
      supportsReasoning
    });
  }

  if (models.length === 0) {
    return { ok: false, error: 'At least one model is required.' };
  }

  return { ok: true, models };
}

function parseSingleProviderModel(providerName: string, payload: any): ProviderModelParseResult {
  return parseProviderModels(providerName, { models: [payload] });
}

export function parseFallbackModel(payload: any, options?: { allowShort?: boolean }): FallbackModelParseResult {
  const rawId = typeof payload?.id === 'string' ? payload.id.trim() : '';
  const id = normalizeFallbackRouteId(rawId);
  if (!id) {
    return { ok: false, error: 'Fallback model id is required.' };
  }
  if (id.length > 512) {
    return { ok: false, error: `Fallback model id is too long: ${id.slice(0, 64)}` };
  }
  if (!/^[A-Za-z0-9@._:\/+-]+$/.test(id)) {
    return { ok: false, error: `Fallback model id contains unsupported characters: ${id}` };
  }
  if (id.includes('/')) {
    return { ok: false, error: `Fallback model id must be a single route name or ${FALLBACK_PROVIDER_NAME}/route-name.` };
  }

  const rawModels = payload?.modelsText !== undefined ? payload.modelsText : payload?.models;
  const entries = Array.isArray(rawModels)
    ? rawModels
    : typeof rawModels === 'string'
      ? rawModels.split(/[\n,;]+/).map((line) => line.trim()).filter((line) => line.length > 0)
      : [];

  if (entries.length === 0 && !options?.allowShort) {
    return { ok: false, error: 'Fallback models must be a non-empty array or comma/newline-delimited string.' };
  }

  const seen = new Set<string>();
  const models: string[] = [];
  const disabledSeen = new Set<string>();
  const disabledModels: string[] = [];
  const disabledDirectiveRegex = /^(.*?)\s+(!enabled|disabled)$/i;

  for (const entry of entries) {
    if (entry === null || entry === undefined) continue;
    let modelName = '';
    let isDisabled = false;
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const directiveMatch = trimmed.match(disabledDirectiveRegex);
      if (directiveMatch) {
        modelName = directiveMatch[1].trim();
        isDisabled = true;
      } else {
        modelName = trimmed;
      }
    } else if (entry && typeof entry === 'object' && typeof entry.model === 'string') {
      modelName = entry.model.trim();
      isDisabled = entry.enabled === false;
    }
    if (!modelName) continue;
    if (modelName.length > 512) {
      return { ok: false, error: `Fallback model entry is too long: ${modelName.slice(0, 64)}` };
    }
    if (!/^[A-Za-z0-9@._:\/+-]+$/.test(modelName)) {
      return { ok: false, error: `Fallback model entry contains unsupported characters: ${modelName}` };
    }
    if (seen.has(modelName)) {
      if (isDisabled && !disabledSeen.has(modelName)) {
        disabledSeen.add(modelName);
        disabledModels.push(modelName);
      }
      continue;
    }
    seen.add(modelName);
    models.push(modelName);
    if (isDisabled) {
      disabledSeen.add(modelName);
      disabledModels.push(modelName);
    }
  }

  if (models.length < 2 && !options?.allowShort) {
    return { ok: false, error: 'Fallback route requires at least two unique model entries.' };
  }

  const rawDisabled = payload?.disabledModels;
  if (Array.isArray(rawDisabled)) {
    for (const entry of rawDisabled) {
      if (typeof entry !== 'string') continue;
      const trimmed = entry.trim();
      if (!trimmed || !seen.has(trimmed) || disabledSeen.has(trimmed)) continue;
      disabledSeen.add(trimmed);
      disabledModels.push(trimmed);
    }
  } else if (typeof rawDisabled === 'string') {
    for (const entry of rawDisabled.split(/[,\s]+/)) {
      const trimmed = entry.trim();
      if (!trimmed || !seen.has(trimmed) || disabledSeen.has(trimmed)) continue;
      disabledSeen.add(trimmed);
      disabledModels.push(trimmed);
    }
  }

  const model: FallbackModel = { id, models };
  if (disabledModels.length > 0) {
    model.disabledModels = disabledModels;
  }

  return { ok: true, model };
}

function normalizeFallbackRouteId(value: string) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) return '';
  if (trimmed.startsWith(`${FALLBACK_PROVIDER_NAME}/`)) {
    return trimmed.slice(FALLBACK_PROVIDER_NAME.length + 1).trim();
  }
  for (const legacyName of FALLBACK_PROVIDER_LEGACY_NAMES) {
    if (trimmed.startsWith(`${legacyName}/`)) {
      return trimmed.slice(legacyName.length + 1).trim();
    }
  }
  return trimmed;
}

function fallbackPresentedModelId(model: FallbackModel | string) {
  const routeId = typeof model === 'string' ? normalizeFallbackRouteId(model) : normalizeFallbackRouteId(model.id);
  return `${FALLBACK_PROVIDER_NAME}/${routeId}`;
}

function fallbackRetryDelaySeconds(retryIndex: number) {
  return FALLBACK_BASE_RETRY_SECONDS ** retryIndex;
}

function waitMs(milliseconds: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, Math.max(0, milliseconds));
  });
}

function ensureLocalRouterConfigDir() {
  fs.mkdirSync(LOCAL_ROUTER_CONFIG_DIR, { recursive: true, mode: 0o700 });
}

function migrateLegacyConfigIfNeeded() {
  if (!fs.existsSync(LEGACY_FVS_CONFIG_DIR)) return;

  const migrations: Array<[string, string]> = [
    [LEGACY_FALLBACK_MODELS_PATH, FALLBACK_MODELS_PATH],
    [LEGACY_PROVIDER_MODELS_PATH, PROVIDER_MODELS_PATH]
  ];

  for (const [legacyPath, primaryPath] of migrations) {
    if (fs.existsSync(legacyPath) && !fs.existsSync(primaryPath)) {
      try {
        fs.copyFileSync(legacyPath, primaryPath);
        fs.chmodSync(primaryPath, 0o600);
      } catch (error: any) {
        console.error(`Failed to migrate ${legacyPath}:`, sanitizeDiagnosticText(String(error?.message || error)));
      }
    }
  }
}

function existingPath(primaryPath: string, legacyPath: string) {
  return fs.existsSync(primaryPath) ? primaryPath : legacyPath;
}

function isLocalRouterProviderName(providerName: string | undefined) {
  return providerName === FALLBACK_PROVIDER_NAME || FALLBACK_PROVIDER_LEGACY_NAMES.includes(providerName || '');
}

export function cloneFallbackModel(model: FallbackModel): FallbackModel {
  const cloned: FallbackModel = {
    id: model.id,
    models: [...model.models]
  };
  if (Array.isArray(model.disabledModels) && model.disabledModels.length > 0) {
    cloned.disabledModels = [...new Set(model.disabledModels.filter((entry) => typeof entry === 'string' && entry.length > 0))];
  }
  return cloned;
}

// Fallback wipe guard (2026-09-04): a transition of the system chain from
// non-empty to empty is snapshotted to curation-backups/ and loudly warned —
// the 2026-09-04 churn produced silent empty-chain writes.
let lastKnownSystemChain: string[] | null = null;
/** Content snapshot of the last-applied router-settings.json (loop guard for the file watcher). */
let lastAppliedSettingsSnapshot = '';

function buildAppliedSettingsSnapshot(settings: RouterSettings | undefined | null): string {
  return JSON.stringify({
    fallbackModelsText: typeof settings?.fallbackModelsText === 'string' ? settings.fallbackModelsText : '',
    routes: Array.isArray((settings as any)?.routes) ? (settings as any).routes : [],
    providerSubscriptionLimits: settings?.providerSubscriptionLimits || {}
  });
}

function noteAppliedRouterSettings(settings: RouterSettings): void {
  lastAppliedSettingsSnapshot = buildAppliedSettingsSnapshot(settings);
}
/** Monotonic LWW version metadata for cross-machine PQC cloud sync. */
let currentFallbackMeta: FallbackSyncMeta | undefined = undefined;
/** Debounced background cloud push timer triggered by operator edits. */
let fallbackCloudPushTimer: NodeJS.Timeout | undefined;
let fallbackCloudSyncInFlight = false;

export type PersistFallbackOptions = {
  /** Bump fallbackMeta (revision + updatedAt + originDeviceId). Default: true. */
  bumpMeta?: boolean;
  /** Apply an incoming remote meta verbatim instead of bumping locally. */
  incomingMeta?: FallbackSyncMeta;
  /** Skip scheduling a background cloud push after this write. Default: false. */
  skipCloudPush?: boolean;
};

function currentSyncOriginDeviceId(): string {
  try {
    return ensureDevicePqcIdentity().deviceId;
  } catch {
    return os.hostname() || 'local';
  }
}

export function getCurrentFallbackMeta(): FallbackSyncMeta | undefined {
  return currentFallbackMeta ? { ...currentFallbackMeta } : undefined;
}

export function detectSplitBrainRouterSettings(): {
  splitBrain: boolean;
  authoritativePath: string;
  legacyPath: string;
  authoritativeSteps: number;
  legacySteps: number;
  authoritativeUpdatedAt: string | null;
  legacyUpdatedAt: string | null;
} {
  const authPath = path.resolve(routerSettingsPath());
  const legacyPath = path.resolve(legacyRouterSettingsPath());
  const countSteps = (file: string): { count: number; updatedAt: string | null; sig: string } => {
    try {
      if (!fs.existsSync(file)) return { count: 0, updatedAt: null, sig: '' };
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      const text = typeof parsed?.fallbackModelsText === 'string' ? parsed.fallbackModelsText.trim() : '';
      const lines = text ? text.split(/\r?\n/).map((l: string) => l.trim()).filter(Boolean) : [];
      const updatedAt = typeof parsed?.fallbackMeta?.updatedAt === 'string' ? parsed.fallbackMeta.updatedAt : null;
      return { count: lines.length, updatedAt, sig: lines.join('\n') };
    } catch {
      return { count: 0, updatedAt: null, sig: '' };
    }
  };
  const a = countSteps(authPath);
  const b = countSteps(legacyPath);
  const differs = authPath !== legacyPath && fs.existsSync(authPath) && fs.existsSync(legacyPath) && a.sig !== b.sig;
  return {
    splitBrain: differs,
    authoritativePath: authPath,
    legacyPath,
    authoritativeSteps: a.count,
    legacySteps: b.count,
    authoritativeUpdatedAt: a.updatedAt,
    legacyUpdatedAt: b.updatedAt
  };
}

function scheduleFallbackCloudPush(): void {
  if (!shouldServe || process.env.LOCAL_ROUTER_CLOUD_SYNC === 'false') return;
  const syncCfg = loadSyncSettings();
  if (!syncCfg.autoSync) return;
  if (fallbackCloudPushTimer) clearTimeout(fallbackCloudPushTimer);
  fallbackCloudPushTimer = setTimeout(() => {
    void runFallbackCloudSync('auto');
  }, 1500);
}

async function runFallbackCloudSync(mode: 'auto' | 'push' | 'pull' = 'auto') {
  if (fallbackCloudSyncInFlight) {
    return { ok: false, action: 'skipped' as const, reason: 'sync_in_progress' };
  }
  fallbackCloudSyncInFlight = true;
  try {
    return await syncFallbackWithAccount({
      mode,
      getLocalSettings: () => {
        const current = loadRouterSettings();
        const sysRoute = fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID];
        let text = current.fallbackModelsText || '';
        if (sysRoute && Array.isArray(sysRoute.models)) {
          const disabled = new Set(Array.isArray(sysRoute.disabledModels) ? sysRoute.disabledModels : []);
          text = sysRoute.models.map((m) => (disabled.has(m) ? `${m} disabled` : m)).join('\n');
        }
        const routes = Object.values(fallbackModelStore)
          .map((m) => cloneFallbackModel(m))
          .sort((a, b) => a.id.localeCompare(b.id));
        return {
          ...current,
          fallbackModelsText: text,
          routes,
          ...(currentFallbackMeta ? { fallbackMeta: { ...currentFallbackMeta } } : {})
        };
      },
      applyRemoteSettings: (incoming) => {
        const prevModels = Array.isArray(fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID]?.models)
          ? fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID].models
          : [];
        if (prevModels.length > 0) {
          snapshotFallbackChainBackup(prevModels, 'pre-cloud-sync backup');
        }
        for (const r of incoming.routes) {
          const parsed = parseFallbackModel(r, { allowShort: true });
          if (parsed.ok) {
            fallbackModelStore[parsed.model.id] = cloneFallbackModel(parsed.model);
          }
        }
        const parsedSys = parseFallbackModel(
          { id: SYSTEM_FALLBACK_ROUTE_ID, modelsText: incoming.fallbackModelsText },
          { allowShort: true }
        );
        if (parsedSys.ok) {
          fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID] = cloneFallbackModel(parsedSys.model);
        }
        if (incoming.providerSubscriptionLimits) {
          const currentSettings = loadRouterSettings();
          const mergedLimits = {
            ...(currentSettings.providerSubscriptionLimits || {}),
            ...incoming.providerSubscriptionLimits
          };
          saveRouterSettings({
            ...currentSettings,
            providerSubscriptionLimits: mergedLimits
          });
          setProviderUsagePolicyOverrides(mergedLimits);
        }
        applyEmbeddingProviderOrderToStore();
        persistFallbackModels({ incomingMeta: incoming.meta, skipCloudPush: true });
        console.log(
          `[sync] Applied ${FALLBACK_SYNC_BLOB_NAME} rev ${incoming.meta.revision} from ${incoming.meta.originDeviceId} ` +
          `(${fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID]?.models?.length || 0} system chain step(s)).`
        );
      },
      onPushMetaCommitted: (meta) => {
        currentFallbackMeta = { ...meta };
        persistFallbackModels({ incomingMeta: meta, skipCloudPush: true });
      }
    });
  } finally {
    fallbackCloudSyncInFlight = false;
  }
}

function startFallbackCloudSyncLoop(): void {
  if (!shouldServe || process.env.LOCAL_ROUTER_CLOUD_SYNC === 'false') return;
  setTimeout(() => {
    if (loadSyncSettings().autoSync) void runFallbackCloudSync('auto');
  }, 5000);
  const tickMs = Math.max(30, loadSyncSettings().intervalSeconds || 300) * 1000;
  const timer = setInterval(() => {
    if (loadSyncSettings().autoSync) void runFallbackCloudSync('auto');
  }, tickMs);
  if (typeof timer.unref === 'function') timer.unref();
}

function snapshotFallbackChainBackup(previousModels: string[], reason = 'system chain emptied'): void {
  try {
    fs.mkdirSync(CURATION_BACKUP_DIR, { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const payload = {
      provider: '__fallback_chain__',
      reason,
      createdAt: new Date().toISOString(),
      keyCount: previousModels.length,
      keys: [...previousModels]
    };
    fs.writeFileSync(
      path.join(CURATION_BACKUP_DIR, `fallback-chain-${stamp}.json`),
      `${JSON.stringify(payload, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 }
    );
    if (reason === 'system chain emptied') {
      console.warn(`[fallback] Empty system chain write detected — previous ${previousModels.length} step(s) backed up to curation-backups/fallback-chain-${stamp}.json`);
    } else {
      console.log(`[fallback] Backed up ${previousModels.length} step(s) (${reason}) to curation-backups/fallback-chain-${stamp}.json`);
    }
  } catch (error: any) {
    console.error('[fallback] Failed to snapshot chain backup:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

function persistFallbackModels(options: PersistFallbackOptions = {}) {
  ensureLocalRouterConfigDir();
  // Chain membership, order, or disabled toggles changed: drop cached serving
  // state so `/v1/models`, `/api/tags`, `/api/show`, and `/api/fallback-models`
  // immediately reflect the new chain head on the very next read.
  clearFallbackServingState();
  const sysRouteBefore = fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID];
  const beforeModels = Array.isArray(sysRouteBefore?.models) ? sysRouteBefore.models : [];
  if (lastKnownSystemChain && lastKnownSystemChain.length > 0 && beforeModels.length === 0) {
    snapshotFallbackChainBackup(lastKnownSystemChain);
  }
  lastKnownSystemChain = [...beforeModels];
  const routes = Object.values(fallbackModelStore)
    .map((model) => cloneFallbackModel(model))
    .sort((a, b) => a.id.localeCompare(b.id));

  // Single source of truth (2026-11-20). `router-settings.json` is the ONLY file
  // written. The machine-local `fallback-models.json` used to be written in
  // parallel, which produced two chain files that could disagree — measured on
  // this host: the checkout copy held 19 steps and the machine copy 17, so which
  // chain ran depended on which loader won. It is now read once for migration
  // (see `migrateLegacyFallbackModelsFile`) and never written again.
  try {
    const sysRoute = fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID];
    let text = '';
    if (sysRoute) {
      const disabled = new Set(Array.isArray(sysRoute.disabledModels) ? sysRoute.disabledModels : []);
      text = (Array.isArray(sysRoute.models) ? sysRoute.models : [])
        .map((m) => (disabled.has(m) ? `${m} disabled` : m))
        .join('\n');
    }
    const existing = loadRouterSettings();
    const baseMeta = currentFallbackMeta || existing.fallbackMeta;
    let nextMeta: FallbackSyncMeta | undefined;
    if (options.incomingMeta) {
      nextMeta = normalizeFallbackSyncMeta(options.incomingMeta, currentSyncOriginDeviceId());
    } else if (options.bumpMeta === false) {
      nextMeta = baseMeta ? normalizeFallbackSyncMeta(baseMeta, currentSyncOriginDeviceId()) : undefined;
    } else {
      nextMeta = nextFallbackSyncMeta(baseMeta, currentSyncOriginDeviceId());
    }
    currentFallbackMeta = nextMeta;

    const merged = {
      ...existing,
      fallbackModelsText: text,
      routes,
      ...(nextMeta ? { fallbackMeta: nextMeta } : {})
    };
    noteAppliedRouterSettings(merged);
    saveRouterSettings(merged);
    if (!options.skipCloudPush && options.bumpMeta !== false) {
      scheduleFallbackCloudPush();
    }
  } catch (error: any) {
    console.error(
      '[config] failed to persist the chain to router-settings.json:',
      sanitizeDiagnosticText(String(error?.message || error))
    );
    throw error;
  }
}

/**
 * One-time move of the legacy machine-local chain file into `router-settings.json`.
 *
 * The machine copy is no longer written, so a build that starts on a host with
 * only the old file must adopt it exactly once rather than appear to have no
 * chain. Only runs when the authoritative file has no `routes` of its own, so a
 * chain already in the checkout is never overwritten by a stale leftover.
 *
 * Returns true only when an adoption actually happened.
 */
function migrateLegacyFallbackModelsFile(): boolean {
  const legacyPath = existingPath(FALLBACK_MODELS_PATH, LEGACY_FALLBACK_MODELS_PATH);
  if (!fs.existsSync(legacyPath)) return false;
  const current = loadRouterSettings();
  if (Array.isArray(current.routes) && current.routes.length > 0) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
    const routes = Array.isArray(parsed?.routes) ? parsed.routes : Array.isArray(parsed) ? parsed : [];
    if (routes.length === 0) return false;
    saveRouterSettings({ ...current, routes });
    console.log(
      `[config] migrated the legacy chain from ${legacyPath} into ${routerSettingsPath()} — `
      + `the machine copy is no longer authoritative or written.`
    );
    return true;
  } catch (error: any) {
    console.error(
      '[config] failed to migrate the legacy fallback-models.json:',
      sanitizeDiagnosticText(String(error?.message || error))
    );
    return false;
  }
}

function loadPersistedFallbackModels() {
  const persistedPath = existingPath(FALLBACK_MODELS_PATH, LEGACY_FALLBACK_MODELS_PATH);
  if (!fs.existsSync(persistedPath)) return;

  try {
    const parsed = JSON.parse(fs.readFileSync(persistedPath, 'utf8'));
    const entries = Array.isArray(parsed?.routes)
      ? parsed.routes
      : Array.isArray(parsed)
        ? parsed
        : [];

    for (const entry of entries) {
      let parsedRoute = parseFallbackModel(entry);
      if (!parsedRoute.ok && entry && typeof entry === 'object' && !Array.isArray(entry) && typeof entry.id === 'string' && Array.isArray(entry.models)) {
        // Lenient path (2026-08-24): the live toggle API legitimately creates
        // 0/1-step chains (first "+ Fallback" add, or an emptied chain kept as
        // the always-present system route). parseFallbackModel only accepts
        // ≥2, so persisted short chains silently vanished on restart. Accept
        // structurally valid short chains here; the API write path keeps the
        // ≥2 rule for freshly authored chains.
        const routeId = normalizeFallbackRouteId(entry.id);
        const shortModels = entry.models
          .filter((model: unknown): model is string => typeof model === 'string')
          .map((model: string) => model.trim())
          .filter(Boolean);
        const shortDisabled = Array.isArray(entry.disabledModels)
          ? entry.disabledModels.filter((model: unknown): model is string => typeof model === 'string').map((model: string) => model.trim()).filter(Boolean)
          : [];
        if (routeId && shortModels.length <= 1) {
          const candidate: FallbackModel = { id: routeId, models: Array.from(new Set(shortModels)) };
          if (shortDisabled.length > 0) candidate.disabledModels = shortDisabled.filter((m: string) => candidate.models.includes(m));
          parsedRoute = { ok: true, model: candidate };
        }
      }
      if (!parsedRoute.ok) continue;

      const referenceCheck = validateFallbackReferences(parsedRoute.model);
      if (!referenceCheck.ok) continue;

      fallbackModelStore[parsedRoute.model.id] = cloneFallbackModel(parsedRoute.model);
    }
  } catch (error: any) {
    console.error('Failed to load persisted fallback routes:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

/**
 * Single-source fallback configuration (2026-09-04): router-settings.json is
 * THE canonical chain definition — the /config/fallback page is a read-only
 * view of it, and every chain write (toggle/save/order) syncs back into it.
 * This loader therefore APPLIES the file (authoritative) rather than only
 * backfilling an empty cache: it wins over the derived fallback-models.json
 * cache at boot. Empty/absent file = no opinion (empty-by-default preserved).
 */
function applyRouterSettingsToStore(): boolean {
  const settings = loadRouterSettings();
  if (!settings || typeof settings !== 'object') return false;
  // Apply operator-configured per-provider subscription limits even if no
  // fallback routes are declared yet, so usage cooldowns track router-settings.json live.
  setProviderUsagePolicyOverrides(settings.providerSubscriptionLimits);
  const hasText = typeof settings.fallbackModelsText === 'string' && settings.fallbackModelsText.trim().length > 0;
  const declaredRoutes = Array.isArray((settings as any).routes) ? (settings as any).routes : [];
  if (!hasText && declaredRoutes.length === 0) return false;

  let appliedRoutes = 0;
  for (const entry of declaredRoutes) {
    let parsedRoute = parseFallbackModel(entry);
    if (!parsedRoute.ok && entry && typeof entry === 'object' && typeof entry.id === 'string' && Array.isArray(entry.models)) {
      // Lenient path: accept structurally valid short chains (see cache loader).
      parsedRoute = parseFallbackModel(
        { id: entry.id, models: entry.models, disabledModels: entry.disabledModels },
        { allowShort: true }
      );
    }
    if (!parsedRoute.ok) continue;
    // Keep ALL authored steps intact even if temporarily unresolvable on this machine
    // (e.g., before async provider discovery completes, or after syncing from another
    // machine with a different provider key set). Runtime routing skips unresolvable
    // steps cleanly via findCatalogModel/findProviderModel. Never prune on load —
    // pruning + watcher echo-write was how saved chains silently lost steps!
    const referenceCheck = validateFallbackReferences(parsedRoute.model);
    if (!referenceCheck.ok) {
      console.warn(
        `[config] Route "${parsedRoute.model.id}" has ${referenceCheck.unresolved.length} currently unresolved step(s) ` +
        `(preserved, skipped at runtime until available): ${referenceCheck.unresolved.join(', ')}`
      );
    }
    fallbackModelStore[parsedRoute.model.id] = cloneFallbackModel(parsedRoute.model);
    appliedRoutes++;
  }

  if (hasText) {
    const parsed = parseFallbackModel({ id: SYSTEM_FALLBACK_ROUTE_ID, modelsText: settings.fallbackModelsText!.trim() }, { allowShort: true });
    if (parsed.ok) {
      fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID] = cloneFallbackModel(parsed.model);
      appliedRoutes++;
    }
  }

  if (settings.fallbackMeta) {
    currentFallbackMeta = normalizeFallbackSyncMeta(settings.fallbackMeta, currentSyncOriginDeviceId());
  }

  if (appliedRoutes === 0) return false;
  noteAppliedRouterSettings({
    ...settings,
    fallbackModelsText: settings.fallbackModelsText || '',
    routes: declaredRoutes,
    providerSubscriptionLimits: settings.providerSubscriptionLimits || {}
  });
  return true;
}

function loadPersistedRouterSettings() {
  const location = routerSettingsLocation();
  console.log(`[config] chain config: ${describeConfigLocation(location)}`);
  const drift = detectSplitBrainRouterSettings();
  if (drift.splitBrain) {
    console.warn(
      `[config] SPLIT-BRAIN WARNING: two different router-settings.json files exist on this machine!\n` +
      `  authoritative: ${drift.authoritativePath} (${drift.authoritativeSteps} step(s))\n` +
      `  legacy/app:    ${drift.legacyPath} (${drift.legacySteps} step(s))\n` +
      `  Packaged desktop builds read the machine file; checkout builds read the repo file. Pair both or export/sync via /config/fallback.`
    );
  }
  try {
    const applied = applyRouterSettingsToStore();
    if (applied) {
      const sysRoute = fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID];
      const stepCount = Array.isArray(sysRoute?.models) ? sysRoute!.models.length : 0;
      console.log(
        `[config] router-settings.json is the single source of truth — applied (${stepCount} system chain step(s)). `
        + 'The machine-local fallback-models.json is no longer read or written.'
      );
    }
    // Absence is a fact the operator needs stated, not a silent empty chain. A
    // fleet that synced the checkout but not its config file would otherwise run
    // with no safety net and report every request as "no eligible targets".
    if (!fs.existsSync(location.path)) {
      console.warn(
        `[config] WARNING: the authoritative chain file does not exist yet: ${location.path}. `
        + 'Direct calls still work and cascade has nowhere to go until you author a chain '
        + '(save one at /config/fallback, or sync the checkout copy from another machine).'
      );
    }
  } catch (error: any) {
    console.error('Failed to load persisted router settings:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

/**
 * Watch router-settings.json so editing the file is the whole workflow:
 * save the file → the running router picks it up within ~2s (no restart).
 * Re-entrant writes from persistFallbackModels are ignored via snapshot
 * comparison (content-addressed, not mtime-addressed).
 *
 * The path is resolved on every tick, not captured once: when the checkout copy
 * does not exist yet, `fs.watchFile` still polls it (stat polling, which also
 * works across a WSL/Windows mount) and fires when the file is created — so a
 * chain synced in from another machine is applied without a restart.
 */
function watchRouterSettingsFile(): void {
  if (!shouldServe || process.env.LOCAL_ROUTER_WATCH_SETTINGS === 'false') return;
  let debounce: NodeJS.Timeout | undefined;
  fs.watchFile(routerSettingsPath(), { interval: 2000 }, () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      try {
        const settingsPath = routerSettingsPath();
        if (!fs.existsSync(settingsPath)) return;
        const settings = loadRouterSettings();
        const snapshot = buildAppliedSettingsSnapshot(settings);
        if (snapshot === lastAppliedSettingsSnapshot) return; // our own write
        if (applyRouterSettingsToStore()) {
          // Only re-persist if the embedding provider pin actually changed the order —
          // never echo-write unchanged user edits back to disk (prevents watcher loops
          // and keeps external sync metadata intact).
          const pin = applyEmbeddingProviderOrderToStore();
          if (pin.applied) {
            persistFallbackModels({ bumpMeta: false, skipCloudPush: true });
          }
          const sysRoute = fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID];
          const stepCount = Array.isArray(sysRoute?.models) ? sysRoute!.models.length : 0;
          console.log(`[config] router-settings.json changed on disk — reloaded (${stepCount} system chain step(s)).`);
        }
      } catch (error: any) {
        console.error('Failed to re-apply router settings:', sanitizeDiagnosticText(String(error?.message || error)));
      }
    }, 300);
  });
}

function loadPersistedSystemPrompt(): void {
  const persistedPath = existingPath(SYSTEM_PROMPT_PATH, LEGACY_SYSTEM_PROMPT_PATH);
  if (!fs.existsSync(persistedPath)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(persistedPath, 'utf8'));
    if (typeof parsed?.enabled === 'boolean') {
      systemPromptConfig.enabled = parsed.enabled;
    }
    if (typeof parsed?.prompt === 'string' && parsed.prompt.trim()) {
      systemPromptConfig.prompt = parsed.prompt;
    }
  } catch (error: any) {
    console.error('Failed to load persisted system prompt config:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}
function persistSystemPrompt(): void {
  ensureLocalRouterConfigDir();
  const payload = {
    enabled: systemPromptConfig.enabled,
    prompt: systemPromptConfig.prompt
  };
  const temporaryPath = `${SYSTEM_PROMPT_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600
  });
  fs.renameSync(temporaryPath, SYSTEM_PROMPT_PATH);
  fs.chmodSync(SYSTEM_PROMPT_PATH, 0o600);
}

let pqcBundleLoaded = false;
let pqcLastLoadError: string | null = null;
const HEALTH_STATE_PATH = path.join(LOCAL_ROUTER_CONFIG_DIR, 'health.json');
const HEALTH_PROBE_INTERVAL_MS = 15 * 60 * 1000;
// ── Thinking Level Configuration ───────────────────────────────────────────

const thinkingLevelStore: Record<string, ThinkingLevel> = {};
let thinkingProxyEnabled = false;

// ── Wafer AI ZDR Configuration ────────────────────────────────────────────

let waferZdrEnabled = true;

function loadPersistedThinkingConfig(): void {
  const persistedPath = existingPath(THINKING_CONFIG_PATH, LEGACY_THINKING_CONFIG_PATH);
  if (!fs.existsSync(persistedPath)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(persistedPath, 'utf8'));
    if (typeof parsed?.enabled === 'boolean') {
      thinkingProxyEnabled = parsed.enabled;
    } else if (typeof parsed?.global === 'string') {
      // Existing installs with saved levels: keep proxy overrides active.
      thinkingProxyEnabled = true;
    }
    if (typeof parsed?.global === 'string') {
      systemPromptConfig.thinkingLevel = parsed.global as ThinkingLevel;
    }
    if (parsed?.providers && typeof parsed.providers === 'object' && !Array.isArray(parsed.providers)) {
      for (const [provider, level] of Object.entries(parsed.providers)) {
        if (typeof level === 'string') {
          thinkingLevelStore[provider] = level as ThinkingLevel;
        }
      }
    }
  } catch (error: any) {
    console.error('Failed to load persisted thinking config:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

function persistThinkingConfig(): void {
  ensureLocalRouterConfigDir();
  const payload = {
    enabled: thinkingProxyEnabled,
    global: systemPromptConfig.thinkingLevel,
    providers: { ...thinkingLevelStore }
  };
  const temporaryPath = `${THINKING_CONFIG_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600
  });
  fs.renameSync(temporaryPath, THINKING_CONFIG_PATH);
  fs.chmodSync(THINKING_CONFIG_PATH, 0o600);
}

function loadWaferConfig(): void {
  if (!fs.existsSync(WAFER_CONFIG_PATH)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(WAFER_CONFIG_PATH, 'utf8'));
    if (typeof parsed?.zdrEnabled === 'boolean') {
      waferZdrEnabled = parsed.zdrEnabled;
    }
  } catch (error: any) {
    console.error('Failed to load wafer config:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

function persistWaferConfig(): void {
  ensureLocalRouterConfigDir();
  const payload = { zdrEnabled: waferZdrEnabled };
  const temporaryPath = `${WAFER_CONFIG_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600
  });
  fs.renameSync(temporaryPath, WAFER_CONFIG_PATH);
  fs.chmodSync(WAFER_CONFIG_PATH, 0o600);
}

function waferZdrApiPayload() {
  return { zdrEnabled: waferZdrEnabled };
}


function getEffectiveThinkingLevel(providerName: string): ThinkingLevel {
  return thinkingLevelStore[providerName] ?? systemPromptConfig.thinkingLevel ?? DEFAULT_THINKING_LEVEL;
}

/**
 * Apply the operator's configured level, but only where the caller expressed none.
 *
 * `PUT /api/thinking-level` with `enabled: true` is the operator saying "these
 * requests should think at this level". Without this the control persisted a
 * value nothing ever read, so turning it on changed no request — the selector was
 * present and inert, the same class of bug as advertising a dial the translator
 * did not speak.
 *
 * Precedence is deliberate: a harness that states its own level always wins,
 * because per-call configuration is a stronger signal than a server default.
 */
function applyConfiguredThinkingLevel(body: any, providerName: string): any {
  if (!body || typeof body !== 'object') return body;
  if (hasExplicitThinkingRequest(body)) return body;

  const level = getEffectiveThinkingLevel(providerName);
  return { ...body, reasoning_effort: level };
}

function thinkingLevelApiPayload() {
  return {
    enabled: thinkingProxyEnabled,
    global: systemPromptConfig.thinkingLevel,
    default: DEFAULT_THINKING_LEVEL,
    providers: allProviderSummaries().map((summary) => ({
      name: summary.name,
      level: getEffectiveThinkingLevel(summary.name)
    }))
  };
}

function persistProviderModels() {
  ensureLocalRouterConfigDir();
  const payload = {
    version: 1,
    overrides: Object.entries(modelStore).map(([provider, models]) => ({
      provider,
      models: models.map((model) => ({
        id: model.id,
        provider: model.provider,
        model: model.model,
        display: model.display,
        contextLength: model.contextLength,
        outputTokens: model.outputTokens,
        supportsTools: model.supportsTools,
        supportsImages: model.supportsImages,
        supportsCache: model.supportsCache,
        supportsReasoning: model.supportsReasoning
      }))
    })).sort((a, b) => a.provider.localeCompare(b.provider))
  };
  const temporaryPath = `${PROVIDER_MODELS_PATH}.${process.pid}.tmp`;

  fs.writeFileSync(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600
  });
  fs.renameSync(temporaryPath, PROVIDER_MODELS_PATH);
  fs.chmodSync(PROVIDER_MODELS_PATH, 0o600);
}

function mergeBaselineProviderModelOverrides(): void {
  let changed = false;
  for (const providerName of Object.keys(modelStore)) {
    const memoryModels = modelStore[providerName];
    if (!Array.isArray(memoryModels) || memoryModels.length === 0) continue;

    const knownIds = new Set(memoryModels.map((model) => model.id));
    for (const baselineModel of baselineProviderModels(providerName)) {
      if (knownIds.has(baselineModel.id)) continue;
      memoryModels.push(cloneProviderModel(baselineModel));
      knownIds.add(baselineModel.id);
      changed = true;
    }
  }

  if (!changed) return;
  try {
    persistProviderModels();
    console.log('[catalog] Merged toggle-store models into persisted provider overrides.');
  } catch (error: any) {
    console.error('Failed to persist merged provider model overrides:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

function loadPersistedProviderModels() {
  const persistedPath = existingPath(PROVIDER_MODELS_PATH, LEGACY_PROVIDER_MODELS_PATH);
  if (!fs.existsSync(persistedPath)) return;

  try {
    const parsed = JSON.parse(fs.readFileSync(persistedPath, 'utf8'));
    const entries = Array.isArray(parsed?.overrides)
      ? parsed.overrides
      : [];

    for (const entry of entries) {
      const providerName = canonicalProviderSlug(String(entry?.provider || '').trim());
      if (!providerName) continue;
      const modelList = Array.isArray(entry?.models) ? entry.models : [];
      if (modelList.length === 0) continue;

      const migratedModels = modelList.map((raw: any) => ({
        id: String(raw?.id || ''),
        provider: canonicalProviderSlug(String(raw?.provider || providerName)),
        model: String(raw?.model || ''),
        display: String(raw?.display || ''),
        contextLength: Number.isInteger(raw?.contextLength) ? raw.contextLength : DEFAULT_CONTEXT_LENGTH,
        outputTokens: Number.isInteger(raw?.outputTokens) ? raw.outputTokens : DEFAULT_OUTPUT_TOKENS,
        supportsTools: Boolean(raw?.supportsTools),
        supportsImages: Boolean(raw?.supportsImages),
        supportsCache: Boolean(raw?.supportsCache),
        supportsReasoning: Boolean(raw?.supportsReasoning)
      }));
      const existingModels = modelStore[providerName];
      if (existingModels) {
        const knownIds = new Set(existingModels.map((model) => model.id));
        for (const model of migratedModels) {
          if (knownIds.has(model.id)) continue;
          existingModels.push(model);
          knownIds.add(model.id);
        }
      } else {
        modelStore[providerName] = migratedModels;
      }
      persistedProviderModelOverrides.add(providerName);
    }
  } catch (error: any) {
    console.error('Failed to load persisted provider models:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

/**
 * One-time catalog seeding (2026-08-20, v2): providers.txt and its frozen
 * legacy copy are fully removed; the persisted toggle store (endpoint cache
 * + curated keys) is the only catalog, seeded from the factual registries in
 * src/provider-model-registries.ts with every model pre-checked.
 */
function seedRegistryCatalogIfNeeded(): void {
  try {
    if (modelSourceConfig.catalogMigrationVersion === CATALOG_MIGRATION_VERSION && endpointModelsCache.length > 0) return;

    // v2 (2026-08-20): providers.txt and its frozen legacy copy are gone.
    // The factual registries (src/provider-model-registries.ts) seed the
    // toggle store: every registry model across all providers is unioned
    // into the cache and pre-checked, so the full known catalog is
    // immediately togglable (and served where a key is configured). Live
    // refreshes then layer actual upstream truth on top per provider.
    const previousKeys = new Set(endpointModelsCache.map((model) => endpointModelCurationKey(model)));
    const byKey = new Map(endpointModelsCache.map((model) => [endpointModelCurationKey(model), model]));
    const addedModels: ProviderModel[] = [];
    let added = 0;
    const providers = new Set<string>(Object.keys(PROVIDER_MODEL_REGISTRY));
    for (const providerName of providers) {
      const extras = PROVIDER_MODEL_REGISTRY[providerName] || [];
      if (extras.length === 0) continue;
      const mapped = mapLiveRawModelsToCatalog(providerName, extras.map((entry) => ({ ...entry })));
      for (const model of mapped) {
        const key = endpointModelCurationKey(model);
        if (!byKey.has(key)) {
          byKey.set(key, model);
          addedModels.push(model);
          added += 1;
        }
      }
    }
    endpointModelsCache = [...byKey.values()].sort((a, b) =>
      a.provider === b.provider
        ? a.model.localeCompare(b.model)
        : a.provider.localeCompare(b.provider)
    );
    // Pre-check only models the store has never seen: existing entries keep
    // the user's explicit toggle choices (untoggled ≠ undiscovered).
    // Providers the operator has deliberately cleared are skipped as well — a
    // catalog version bump must not silently repopulate them (2026-09-19).
    const curated = new Set(modelSourceConfig.curatedEndpointModelKeys);
    const operatorCleared = new Set(modelSourceConfig.operatorClearedProviders);
    for (const model of addedModels) {
      if (operatorCleared.has(model.provider)) continue;
      curated.add(endpointModelCurationKey(model));
    }
    modelSourceConfig.curatedEndpointModelKeys = [...curated].sort().slice(0, MAX_CURATED_ENDPOINT_MODEL_KEYS);
    modelSourceConfig.source = 'endpoints';
    modelSourceConfig.curationEnabled = true;
    modelSourceConfig.catalogMigrationVersion = CATALOG_MIGRATION_VERSION;
    persistEndpointModelsCache();
    persistModelSourceConfig();
    console.log(`[catalog] Registry seed v${CATALOG_MIGRATION_VERSION}: ${added} new model(s) unioned, all pre-checked.`);
  } catch (error) {
    console.error('[catalog] Registry catalog seed failed:', error);
  }
}

/**
 * Ensure built-in providers added in later releases (for example `openai` or
 * updated subscription providers) always appear in `/config/providers` on
 * upgraded machines whose `catalogMigrationVersion` is already current.
 * Newly seeded entries land UNCHECKED so operator curation is never mutated.
 */
function ensureMissingProvidersSeededInCache(): void {
  try {
    const byKey = new Map(endpointModelsCache.map((model) => [endpointModelCurationKey(model), model]));
    const cachedProviders = new Set(endpointModelsCache.map((model) => model.provider));
    const curatedSet = new Set(modelSourceConfig.curatedEndpointModelKeys);
    let changed = false;

    // Seed any built-in registry provider that currently has 0 cached rows (unchecked).
    for (const [providerName, entries] of Object.entries(PROVIDER_MODEL_REGISTRY)) {
      if (cachedProviders.has(providerName) || entries.length === 0) continue;
      const mapped = mapLiveRawModelsToCatalog(providerName, entries.map((entry) => ({ ...entry })));
      for (const model of mapped) {
        const key = endpointModelCurationKey(model);
        if (!byKey.has(key)) {
          byKey.set(key, model);
          changed = true;
        }
      }
    }

    // Ensure subscription auto rows exist for Copilot (balanced default) and Cursor,
    // and prune the retired `github-copilot::auto:efficiency` row if uncurated.
    const retiredCopilotEfficiencyKey = 'github-copilot::auto:efficiency';
    if (byKey.has(retiredCopilotEfficiencyKey) && !curatedSet.has(retiredCopilotEfficiencyKey)) {
      byKey.delete(retiredCopilotEfficiencyKey);
      changed = true;
    }
    for (const [providerName, requiredIds] of [
      ['github-copilot', ['auto', 'auto:balance']],
      ['cursor', ['auto']]
    ] as const) {
      const registry = PROVIDER_MODEL_REGISTRY[providerName] || [];
      for (const id of requiredIds) {
        const key = `${providerName}::${id}`;
        if (byKey.has(key)) continue;
        const entry = registry.find((row) => row.id === id);
        if (!entry) continue;
        const mapped = mapLiveRawModelsToCatalog(providerName, [{ ...entry }])[0];
        if (mapped) {
          byKey.set(key, mapped);
          changed = true;
        }
      }
    }

    if (!changed) return;
    endpointModelsCache = [...byKey.values()].sort((a, b) =>
      a.provider === b.provider
        ? a.model.localeCompare(b.model)
        : a.provider.localeCompare(b.provider)
    );
    persistEndpointModelsCache();
  } catch (error) {
    console.error('[catalog] Missing-provider cache seed failed:', error);
  }
}


function loadModelSourceConfig(): void {
  const persistedPath = existingPath(MODEL_SOURCE_CONFIG_PATH, LEGACY_MODEL_SOURCE_CONFIG_PATH);
  if (fs.existsSync(persistedPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(persistedPath, 'utf8'));
      if (parsed && (parsed.source === 'custom' || parsed.source === 'endpoints')) {
        modelSourceConfig.source = parsed.source;
      }
      if (typeof parsed.catalogMigrationVersion === 'number') {
        modelSourceConfig.catalogMigrationVersion = parsed.catalogMigrationVersion;
      }
      if (typeof parsed.filterConfigured === 'boolean') {
        modelSourceConfig.filterConfigured = parsed.filterConfigured;
      }
      if (typeof parsed.curationEnabled === 'boolean') {
        modelSourceConfig.curationEnabled = parsed.curationEnabled;
      }
      if (Array.isArray(parsed.curatedEndpointModelKeys)) {
        const curatedKeys: string[] = parsed.curatedEndpointModelKeys
          .map((key: unknown) => String(key || '').trim())
          .filter((key: string) => key.length > 0);
        modelSourceConfig.curatedEndpointModelKeys = Array.from(new Set(curatedKeys))
          .slice(0, MAX_CURATED_ENDPOINT_MODEL_KEYS);
      }
      if (Array.isArray(parsed.archivedModelKeys)) {
        const archivedKeys: string[] = parsed.archivedModelKeys
          .map((key: unknown) => String(key || '').trim())
          .filter((key: string) => key.length > 0);
        modelSourceConfig.archivedModelKeys = Array.from(new Set(archivedKeys));
      }
      if (typeof parsed.defaultCurationConfig === 'string' && parsed.defaultCurationConfig.trim()) {
        modelSourceConfig.defaultCurationConfig = parsed.defaultCurationConfig.trim();
      }
      if (Array.isArray(parsed.operatorClearedProviders)) {
        const clearedProviders: string[] = parsed.operatorClearedProviders
          .map((provider: unknown) => String(provider || '').trim())
          .filter((provider: string) => provider.length > 0);
        modelSourceConfig.operatorClearedProviders = Array.from(new Set(clearedProviders)).sort();
      }
    } catch (error: any) {
      console.error('Failed to load persisted model source config:', sanitizeDiagnosticText(String(error?.message || error)));
    }
  }

  // Federated catalog selection (2026-11-12): router-settings.json wins over
  // the per-machine file so every synced machine serves the same tool-visible
  // selection (plan T4). A machine that predates the federation publishes its
  // local selection once, then follows the federated file like everyone else.
  try {
    const federated = loadRouterSettings().catalogSelection;
    if (federated) {
      if (Array.isArray(federated.curatedKeys)) {
        const curatedKeys = federated.curatedKeys
          .map((key: unknown) => String(key || '').trim())
          .filter((key: string) => key.length > 0);
        modelSourceConfig.curatedEndpointModelKeys = Array.from(new Set(curatedKeys))
          .slice(0, MAX_CURATED_ENDPOINT_MODEL_KEYS);
      }
      if (Array.isArray(federated.clearedProviders)) {
        const cleared = federated.clearedProviders
          .map((provider: unknown) => String(provider || '').trim())
          .filter((provider: string) => provider.length > 0);
        modelSourceConfig.operatorClearedProviders = Array.from(new Set(cleared)).sort();
      }
      if (Array.isArray(federated.archivedKeys)) {
        const archived = federated.archivedKeys
          .map((key: unknown) => String(key || '').trim())
          .filter((key: string) => key.length > 0);
        modelSourceConfig.archivedModelKeys = Array.from(new Set(archived));
      }
    } else if (modelSourceConfig.curatedEndpointModelKeys.length > 0) {
      persistFederatedCatalogSelection();
      console.log('[config] published local catalog selection to router-settings.json (federated).');
    }
  } catch (error: any) {
    console.error('Failed to apply federated catalog selection:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

/**
 * Federated catalog selection (2026-11-12): the curation toggle state travels
 * in router-settings.json beside the chain. Read-merge-write PRESERVES
 * routes/fallbackModelsText (the 2026-11-10 bulk-write hazard — one writer per
 * file boundary), and a federation failure never fails the local save.
 */
function persistFederatedCatalogSelection(): void {
  try {
    const merged = loadRouterSettings();
    merged.catalogSelection = {
      curatedKeys: [...modelSourceConfig.curatedEndpointModelKeys],
      clearedProviders: [...modelSourceConfig.operatorClearedProviders],
      archivedKeys: [...modelSourceConfig.archivedModelKeys]
    };
    saveRouterSettings(merged);
  } catch (error: any) {
    console.error('[config] failed to federate catalog selection:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

function persistModelSourceConfig(): void {
  ensureLocalRouterConfigDir();
  const temporaryPath = `${MODEL_SOURCE_CONFIG_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(modelSourceConfig, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600
  });
  fs.renameSync(temporaryPath, MODEL_SOURCE_CONFIG_PATH);
  fs.chmodSync(MODEL_SOURCE_CONFIG_PATH, 0o600);
  persistFederatedCatalogSelection();
}

function filterConfiguredModels(models: ProviderModel[]): ProviderModel[] {
  if (!modelSourceConfig.filterConfigured) return models;
  return models.filter((model) => {
    if (model.provider === FALLBACK_PROVIDER_NAME) return true;
    if (model.provider === 'ollama') return true;
    if (isOAuthProviderName(model.provider)) {
      const oauthState = getOAuthStateSafe(model.provider);
      return Boolean(oauthState?.accessToken);
    }
    // Pinned decision models are built only when their provider holds a key
    // (decisionModelEntries), so they are always servable here — curation and
    // catalog filters must never drop them.
    if (model.alwaysAvailable) return true;
    return providerHasConfiguredKey(model.provider);
  });
}

function endpointModelCurationKey(model: ProviderModel): string {
  return `${model.provider}::${model.model}`;
}

function endpointCurationActive(): boolean {
  // The toggle store is the only catalog (providers.txt model table retired
  // was retired (2026-08-20); curation is always active.
  return true;
}

/**
 * Endpoint Models curation: when enabled, discovery (/v1/models, /api/tags)
 * serves only endpoint models the operator checked in the /config catalog
 * (port-all → search → curate). Local Router fallback/router routes and
 * custom-mode model lists are unaffected.
 */
function applyEndpointCuration(models: ProviderModel[]): ProviderModel[] {
  if (!endpointCurationActive() || !modelSourceConfig.filterConfigured) return models;
  const curatedKeys = new Set(modelSourceConfig.curatedEndpointModelKeys);
  // Pinned decision models are catalog-independent: they are advertised from
  // the decisions catalog (never from a toggle store row), so an operator who
  // curates nothing — or unchecks everything for a provider — still gets the
  // decision transport discovery needs.
  const alwaysAvailable = (model: ProviderModel) => model.alwaysAvailable === true;
  if (curatedKeys.size === 0) {
    // Local ollama backend stays discoverable even when nothing is curated.
    return models.filter((model) => model.provider === 'ollama' || alwaysAvailable(model));
  }
  return models.filter(
    (model) => model.provider === 'ollama' || alwaysAvailable(model) || curatedKeys.has(endpointModelCurationKey(model))
  );
}

function loadEndpointModelsCache(): void {
  const persistedPath = existingPath(ENDPOINT_MODELS_CACHE_PATH, LEGACY_ENDPOINT_MODELS_CACHE_PATH);
  if (!fs.existsSync(persistedPath)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(persistedPath, 'utf8'));
    if (Array.isArray(parsed)) {
      endpointModelsCache = parsed.map((entry) =>
        entry && typeof entry === 'object' && typeof entry.provider === 'string' && typeof entry.model === 'string'
          ? enrichModelVariantMetadata(entry as ProviderModel)
          : entry
      );
    }
  } catch (error: any) {
    console.error('Failed to load persisted endpoint models cache:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

function persistEndpointModelsCache(): void {
  ensureLocalRouterConfigDir();
  const temporaryPath = `${ENDPOINT_MODELS_CACHE_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(endpointModelsCache, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600
  });
  fs.renameSync(temporaryPath, ENDPOINT_MODELS_CACHE_PATH);
  fs.chmodSync(ENDPOINT_MODELS_CACHE_PATH, 0o600);
}

function mapLiveRawModelsToCatalog(
  providerName: string,
  rawModels: Array<{ id: string; [key: string]: unknown }>
): ProviderModel[] {
  // Metadata precedence (2026-10-29): curated registry > previously cached
  // live data. The cache used to be the only baseline, so a model first seen
  // without upstream limits stayed at the 64K default forever and registry
  // knowledge could never correct it.
  const cachedBaselines = rawProviderCacheModels(providerName);
  const registryBaselines: ProviderModel[] = (PROVIDER_MODEL_REGISTRY[providerName] || []).map((entry) => ({
    id: entry.id,
    provider: providerName,
    model: entry.id,
    display: providerModelDisplay(providerName, entry.id),
    contextLength: entry.contextLength ?? 0,
    outputTokens: entry.outputTokens ?? 0,
    supportsTools: entry.supportsTools ?? true,
    supportsImages: entry.supportsImages ?? false,
    supportsCache: entry.supportsCache ?? false,
    supportsReasoning: entry.supportsReasoning ?? false,
    tier: entry.tier,
    sourceUrl: entry.sourceUrl
  }));
  const baselineModels = [...registryBaselines, ...cachedBaselines];
  const providerModels: ProviderModel[] = [];

  const usedPresentedIds = new Set<string>();
  for (const raw of rawModels) {
    const modelId = raw.id;
    const presentedId = makeUniquePresentedModelName(providerName, modelId, usedPresentedIds);
    usedPresentedIds.add(presentedId);
    const registryBaseline = pickBaselineModel(registryBaselines, modelId);
    const cachedBaseline = pickBaselineModel(cachedBaselines, modelId);
    // Prefer the registry row only when it actually carries limits; otherwise
    // keep live-derived cached metadata.
    const matchingBaseline = (registryBaseline && (registryBaseline.contextLength > 0 || registryBaseline.outputTokens > 0))
      ? registryBaseline
      : (cachedBaseline ?? registryBaseline);

    const booleanHint = (key: string, fallback: boolean): boolean => {
      const value = (raw as Record<string, unknown>)[key];
      return typeof value === 'boolean' ? value : fallback;
    };
    const booleanHintPath = (...paths: string[]): boolean | undefined => {
      for (const path of paths) {
        let value: unknown = raw;
        for (const segment of path.split('.')) {
          value = (value && typeof value === 'object' && !Array.isArray(value))
            ? (value as Record<string, unknown>)[segment]
            : undefined;
        }
        if (typeof value === 'boolean') return value;
      }
      return undefined;
    };
    const stringHint = (key: string): string | undefined => {
      const value = (raw as Record<string, unknown>)[key];
      return typeof value === 'string' && value.length > 0 ? value : undefined;
    };
    // A modality list ("image", "text") carries the same meaning as a boolean
    // capability flag on providers that publish arrays rather than flags.
    const arrayHasValue = (value: unknown, needle: string): boolean =>
      Array.isArray(value) && value.some((entry) => String(entry).toLowerCase() === needle);
    // Same, addressed by dotted path (OpenRouter nests the list).
    const arrayHasValuePath = (needle: string, ...paths: string[]): boolean => {
      for (const path of paths) {
        let value: unknown = raw;
        for (const segment of path.split('.')) {
          value = (value && typeof value === 'object' && !Array.isArray(value))
            ? (value as Record<string, unknown>)[segment]
            : undefined;
        }
        if (Array.isArray(value) && value.some((entry) => String(entry).toLowerCase() === needle)) return true;
      }
      return false;
    };
    const stringHintPath = (...paths: string[]): string | undefined => {
      for (const path of paths) {
        let value: unknown = raw;
        for (const segment of path.split('.')) {
          value = (value && typeof value === 'object' && !Array.isArray(value))
            ? (value as Record<string, unknown>)[segment]
            : undefined;
        }
        if (typeof value === 'string' && value.length > 0) return value;
      }
      return undefined;
    };

    const resolvedSupportsImages = booleanHint('supportsImages', false)
      || booleanHint('supports_vision', false)
      || (booleanHintPath('wafer.capabilities.vision') ?? false)
      // OpenAI/OpenRouter/ZenMux shape: a modality list, not a flag.
      || arrayHasValue(raw.input_modalities, 'image')
      || arrayHasValue(raw.inputModalities, 'image')
      || arrayHasValue(raw.modalities, 'image')
      // OpenRouter nests it: architecture.input_modalities = ["text","image"].
      || arrayHasValuePath('image', 'architecture.input_modalities', 'architecture.inputModalities');
    // Reasoning is the capability a harness gates its thinking selector on, so a
    // provider that publishes it must be believed. ZenMux reports
    // capabilities.reasoning=true for deepseek-v4.1-flash while the router was
    // advertising false, which removed the thinking control from every client
    // that reads /v1/models before offering it.
    //
    // OpenRouter publishes no boolean: it lists `reasoning` / `reasoning_effort`
    // in supported_parameters and `include_reasoning` when the response can carry
    // the text. Reading only booleans left every OpenRouter reasoning model
    // advertised as non-reasoning — and OpenRouter is what most agents default to.
    const resolvedSupportsReasoning = booleanHint('supportsReasoning', false)
      || (booleanHintPath('wafer.capabilities.reasoning') ?? false)
      || (booleanHintPath('capabilities.reasoning') ?? false)
      || (booleanHintPath('capabilities.thinking') ?? false)
      || booleanHint('supports_reasoning', false)
      || booleanHint('supportsReasoningEffort', false)
      || arrayHasValue(raw.supported_parameters, 'reasoning')
      || arrayHasValue(raw.supported_parameters, 'reasoning_effort')
      || arrayHasValue(raw.supportedParameters, 'reasoning')
      || arrayHasValue(raw.supportedParameters, 'reasoning_effort');
    const resolvedSupportsTools = booleanHint('supportsTools', true)
      ?? booleanHintPath('wafer.capabilities.tools')
      ?? true;

    const rawEndpoints = readEndpointsHint(raw as Record<string, unknown>);
    const rawUpstreamName = readUpstreamNameHint(raw as Record<string, unknown>);
    const rawPricingPer1M = readPricingPer1M(raw as Record<string, unknown>);

    if (matchingBaseline) {
      const endpoints = rawEndpoints ?? matchingBaseline.endpoints;
      const upstreamName = rawUpstreamName ?? matchingBaseline.upstreamName;
      const pricingPer1M = rawPricingPer1M ?? matchingBaseline.pricingPer1M;
      const variant = inferModelVariant(modelId, endpoints);
      const baseUrl = providerBaseUrlForBatch(providerName);
      const endpointUrls = resolveEndpointUrls(baseUrl, endpoints);
      const batchEndpoint = resolveBatchEndpointUrl(baseUrl, modelId, endpoints);
      // Live metadata wins over the registry baseline (2026-09-04): a cached
      // context/output value is only kept when upstream publishes none.
      providerModels.push({
        ...matchingBaseline,
        // Identity is the LIVE upstream id (2026-11-12): a baseline lends
        // metadata only. Spreading its `model`/`display` made case/alias twins
        // (`DeepSeek-V4-Pro` vs `deepseek-v4-pro`, `-1017` build variants)
        // collide on the curation key and the fetch dedupe deleted the live
        // row — silently shrinking a provider's catalog on every refresh.
        id: presentedId,
        provider: providerName,
        model: modelId,
        display: providerModelDisplay(providerName, modelId, { variant, batchEndpoint, endpoints }),
        ...(upstreamName ? { upstreamName } : {}),
        ...(endpoints ? { endpoints } : {}),
        ...(endpointUrls ? { endpointUrls } : {}),
        ...(batchEndpoint ? { batchEndpoint } : {}),
        ...(variant ? { variant } : {}),
        ...(pricingPer1M ? { pricingPer1M } : {}),
        contextLength: readContextHint(raw) ?? matchingBaseline.contextLength ?? DEFAULT_CONTEXT_LENGTH,
        outputTokens: readOutputHint(raw) ?? matchingBaseline.outputTokens ?? DEFAULT_OUTPUT_TOKENS,
        supportsImages: resolvedSupportsImages || Boolean(matchingBaseline.supportsImages),
        supportsReasoning: resolvedSupportsReasoning || Boolean(matchingBaseline.supportsReasoning),
        supportsTools: resolvedSupportsTools && (matchingBaseline.supportsTools ?? true)
      });
      continue;
    }

    const rawTier = stringHint('tier') || stringHintPath('wafer.tier');
    const tier = rawTier === 'serverless_only' ? 'paid' : rawTier;
    const variant = inferModelVariant(modelId, rawEndpoints);
    const baseUrl = providerBaseUrlForBatch(providerName);
    const endpointUrls = resolveEndpointUrls(baseUrl, rawEndpoints);
    const batchEndpoint = resolveBatchEndpointUrl(baseUrl, modelId, rawEndpoints);

    providerModels.push({
      id: presentedId,
      provider: providerName,
      model: modelId,
      display: providerModelDisplay(providerName, modelId, { variant, batchEndpoint, endpoints: rawEndpoints }),
      ...(rawUpstreamName ? { upstreamName: rawUpstreamName } : {}),
      ...(rawEndpoints ? { endpoints: rawEndpoints } : {}),
      ...(endpointUrls ? { endpointUrls } : {}),
      ...(batchEndpoint ? { batchEndpoint } : {}),
      ...(variant ? { variant } : {}),
      ...(rawPricingPer1M ? { pricingPer1M: rawPricingPer1M } : {}),
      contextLength: readContextHint(raw) ?? DEFAULT_CONTEXT_LENGTH,
      outputTokens: readOutputHint(raw) ?? DEFAULT_OUTPUT_TOKENS,
      tier,
      sourceUrl: stringHint('sourceUrl'),
      supportsTools: resolvedSupportsTools,
      supportsImages: resolvedSupportsImages,
      supportsCache: booleanHint('supportsCache', false),
      supportsReasoning: resolvedSupportsReasoning
    });
  }

  return providerModels;
}

export type LiveModelSource = 'live' | 'registry' | 'catalog';

export interface LiveModelsResult {
  models: Array<{ id: string; object: string; owned_by: string }>;
  source: LiveModelSource;
  note?: string;
}

/**
 * Curated registry for providers with no /models API: factual registry
 * rows unioned with verified additions (see provider-model-registries.ts).
 */
function providerRegistryModels(
  providerName: string,
  options?: { includeCache?: boolean }
): LiveModelsResult['models'] {
  const includeCache = options?.includeCache !== false;
  const seen = new Set<string>();
  const out: LiveModelsResult['models'] = [];
  const push = (id: string, extra: Record<string, unknown> = {}) => {
    const normalized = String(id || '').trim();
    if (!normalized) return;
    const dedupeKey = normalized.toLowerCase();
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    out.push({ id: normalized, object: 'model', owned_by: providerName, ...extra });
  };
  for (const entry of PROVIDER_MODEL_REGISTRY[providerName] || []) {
    push(entry.id, {
      contextLength: entry.contextLength,
      outputTokens: entry.outputTokens,
      supportsTools: entry.supportsTools,
      supportsImages: entry.supportsImages,
      supportsCache: entry.supportsCache,
      supportsReasoning: entry.supportsReasoning,
      tier: entry.tier,
      sourceUrl: entry.sourceUrl
    });
  }
  if (includeCache) {
    for (const model of rawProviderCacheModels(providerName)) {
      push(model.model);
    }
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

/**
 * Resolve a provider's discoverable model list. Always reports an honest
 * `source` so the UI can distinguish a real live fetch from a curated
 * registry (no upstream list API) or the curated registry catalog
 * (live fetch failed / no key). Never throws.
 */
async function fetchLiveProviderModels(providerName: string): Promise<LiveModelsResult> {
  if (providerName === 'ollama') {
    const mod = await import('./providers/ollama');
    return { models: await mod.fetchLiveOllamaModels(), source: 'live' };
  }

  const staticProvider = STATIC_SPECIALIZED_PROVIDERS[providerName];
  if (staticProvider?.getModels) {
    return { models: await staticProvider.getModels(), source: 'live' };
  }

  try {
    const mod = await import(`./providers/${providerName}`);
    const provider = mod.default || mod;
    if (provider?.getModels) {
      return { models: await provider.getModels(), source: 'live' };
    }
  } catch {
    // Fall through to generic upstream loader.
  }

  const summary = getProviderSummary(providerName);
  if (!summary) {
    return { models: [], source: 'catalog', note: `Unknown provider: ${providerName}` };
  }

  const registryOnly = providerHasNoLiveModelList(summary.name);
  const registryResult = (note: string): LiveModelsResult => ({
    models: providerRegistryModels(summary.name),
    source: 'registry',
    note
  });
  const catalogResult = (models: LiveModelsResult['models'], note?: string): LiveModelsResult => ({
    models,
    source: 'catalog',
    note
  });

  if (registryOnly) {
    return registryResult(
      `${summary.name} publishes no models-list API — curated registry (catalog rows + verified additions).`
    );
  }

  const key = keyStore[summary.name] || providerEnvKeyValue(summary.keyEnvVar);
  const isLocalService = isLocalLoopbackProvider(providerName);
  const isOpenCatalogProvider = summary.name === 'wafer-serverless' || summary.name === 'commandcode';

  if (!key && !isLocalService && !isOpenCatalogProvider) {
    return catalogResult(
      providerRegistryModels(summary.name),
      'No API key saved — showing curated registry catalog.'
    );
  }

  try {
    const url = providerBaseUrl(summary);
    const headers: Record<string, string> = {};
    if (key) {
      headers.Authorization = `Bearer ${key}`;
    }
    let response = await safeFetch(`${url}/models`, {
      headers,
      signal: AbortSignal.timeout(6000)
    });

    // Public catalog fallback (2026-09-18): providers like wafer-serverless,
    // commandcode, openrouter, and zenmux publish public, unauthenticated /models
    // catalogs. If an invalid or ambient test key in the environment returns
    // 401/403, retry without Authorization header before giving up.
    if (!response.ok && (response.status === 401 || response.status === 403) && key && (isOpenCatalogProvider || summary.name === 'openrouter' || summary.name === 'zenmux')) {
      try {
        const publicResponse = await safeFetch(`${url}/models`, {
          signal: AbortSignal.timeout(6000)
        });
        if (publicResponse.ok) {
          response = publicResponse;
        }
      } catch {
        // Retain original response
      }
    }

    if (response.ok) {
      const data = await response.json();
      const list = Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data?.models)
          ? data.models
          : Array.isArray(data)
            ? data
            : [];
      const models = list
        .filter((model: any) => typeof (model?.id ?? model?.name ?? model?.model) === 'string')
        .map((model: any) => {
          // Metadata passthrough (2026-09-04): keep context/output hints the
          // upstream includes (context_length, max_output_tokens, …) so the
          // catalog shows real per-provider limits instead of defaults.
          const id = String(model.id ?? model.name ?? model.model).trim();
          return { ...model, id, object: 'model', owned_by: summary.name };
        });
      if (models.length > 0) {
        return { models, source: 'live' };
      }
      return catalogResult(
        providerRegistryModels(summary.name),
        `Upstream /models returned no recognizable model list — showing curated registry catalog.`
      );
    }

    if (!key && !isLocalService) {
      return catalogResult(
        providerRegistryModels(summary.name),
        'No API key saved — showing curated registry catalog.'
      );
    }

    return catalogResult(
      providerRegistryModels(summary.name),
      `Upstream /models fetch failed (HTTP ${response.status}) — showing curated registry catalog.`
    );
  } catch (error: any) {
    if (!key && !isLocalService) {
      return catalogResult(
        providerRegistryModels(summary.name),
        'No API key saved — showing curated registry catalog.'
      );
    }
    console.error(`Failed to fetch models from endpoint for provider ${providerName}:`, error);
    return catalogResult(
      rawProviderCacheModels(summary.name).map((model) => ({
        id: model.model,
        object: 'model',
        owned_by: summary.name
      })),
      `Upstream /models fetch failed (${error?.message || 'network error'}) — showing curated registry catalog.`
    );
  }
}

export interface ProviderEndpointRefreshSummary {
  provider: string;
  count: number;
  source: LiveModelSource | 'error';
  ok: boolean;
  note?: string;
}

export interface QueryProviderEndpointsResult {
  models: ProviderModel[];
  providerResults: ProviderEndpointRefreshSummary[];
  connectedOnly: boolean;
}

function isUpstreamFetchFailureNote(note?: string): boolean {
  return typeof note === 'string' && note.startsWith('Upstream /models');
}

async function queryProviderEndpoints(
  options?: { connectedOnly?: boolean }
): Promise<QueryProviderEndpointsResult> {
  const connectedOnly = Boolean(options?.connectedOnly);
  const allProviders = allProviderSummaries();
  const providers = connectedOnly
    ? allProviders.filter((providerSummary) => providerHasConfiguredKey(providerSummary.name))
    : allProviders;

  const settled = await Promise.all(
    providers.map(async (providerSummary): Promise<{ models: ProviderModel[]; summary: ProviderEndpointRefreshSummary }> => {
      try {
        const fetched = await withTimeout(
          fetchProviderEndpointModels(providerSummary.name),
          PROVIDER_ENDPOINT_REFRESH_TIMEOUT_MS,
          `Provider ${providerSummary.name} model refresh timed out after ${PROVIDER_ENDPOINT_REFRESH_TIMEOUT_MS / 1000}s`
        );
        const upstreamFailed = fetched.source === 'catalog' && isUpstreamFetchFailureNote(fetched.note);
        const hasCachedSection = endpointModelsCache.some((model) => model.provider === providerSummary.name);
        // Never overwrite an already-populated cache section with a degraded
        // static fallback when a connected upstream temporarily errors out.
        const preserveExistingCache = upstreamFailed && hasCachedSection;
        const modelsToMerge = preserveExistingCache ? [] : fetched.models;
        const note = fetched.note ? sanitizeDiagnosticText(fetched.note) : undefined;
        return {
          models: modelsToMerge,
          summary: {
            provider: providerSummary.name,
            count: preserveExistingCache
              ? endpointModelsCache.filter((model) => model.provider === providerSummary.name).length
              : fetched.models.length,
            source: fetched.source,
            ok: !upstreamFailed,
            ...(note ? { note } : {})
          }
        };
      } catch (err: any) {
        const errorText = sanitizeDiagnosticText(String(err?.message || err || 'Refresh failed'));
        console.error(`Error querying models for provider ${providerSummary.name}:`, errorText);
        return {
          models: [],
          summary: {
            provider: providerSummary.name,
            count: endpointModelsCache.filter((model) => model.provider === providerSummary.name).length,
            source: 'error',
            ok: false,
            note: errorText
          }
        };
      }
    })
  );

  return {
    models: settled.flatMap((entry) => entry.models),
    providerResults: settled.map((entry) => entry.summary),
    connectedOnly
  };
}

async function queryAllProviderEndpoints(): Promise<ProviderModel[]> {
  const result = await queryProviderEndpoints({ connectedOnly: false });
  return result.models;
}

const PROVIDER_ENDPOINT_REFRESH_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/** Fetch one provider's live model list mapped to catalog shape, deduped by curation key. */
export interface ProviderEndpointFetch {
  models: ProviderModel[];
  source: LiveModelSource;
  note?: string;
}

async function fetchProviderEndpointModels(providerName: string): Promise<ProviderEndpointFetch> {
  const { models: rawModels, source, note } = await fetchLiveProviderModels(providerName);
  const mapped = mapLiveRawModelsToCatalog(providerName, rawModels);
  // Registry superset (2026-09-04): registry-only entries (e.g. GitHub
  // Copilot's VS Code `auto` model, which the live /models list omits) stay
  // selectable even when the upstream list doesn't advertise them. For live
  // fetches, do NOT re-inject stale previously-cached live rows so retired
  // upstream models drop out cleanly on refresh.
  const liveModelNames = new Set(mapped.map((model) => model.model));
  const registryExtra = providerRegistryModels(providerName, { includeCache: source !== 'live' })
    .filter((raw) => !liveModelNames.has(String(raw.id)))
    .map((raw) => mapLiveRawModelsToCatalog(providerName, [raw])[0])
    .filter(Boolean);
  mapped.push(...registryExtra);
  const seen = new Set<string>();
  const deduped: ProviderModel[] = [];
  for (const model of mapped) {
    const key = endpointModelCurationKey(model);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(model);
  }
  return { models: deduped, source, note };
}

/** Replace one provider's section of the endpoint cache, preserving all other providers. */
function mergeProviderEndpointModels(providerName: string, models: ProviderModel[]): void {
  const others = endpointModelsCache.filter((model) => model.provider !== providerName);
  endpointModelsCache = [...others, ...models].sort((a, b) =>
    a.provider === b.provider
      ? a.model.localeCompare(b.model)
      : a.provider.localeCompare(b.provider)
  );
  reconcileOverrideMetadataFromCache(providerName, models);
}

/**
 * Bring persisted per-provider overrides in line with a fresh discovery.
 *
 * `effectiveProviderModels` prefers `modelStore` (the `provider-models.json`
 * override store) over the endpoint cache, so an override row shadows the cache
 * for as long as it exists. Refreshing only wrote the cache, which meant a
 * provider's advertised capabilities could NEVER be corrected once an override
 * had been persisted: the store kept whatever booleans it was created with.
 *
 * That is how OpenRouter's `deepseek/deepseek-v4.1-flash-1017` reported
 * reasoning=false through /v1/models while the freshly refreshed cache row said
 * true — the 538-row override block simply outlived every capability fix.
 *
 * Only the fields discovery actually answers for are copied: identity keys stay
 * as the operator's store had them, and an explicit boolean in a newer discovery
 * wins over a stale one. Nothing is invented; a model the refresh did not return
 * keeps its existing override untouched.
 */
function reconcileOverrideMetadataFromCache(providerName: string, discovered: ProviderModel[]): void {
  const overrides = modelStore[providerName];
  if (!Array.isArray(overrides) || overrides.length === 0) return;
  if (discovered.length === 0) return;

  const byModel = new Map(discovered.map((model) => [model.model, model]));
  let changed = false;

  for (const override of overrides) {
    const fresh = byModel.get(override.model);
    if (!fresh) continue;

    // Context/output: take the live ceiling when discovery published one.
    if (fresh.contextLength > 0 && fresh.contextLength !== override.contextLength) {
      override.contextLength = fresh.contextLength;
      changed = true;
    }
    if (fresh.outputTokens > 0 && fresh.outputTokens !== override.outputTokens) {
      override.outputTokens = fresh.outputTokens;
      changed = true;
    }
    // Capabilities: a true must never be lost to a stale false, because that is
    // what hides a harness's thinking or vision control.
    for (const key of ['supportsTools', 'supportsImages', 'supportsCache', 'supportsReasoning'] as const) {
      if (fresh[key] === true && override[key] !== true) {
        override[key] = true;
        changed = true;
      }
    }
    if (fresh.display && override.display !== fresh.display) {
      override.display = fresh.display;
      changed = true;
    }
    if (fresh.upstreamName && override.upstreamName !== fresh.upstreamName) {
      override.upstreamName = fresh.upstreamName;
      changed = true;
    }
    if (fresh.endpoints && JSON.stringify(override.endpoints) !== JSON.stringify(fresh.endpoints)) {
      override.endpoints = fresh.endpoints;
      changed = true;
    }
    if (fresh.endpointUrls && JSON.stringify(override.endpointUrls) !== JSON.stringify(fresh.endpointUrls)) {
      override.endpointUrls = fresh.endpointUrls;
      changed = true;
    }
    if (fresh.batchEndpoint && override.batchEndpoint !== fresh.batchEndpoint) {
      override.batchEndpoint = fresh.batchEndpoint;
      changed = true;
    }
    if (fresh.variant && override.variant !== fresh.variant) {
      override.variant = fresh.variant;
      changed = true;
    }
    if (fresh.pricingPer1M && JSON.stringify(override.pricingPer1M) !== JSON.stringify(fresh.pricingPer1M)) {
      override.pricingPer1M = fresh.pricingPer1M;
      changed = true;
    }
  }

  if (!changed) return;
  try {
    persistProviderModels();
    console.log(`[catalog] Reconciled ${providerName} override metadata from the refreshed catalog.`);
  } catch (error: any) {
    console.error(
      '[catalog] Failed to persist reconciled provider overrides:',
      sanitizeDiagnosticText(String(error?.message || error))
    );
  }
}

/**
 * Record which providers the operator has deliberately emptied through an
 * explicit curation write.
 *
 * (2026-09-19) A provider with zero curated keys used to be indistinguishable
 * from a provider that had never been seeded at all, so any later
 * `ensureCurationDefaultsForCache()` call re-populated its entire catalog and
 * silently undid a deliberate deselect. Tracking the operator's clears lets
 * bootstrap seeding skip those providers. Re-selecting any model of a provider
 * clears the mark, so the provider becomes seedable again.
 */
function reconcileOperatorClearedProviders(previousKeys: string[], nextKeys: string[]): void {
  const providersOf = (keys: string[]) =>
    new Set(keys.map((key) => key.split('::')[0]).filter(Boolean));
  const before = providersOf(previousKeys);
  const after = providersOf(nextKeys);
  const cleared = new Set(modelSourceConfig.operatorClearedProviders);
  for (const provider of before) {
    if (!after.has(provider)) cleared.add(provider);
  }
  for (const provider of after) {
    cleared.delete(provider);
  }
  modelSourceConfig.operatorClearedProviders = Array.from(cleared).sort();
}

/**
 * First-fetch seeding: pre-check (select) every discovered model that already
 * exists in the curated toggle-store catalog so serving continuity is kept.
 * Providers that already have any selection are left untouched, as are
 * providers the operator has explicitly cleared.
 */
function seedCurationDefaultsForProvider(providerName: string, models: ProviderModel[]): number {
  if (modelSourceConfig.operatorClearedProviders.includes(providerName)) return 0;
  const existing = new Set(modelSourceConfig.curatedEndpointModelKeys);
  if (models.some((model) => existing.has(endpointModelCurationKey(model)))) return 0;
  const catalogModels = new Set(
    rawProviderCacheModels(providerName).map((model) => model.model)
  );
  let seeded = 0;
  for (const model of models) {
    if (!catalogModels.has(model.model)) continue;
    const key = endpointModelCurationKey(model);
    if (existing.has(key)) continue;
    existing.add(key);
    seeded++;
  }
  if (seeded > 0) {
    modelSourceConfig.curatedEndpointModelKeys = Array.from(existing).slice(0, 5000);
    persistModelSourceConfig();
  }
  return seeded;
}

/** Seed curation defaults for every provider in the endpoint cache (all-providers refresh). */
function ensureCurationDefaultsForCache(): void {
  const providers = Array.from(new Set(endpointModelsCache.map((model) => model.provider)));
  for (const provider of providers) {
    seedCurationDefaultsForProvider(
      provider,
      endpointModelsCache.filter((model) => model.provider === provider)
    );
  }
}

const CURATION_BACKUP_DIR = path.join(path.dirname(MODEL_SOURCE_CONFIG_PATH), 'curation-backups');
const MAX_CURATION_BACKUPS_PER_PROVIDER = 25;

/**
 * Before a bulk auto-off wipes a provider's toggle selection, snapshot the
 * removed keys to curation-backups/ (rolling window of 25 per provider) so a
 * carefully built selection is never unrecoverable.
 */
function snapshotProviderCurationBackup(providerName: string, removedKeys: string[]): void {
  try {
    fs.mkdirSync(CURATION_BACKUP_DIR, { recursive: true, mode: 0o700 });
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    const payload = {
      provider: providerName,
      createdAt: now.toISOString(),
      keyCount: removedKeys.length,
      keys: removedKeys
    };
    fs.writeFileSync(
      path.join(CURATION_BACKUP_DIR, `curation-${providerName}-${stamp}.json`),
      `${JSON.stringify(payload, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 }
    );
    const entries = fs.readdirSync(CURATION_BACKUP_DIR)
      .filter((name) => name.startsWith(`curation-${providerName}-`) && name.endsWith('.json'))
      .sort();
    const excess = entries.length - MAX_CURATION_BACKUPS_PER_PROVIDER;
    for (const name of entries.slice(0, Math.max(0, excess))) {
      fs.unlinkSync(path.join(CURATION_BACKUP_DIR, name));
    }
  } catch (error: any) {
    console.error('[catalog] Failed to snapshot curation backup:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

/**
 * Off-by-default curation (2026-08-22): a user-triggered refresh or key-save
 * discovery toggles every known model of the provider OFF so the operator
 * selects the few they actually serve instead of untoggling hundreds. The
 * provider's prior selection is snapshotted before clearing. Returns how
 * many keys were turned off.
 */
function deselectProviderCurationKeys(providerName: string): number {
  const prefix = `${providerName}::`;
  const previous = modelSourceConfig.curatedEndpointModelKeys.filter((key) => key.startsWith(prefix));
  if (previous.length === 0) return 0;
  snapshotProviderCurationBackup(providerName, previous);
  const previousAll = modelSourceConfig.curatedEndpointModelKeys;
  modelSourceConfig.curatedEndpointModelKeys = modelSourceConfig.curatedEndpointModelKeys
    .filter((key) => !key.startsWith(prefix));
  // Off-by-default is an intentional empty state: mark the provider so a later
  // bootstrap seeding pass cannot undo it.
  reconcileOperatorClearedProviders(previousAll, modelSourceConfig.curatedEndpointModelKeys);
  persistModelSourceConfig();
  return previous.length;
}

/**
 * Snapshot the ENTIRE curated list before a bulk replacement write so any
 * mass-shrink (the 2026-09-04 catalog-wipe class of incident) is recoverable.
 */
function snapshotFullCurationBackup(reason: string): void {
  try {
    fs.mkdirSync(CURATION_BACKUP_DIR, { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const payload = {
      provider: '__full__',
      reason: sanitizeDiagnosticText(reason).slice(0, 120),
      createdAt: new Date().toISOString(),
      keyCount: modelSourceConfig.curatedEndpointModelKeys.length,
      keys: [...modelSourceConfig.curatedEndpointModelKeys]
    };
    fs.writeFileSync(
      path.join(CURATION_BACKUP_DIR, `curation-full-${stamp}.json`),
      `${JSON.stringify(payload, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 }
    );
  } catch (error: any) {
    console.error('[catalog] Failed to snapshot full curation backup:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

const CURATION_GUARD_MIN_SIZE = 10;
const CURATION_GUARD_SHRINK_RATIO = 0.9;

/**
 * Curation merge guard: evaluate a proposed replacement of the curated list.
 * A replacement that drops >= CURATION_GUARD_SHRINK_RATIO of the current
 * selection (with a meaningful starting size) is treated as a probable
 * accident — the caller must pass an explicit force flag to apply it.
 */
function evaluateCurationShrink(nextKeys: string[]): {
  blocked: boolean;
  removedCount: number;
  removedKeys: string[];
  currentCount: number;
  nextCount: number;
} {
  const current = modelSourceConfig.curatedEndpointModelKeys;
  const next = new Set(nextKeys);
  const removedKeys = current.filter((key) => !next.has(key));
  const removedCount = removedKeys.length;
  const ratio = current.length === 0 ? 0 : removedCount / current.length;

  // Single-provider curation protection:
  // When an operator clears or trims a single provider (e.g. OpenRouter with 400+
  // models) while other providers remain active in the curated catalog, this is a
  // targeted provider selection, NOT an accidental whole-catalog wipe.
  const providersBefore = new Set(current.map((k) => k.split('::')[0]).filter(Boolean));
  const removedProviders = new Set(removedKeys.map((k) => k.split('::')[0]).filter(Boolean));
  const remainingProviders = new Set(nextKeys.map((k) => k.split('::')[0]).filter(Boolean));

  const isSingleProviderEdit = providersBefore.size > 1
    && removedProviders.size === 1
    && remainingProviders.size >= 1;

  const blocked = !isSingleProviderEdit
    && current.length >= CURATION_GUARD_MIN_SIZE
    && removedCount >= CURATION_GUARD_MIN_SIZE
    && ratio >= CURATION_GUARD_SHRINK_RATIO;
  return { blocked, removedCount, removedKeys, currentCount: current.length, nextCount: nextKeys.length };
}

/** Deselect every provider present in the endpoint cache (Refresh All path). */
function deselectAllProviderCurationKeys(): number {
  let deselected = 0;
  const providers = Array.from(new Set(endpointModelsCache.map((model) => model.provider)));
  for (const providerName of providers) {
    deselected += deselectProviderCurationKeys(providerName);
  }
  return deselected;
}

/**
 * Refresh a single provider's endpoint-model cache section: fetch live,
 * merge into the cache, persist, and toggle the provider's models off —
 * refresh/key-save discovery is off-by-default (2026-08-22); the source
 * catalog stays fully toggleable.
 */
async function refreshProviderEndpointModels(providerName: string, options?: { preserveCuration?: boolean }): Promise<{
  models: ProviderModel[];
  deselectedCount: number;
  source: LiveModelSource;
  note?: string;
}> {
  const fetched = await withTimeout(
    fetchProviderEndpointModels(providerName),
    PROVIDER_ENDPOINT_REFRESH_TIMEOUT_MS,
    `Provider ${providerName} model refresh timed out after ${PROVIDER_ENDPOINT_REFRESH_TIMEOUT_MS / 1000}s`
  );
  mergeProviderEndpointModels(providerName, fetched.models);
  reconcileRegistryMetadata({ persist: false });
  persistEndpointModelsCache();
  // preserveCuration (2026-09-04): automated re-checks (PQC resync, fallback
  // import heal) must never wipe the operator's curated selection — only the
  // explicit operator-triggered refresh path keeps the bulk-off behavior.
  const deselectedCount = options?.preserveCuration
    ? 0
    : deselectProviderCurationKeys(providerName);
  // New discoveries are HIDDEN by default (operator decision 2026-11-12,
  // plan §4.2, retiring the 2026-09-04 auto-curation contract): a model that
  // appears upstream lands in the catalog view unchecked and reaches tools
  // only when the operator toggles it on. Explicit admissions (custom-editor
  // upserts, registered local backends) still pre-check themselves.
  const refreshedModels = endpointModelsCache.filter((model) => model.provider === providerName);
  return { models: refreshedModels.length > 0 ? refreshedModels : fetched.models, deselectedCount, source: fetched.source, note: fetched.note };
}

// ── Config round-trip re-check (2026-09-04) ────────────────────────────────
// After PQC keys sync on a new machine, provider models must be re-discovered
// automatically, and models referenced by imported fallback chains must come
// up Available — without the operator re-checking boxes by hand.

const providerRecheckInFlight = new Set<string>();

function fallbackReferencedModelIds(): Set<string> {
  const referenced = new Set<string>();
  for (const route of Object.values(fallbackModelStore)) {
    if (Array.isArray(route?.models)) {
      for (const modelId of route.models) {
        if (typeof modelId === 'string' && modelId.trim()) referenced.add(modelId.trim());
      }
    }
  }
  return referenced;
}

function providerSlugCandidatesForModelId(modelId: string): string[] {
  const candidates: string[] = [];
  for (const summary of allProviderSummaries()) {
    const slug = canonicalProviderSlug(summary.name);
    if (!slug || slug === 'ollama' || isCustomProvider(slug) || isLocalRouterProviderName(slug)) continue;
    if (modelId === slug || modelId.startsWith(`${slug}-`)) candidates.push(slug);
  }
  return candidates;
}

async function recheckProviderCatalog(providerName: string): Promise<void> {
  if (providerRecheckInFlight.has(providerName)) return;
  providerRecheckInFlight.add(providerName);
  try {
    await refreshProviderEndpointModels(providerName, { preserveCuration: true });
    // Auto-curate exactly the models referenced by fallback chains so an
    // imported config comes up Available instead of Unavailable.
    const referenced = fallbackReferencedModelIds();
    const providerModels = effectiveProviderModels(providerName);
    let added = 0;
    for (const model of providerModels) {
      if (!referenced.has(model.id)) continue;
      const key = endpointModelCurationKey(model);
      if (!modelSourceConfig.curatedEndpointModelKeys.includes(key)) {
        modelSourceConfig.curatedEndpointModelKeys.push(key);
        added += 1;
      }
    }
    if (added > 0) {
      modelSourceConfig.curatedEndpointModelKeys.sort();
      persistModelSourceConfig();
      console.log(`[catalog] Re-check auto-curated ${added} fallback-referenced model(s) for ${providerName}.`);
    }
  } catch (error: any) {
    console.warn(`[catalog] Post-sync re-check failed for ${providerName}: ${sanitizeDiagnosticText(String(error?.message || error))}`);
  } finally {
    providerRecheckInFlight.delete(providerName);
  }
}

/**
 * Schedule background catalog re-checks for the given providers (PQC resync,
 * boot, or fallback import). Sequential + staggered so we never hammer every
 * upstream at once; failures are logged, never fatal.
 */
function scheduleProviderRechecks(providerNames: string[], delayMs = 2000): void {
  const providers = Array.from(new Set(providerNames.filter(Boolean)));
  if (providers.length === 0) return;
  const timer = setTimeout(() => {
    void (async () => {
      for (const providerName of providers) {
        await recheckProviderCatalog(providerName);
      }
    })();
  }, delayMs);
  timer.unref?.();
}

/**
 * Config round-trip healer: make every fallback-referenced model resolvable.
 * 1. Models already in the endpoint cache → add their curation keys directly
 *    (this is the "shows Unavailable until re-checked" case).
 * 2. Models missing from the cache → schedule provider re-checks; after each
 *    refresh the auto-curator runs again over the fresh data.
 */
function scheduleRecheckForFallbackReferences(): void {
  const referenced = fallbackReferencedModelIds();
  if (referenced.size === 0) return;

  // Pass 1: direct-curate from whatever the cache already holds.
  let curated = 0;
  for (const model of endpointModelsCache) {
    if (!referenced.has(model.id)) continue;
    const key = endpointModelCurationKey(model);
    if (!modelSourceConfig.curatedEndpointModelKeys.includes(key)) {
      modelSourceConfig.curatedEndpointModelKeys.push(key);
      curated += 1;
    }
  }
  if (curated > 0) {
    modelSourceConfig.curatedEndpointModelKeys.sort();
    persistModelSourceConfig();
    console.log(`[catalog] Auto-curated ${curated} fallback-referenced model(s) from existing cache.`);
  }

  // Pass 2: schedule provider re-checks for referenced ids still missing.
  const cachedIds = new Set(endpointModelsCache.map((model) => model.id));
  const providers = new Set<string>();
  for (const modelId of referenced) {
    if (cachedIds.has(modelId)) continue;
    for (const slug of providerSlugCandidatesForModelId(modelId)) {
      providers.add(slug);
    }
  }
  if (providers.size > 0) {
    console.log(`[catalog] Fallback references missing from catalog; scheduling re-checks for: ${[...providers].join(', ')}`);
    scheduleProviderRechecks([...providers], 1500);
  }
}

type CatalogResolveOptions = {
  provider?: string;
  mode?: 'custom' | 'endpoints';
  live?: boolean;
};

async function resolveCatalogModels(options: CatalogResolveOptions = {}): Promise<ProviderModel[]> {
  const live = Boolean(options.live);
  const providerFilter = canonicalProviderSlug(String(options.provider || '').trim());

  if (live) {
    if (providerFilter) {
      if (isLocalRouterProviderName(providerFilter)) {
        return fallbackModelList();
      }
      const liveResult = await fetchLiveProviderModels(providerFilter);
      return mapLiveRawModelsToCatalog(providerFilter, liveResult.models);
    }
    return modelPresentationList();
  }

  if (providerFilter) {
    if (isLocalRouterProviderName(providerFilter)) {
      return fallbackModelList();
    }
    return effectiveProviderModels(providerFilter);
  }

  return modelPresentationList();
}

function providerCatalogModels(): ProviderModel[] {
  // Serving catalog: curated selection over the toggle store union any
  // persisted per-provider overrides (the custom editor still works; its
  // models are toggles like everything else). Provider alias entries stay
  // distinct (2026-09-04): each alias is separately curatable so the
  // operator can chain the same underlying model across providers/credits.
  const byKey = new Map<string, ProviderModel>();
  for (const model of modelPresentationList()) {
    byKey.set(endpointModelCurationKey(model), model);
  }
  for (const model of endpointModelsCache) {
    const key = endpointModelCurationKey(model);
    if (!byKey.has(key)) byKey.set(key, model);
  }
  // Local loopback backends (llama.cpp/unsloth): registered models stay in
  // the catalog even while the backend is offline (2026-09-07). First-sight
  // keys auto-curate, matching the auto-curate-new-discoveries behavior.
  const loopbackRows = localLoopbackRegisteredModels();
  const newlyCurated: string[] = [];
  for (const model of loopbackRows) {
    const key = endpointModelCurationKey(model);
    byKey.set(key, model);
    if (!modelSourceConfig.curatedEndpointModelKeys.includes(key)) {
      modelSourceConfig.curatedEndpointModelKeys.push(key);
      newlyCurated.push(key);
    }
  }
  if (newlyCurated.length > 0) {
    modelSourceConfig.curatedEndpointModelKeys.sort();
    try {
      persistModelSourceConfig();
      console.log(`[backends] auto-curated ${newlyCurated.length} local backend model(s).`);
    } catch { /* curation persistence is best-effort */ }
  }
  return applyEndpointCuration([...byKey.values()]);
}

/**
 * Decision models are advertised through `/v1/models` so discovery can see
 * them (ainish-rag and any Je v-aware client look for a `jev` id before it
 * probes the decisions routes). Only providers that actually hold a key are
 * advertised — an unkeyed provider is not a serving path.
 */
function decisionModelEntries(): ProviderModel[] {
  const providers = decisionProviderOrder()
    .map((name) => decisionProvider(name))
    .filter((spec): spec is NonNullable<ReturnType<typeof decisionProvider>> => Boolean(spec))
    .filter((spec) => providerHasConfiguredKey(spec.name));
  return advertisedDecisionModels(providers).map((row) => ({
    id: row.id,
    provider: row.provider,
    model: row.canonical,
    display: row.display,
    contextLength: 262144,
    outputTokens: 0,
    supportsTools: false,
    supportsImages: false,
    supportsCache: false,
    supportsReasoning: false,
    // Pinned: served whenever the provider key is configured, regardless of
    // curation toggles or catalog contents.
    alwaysAvailable: true
  }));
}

/**
 * Appends the pinned decision rows to any model list, replacing (not
 * duplicating) a same-id row that a catalog, override, or live discovery may
 * have produced. The decisions catalog is authoritative for these ids.
 */
function withDecisionModels(models: ProviderModel[]): ProviderModel[] {
  const decisions = decisionModelEntries();
  if (decisions.length === 0) return models;
  const pinnedIds = new Set(decisions.map((model) => model.id));
  return [...models.filter((model) => !pinnedIds.has(model.id)), ...decisions];
}

async function discoveryModelList(live = false): Promise<ProviderModel[]> {
  if (live) {
    const upstream = await resolveCatalogModels({ live: true });
    return withDecisionModels([...upstream, ...fallbackModelList()]);
  }
  return withDecisionModels([...providerCatalogModels(), ...fallbackModelList()]);
}

const MODEL_ENTRY_CREATED_TIMESTAMP = Math.floor(Date.now() / 1000);

/**
 * The reasoning dialects one model supports, or an empty list when it has no
 * dial.
 *
 * This is the list a harness renders as a thinking-mode selector. A boolean
 * `capabilities.reasoning` is not enough for that: StarNet (and any client that
 * follows the same convention) reads `reasoningEfforts` / `effort.supported_levels`
 * to build the dropdown. With just a boolean it shows `['none']` — the selector
 * is there but offers nothing but "off", which is exactly the reported symptom.
 *
 * The list comes from `src/provider-policy.ts`, so it names the levels that
 * upstream actually distinguishes. A boolean dialect advertises two states, not
 * five: a dropdown offering "minimal" for a provider that reads a template flag
 * is a control that does nothing when the operator picks it.
 */
function reasoningEffortLevels(model: ProviderModel): string[] {
  // A fallback route aggregates its members: it has a dial when any member does,
  // offering the union because the route re-translates each hop. Its own slug is
  // `local-router`, which names no upstream dialect, so members decide.
  if (model.provider === FALLBACK_PROVIDER_NAME) {
    const route = findFallbackModel(model.model);
    if (!route) return [];
    const members = activeFallbackModels(route)
      .map((step) => findCatalogModel(step) || findProviderModel(step))
      .filter(Boolean) as ProviderModel[];
    const union = new Set<string>();
    for (const member of members) {
      if (!modelSupportsReasoning(member)) continue;
      for (const level of reasoningLevelsFor(member.provider, member.model)) union.add(level);
    }
    return THINKING_LEVEL_ORDER.filter((level) => union.has(level));
  }
  if (!modelSupportsReasoning(model)) return [];
  return reasoningLevelsFor(model.provider, model.model);
}

/**
 * Does this model reason?
 *
 * Two sources, in order: what the provider published, and what our policy knows
 * about the family.
 *
 * The published flag alone was not enough. Only 3 of 1432 curated registry rows
 * carry `supportsReasoning`, so on a live router 40 of 146 models claimed to
 * reason while `pioneer`, `zai`, `antigravity`, `xiaomi-mimo`, `opencode-zen` and
 * most of `kilo`/`nous-portal` claimed they did not — including ids the repo's own
 * facts file records as reasoning. A client that reads `reasoning:false` never
 * renders a thinking control, so the dial underneath was unreachable no matter how
 * correct it was.
 *
 * The policy is authoritative only for providers we hold facts about. A custom
 * provider an operator registered at runtime has no row, and keeps the original
 * contract: believe exactly what it publishes.
 */
function modelSupportsReasoning(model: ProviderModel): boolean {
  if (model.supportsReasoning) return true;
  if (model.provider === FALLBACK_PROVIDER_NAME) {
    const route = findFallbackModel(model.model);
    if (!route) return false;
    return activeFallbackModels(route).some((step) => {
      const member = findCatalogModel(step) || findProviderModel(step);
      return member ? modelSupportsReasoning(member) : false;
    });
  }
  // Only a positive FAMILY fact may overrule a stale flag. A gateway's
  // provider-level default says "this endpoint accepts an effort parameter", not
  // "every model here reasons" — `meta-llama/llama-3.3-70b` on Kilo must not
  // claim a dial because Kilo also serves GLM.
  return modelMatchesReasoningFamily(model.provider, model.model);
}

/** True when this model reaches a provider that caches, by whatever mechanism. */
function modelCachesPrompt(model: ProviderModel): boolean {
  if (model.provider === FALLBACK_PROVIDER_NAME) {
    const route = findFallbackModel(model.model);
    if (!route) return false;
    return activeFallbackModels(route).some((step) => {
      const member = findCatalogModel(step) || findProviderModel(step);
      if (!member) return false;
      return resolveCachingPolicy(member.provider, member.model).mechanism !== 'none';
    });
  }
  return resolveCachingPolicy(model.provider, model.model).mechanism !== 'none';
}

function openAIModelEntry(model: ProviderModel) {
  const effortLevels = reasoningEffortLevels(model);
  const defaultLevel = model.provider === FALLBACK_PROVIDER_NAME
    ? (model.servingModel?.defaultReasoningLevel || 'medium')
    : resolveReasoningPolicy(model.provider, model.model).defaultLevel;
  const variant = model.variant ?? inferModelVariant(model.model, model.endpoints);
  const batchOnly = isBatchOnlyEndpointList(model.endpoints) || variant === 'batch';
  const baseUrl = providerBaseUrlForBatch(model.provider);
  const endpointUrls = model.endpointUrls ?? resolveEndpointUrls(baseUrl, model.endpoints);
  const batchEndpoint = model.batchEndpoint
    ?? resolveBatchEndpointUrl(baseUrl, model.model, model.endpoints);
  return {
    id: model.id,
    object: 'model',
    created: MODEL_ENTRY_CREATED_TIMESTAMP,
    owned_by: model.provider,
    display_name: model.display,
    ...(model.upstreamName ? { upstream_name: model.upstreamName } : {}),
    ...(variant ? { variant } : {}),
    ...(model.endpoints ? { endpoints: model.endpoints } : {}),
    ...(endpointUrls ? { endpoint_urls: endpointUrls } : {}),
    ...(batchEndpoint ? { batch_endpoint: batchEndpoint } : {}),
    ...(model.pricingPer1M ? { pricing_per_1m: model.pricingPer1M } : {}),
    ...(model.servingModel ? { serving_model: model.servingModel } : {}),
    context_length: model.contextLength,
    max_input_tokens: modelMaxInputTokens(model),
    max_output_tokens: modelMaxOutputTokens(model),
    capabilities: {
      toolCalling: model.supportsTools,
      imageInput: modelSupportsImages(model),
      // `caching` reports whether a cache exists at all, which is a different
      // question from whether this proxy can mark a breakpoint. Reporting the
      // per-model registry flag made 142 of 146 live models claim "no caching"
      // while the upstream was caching them anyway.
      caching: modelCachesPrompt(model),
      // `reasoning` reports the CAPABILITY (does this model produce reasoning?),
      // which is what a client reads to decide whether to show thinking output at
      // all. Whether a level can be SELECTED is the separate `reasoningEfforts`
      // dial below — a model that reasons but exposes no request field (every
      // `cursor-*` row bakes effort into its id) is truthfully reported as
      // reasoning-capable with no dial.
      //
      // The published per-model flag is unreliable: only 3 of 1432 curated
      // registry rows carry it, so this must consult the policy's family facts or
      // a live model reports `reasoning:false` while carrying a working dial.
      reasoning: modelSupportsReasoning(model),
      // Mirrored inside capabilities as well: xAI-shaped clients look here.
      ...(effortLevels.length > 0 ? { reasoning_effort: effortLevels } : {}),
      // Typed decision models are served by /api/alpha/decisions, never chat.
      decisions: isDecisionModelId(model.model) || isDecisionModelId(model.id),
      // Batch-only models (:batch / endpoints:["/api/v1/batches"]) are async only.
      sync_chat: !batchOnly
    },
    // Top-level declared dial (StarNet's `reasoningEfforts`) plus the vendor
    // `effort.supported_levels` block it also reads. Both are the same list, so a
    // client that reads either one gets a working selector. Absent entirely when
    // the model has no dial, because an empty list would be read as "declared off".
    ...(effortLevels.length > 0
      ? {
          reasoningEfforts: effortLevels,
          effort: { supported_levels: effortLevels, default_level: defaultLevel },
          defaultReasoningLevel: defaultLevel
        }
      : {})
  };
}

function activeProviderModelList(): ProviderModel[] {
  return providerCatalogModels();
}

/**
 * True when a provider can be called at all: it either holds a resolved API key or
 * authenticates through OAuth. Providers that are catalogued but unkeyed would only fail
 * with a "…_API_KEY is not set" provider_config error, so callers choose another.
 */
function providerIsCallable(providerName: string): boolean {
  if (!providerName) return false;
  if (keyStore[providerName]) return true;
  if (isOAuthProviderName(providerName)) return true;
  return false;
}

/**
 * Every target that could serve `modelName`, most-preferred first.
 *
 * A model id is not unique across providers: `openai/text-embedding-3-small` is catalogued under
 * both `nous-portal` and `zenmux`. `resolveModelTarget` returns the first match, which may be a
 * provider with no key, and that single failure used to end the request. Embeddings are
 * provider-agnostic, so the caller deserves the remaining candidates instead of one dead one.
 */
function resolveEmbeddingTargets(modelName: string): ModelTarget[] {
  const presented = resolveModelTarget(modelName);
  if (!presented) return [];

  // A provider-qualified id (`zenmux/openai/...`) names exactly one target; respect it.
  const [head, ...rest] = modelName.split('/');
  if (rest.length > 0 && canonicalProviderSlug(head) === presented.providerName) {
    return [presented];
  }

  const lookup = resolveGatewayPresentedLegacyId(stripOllamaLatestSuffix(modelName.trim()));
  const seen = new Set<string>([`${presented.providerName}::${presented.actualModel}`]);
  const targets: ModelTarget[] = [presented];
  for (const model of allCatalogModels()) {
    if (!providerModelAliases(model).has(lookup)) continue;
    const key = `${model.provider}::${model.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ providerName: model.provider, actualModel: model.model, presentedModel: model.id });
  }

  // Callable providers first, preserving catalog order inside each group, so an unkeyed
  // duplicate never shadows a provider that can actually answer.
  const callable = targets.filter((t) => providerIsCallable(t.providerName));
  const restTargets = targets.filter((t) => !providerIsCallable(t.providerName));
  return [...callable, ...restTargets];
}

function resolveModelTarget(modelName: string): ModelTarget | null {
  const configuredModel = findProviderModel(modelName) || findCatalogModel(modelName);
  if (modelName.includes('mock')) {
    let summaries = 'THREW';
    try { summaries = String(catalogProviderSummaries().map((p2) => p2.name).length); } catch (e: any) { summaries = `threw: ${e?.message}`; }
    console.error(`[debug2] configured=${JSON.stringify(configuredModel)} summariesCount=${summaries}`);
  }
  if (configuredModel) {
    return {
      providerName: configuredModel.provider,
      actualModel: configuredModel.model,
      presentedModel: configuredModel.id
    };
  }

  const [rawProviderName, ...actualModelParts] = modelName.split('/');
  const actualModel = actualModelParts.join('/');
  if (rawProviderName && actualModel) {
    return {
      providerName: canonicalProviderSlug(rawProviderName),
      actualModel
    };
  }

  for (const provider of catalogProviderSummaries()) {
    const prefix = providerPresentationPrefix(provider.name);
    if (prefix && modelName.startsWith(prefix + '-')) {
      return {
        providerName: provider.name,
        actualModel: modelName.slice(prefix.length + 1)
      };
    }
    if (modelName.startsWith(provider.name + '-')) {
      return {
        providerName: provider.name,
        actualModel: modelName.slice(provider.name.length + 1)
      };
    }
  }

  return null;
}

export type FallbackServingSource =
  | 'last_served'
  | 'first_runnable'
  | 'last_pass_recovery'
  | 'configured_head'
  | 'empty';

export type FallbackServingSummary = {
  id: string;
  provider: string;
  model: string;
  display_name: string;
  upstream_name?: string;
  variant?: ModelVariantKind;
  context_length: number;
  max_input_tokens: number;
  max_output_tokens: number;
  pricing_per_1m?: ModelPricingPer1M;
  capabilities: {
    toolCalling: boolean;
    imageInput: boolean;
    caching: boolean;
    reasoning: boolean;
    reasoning_effort?: string[];
  };
  reasoningEfforts?: string[];
  defaultReasoningLevel?: string;
  source: FallbackServingSource;
  served_at?: string;
};

type FallbackServingRecord = {
  routeId: string;
  modelId: string;
  provider: string;
  actualModel: string;
  servedAt: number;
  /** Active chain prefix strictly ahead of `modelId` when it last answered. */
  prefixBeforeModel: string[];
  /** Quarantined members ahead of `modelId` at `servedAt` with their cooldown expiry. */
  quarantinedAhead: Array<{ modelId: string; until: number }>;
  /** `healthRegistry.clearEpoch` snapshot at `servedAt` so park clears immediately invalidate. */
  healthClearEpoch: number;
};

export type ResolvedFallbackServingTarget = {
  routeId: string;
  stepId: string | null;
  spec: ProviderModel | null;
  source: FallbackServingSource;
  servedAt: number | null;
};

/** Bounded in-memory tracker of the last answering model per fallback route. */
const fallbackServingState = new Map<string, FallbackServingRecord>();

export function clearFallbackServingState(routeId?: string): void {
  if (routeId) {
    fallbackServingState.delete(normalizeFallbackRouteId(routeId));
    return;
  }
  fallbackServingState.clear();
}

function pruneFallbackServingState(): void {
  const validRoutes = new Set(Object.keys(fallbackModelStore).map((id) => normalizeFallbackRouteId(id)));
  for (const key of fallbackServingState.keys()) {
    if (!validRoutes.has(key)) fallbackServingState.delete(key);
  }
}

export function recordFallbackServingModel(
  routeId: string,
  stepModelId: string,
  providerName: string,
  actualModel: string,
  at: number = Date.now()
): void {
  const normalizedRouteId = normalizeFallbackRouteId(routeId);
  const route = findFallbackModel(normalizedRouteId);
  if (!route) return;
  const active = activeFallbackModels(route);
  const idx = active.indexOf(stepModelId);
  const prefixBeforeModel = idx > 0 ? active.slice(0, idx) : [];
  const quarantinedAhead: Array<{ modelId: string; until: number }> = [];
  for (const aheadId of prefixBeforeModel) {
    const verdict = healthRegistry.mayAttempt(normalizedRouteId, aheadId);
    if (!verdict.allowed) {
      quarantinedAhead.push({ modelId: aheadId, until: verdict.until });
    }
  }
  fallbackServingState.set(normalizedRouteId, {
    routeId: normalizedRouteId,
    modelId: stepModelId,
    provider: providerName,
    actualModel,
    servedAt: at,
    prefixBeforeModel,
    quarantinedAhead,
    healthClearEpoch: healthRegistry.clearEpoch
  });
  pruneFallbackServingState();
}

function lookupFallbackStepSpec(stepId: string, purposeRoute: boolean): ProviderModel | null {
  const found = findProviderModel(stepId) || findCatalogModel(stepId);
  if (found) return found;
  if (purposeRoute && isDecisionModelId(stepId)) {
    const target = resolveDecisionModel(stepId);
    if (target.matched) {
      const decisionRow = decisionModelEntries().find(
        (entry) => resolveDecisionModel(entry.id).canonical === target.canonical
      );
      if (decisionRow) return decisionRow;
    }
  }
  const reconciled = resolveFallbackAliasMetadata(stepId);
  if (reconciled) return reconciled;
  return null;
}

/**
 * Fallback metadata lookup when a chain step (e.g. `cursor-deepseek-v41-flash-1017`)
 * is absent from both `provider-models.json` and `endpoint-models-cache.json`.
 * Matches only context/output limits and factual capabilities across the curated
 * registry and cached models while preserving the step's own provider & model ID
 * (never copying URLs, endpoints, or another provider's reasoning dialect).
 */
function resolveFallbackAliasMetadata(modelId: string): ProviderModel | null {
  const target = resolveModelTarget(modelId);
  if (!target || !target.actualModel) return null;

  const sameReg = (PROVIDER_MODEL_REGISTRY[target.providerName] || []).map((row) => ({
    model: row.id,
    contextLength: row.contextLength,
    outputTokens: row.outputTokens,
    supportsTools: row.supportsTools,
    supportsImages: row.supportsImages,
    supportsCache: row.supportsCache,
    supportsReasoning: row.supportsReasoning
  }));
  let match = pickBaselineModel(sameReg, target.actualModel);

  if (!match) {
    const allRegRows: typeof sameReg = [];
    for (const rows of Object.values(PROVIDER_MODEL_REGISTRY)) {
      for (const row of rows) {
        allRegRows.push({
          model: row.id,
          contextLength: row.contextLength,
          outputTokens: row.outputTokens,
          supportsTools: row.supportsTools,
          supportsImages: row.supportsImages,
          supportsCache: row.supportsCache,
          supportsReasoning: row.supportsReasoning
        });
      }
    }
    match = pickBaselineModel(allRegRows, target.actualModel);
  }

  if (!match && endpointModelsCache.length > 0) {
    const cachedMatch = pickBaselineModel(endpointModelsCache, target.actualModel);
    if (cachedMatch) {
      match = {
        model: cachedMatch.model,
        contextLength: cachedMatch.contextLength,
        outputTokens: cachedMatch.outputTokens,
        supportsTools: cachedMatch.supportsTools,
        supportsImages: cachedMatch.supportsImages,
        supportsCache: cachedMatch.supportsCache,
        supportsReasoning: cachedMatch.supportsReasoning
      };
    }
  }

  if (!match) return null;
  const ctx = match.contextLength && match.contextLength > 0 ? match.contextLength : DEFAULT_CONTEXT_LENGTH;
  const out = match.outputTokens && match.outputTokens > 0 ? match.outputTokens : DEFAULT_OUTPUT_TOKENS;
  return {
    id: modelId,
    provider: target.providerName,
    model: target.actualModel,
    display: modelId,
    contextLength: ctx,
    outputTokens: out,
    supportsTools: match.supportsTools ?? true,
    supportsImages: Boolean(match.supportsImages),
    supportsCache: Boolean(match.supportsCache),
    supportsReasoning: Boolean(match.supportsReasoning)
  };
}

function isStepSyncChatCapable(stepId: string, spec: ProviderModel | null, purposeRoute: boolean): boolean {
  if (purposeRoute) return true;
  if (isDecisionModelId(stepId)) return false;
  if (spec) {
    const variant = spec.variant ?? inferModelVariant(spec.model, spec.endpoints);
    if (isBatchOnlyEndpointList(spec.endpoints) || variant === 'batch') return false;
  } else if (/:batch$/i.test(stepId)) {
    return false;
  }
  return true;
}

function isFallbackStepRunnable(
  routeId: string,
  stepId: string,
  spec: ProviderModel | null,
  purposeRoute: boolean
): boolean {
  if (!isStepSyncChatCapable(stepId, spec, purposeRoute)) return false;
  if (purposeRoute && isDecisionModelId(stepId)) {
    return candidateAvailability(stepId).status === 'ready';
  }
  return fallbackStagePreflight(stepId, routeId) === null;
}

/**
 * Determine which chain member is currently serving `route`.
 *
 * Resolution order (deterministic, live per request):
 *   1. `last_served`: the member that most recently answered 200 for this route,
 *      provided it is still active and runnable, no higher-priority member was
 *      added/reordered/re-enabled ahead of it, no health park was cleared since,
 *      and no quarantined higher-priority member has healed past its cooldown.
 *   2. `first_runnable`: the first active member in chain order that passes
 *      preflight, is sync-chat capable (for chat routes), and resolves to a
 *      known catalog spec (falling back to the first runnable unknown step).
 *   3. `last_pass_recovery`: when every active member is currently quarantined,
 *      the member `selectForcedLastPassMembers` will try first (earliest-expiring
 *      cooldown, tie-breaking by chain order).
 *   4. `configured_head`: fallback when no member is runnable (e.g. unkeyed/disabled).
 *   5. `empty`: chain has zero steps.
 */
export function resolveCurrentFallbackTarget(route: FallbackModel): ResolvedFallbackServingTarget {
  const routeId = normalizeFallbackRouteId(route.id);
  const active = activeFallbackModels(route);
  const purposeRoute = isPurposeFallbackRoute(routeId);
  const now = Date.now();

  const lastServed = fallbackServingState.get(routeId);
  if (lastServed) {
    const lastIdx = active.indexOf(lastServed.modelId);
    const lastSpec = lastIdx >= 0 ? lookupFallbackStepSpec(lastServed.modelId, purposeRoute) : null;
    const prefixNow = lastIdx > 0 ? active.slice(0, lastIdx) : [];
    const prefixUnchanged =
      prefixNow.length === lastServed.prefixBeforeModel.length
      && prefixNow.every((id, i) => id === lastServed.prefixBeforeModel[i]);
    const anyAheadRecovered = lastServed.quarantinedAhead.some(
      (entry) => now >= entry.until || healthRegistry.mayAttempt(routeId, entry.modelId).allowed
    );
    const stillValid =
      lastIdx >= 0
      && lastServed.healthClearEpoch === healthRegistry.clearEpoch
      && prefixUnchanged
      && !anyAheadRecovered
      && isFallbackStepRunnable(routeId, lastServed.modelId, lastSpec, purposeRoute);

    if (stillValid) {
      return {
        routeId,
        stepId: lastServed.modelId,
        spec: lastSpec,
        source: 'last_served',
        servedAt: lastServed.servedAt
      };
    }
    fallbackServingState.delete(routeId);
  }

  // Pass 1: first runnable member with known catalog metadata.
  for (const stepId of active) {
    const spec = lookupFallbackStepSpec(stepId, purposeRoute);
    if (!spec) continue;
    if (isFallbackStepRunnable(routeId, stepId, spec, purposeRoute)) {
      return { routeId, stepId, spec, source: 'first_runnable', servedAt: null };
    }
  }

  // Pass 2: first runnable member even if uncataloged (e.g. raw synthetic model id).
  for (const stepId of active) {
    if (isFallbackStepRunnable(routeId, stepId, null, purposeRoute)) {
      return { routeId, stepId, spec: null, source: 'first_runnable', servedAt: null };
    }
  }

  // Pass 3: all active members are quarantined — mirror §4.2 last-pass recovery order.
  const forced = selectForcedLastPassMembers(
    healthRegistry.quarantined(routeId),
    active,
    new Set()
  );
  if (forced.length > 0) {
    for (const member of forced) {
      const spec = lookupFallbackStepSpec(member.model, purposeRoute);
      if (spec && isStepSyncChatCapable(member.model, spec, purposeRoute)) {
        return { routeId, stepId: member.model, spec, source: 'last_pass_recovery', servedAt: null };
      }
    }
    const firstForced = forced[0].model;
    return {
      routeId,
      stepId: firstForced,
      spec: lookupFallbackStepSpec(firstForced, purposeRoute),
      source: 'last_pass_recovery',
      servedAt: null
    };
  }

  // Pass 4: configured head (all members disabled or unkeyed).
  const headPool = active.length > 0 ? active : (Array.isArray(route.models) ? route.models : []);
  for (const stepId of headPool) {
    const spec = lookupFallbackStepSpec(stepId, purposeRoute);
    if (spec && isStepSyncChatCapable(stepId, spec, purposeRoute)) {
      return { routeId, stepId, spec, source: 'configured_head', servedAt: null };
    }
  }
  if (headPool.length > 0) {
    const stepId = headPool[0];
    return {
      routeId,
      stepId,
      spec: lookupFallbackStepSpec(stepId, purposeRoute),
      source: 'configured_head',
      servedAt: null
    };
  }

  return { routeId, stepId: null, spec: null, source: 'empty', servedAt: null };
}

function buildFallbackServingSummary(resolved: ResolvedFallbackServingTarget): FallbackServingSummary | undefined {
  if (!resolved.stepId) return undefined;
  const spec = resolved.spec;
  const servedAtIso = resolved.servedAt != null ? new Date(resolved.servedAt).toISOString() : undefined;
  if (spec) {
    const effortLevels = reasoningEffortLevels(spec);
    const defaultLevel = resolveReasoningPolicy(spec.provider, spec.model).defaultLevel;
    const variant = spec.variant ?? inferModelVariant(spec.model, spec.endpoints);
    return {
      id: spec.id,
      provider: spec.provider,
      model: spec.model,
      display_name: spec.display,
      ...(spec.upstreamName ? { upstream_name: spec.upstreamName } : {}),
      ...(variant ? { variant } : {}),
      context_length: spec.contextLength || DEFAULT_CONTEXT_LENGTH,
      max_input_tokens: modelMaxInputTokens(spec),
      max_output_tokens: modelMaxOutputTokens(spec),
      ...(spec.pricingPer1M ? { pricing_per_1m: spec.pricingPer1M } : {}),
      capabilities: {
        toolCalling: spec.supportsTools,
        imageInput: spec.supportsImages,
        caching: modelCachesPrompt(spec),
        reasoning: modelSupportsReasoning(spec),
        ...(effortLevels.length > 0 ? { reasoning_effort: effortLevels } : {})
      },
      ...(effortLevels.length > 0
        ? { reasoningEfforts: effortLevels, defaultReasoningLevel: defaultLevel }
        : {}),
      source: resolved.source,
      ...(servedAtIso ? { served_at: servedAtIso } : {})
    };
  }

  const parsedTarget = resolveModelTarget(resolved.stepId);
  return {
    id: resolved.stepId,
    provider: parsedTarget?.providerName || FALLBACK_PROVIDER_NAME,
    model: parsedTarget?.actualModel || resolved.stepId,
    display_name: resolved.stepId,
    context_length: DEFAULT_CONTEXT_LENGTH,
    max_input_tokens: DEFAULT_CONTEXT_LENGTH,
    max_output_tokens: DEFAULT_OUTPUT_TOKENS,
    capabilities: {
      toolCalling: true,
      imageInput: false,
      caching: false,
      reasoning: false
    },
    source: resolved.source,
    ...(servedAtIso ? { served_at: servedAtIso } : {})
  };
}

function fallbackModelPresentation(model: FallbackModel): ProviderModel {
  const active = activeFallbackModels(model);
  const targets = active.length > 0 ? active : model.models;
  const resolvedSpecs = targets
    .map((target) => findProviderModel(target) || findCatalogModel(target))
    .filter(Boolean) as ProviderModel[];

  // Dynamically advertise the configuration of the chain member currently
  // serving this route — never a chain-wide floor or average. When a 1M model
  // (e.g. HY4 free or GLM 5.4) is serving, calling tools receive its real
  // context window and output budget so compaction and token accounting work
  // as intended; when failover moves to another member, the advertisement
  // follows immediately.
  const current = resolveCurrentFallbackTarget(model);
  const servingSpec = current.spec;
  const servingContext = servingSpec?.contextLength && servingSpec.contextLength > 0
    ? servingSpec.contextLength
    : DEFAULT_CONTEXT_LENGTH;
  const servingOutput = servingSpec?.outputTokens && servingSpec.outputTokens > 0
    ? servingSpec.outputTokens
    : DEFAULT_OUTPUT_TOKENS;
  const servingSummary = buildFallbackServingSummary(current);

  const anyImages = resolvedSpecs.some((s) => s.supportsImages);
  const anyTools = resolvedSpecs.some((s) => s.supportsTools);
  const anyCache = resolvedSpecs.some((s) => s.supportsCache);
  const anyReasoning = resolvedSpecs.some((s) => s.supportsReasoning);

  const routeId = normalizeFallbackRouteId(model.id);
  const presentedId = fallbackPresentedModelId(routeId);
  const servingVariant = servingSpec
    ? (servingSpec.variant ?? inferModelVariant(servingSpec.model, servingSpec.endpoints))
    : undefined;

  return {
    id: presentedId,
    provider: FALLBACK_PROVIDER_NAME,
    model: routeId,
    display: `${presentedId}: ${model.models.join(' -> ')}`,
    ...(servingSpec?.upstreamName ? { upstreamName: servingSpec.upstreamName } : {}),
    ...(servingVariant ? { variant: servingVariant } : {}),
    ...(servingSpec?.pricingPer1M ? { pricingPer1M: servingSpec.pricingPer1M } : {}),
    ...(servingSummary ? { servingModel: servingSummary } : {}),
    contextLength: servingContext,
    outputTokens: servingOutput,
    supportsTools: resolvedSpecs.length > 0 ? anyTools : true,
    supportsImages: anyImages,
    supportsCache: anyCache,
    supportsReasoning: anyReasoning
  };
}

function fallbackModelList() {
  return Object.values(fallbackModelStore)
    .map((model) => fallbackModelPresentation(model))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function presentedModelList() {
  return [...activeProviderModelList(), ...fallbackModelList()];
}

function findFallbackModel(modelName: string): FallbackModel | undefined {
  if (typeof modelName !== 'string') return undefined;
  const routeId = normalizeFallbackRouteId(modelName);
  const direct = fallbackModelStore[routeId];
  if (direct) return direct;
  return Object.values(fallbackModelStore).find((entry) => normalizeFallbackRouteId(entry.id) === routeId);
}

function findSystemFallback(): FallbackModel | undefined {
  const direct = fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID];
  if (direct) return direct;
  const entries = Object.values(fallbackModelStore);
  return entries.length > 0 ? entries[0] : undefined;
}

function validateFallbackReferences(model: FallbackModel): { ok: true } | { ok: false; error: string; unresolved: string[] } {
  const unresolved = model.models.filter((entry) => {
    if (findCatalogModel(entry)) return false;
    const resolved = resolveModelTarget(entry);
    if (!resolved || isLocalRouterProviderName(resolved.providerName)) return true;
    return !getProviderSummary(resolved.providerName);
  });

  if (unresolved.length > 0) {
    return {
      ok: false,
      error: `Fallback model references unknown model(s): ${unresolved.join(', ')}`,
      unresolved
    } as const;
  }

  return { ok: true } as const;
}

function findPresentedNameConflict(providerName: string, presentedName: string) {
  // Decision-model ids are reserved: a provider model cannot shadow
  // `openrouter/jev-1.14` (or any typed decision id), because that would let a
  // catalog toggle rename the calibrated decision transport into a chat row.
  if (isDecisionModelId(presentedName)) {
    return {
      id: presentedName,
      provider: FALLBACK_PROVIDER_NAME
    } as Pick<ProviderModel, 'id' | 'provider'>;
  }
  const modelConflict = activeProviderModelList().find((model) => (
    model.provider !== providerName && model.id === presentedName
  ));
  if (modelConflict) return modelConflict;
  if (findFallbackModel(presentedName)) {
    return {
      id: fallbackPresentedModelId(presentedName),
      provider: FALLBACK_PROVIDER_NAME
    } as Pick<ProviderModel, 'id' | 'provider'>;
  }
  return undefined;
}

function modelDetails(model: ProviderModel) {
  return {
    parent_model: '',
    format: 'openai-compatible',
    family: model.provider,
    families: [model.provider],
    parameter_size: model.id,
    quantization_level: 'remote',
    context_length: model.contextLength
  };
}

/** Deterministic synthetic digest. The real ollama CLI (>= 0.32) renders
 * list entries by slicing digest[:12], so an empty digest panics ListHandler
 * ("slice bounds out of range [:12] with length 0"). Deriving the digest from
 * the presented id keeps it stable across requests and unique per model. */
function syntheticModelDigest(modelId: string): string {
  return `sha256:${crypto.createHash('sha256').update(`local-router:${modelId}`).digest('hex')}`;
}

function ollamaTag(model: ProviderModel) {
  return {
    name: model.id,
    model: model.id,
    modified_at: new Date().toISOString(),
    size: 1,
    digest: syntheticModelDigest(model.id),
    context_length: model.contextLength,
    max_output_tokens: modelMaxOutputTokens(model),
    ...(model.servingModel
      ? {
          serving_model: {
            id: model.servingModel.id,
            provider: model.servingModel.provider,
            model: model.servingModel.model,
            context_length: model.servingModel.context_length,
            max_output_tokens: model.servingModel.max_output_tokens,
            source: model.servingModel.source,
            ...(model.servingModel.served_at ? { served_at: model.servingModel.served_at } : {})
          }
        }
      : {}),
    details: modelDetails(model),
    capabilities: modelCapabilities(model)
  };
}

function findModelInList(list: ProviderModel[], modelName: string): ProviderModel | undefined {
  const lookup = resolveGatewayPresentedLegacyId(stripOllamaLatestSuffix(modelName.trim()));
  if (!lookup) return undefined;

  // 1. Exact presented model ID always wins (e.g. `openai-gpt-5.5`, `kilo-openai-gpt-5.5-paid`).
  const exactId = list.find((model) => model.id === lookup);
  if (exactId) return exactId;

  // 2. Explicit `provider/model` matches the named provider before any gateway
  //    whose bare upstream `model` field happens to contain `openai/...` or
  //    `deepseek/...` (e.g. `openai/gpt-5.5` must resolve to provider `openai`,
  //    not to `kilo`'s `openai/gpt-5.5` upstream slug).
  const slashIdx = lookup.indexOf('/');
  if (slashIdx > 0) {
    const providerPrefix = canonicalProviderSlug(lookup.slice(0, slashIdx));
    const remainder = lookup.slice(slashIdx + 1);
    const exactProviderModel = list.find((model) => (
      canonicalProviderSlug(model.provider) === providerPrefix && model.model === remainder
    ));
    if (exactProviderModel) return exactProviderModel;
  }

  // 3. Fallback to full alias set (legacy aliases, bare upstream ids).
  return list.find((model) => providerModelAliases(model).has(lookup));
}

function findProviderModel(modelName: string): ProviderModel | undefined {
  return findModelInList(activeProviderModelList(), modelName);
}

/**
 * Inventory-scoped lookup: serving catalog ∪ endpoint cache. Chain authoring
 * (bootstrap, reference validation, UI toggles) accepts every model the router
 * actually knows about — chain steps with unconfigured providers are skipped
 * at runtime, so authoring must not be gated on the curated serving subset.
 */
function findCatalogModel(modelName: string): ProviderModel | undefined {
  return findModelInList(allCatalogModels(), modelName);
}

function normalizeCatalogModelId(raw: string): string {
  const trimmed = stripOllamaLatestSuffix(String(raw || '').trim());
  if (!trimmed) return trimmed;

  const aliasTarget = UPSTREAM_MODEL_ID_ALIASES[trimmed];
  if (aliasTarget) {
    const aliasMatch = findProviderModel(aliasTarget);
    if (aliasMatch) return aliasMatch.id;
  }

  const direct = findProviderModel(trimmed);
  if (direct) return direct.id;

  if (trimmed.includes('/')) {
    const slashIndex = trimmed.indexOf('/');
    const providerName = canonicalProviderSlug(trimmed.slice(0, slashIndex));
    const upstreamModel = trimmed.slice(slashIndex + 1);
    const catalogMatch = activeProviderModelList().find((model) => (
      model.provider === providerName && model.model === upstreamModel
    ));
    if (catalogMatch) return catalogMatch.id;

    const presented = defaultPresentedModelName(providerName, upstreamModel);
    const presentedMatch = findProviderModel(presented);
    if (presentedMatch) return presentedMatch.id;
  }

  return trimmed;
}

function migrateGatewayFallbackMiniMax(): void {
  const replacements: Record<string, string> = {
    'kilo-nvidia-nemotron-3-ultra-550b-a55b-free': 'kilo-minimax-minimax-m3-paid',
    'cline-nvidia-nemotron-3-ultra-550b-a55b-free': 'cline-minimax-minimax-m3-free'
  };
  let fallbackChanged = false;
  for (const route of Object.values(fallbackModelStore)) {
    const nextModels = route.models.map((modelId) => replacements[modelId] ?? modelId);
    if (nextModels.some((id, index) => id !== route.models[index])) {
      route.models = nextModels;
      fallbackChanged = true;
    }
  }
  if (!fallbackChanged) return;
  try {
    persistFallbackModels({ bumpMeta: false, skipCloudPush: true });
    console.log('[router] Migrated fallback gateway slots from Nemotron Ultra to MiniMax M3.');
  } catch (error: any) {
    console.error('Failed to persist gateway fallback MiniMax migration:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

function pruneDisallowedOllamaCloudRouting(): void {
  const allowsPro = ollamaCloudRoutingAllowsPro();
  let fallbackChanged = false;
  for (const route of Object.values(fallbackModelStore)) {
    const before = route.models.length;
    route.models = route.models.filter((modelId) => {
      const resolved = findProviderModel(modelId);
      const target = resolveModelTarget(modelId);
      if (target?.providerName !== 'ollama' || !resolved) return true;
      return !isOllamaCloudPresentedIdBlocked(modelId, resolved.model, allowsPro);
    });
    if (route.models.length !== before) {
      fallbackChanged = true;
    }
  }

  if (fallbackChanged) {
    try {
      persistFallbackModels({ bumpMeta: false, skipCloudPush: true });
      console.log('[router] Pruned Ollama Cloud models from fallback chain (free-tier allowlist).');
    } catch (error: any) {
      console.error('Failed to persist pruned fallback routes:', sanitizeDiagnosticText(String(error?.message || error)));
    }
  }
}

/**
 * Build a topology candidate for one chain step, from the facts the router holds.
 *
 * Tier comes from the curated registry (the only complete source: only 7 of 147
 * live models resolved a price entry on 2026-11-09). Capability comes from the
 * same helpers the advertisement uses, so ordering, eligibility and the model
 * list can never disagree about what a step can do.
 */
function topologyCandidateFor(modelId: string): TopologyCandidate | undefined {
  const model = findCatalogModel(modelId) || findProviderModel(modelId);
  if (!model) return undefined;
  // Access path is a fact the router already holds, and it outranks the model's
  // upstream tier label: OAuth subscriptions and loopback backends are capacity
  // the operator has already paid for, so an `antigravity` model labelled
  // tier:'paid' by Google must not sort behind metered per-token billing.
  const accessPath: TopologyCandidate['accessPath'] = model.provider === 'openai'
    ? (isOpenAICodexOAuthMode() ? 'oauth' : 'key')
    : isOAuthProviderName(model.provider)
      ? 'oauth'
      : (isLocalLoopbackProvider(model.provider) ? 'local' : 'key');
  return {
    id: modelId,
    tier: model.tier,
    accessPath,
    contextLength: model.contextLength || DEFAULT_CONTEXT_LENGTH,
    outputTokens: model.outputTokens || DEFAULT_OUTPUT_TOKENS,
    supportsVision: Boolean(model.supportsImages),
    supportsTools: Boolean(model.supportsTools),
    reasoningLevelCount: reasoningEffortLevels(model).length,
    caches: resolveCachingPolicy(model.provider, model.model).mechanism !== 'none'
  };
}

/**
 * The cost-first order a route's active steps would take, WITHOUT applying it.
 *
 * Reported by `/api/routing/coverage` so an operator can see the difference
 * between their chain and a cost-ordered one before committing to it. Steps with
 * no resolvable model keep their authored position.
 */
function candidateOrderForRoute(route: FallbackModel): TopologyCandidate[] {
  const active = activeFallbackModels(route);
  const candidates: TopologyCandidate[] = [];
  for (const modelId of active) {
    const candidate = topologyCandidateFor(modelId);
    if (candidate) candidates.push(candidate);
  }
  return orderChainByCostThenCapability(candidates);
}

function normalizeRoutingTierOrder(): void {
  // Operator-authored order is authoritative (2026-12-24).
  // Previously this boot pass re-sorted every fallback chain via
  // `orderChainByCostThenCapability()` and persisted without `{ bumpMeta: false,
  // skipCloudPush: true }`, which silently overwrote the operator's saved order
  // after every restart/update and pushed the mangled chain to multi-device
  // cloud sync. Cost-first suggestions remain inspectable read-only via
  // `GET /api/routing/coverage` (`candidateOrderForRoute`), never silently
  // applied to saved routes.
  //
  // Boot hygiene here trims whitespace and deduplicates exact duplicate IDs
  // while preserving every step's exact authored order verbatim (including
  // steps not yet present in this machine's catalog).
  let systemFallbackChanged = false;
  let otherFallbackChanged = false;
  for (const route of Object.values(fallbackModelStore)) {
    const isSystemFallback = (
      route.id === SYSTEM_FALLBACK_ROUTE_ID
      || normalizeFallbackRouteId(route.id) === SYSTEM_FALLBACK_ROUTE_ID
      || normalizeFallbackRouteId(route.id) === 'default'
    );

    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const modelId of route.models) {
      const trimmed = String(modelId || '').trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      deduped.push(trimmed);
    }
    if (deduped.length === 0) continue;

    const changed = (
      deduped.length !== route.models.length
      || deduped.some((modelId, index) => modelId !== route.models[index])
    );
    if (changed) {
      route.models = deduped;
      if (isSystemFallback) {
        systemFallbackChanged = true;
      } else {
        otherFallbackChanged = true;
      }
    }
  }

  if (systemFallbackChanged) {
    try {
      persistFallbackModels({ bumpMeta: false, skipCloudPush: true });
      console.log('[router] Deduplicated fallback-models chain (preserving authored order).');
    } catch (error: any) {
      console.error('Failed to persist deduplicated fallback-models route:', sanitizeDiagnosticText(String(error?.message || error)));
    }
  }

  if (otherFallbackChanged) {
    try {
      persistFallbackModels({ bumpMeta: false, skipCloudPush: true });
      console.log('[router] Deduplicated fallback route (preserving authored order).');
    } catch (error: any) {
      console.error('Failed to persist deduplicated fallback route:', sanitizeDiagnosticText(String(error?.message || error)));
    }
  }
}

function migratePersistedRoutingConfig(): void {
  let fallbackChanged = false;
  for (const route of Object.values(fallbackModelStore)) {
    const normalized = route.models
      .map((modelId) => normalizeCatalogModelId(modelId))
      .filter(Boolean);
    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const modelId of normalized) {
      if (seen.has(modelId)) continue;
      seen.add(modelId);
      deduped.push(modelId);
    }
    if (deduped.length !== route.models.length || deduped.some((id, index) => id !== route.models[index])) {
      route.models = deduped;
      fallbackChanged = true;
    }
  }

  normalizeRoutingTierOrder();
  migrateGatewayFallbackMiniMax();
  pruneDisallowedOllamaCloudRouting();

  if (fallbackChanged) {
    try {
      persistFallbackModels({ bumpMeta: false, skipCloudPush: true });
      console.log('[router] Normalized fallback route model IDs to presented catalog aliases.');
    } catch (error: any) {
      console.error('Failed to persist normalized fallback routes:', sanitizeDiagnosticText(String(error?.message || error)));
    }
  }
}

function findPresentedModel(modelName: string): ProviderModel | undefined {
  const lookup = stripOllamaLatestSuffix(modelName.trim());
  // Pinned decision rows are listed by /v1/models and /api/tags, so /api/show
  // must be able to describe them too instead of 404ing a model it advertises.
  return [...presentedModelList(), ...decisionModelEntries()].find((model) => providerModelAliases(model).has(lookup));
}

/** Ordered chain-member configurations for a local-router/<chain> route,
 * exposed in /api/show so clients and the config UI can see exactly which
 * models (and their specs) sit behind the route id. */
function fallbackChainInfo(model: ProviderModel) {
  if (model.provider !== FALLBACK_PROVIDER_NAME) return null;
  const route = findFallbackModel(model.model);
  if (!route) return null;
  const routeId = normalizeFallbackRouteId(route.id);
  const servingId = model.servingModel?.id || null;
  const disabled = new Set(Array.isArray(route.disabledModels) ? route.disabledModels : []);
  const members = (Array.isArray(route.models) ? route.models : []).map((modelId, index) => {
    const info = findProviderModel(modelId) || findCatalogModel(modelId);
    const availability = candidateAvailability(modelId);
    const verdict = healthRegistry.mayAttempt(routeId, modelId);
    return {
      order: index + 1,
      id: modelId,
      enabled: !disabled.has(modelId),
      serving: Boolean(servingId && modelId === servingId),
      quarantined: !verdict.allowed,
      ...(!verdict.allowed ? { quarantine_until: new Date(verdict.until).toISOString(), quarantine_reason: verdict.errorType } : {}),
      known: Boolean(info),
      provider: info?.provider || availability?.provider || null,
      context_length: info?.contextLength ?? null,
      max_output_tokens: info ? modelMaxOutputTokens(info) : null,
      supports_tools: info?.supportsTools ?? null,
      supports_vision: info?.supportsImages ?? null,
      status: availability?.status || 'unavailable'
    };
  });
  return {
    route_id: route.id,
    serving: model.servingModel ?? null,
    members,
    display: `${fallbackPresentedModelId(route)}: ${route.models.join(' -> ')}`
  };
}

function ollamaShowPayload(model: ProviderModel) {
  const chain = fallbackChainInfo(model);
  const effortLevels = reasoningEffortLevels(model);
  const defaultReasoningLevel = model.provider === FALLBACK_PROVIDER_NAME
    ? (model.servingModel?.defaultReasoningLevel || 'medium')
    : resolveReasoningPolicy(model.provider, model.model).defaultLevel;
  return {
    license: '',
    modelfile: `FROM ${model.id}`,
    parameters: '',
    template: '',
    system: '',
    details: modelDetails(model),
    messages: [],
    model_info: {
      'general.architecture': model.provider,
      'general.basename': model.id,
      'general.name': model.id,
      'general.provider': model.provider,
      'general.upstream_model': model.model,
      [`${model.provider}.context_length`]: model.contextLength,
      context_length: model.contextLength,
      max_output_tokens: modelMaxOutputTokens(model),
      supports_tools: model.supportsTools,
      supports_vision: model.supportsImages,
      ...(model.servingModel
        ? {
            'local-router.serving_model': model.servingModel.id,
            'local-router.serving_provider': model.servingModel.provider,
            'local-router.serving_upstream_model': model.servingModel.model,
            'local-router.serving_source': model.servingModel.source
          }
        : {}),
      ...(chain ? { 'local-router.chain': chain.members.map((member) => member.id).join(' -> ') } : {})
    },
    ...(chain ? { local_router_chain: chain } : {}),
    projector_info: {},
    capabilities: modelCapabilities(model),
    // The dial, on the same wire. An Ollama-native client that reads
    // `capabilities.thinking` renders a level selector, and without the list it
    // can only offer "on" — so the levels it can render are declared here too,
    // from the same policy the OpenAI wire advertises.
    ...(effortLevels.length > 0
      ? {
          reasoning_efforts: effortLevels,
          thought_process: { supported_levels: effortLevels, default_level: defaultReasoningLevel }
        }
      : {}),
    modified_at: new Date().toISOString()
  };
}

function vscodeUserDir() {
  const isWin = process.platform === 'win32';
  const isMac = process.platform === 'darwin';
  const home = os.homedir();
  const appData = process.env.APPDATA || (isWin ? path.join(home, 'AppData', 'Roaming') : '');

  const candidates: string[] = [];
  if (isWin && appData) {
    candidates.push(
      path.join(appData, 'Antigravity IDE', 'User'),
      path.join(appData, 'Antigravity', 'User'),
      path.join(appData, 'Cursor', 'User'),
      path.join(appData, 'Code', 'User')
    );
  } else if (isMac) {
    candidates.push(
      path.join(home, 'Library', 'Application Support', 'Antigravity IDE', 'User'),
      path.join(home, 'Library', 'Application Support', 'Antigravity', 'User'),
      path.join(home, 'Library', 'Application Support', 'Cursor', 'User'),
      path.join(home, 'Library', 'Application Support', 'Code', 'User')
    );
  } else {
    candidates.push(
      path.join(home, '.config', 'Antigravity IDE', 'User'),
      path.join(home, '.config', 'Antigravity', 'User'),
      path.join(home, '.config', 'Cursor', 'User'),
      path.join(home, '.config', 'Code', 'User')
    );
  }

  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }

  if (isMac) return path.join(home, 'Library', 'Application Support', 'Code', 'User');
  if (isWin) return path.join(appData || path.join(home, 'AppData', 'Roaming'), 'Code', 'User');
  return path.join(home, '.config', 'Code', 'User');
}

function writeJsonWithBackup(filePath: string, value: any) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  if (fs.existsSync(filePath)) {
    const backupPath = `${filePath}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
    fs.copyFileSync(filePath, backupPath);
    fs.chmodSync(backupPath, 0o600);
  }
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(filePath, 0o600);
}

function sqliteJsonSelect(dbPath: string, key: string): any {
  try {
    const output = execFileSync('sqlite3', [
      dbPath,
      `SELECT value FROM ItemTable WHERE key='${key.replace(/'/g, "''")}';`
    ], { encoding: 'utf8' }).trim();
    return output ? JSON.parse(output) : null;
  } catch {
    return null;
  }
}

function sqliteJsonUpsert(dbPath: string, key: string, value: any) {
  const jsonValue = JSON.stringify(value);
  const escapedKey = key.replace(/'/g, "''");
  const escapedValue = jsonValue.replace(/'/g, "''");

  execFileSync('sqlite3', [
    dbPath,
    `CREATE TABLE IF NOT EXISTS ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB);
INSERT OR REPLACE INTO ItemTable (key, value) VALUES ('${escapedKey}', '${escapedValue}');`
  ], { encoding: 'utf8' });
}

function vscodeCachedOllamaModelEntry(model: ProviderModel) {
  return {
    identifier: `ollama/LocalRouter/${model.id}`,
    metadata: {
      extension: {
        value: 'GitHub.copilot-chat',
        _lower: 'github.copilot-chat'
      },
      id: model.id,
      vendor: 'ollama',
      name: model.id,
      family: model.provider,
      tooltip: `${model.id} | provider: ${model.provider} | upstream: ${model.model}`,
      version: model.model,
      multiplierNumeric: 0,
      maxInputTokens: modelMaxInputTokens(model),
      maxOutputTokens: modelMaxOutputTokens(model),
      isDefaultForLocation: {},
      isUserSelectable: true,
      capabilities: {
        vision: model.supportsImages,
        toolCalling: model.supportsTools,
        agentMode: model.supportsTools,
        imageInput: model.supportsImages
      },
      detail: model.id
    }
  };
}

function configureVSCodeModelPicker(hostUrl: string) {
  const userDir = vscodeUserDir();
  const chatLanguageModelsPath = path.join(userDir, 'chatLanguageModels.json');
  const statePath = path.join(userDir, 'globalStorage', 'state.vscdb');
  // Typed decision models are served by the decisions API, never chat: keep
  // them out of the VS Code chat picker even if a pinned row ever reaches the
  // catalog layer.
  const models = [...providerCatalogModels(), ...fallbackModelList()]
    .filter((model) => model.alwaysAvailable !== true);
  const modelNames = models.map((model) => model.id);
  const candidateToModel = new Map<string, ProviderModel>();

  const addCandidate = (candidate: unknown, model: ProviderModel) => {
    if (typeof candidate !== 'string' || !candidate.trim()) return;
    const value = candidate.trim();
    candidateToModel.set(value, model);
    candidateToModel.set(stripOllamaLatestSuffix(value), model);
  };

  for (const model of models) {
    for (const candidate of providerModelAliases(model)) {
      addCandidate(candidate, model);
    }
  }

  fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });

  let entries: any[] = [];
  if (fs.existsSync(chatLanguageModelsPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(chatLanguageModelsPath, 'utf8'));
      if (Array.isArray(parsed)) entries = parsed;
    } catch {
      entries = [];
    }
  }

  const filtered = entries.filter((entry) => entry?.vendor !== 'ollama');
  filtered.push({
    name: 'Local Router',
    vendor: 'ollama',
    url: hostUrl
  });
  writeJsonWithBackup(chatLanguageModelsPath, filtered);

  const prefs = sqliteJsonSelect(statePath, 'chatModelPickerPreferences') || {};
  const cachedModels = sqliteJsonSelect(statePath, 'chat.cachedLanguageModels.v2') || [];
  const pickerModelName = (identifier: string) => {
    const parts = identifier.split('/');
    return parts.length >= 3 ? parts.slice(2).join('/') : '';
  };

  if (Array.isArray(cachedModels)) {
    const cachedIdentifiers = new Set<string>();
    for (const entry of cachedModels) {
      const metadata = entry?.metadata;
      const identifier = typeof entry?.identifier === 'string' ? entry.identifier : '';
      if (identifier) cachedIdentifiers.add(identifier);
      if (!identifier || metadata?.vendor !== 'ollama') continue;

      let matchedModel: ProviderModel | undefined;
      for (const candidate of [
        pickerModelName(identifier),
        metadata?.id,
        metadata?.name,
        metadata?.family,
        metadata?.version,
        typeof metadata?.detail === 'string' ? metadata.detail.replace(/^Alias:\s*/i, '') : ''
      ]) {
        if (typeof candidate !== 'string' || !candidate.trim()) continue;
        const value = candidate.trim();
        matchedModel = matchedModel || candidateToModel.get(value) || candidateToModel.get(stripOllamaLatestSuffix(value));
      }

      if (matchedModel) {
        metadata.id = matchedModel.id;
        metadata.name = matchedModel.id;
        metadata.family = matchedModel.provider;
        metadata.version = matchedModel.model;
        metadata.detail = matchedModel.id;
        metadata.tooltip = `${matchedModel.id} | provider: ${matchedModel.provider} | upstream: ${matchedModel.model}`;
        metadata.maxInputTokens = modelMaxInputTokens(matchedModel);
        metadata.maxOutputTokens = modelMaxOutputTokens(matchedModel);
        metadata.capabilities = {
          ...(metadata.capabilities || {}),
          toolCalling: matchedModel.supportsTools,
          imageInput: matchedModel.supportsImages,
          agentMode: matchedModel.supportsTools
        };
      }
    }

    for (const model of models) {
      const identifier = `ollama/LocalRouter/${model.id}`;
      if (cachedIdentifiers.has(identifier)) continue;
      cachedModels.push(vscodeCachedOllamaModelEntry(model));
      cachedIdentifiers.add(identifier);
    }
    sqliteJsonUpsert(statePath, 'chat.cachedLanguageModels.v2', cachedModels);
  }

  const configuredIDs = new Set<string>();
  for (const model of models) {
    const ids = new Set<string>([
      `ollama/LocalRouter/${model.id}`,
      `ollama/Ollama/${model.id}`
    ]);

    if (!model.id.includes(':')) {
      ids.add(`ollama/LocalRouter/${model.id}:latest`);
      ids.add(`ollama/Ollama/${model.id}:latest`);
    }

    for (const id of ids) {
      prefs[id] = true;
      configuredIDs.add(id);
    }
  }

  let removedPickerIDCount = 0;
  for (const id of Object.keys(prefs)) {
    if (
      (id.startsWith('ollama/LocalRouter/') || id.startsWith('ollama/Local Router/') || id.startsWith('ollama/FVS-CODE/'))
      && !configuredIDs.has(id)
    ) {
      delete prefs[id];
      removedPickerIDCount += 1;
      continue;
    }

    if (!id.startsWith('ollama/Ollama/') || configuredIDs.has(id)) continue;

    const suffix = pickerModelName(id);
    const baseSuffix = stripOllamaLatestSuffix(suffix);
    const matchedModel = candidateToModel.get(suffix) || candidateToModel.get(baseSuffix);
    const [baseProviderName] = baseSuffix.split('/');
    const isFallbackAlias = isLocalRouterProviderName(baseProviderName);
    const isGeneratedDisplayAlias = Boolean(matchedModel) && /[:/]/.test(baseSuffix);

    if (isFallbackAlias || isGeneratedDisplayAlias) {
      delete prefs[id];
      removedPickerIDCount += 1;
    }
  }

  sqliteJsonUpsert(statePath, 'chatModelPickerPreferences', prefs);

  return {
    chatLanguageModelsPath,
    statePath,
    configuredModelCount: models.length,
    configuredPickerIDCount: configuredIDs.size,
    removedPickerIDCount,
    models: modelNames
  };
}

// ── PQC Secrets Persistence ────────────────────────────────────────────────

function getPqcConfigDirCandidates(): string[] {
  const explicit = process.env.PQC_CONFIG_DIR || process.env.PQC_SECRETS_DIR;
  if (explicit) return [explicit];
  const candidates: string[] = [];
  const home = os.homedir();
  const noDot = path.join(home, 'config', 'pqc-secrets');
  if (fs.existsSync(noDot)) candidates.push(noDot);
  const dot = path.join(home, '.config', 'pqc-secrets');
  if (fs.existsSync(dot) && !candidates.includes(dot)) candidates.push(dot);

  // WSL interop (2026-09-18): when running under WSL, inspect Windows host user directories
  // (/mnt/<drive>/Users/<user>/.config/pqc-secrets) so Windows-managed PQC keys load seamlessly.
  try {
    if (fs.existsSync('/proc/version') && fs.readFileSync('/proc/version', 'utf8').toLowerCase().includes('microsoft')) {
      if (fs.existsSync('/mnt')) {
        for (const driveRoot of fs.readdirSync('/mnt')) {
          const usersRoot = path.join('/mnt', driveRoot, 'Users');
          if (!fs.existsSync(usersRoot)) continue;
          for (const user of fs.readdirSync(usersRoot)) {
            if (user === 'Public' || user === 'Default' || user.startsWith('.')) continue;
            const winDot = path.join(usersRoot, user, '.config', 'pqc-secrets');
            if (fs.existsSync(winDot) && !candidates.includes(winDot)) candidates.push(winDot);
            const winNoDot = path.join(usersRoot, user, 'config', 'pqc-secrets');
            if (fs.existsSync(winNoDot) && !candidates.includes(winNoDot)) candidates.push(winNoDot);
          }
        }
      }
    }
  } catch {
    /* WSL interop probe unavailable */
  }

  // Operator-added stores (2026-09-20): colon/semicolon-separated extra
  // pqc-secrets dirs. Each store is its own identity; keys merge across all
  // scanned stores. Point it at a shared-drive canonical store or any mounted
  // machine's store.
  const extra = process.env.LOCAL_ROUTER_PQC_EXTRA_DIRS;
  if (extra) {
    for (const raw of extra.split(/[;:]/)) {
      const dir = raw.trim();
      if (!dir) continue;
      const resolved = path.resolve(dir);
      if (fs.existsSync(resolved) && !candidates.includes(resolved)) candidates.push(resolved);
    }
  }

  // Windows → WSL (2026-10-29): optional scan of WSL user stores over the 9P
  // share. Off by default because a stopped distro can stall the boot; enable
  // with LOCAL_ROUTER_PQC_SCAN_WSL=1 when keys are packed inside WSL.
  // Windows → WSL (2026-10-29): scan WSL user stores over the 9P share so a
  // key packed once inside WSL is usable by the Windows server. On by default;
  // a stopped distro is skipped harmlessly. LOCAL_ROUTER_PQC_SCAN_WSL=0 opts
  // out (and PQC_STORE_ISOLATED=1 in the engine keeps identities separate).
  if (process.platform === 'win32' && process.env.LOCAL_ROUTER_PQC_SCAN_WSL !== '0') {
    // Enumerate distros through wsl.exe: Windows cannot list the bare
    // \\wsl.localhost server root, only a distro share.
    let distros: string[] = [];
    try {
      const raw = execFileSync('wsl.exe', ['-l', '-q'], { encoding: 'utf16le', timeout: 5000 });
      distros = raw.replace(/\0/g, '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    } catch {
      distros = [];
    }
    for (const distro of distros) {
      const homeRoot = `\\\\wsl.localhost\\${distro}\\home`;
      let homes: string[] = [];
      try {
        homes = fs.readdirSync(homeRoot, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name);
      } catch {
        continue;
      }
      for (const home of homes) {
        const wslDot = path.join(homeRoot, home, '.config', 'pqc-secrets');
        if (fs.existsSync(wslDot) && !candidates.includes(wslDot)) candidates.push(wslDot);
      }
    }
  }

  // Built-in isolated fallback store (`~/.config/local-router/pqc-secrets`):
  // included when present on disk so keys persisted there when an external
  // `vault.pqc` store is locked or CLI-less are always loaded and drift-checked.
  const builtinFallback = getBuiltinFallbackStoreDir();
  if (fs.existsSync(path.join(builtinFallback, 'secrets.bundle.json')) && !candidates.includes(builtinFallback)) {
    candidates.push(builtinFallback);
  }

  if (candidates.length === 0) {
    candidates.push(dot);
  }
  return candidates;
}

/**
 * Resolve the store directory where the built-in pure-Node FIPS 203 engine
 * writes when persisting secrets. Prefers the primary `pqc-secrets` directory
 * (`~/.config/pqc-secrets` or `PQC_CONFIG_DIR`) whenever it is fresh or
 * file-backed (100% interoperable with external `pqc-secrets` CLI), and falls
 * back to `~/.config/local-router/pqc-secrets` ONLY when the primary directory
 * holds an external-only identity root (`vault.pqc`, OS keychain, or legacy
 * `rust-fips203`) so we never touch or downgrade an external vault.
 */
function resolveBuiltinWriteDir(): string {
  const primary = getPqcConfigDir();
  if (canBuiltinEngineHandleDir(primary).ok) return primary;
  return getBuiltinFallbackStoreDir();
}

function parseExportLinesToMap(output: string): Record<string, string> {
  const entries: Record<string, string> = {};
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = line.match(/^export\s+([A-Z0-9_]+)=(.+)$/);
    if (!match) continue;
    entries[match[1]] = unquoteSecretValue(match[2]);
  }
  return entries;
}

/**
 * Read decrypted `NAME -> VALUE` entries from a single PQC store directory.
 * Uses the built-in pure-Node FIPS 203 engine whenever the store is file-backed,
 * and delegates `vault.pqc` / keychain / legacy stores to the external CLI.
 */
function readEntriesFromStoreDir(dir: string): { entries: Record<string, string>; engine: 'builtin' | 'external-cli' } {
  const compat = canBuiltinEngineHandleDir(dir);
  if (compat.ok) {
    return { entries: readBuiltinPqcEntries(dir), engine: 'builtin' };
  }
  const bin = getPqcBinPath();
  if (!bin) {
    throw new Error(`${compat.detail} Install external pqc-secrets CLI to unlock this external store.`);
  }
  const output = execPqcBin(['export'], { env: { PQC_CONFIG_DIR: dir }, timeout: 15000 });
  return { entries: parseExportLinesToMap(output || ''), engine: 'external-cli' };
}

/**
 * True when the resolved external `pqc-secrets` CLI has its sibling Python
 * engine (`.agents/skills/pqc-secrets/scripts/pqc_secrets.py`). Packaged
 * Desktop App bundles ship the bash wrapper + darwin/arm64 Rust fast-path
 * without the Python engine, so Python-only commands (`store --json`, `set`,
 * `del`) must be skipped to avoid unnecessary stalls.
 */
function hasExternalPqcPythonEngine(binPath: string | null | undefined): boolean {
  if (!binPath) return false;
  let realBin = binPath;
  try { realBin = fs.realpathSync(binPath); } catch { /* keep unresolved bin path */ }
  const pyEngine = path.resolve(path.dirname(realBin), '..', '.agents', 'skills', 'pqc-secrets', 'scripts', 'pqc_secrets.py');
  return fs.existsSync(pyEngine);
}

const pqcStoreNamesCache = new Map<string, { sig: string; bin: string; names: string[]; engine: 'builtin' | 'external-cli' }>();

function pqcBundleStatSig(dir: string): string {
  try {
    const bundleStat = fs.statSync(path.join(dir, 'secrets.bundle.json'));
    let vaultPart = 'none';
    try {
      const vaultStat = fs.statSync(path.join(dir, 'vault.pqc'));
      vaultPart = `${vaultStat.ino}:${vaultStat.mtimeMs}:${vaultStat.size}`;
    } catch {
      // vault.pqc is optional
    }
    return `${bundleStat.ino}:${bundleStat.mtimeMs}:${bundleStat.size}|${vaultPart}`;
  } catch {
    return '';
  }
}

/** List secret names (never values) from a single PQC store directory. */
function listNamesFromStoreDir(dir: string): { names: string[]; engine: 'builtin' | 'external-cli' } {
  const compat = canBuiltinEngineHandleDir(dir);
  if (compat.ok) {
    return { names: listBuiltinPqcNames(dir), engine: 'builtin' };
  }
  const bin = getPqcBinPath();
  if (!bin) {
    throw new Error(`${compat.detail} Install external pqc-secrets CLI to inspect this external store.`);
  }
  const sig = pqcBundleStatSig(dir);
  if (sig) {
    const cached = pqcStoreNamesCache.get(dir);
    if (cached && cached.sig === sig && cached.bin === bin) {
      return { names: cached.names.slice(), engine: cached.engine };
    }
  }
  if (!hasExternalPqcPythonEngine(bin)) {
    const output = execPqcBin(['export'], { env: { PQC_CONFIG_DIR: dir }, timeout: 10000 });
    const names = Object.keys(parseExportLinesToMap(output || '')).sort();
    if (sig) pqcStoreNamesCache.set(dir, { sig, bin, names: names.slice(), engine: 'external-cli' });
    return { names, engine: 'external-cli' };
  }
  const output = execPqcBin(['list'], { env: { PQC_CONFIG_DIR: dir }, timeout: 10000 });
  const names: string[] = [];
  for (const rawLine of (output || '').split(/\r?\n/)) {
    const match = rawLine.match(/^\s{2,}([A-Z0-9_]+)\s*$/);
    if (match) names.push(match[1]);
  }
  if (sig) pqcStoreNamesCache.set(dir, { sig, bin, names: names.slice(), engine: 'external-cli' });
  return { names, engine: 'external-cli' };
}

function getPqcConfigDir(): string {
  if (process.env.PQC_CONFIG_DIR) return process.env.PQC_CONFIG_DIR;
  if (process.env.PQC_SECRETS_DIR) return process.env.PQC_SECRETS_DIR;
  const candidates = getPqcConfigDirCandidates();
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'secrets.bundle.json'))) {
      return candidate;
    }
  }
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0] || path.join(os.homedir(), '.config', 'pqc-secrets');
}

function getPqcBundlePath(): string {
  return path.join(getPqcConfigDir(), 'secrets.bundle.json');
}

function getPqcPubkeyPath(): string {
  return path.join(getPqcConfigDir(), 'recipient.pub');
}

function execPqcBin(args: string[], options: { input?: string; env?: NodeJS.ProcessEnv; timeout?: number } = {}): string {
  const bin = getPqcBinPath();
  if (!bin) throw new Error('pqc-secrets binary not found');

  const spawnEnv = {
    ...process.env,
    PQC_CONFIG_DIR: getPqcConfigDir(),
    PQC_USE_KEYCHAIN: process.env.PQC_USE_KEYCHAIN || 'false',
    PATH: defaultChildPathEnv(),
    ...options.env
  };

  const timeout = options.timeout || 120000;

  const stdio: ['ignore' | 'pipe', 'pipe', 'pipe'] = options.input === undefined
    ? ['ignore', 'pipe', 'pipe']
    : ['pipe', 'pipe', 'pipe'];

  if (process.platform === 'win32' && (bin.endsWith('.cmd') || bin.endsWith('.bat'))) {
    let realBin = bin;
    try { realBin = fs.realpathSync(bin); } catch { /* keep unresolved bin path */ }
    const scriptCandidates = [
      path.resolve(path.dirname(realBin), '..', '.agents', 'skills', 'pqc-secrets', 'scripts', 'pqc_secrets.py'),
      path.resolve(__dirname, '..', '.agents', 'skills', 'pqc-secrets', 'scripts', 'pqc_secrets.py')
    ];
    const scriptPath = scriptCandidates.find((candidate) => fs.existsSync(candidate));
    if (scriptPath) {
      try {
        return execFileSync('uv', ['run', scriptPath, ...args], {
          input: options.input,
          encoding: 'utf8',
          timeout,
          env: spawnEnv,
          stdio
        });
      } catch (err: any) {
        // Fall back to shell invocation if direct uv spawn fails
      }
    }
    return execFileSync(bin, args, {
      input: options.input,
      encoding: 'utf8',
      timeout,
      env: spawnEnv,
      shell: true,
      stdio
    });
  }

  return execFileSync(bin, args, {
    input: options.input,
    encoding: 'utf8',
    timeout,
    env: spawnEnv,
    stdio
  });
}

function ensurePqcKeypair(bin?: string): boolean {
  const pubkeyPath = getPqcPubkeyPath();
  if (fs.existsSync(pubkeyPath)) return true;
  try {
    execPqcBin(['keygen'], { timeout: 30000 });
    console.log(`[PQC] Generated new ML-KEM-768 keypair at ${getPqcConfigDir()}/`);
    return true;
  } catch (err) {
    console.error(`[PQC] Failed to generate keypair:`, (err as Error).message);
    return false;
  }
}

function loadKeysFromEnvironment(): number {
  // pioneer → fastino (2026-11-12): a key stored under the old provider's env
  // name (UI save or PQC bundle) keeps working after the rename instead of
  // orphaning the provider. A key already present under the new name wins.
  const legacyPioneer = (process.env['LOCALROUTER_PIONEER_API_KEY']
    || process.env['LOCAL_ROUTER_PIONEER_API_KEY']
    || '').trim();
  const currentFastino = (process.env['LOCALROUTER_FASTINO_API_KEY']
    || process.env['LOCAL_ROUTER_FASTINO_API_KEY']
    || '').trim();
  if (legacyPioneer && !currentFastino) {
    process.env['LOCALROUTER_FASTINO_API_KEY'] = legacyPioneer;
    console.log('[keys] migrated legacy PIONEER_API_KEY to FASTINO_API_KEY (pioneer → fastino).');
  }

  const allSummaries = allProviderSummaries();
  let count = 0;
  for (const summary of allSummaries) {
    if (keyStore[summary.name]) continue;
    // Strict namespace: only a Local Router-prefixed key counts as ours;
    // ambient plainly-named keys belong to other tools. Both documented
    // prefixes are accepted (LOCALROUTER_, and the legacy LOCAL_ROUTER_).
    const envValue = process.env[localRouterEnvVarName(summary.keyEnvVar)]
      || process.env[`LOCAL_ROUTER_${summary.keyEnvVar}`];
    if (envValue && !isLocalRouterPlaceholderKey(envValue)) {
      keyStore[summary.name] = envValue;
      count++;
    }
  }

  // Alias names exported by the operator (LOCALROUTER_ZAI, LOCAL_ROUTER_ZAI_API_KEY, …)
  for (const [name, value] of Object.entries(process.env)) {
    if (!value || isLocalRouterPlaceholderKey(value)) continue;
    if (!/^LOCAL[_-]?ROUTER_/i.test(name)) continue;
    for (const provider of resolveProvidersForKey(name, allSummaries)) {
      if (keyStore[provider.name]) continue;
      keyStore[provider.name] = value;
      process.env[localRouterEnvVarName(provider.keyEnvVar)] = value;
      count++;
    }
  }

  const modalProxyKey = getModalProxyApiKey();
  if (!keyStore['modal-proxy'] && modalProxyKey) {
    keyStore['modal-proxy'] = modalProxyKey;
    count++;
  }
  return count;
}

type PqcBundleSyncResult =
  | { ok: true; loaded: string[]; skipped: string[] }
  | { ok: false; error: string };

/**
 * Providers whose keys came from the PQC secrets bundle (vs UI save or raw
 * process env). Drives the configuredSource 'pqc' badge so operators can see
 * a key exists in the bundle even when it was packed outside Local Router.
 */
const pqcBundleProviders = new Set<string>();
let lastPqcSyncAt = 0;
const PQC_SYNC_MIN_INTERVAL_MS = 30_000;

/**
 * Bundle drift (2026-10-31): the shared bundle can be rewritten by another
 * consumer while this process runs (observed: the router's LOCALROUTER_* names
 * vanished at 09:59:54). A live router must notice rather than silently serve
 * keys that no longer exist on disk. The fingerprint is stat-only (mtime+size),
 * and a change triggers one read-only resync plus a reported drift record.
 */
export interface PqcBundleDrift {
  detectedAt: string;
  added: string[];
  removed: string[];
  providersBefore: number;
  providersAfter: number;
  resyncOk: boolean;
  fingerprintBefore: string;
  fingerprintAfter: string;
  error?: string;
}

let pqcBundleFingerprint: string | null = null;
let pqcLoadedProviders: string[] = [];
let pqcBundleDrift: PqcBundleDrift | null = null;

function currentBundleFingerprint(): string | null {
  const parts: string[] = [];
  for (const dir of getPqcConfigDirCandidates()) {
    try {
      const stat = fs.statSync(path.join(dir, 'secrets.bundle.json'));
      parts.push(`${dir}|${stat.mtimeMs}|${stat.size}`);
    } catch {
      /* store without a bundle */
    }
  }
  return parts.length > 0 ? parts.join(';') : null;
}

/** Records the post-sync state so the next drift check has a baseline. */
function rememberPqcSyncState(loaded: string[]): void {
  pqcLoadedProviders = [...loaded].sort();
  pqcBundleFingerprint = currentBundleFingerprint();
}

/**
 * Cheap drift check (two stats). When the bundle changed on disk, reload it in
 * memory and record which providers appeared or disappeared. Never writes to
 * the store and never drops in-memory keys — a vanished key is reported, so the
 * operator can decide between re-entering it and restarting.
 */
export function checkPqcBundleDrift(): PqcBundleDrift | null {
  const fingerprint = currentBundleFingerprint();
  if (!fingerprint) return pqcBundleDrift;
  if (pqcBundleFingerprint === null) {
    pqcBundleFingerprint = fingerprint;
    return pqcBundleDrift;
  }
  if (fingerprint === pqcBundleFingerprint) return pqcBundleDrift;

  const before = [...pqcLoadedProviders];
  const result = syncKeysFromPqcBundle({ force: true });
  const after = result.ok ? [...result.loaded].sort() : before;
  const added = after.filter((name) => !before.includes(name));
  const removed = before.filter((name) => !after.includes(name));
  const drift: PqcBundleDrift = {
    detectedAt: new Date().toISOString(),
    added,
    removed,
    providersBefore: before.length,
    providersAfter: after.length,
    resyncOk: result.ok,
    fingerprintBefore: pqcBundleFingerprint,
    fingerprintAfter: fingerprint,
    ...(result.ok ? {} : { error: sanitizeDiagnosticText(String(result.error || 'resync failed')) })
  };
  pqcBundleFingerprint = fingerprint;
  if (result.ok) pqcLoadedProviders = after;
  pqcBundleDrift = drift;

  if (!result.ok || removed.length > 0) {
    console.warn(
      `[PQC] bundle drift: ${added.length} added, ${removed.length} no longer mapped` +
      `${removed.length > 0 ? ` (${removed.join(', ')})` : ''} — in-memory keys kept; re-enter or POST /api/pqc/resync`
    );
  } else if (added.length > 0) {
    console.log(`[PQC] bundle drift: reloaded ${added.length} new provider key(s) (${added.join(', ')})`);
  }
  return drift;
}

/**
 * Run `pqc-secrets export`, map KEY=VAL lines onto registered providers, and
 * load matches into the key store. Retries the export once: the dispatcher
 * script cold-starts uv/python (its first run after reboots can exceed the
 * child timeout or race its dep cache).
 */
function syncKeysFromPqcBundle(options: { force?: boolean } = {}): PqcBundleSyncResult {
  const force = Boolean(options.force);
  if (!force && lastPqcSyncAt > 0 && Date.now() - lastPqcSyncAt < PQC_SYNC_MIN_INTERVAL_MS) {
    return { ok: false, error: 'cooldown' };
  }

  const candidates = getPqcConfigDirCandidates();
  const bundleDirs = candidates.filter((dir) => fs.existsSync(path.join(dir, 'secrets.bundle.json')));

  if (bundleDirs.length === 0) {
    const writeDir = resolveBuiltinWriteDir();
    const defaultBundle = path.join(writeDir, 'secrets.bundle.json');
    if (Object.keys(keyStore).some((k) => k !== 'ollama' && keyStore[k])) {
      persistPqcSecrets();
    }
    if (!fs.existsSync(defaultBundle)) {
      lastPqcSyncAt = Date.now();
      pqcLastLoadError = null;
      return { ok: true, loaded: [], skipped: [] };
    }
    bundleDirs.push(writeDir);
  }

  const loaded: string[] = [];
  const skipped: string[] = [];
  const perDir: { dir: string; engine: string; secrets: number; providers: number }[] = [];
  let anySuccess = false;
  let lastError: unknown = null;

  for (const dir of bundleDirs) {
    let entries: Record<string, string> | null = null;
    let engineUsed = 'unknown';
    try {
      const readResult = readEntriesFromStoreDir(dir);
      entries = readResult.entries;
      engineUsed = readResult.engine;
      anySuccess = true;
    } catch (err) {
      lastError = err;
      perDir.push({ dir, engine: 'error', secrets: 0, providers: 0 });
      continue;
    }
    if (!entries) {
      perDir.push({ dir, engine: engineUsed, secrets: 0, providers: 0 });
      continue;
    }

    let dirSecrets = 0;
    let dirProviders = 0;
    for (const [fullName, rawVal] of Object.entries(entries)) {
      let value = String(rawVal || '');
      if (value.startsWith('Authorization: Bearer ')) {
        value = value.slice('Authorization: Bearer '.length).trim();
      }
      dirSecrets += 1;
      // Inbound access control (2026-11-25): the tunnel access key rides the
      // same bundle as provider keys under a Local Router-prefixed name. Env
      // always wins (noteVaultAccessKey only fills the fallback slot), and the
      // value must never land in the provider keyStore or any /api response.
      if (isInboundAccessKeyName(fullName)) {
        noteVaultAccessKey(value);
        if (!skipped.includes(fullName)) {
          skipped.push(fullName);
        }
        continue;
      }
      const providers = resolveProvidersForKey(fullName, allProviderSummaries());
      const strippedModalAux = stripToolPrefix(fullName);
      const isModalProxyAuxVar =
        strippedModalAux === 'MODAL_PROXY_TOKEN_ID' ||
        strippedModalAux === 'MODAL_PROXY_TOKEN_SECRET' ||
        strippedModalAux === 'MODAL_PROXY_ENDPOINT' ||
        strippedModalAux === 'MODAL_PROXY_URL' ||
        strippedModalAux === 'MODAL_SESSION_ID';
      if (providers.length > 0) {
        if (isLocalRouterPlaceholderKey(value)) {
          continue;
        }
        dirProviders += 1;
        for (const provider of providers) {
          process.env[localRouterEnvVarName(provider.keyEnvVar)] = value;
          process.env[provider.keyEnvVar] = value;
          keyStore[provider.name] = value;
          pqcBundleProviders.add(provider.name);
          if (!loaded.includes(provider.name)) {
            loaded.push(provider.name);
          }
        }
      } else if (isModalProxyAuxVar) {
        process.env[strippedModalAux] = value;
        process.env[localRouterEnvVarName(strippedModalAux)] = value;
      } else {
        process.env[localRouterEnvVarName(stripToolPrefix(fullName))] = value;
        if (!skipped.includes(fullName)) {
          skipped.push(fullName);
        }
      }
    }
    perDir.push({ dir, engine: engineUsed, secrets: dirSecrets, providers: dirProviders });
  }

  // Cross-store visibility (2026-09-20): names/counts only, never values —
  // makes "keys aren't syncing" diagnosable from the boot log alone.
  console.log(`[PQC] sync: ${candidates.length} candidate store(s) checked, ${bundleDirs.length} with bundle`);
  for (const entry of perDir) {
    console.log(`[PQC] sync: ${entry.dir} [${entry.engine}]: ${entry.secrets} secret(s), ${entry.providers} provider-mapped`);
  }
  if (bundleDirs.length > 0 && loaded.length === 0) {
    console.warn(`[PQC] sync: 0 provider keys across ${bundleDirs.length} store(s) — stores hold no provider-mapped keys; save a key in /config/providers or run 'local-router secrets set'`);
  }

  if (!anySuccess && bundleDirs.length > 0) {
    const stderr = (() => {
      const candidate = (lastError as { stderr?: unknown } | null)?.stderr;
      if (typeof candidate === 'string') return candidate.trim();
      if (candidate instanceof Buffer) return candidate.toString('utf8').trim();
      return '';
    })();
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    const errText = `export failed: ${message}${stderr ? ` — stderr: ${sanitizeDiagnosticText(stderr).slice(0, 300)}` : ''}`;
    pqcLastLoadError = sanitizeDiagnosticText(errText, 260);
    return { ok: false, error: errText };
  }

  // A successful export is a loaded bundle even when no entry maps to a
  // provider; the health warning is about decryption, not mapping.
  if (anySuccess) {
    pqcBundleLoaded = true;
    pqcLastLoadError = null;
  }

  const combinedModalProxyKey = getModalProxyApiKey();
  if (combinedModalProxyKey) {
    keyStore['modal-proxy'] = combinedModalProxyKey;
    pqcBundleProviders.add('modal-proxy');
    if (!loaded.includes('modal-proxy')) loaded.push('modal-proxy');
  }
  lastPqcSyncAt = Date.now();
  pqcStoreNamesCache.clear();
  if (skipped.length > 0) {
    console.warn(`[PQC] Unmapped secret name(s): ${skipped.join(', ')} — expected LOCALROUTER_<PROVIDER_API_KEY> (run 'node bin/pqc-doctor.js' for the exact name).`);
  }
  rememberPqcSyncState(loaded);
  return { ok: true, loaded, skipped };
}

function loadPqcSecrets(): void {
  if (process.env.LOCAL_ROUTER_SKIP_PQC_LOAD === 'true') {
    ensureDefaultOllamaApiKey(keyStore);
    pruneDisallowedOllamaCloudRouting();
    return;
  }

  // Built-in per-machine PQC bridge key (ML-KEM-768 + SHA3-256, derived in memory).
  // Gives every new installation a ready-to-use remote bridge access key with zero
  // external pqc-secrets setup. Explicit env or pqc-secrets vault keys still win.
  try {
    const machineKey = deriveMachineBridgeAccessKey();
    noteMachineAccessKey(machineKey.accessKey);
    console.log(`[PQC] Built-in machine bridge key ready (device=${machineKey.deviceId}, epoch=${machineKey.epoch}, fp=${machineKey.fingerprint}).`);
  } catch (err: any) {
    console.warn(`[PQC] Could not initialize built-in machine bridge key: ${String(err?.message || err)}`);
  }

  const candidates = getPqcConfigDirCandidates();
  const hasAnyBundle = candidates.some((dir) => fs.existsSync(path.join(dir, 'secrets.bundle.json')));

  if (!hasAnyBundle) {
    pqcLastLoadError = null;
    const writeDir = resolveBuiltinWriteDir();
    console.log(`[PQC] Built-in FIPS 203 PQC secrets engine active (${BUILTIN_PQC_ALGORITHM}; store=${writeDir}).`);
    console.log(`[PQC] No keys saved yet — add provider API keys in /config/providers or via 'local-router secrets set' (zero plaintext files on disk).`);
    const envCount = loadKeysFromEnvironment();
    if (envCount > 0) {
      console.log(`[PQC] Loaded ${envCount} provider key(s) from environment.`);
    }
    ensureDefaultOllamaApiKey(keyStore);
    pruneDisallowedOllamaCloudRouting();
    reportMissingProviders();
    return;
  }

  const sync = syncKeysFromPqcBundle({ force: true });
  if (sync.ok) {
    pqcLastLoadError = null;
    if (sync.loaded.length > 0) {
      pqcBundleLoaded = true;
      console.log(`[PQC] Loaded ${sync.loaded.length} provider key(s) from PQC bundle: ${sync.loaded.join(', ')}`);
    }
    if (sync.skipped.length > 0) {
      console.log(`[PQC] Env vars not mapped to providers: ${sync.skipped.join(', ')}`);
    }
  } else {
    pqcLastLoadError = sanitizeDiagnosticText(sync.error || 'pqc bundle export failed', 260);
    console.log(`[PQC] Failed to load bundle: ${sync.error}`);
    console.log(`[PQC] Built-in FIPS 203 PQC engine (${BUILTIN_PQC_ALGORITHM}) remains active for saving new keys; checking environment variables.`);
  }
  const envCount = loadKeysFromEnvironment();
  if (envCount > 0) {
    console.log(`[PQC] Loaded ${envCount} additional provider key(s) from environment.`);
  }
  ensureDefaultOllamaApiKey(keyStore);
  pruneDisallowedOllamaCloudRouting();
  reportMissingProviders();
}

function reportMissingProviders(): void {
  const allSummaries = allProviderSummaries();
  const missing = allSummaries.filter((s) => !keyStore[s.name] && !isOAuthProvider(s.name)).map((s) => s.name);
  if (missing.length > 0) {
    const missingWithoutOllama = missing.filter((name) => name !== 'ollama');
    if (missingWithoutOllama.length > 0) {
      console.log(`[PQC] Providers without keys: ${missingWithoutOllama.join(', ')}`);
    }
  }
}

function findProviderByEnvVar(envVar: string): ProviderSummary | undefined {
  return allProviderSummaries().find((s) => s.keyEnvVar === envVar);
}

export type PqcSecretMapping = {
  name: string;
  providers: string[];
  canonical: string | null;
  suggestion?: string | null;
};

export type PqcAuxiliaryKey = {
  name: string;
  kind: string;
  target: string;
  note: string;
};

export type PqcStoreReport = {
  dir: string;
  bundlePath: string;
  exists: boolean;
  engine?: 'builtin' | 'external-cli';
  secretNames: string[];
  mapped: PqcSecretMapping[];
  auxiliary?: PqcAuxiliaryKey[];
  unmapped: PqcSecretMapping[];
  error?: string;
};

/**
 * Operator-facing PQC diagnostics: which stores are scanned, which secret
 * names each store holds (names only — never values), and whether each name
 * maps to a provider. This is what turns "keys aren't picked up" into an
 * exact next action.
 */
export function pqcStatusReport(): {
  selectedStore: string;
  engine: string;
  algorithm: string;
  builtinEngine: {
    available: true;
    name: string;
    algorithm: string;
    storeDir: string;
    bundlePath: string;
    exists: boolean;
    zeroPlaintext: true;
  };
  externalCli: {
    available: boolean;
    path: string | null;
  };
  lastError: string | null;
  stores: PqcStoreReport[];
  bundleLoaded: boolean;
  lastSyncAt: string | null;
  loadedProviders: Array<{ provider: string; keyEnvVar: string; canonical: string }>;
  missingProviders: string[];
  expectedNames: Array<{ provider: string; keyEnvVar: string; canonical: string; aliases: string[] }>;
  bundleDrift: PqcBundleDrift | null;
  engineStore: unknown;
} {
  // Cheap stat-based check: a bundle rewritten while this process runs is
  // reloaded here (read-only) and the drift is reported with the status.
  checkPqcBundleDrift();
  const summaries = allProviderSummaries();
  const stores: PqcStoreReport[] = [];

  for (const dir of getPqcConfigDirCandidates()) {
    const bundlePath = path.join(dir, 'secrets.bundle.json');
    const report: PqcStoreReport = {
      dir,
      bundlePath,
      exists: fs.existsSync(bundlePath),
      secretNames: [],
      mapped: [],
      auxiliary: [],
      unmapped: []
    };
    if (report.exists) {
      try {
        const listed = listNamesFromStoreDir(dir);
        report.engine = listed.engine;
        for (const name of listed.names) {
          report.secretNames.push(name);
          const providers = resolveProvidersForKey(name, summaries);
          const mapping: PqcSecretMapping = {
            name,
            providers: providers.map((provider) => provider.name),
            canonical: providers.length > 0 ? localRouterEnvVarName(providers[0].keyEnvVar) : null
          };
          if (providers.length > 0) {
            report.mapped.push(mapping);
          } else {
            const aux = classifyAuxiliaryBundleKey(name);
            if (aux) {
              report.auxiliary?.push({ name, ...aux });
            } else {
              mapping.suggestion = suggestKeyName(name, summaries);
              report.unmapped.push(mapping);
            }
          }
        }
      } catch (error: any) {
        report.error = sanitizeDiagnosticText(String(error?.message || error));
      }
    }
    stores.push(report);
  }

  const loadedProviders: Array<{ provider: string; keyEnvVar: string; canonical: string }> = [];
  for (const summary of summaries) {
    if (!keyStore[summary.name]) continue;
    loadedProviders.push({
      provider: summary.name,
      keyEnvVar: summary.keyEnvVar,
      canonical: localRouterEnvVarName(summary.keyEnvVar)
    });
  }

  const externalBin = getPqcBinPath();
  const builtinDir = resolveBuiltinWriteDir();
  const builtinBundlePath = path.join(builtinDir, 'secrets.bundle.json');

  // Engine-side store resolution (2026-10-29): the same answer `pqc-secrets
  // store --json` gives any shell, so operators can compare platforms.
  let engineStore: unknown = null;
  if (externalBin && hasExternalPqcPythonEngine(externalBin)) {
    try {
      engineStore = JSON.parse(execPqcBin(['store', '--json'], { timeout: 8000 }));
    } catch {
      engineStore = null;
    }
  }
  if (!engineStore) {
    const verify = fs.existsSync(builtinBundlePath) ? verifyBuiltinPqcBundle(builtinDir) : null;
    engineStore = {
      engine: BUILTIN_PQC_ENGINE_NAME,
      algorithm: BUILTIN_PQC_ALGORITHM,
      store: builtinDir,
      bundleExists: fs.existsSync(builtinBundlePath),
      keyCount: verify?.valid ? verify.count : 0,
      source: process.env.PQC_CONFIG_DIR || process.env.PQC_SECRETS_DIR ? 'env' : 'builtin'
    };
  }

  const usedExternal = stores.some((s) => s.exists && s.engine === 'external-cli');
  const usedBuiltin = stores.some((s) => s.exists && s.engine === 'builtin');
  const activeEngine = usedExternal && usedBuiltin
    ? `${BUILTIN_PQC_ENGINE_NAME}+external-cli`
    : usedExternal
      ? 'external-cli'
      : BUILTIN_PQC_ENGINE_NAME;

  return {
    selectedStore: getPqcConfigDir(),
    engine: activeEngine,
    algorithm: BUILTIN_PQC_ALGORITHM,
    builtinEngine: {
      available: true,
      name: BUILTIN_PQC_ENGINE_NAME,
      algorithm: BUILTIN_PQC_ALGORITHM,
      storeDir: builtinDir,
      bundlePath: builtinBundlePath,
      exists: fs.existsSync(builtinBundlePath),
      zeroPlaintext: true
    },
    externalCli: {
      available: Boolean(externalBin),
      path: externalBin || null
    },
    lastError: pqcLastLoadError,
    stores,
    bundleLoaded: pqcBundleLoaded,
    lastSyncAt: lastPqcSyncAt > 0 ? new Date(lastPqcSyncAt).toISOString() : null,
    loadedProviders,
    missingProviders: summaries
      .filter((summary) => !keyStore[summary.name] && !isOAuthProvider(summary.name))
      .map((summary) => summary.name),
    expectedNames: summaries.map((summary) => ({
      provider: summary.name,
      keyEnvVar: summary.keyEnvVar,
      canonical: localRouterEnvVarName(summary.keyEnvVar),
      aliases: providerKeyAliases(summary)
    })),
    bundleDrift: pqcBundleDrift,
    engineStore
  };
}

/** Re-export the bundles and reload provider keys without a restart. */
export function pqcResync(): {
  ok: boolean;
  loaded: string[];
  skipped: string[];
  error?: string;
  loadedProviderCount: number;
} {
  const result = syncKeysFromPqcBundle({ force: true });
  if (!result.ok) {
    return { ok: false, loaded: [], skipped: [], error: result.error, loadedProviderCount: Object.keys(keyStore).length };
  }
  return {
    ok: true,
    loaded: result.loaded,
    skipped: result.skipped,
    loadedProviderCount: Object.keys(keyStore).length
  };
}

function providerSummariesForEnvVar(envVar: string): ProviderSummary[] {
  return allProviderSummaries().filter((summary) => summary.keyEnvVar === envVar);
}

/**
 * Local Router's namespaced copy of a provider key: bundle sync and key
 * saves write ONLY this name, and every lookup reads ONLY this name — ambient
 * same-named variables for other tools (e.g. a plainly named KILO_API_KEY)
 * are deliberately invisible to Local Router so limit-scoped keys can't be
 * consumed by the wrong tool.
 */
function localRouterEnvVarName(keyEnvVar: string): string {
  return `LOCALROUTER_${keyEnvVar}`;
}

/**
 * Reads a provider key from the environment, accepting both the consumer-prefixed name and the
 * bare name the provider documents.
 *
 * The prefixed form stays first so an operator who deliberately sets a router-scoped value wins.
 * The bare form matters because that is the name in every provider's own documentation and in the
 * fleet tooling (ainish-rag resolves `TYPESAFE_API_KEY`, for example). Accepting only the prefixed
 * name meant an operator who followed the docs set a variable that was silently ignored, and the
 * provider then reported "no key" with no hint that a value was present under another name.
 */
function providerEnvKeyValue(keyEnvVar: string): string | undefined {
  const prefixed = process.env[localRouterEnvVarName(keyEnvVar)];
  if (typeof prefixed === 'string' && prefixed.trim() && !isLocalRouterPlaceholderKey(prefixed)) {
    return prefixed;
  }
  const bare = process.env[keyEnvVar];
  if (typeof bare === 'string' && bare.trim() && !isLocalRouterPlaceholderKey(bare)) {
    return bare;
  }
  return undefined;
}

/** Catalog providers may share one env var (e.g. opencode-go + opencode-zen → OPENCODE_API_KEY). */
function setProviderKeyForEnvVar(envVar: string, keyValue: string): void {
  process.env[localRouterEnvVarName(envVar)] = keyValue;
  for (const summary of providerSummariesForEnvVar(envVar)) {
    keyStore[summary.name] = keyValue;
    uiSavedProviderKeys.add(summary.name);
  }
}

function clearProviderKeyForProvider(providerName: string): void {
  const summary = getProviderSummary(providerName);
  if (!summary) return;
  const envVar = summary.keyEnvVar;
  for (const sibling of providerSummariesForEnvVar(envVar)) {
    delete keyStore[sibling.name];
    uiSavedProviderKeys.delete(sibling.name);
    pqcBundleProviders.delete(sibling.name);
  }
  // Namespaced copy only — the operator's plainly-named ambient variable for
  // other tools is never touched.
  delete process.env[localRouterEnvVarName(envVar)];
  clearFallbackServingState();
}

export type PqcPersistResult = { ok: boolean; persisted: number; engine?: string; error?: string };

function buildDesiredLocalRouterSecrets(): {
  desiredEntries: Record<string, string>;
  packedEnvVars: Set<string>;
} {
  const desiredEntries: Record<string, string> = {};
  const packedEnvVars = new Set<string>();
  for (const [providerName, keyValue] of Object.entries(keyStore)) {
    if (!keyValue) continue;
    if (isLocalRouterPlaceholderKey(keyValue)) continue;
    if (providerName === 'ollama' && isOllamaPlaceholderKey(keyValue)) continue;
    const summary = getProviderSummary(providerName);
    if (summary) {
      const namespaced = localRouterEnvVarName(summary.keyEnvVar);
      if (!packedEnvVars.has(namespaced)) {
        packedEnvVars.add(namespaced);
        desiredEntries[namespaced] = keyValue;
      }
    }
  }
  for (const auxName of [
    'MODAL_PROXY_TOKEN_ID',
    'MODAL_PROXY_TOKEN_SECRET',
    'MODAL_PROXY_ENDPOINT',
    'MODAL_PROXY_URL',
    'MODAL_SESSION_ID'
  ]) {
    if (process.env[auxName]) {
      desiredEntries[auxName] = process.env[auxName]!;
    }
  }
  return { desiredEntries, packedEnvVars };
}

function persistWithBuiltinEngine(
  targetDir: string,
  desiredEntries: Record<string, string>,
  packedEnvVars: Set<string>
): PqcPersistResult {
  const summaries = allProviderSummaries();
  const bundlePath = path.join(targetDir, 'secrets.bundle.json');
  const existingNames = fs.existsSync(bundlePath) ? listBuiltinPqcNames(targetDir) : [];
  const desiredNames = new Set<string>(Object.keys(desiredEntries));
  const staleNames = existingNames.filter((name) => {
    if (desiredNames.has(name)) return false;
    if (packedEnvVars.has(name)) return true;
    if (!/^LOCAL[_-]?ROUTER_/.test(name)) return false;
    return resolveProvidersForKey(name, summaries).length > 0;
  });

  if (desiredNames.size === 0 && staleNames.length === 0) {
    return { ok: true, persisted: 0, engine: BUILTIN_PQC_ENGINE_NAME };
  }

  let result;
  if (desiredNames.size === 0) {
    result = deleteBuiltinPqcEntries(targetDir, staleNames);
  } else {
    result = setBuiltinPqcEntries(targetDir, desiredEntries, { deleteNames: staleNames });
  }

  pqcBundleLoaded = true;
  pqcLastLoadError = null;
  lastPqcSyncAt = Date.now();
  const loadedNow = summaries
    .filter((s) => Boolean(keyStore[s.name]) && !(s.name === 'ollama' && isOllamaPlaceholderKey(keyStore[s.name])))
    .map((s) => s.name);
  rememberPqcSyncState(loadedNow);
  console.log(
    `[PQC] Persisted ${desiredNames.size} key(s) to ${result.bundlePath} via built-in ML-KEM-768 engine (${result.deleted.length} stale name(s) reconciled).`
  );
  return { ok: true, persisted: desiredNames.size, engine: BUILTIN_PQC_ENGINE_NAME };
}

function persistPqcSecrets(): PqcPersistResult {
  const fail = (error: string): PqcPersistResult => ({ ok: false, persisted: 0, error });
  const { desiredEntries, packedEnvVars } = buildDesiredLocalRouterSecrets();
  const primaryDir = getPqcConfigDir();
  const primaryCompat = canBuiltinEngineHandleDir(primaryDir);

  // Path 1: Built-in pure-Node FIPS 203 engine (default for every fresh and
  // file-backed store; zero external binary / Python / uv dependency, 100%
  // byte-for-byte compatible with `~/.config/pqc-secrets/secrets.bundle.json`).
  if (primaryCompat.ok) {
    try {
      return persistWithBuiltinEngine(primaryDir, desiredEntries, packedEnvVars);
    } catch (err) {
      const msg = sanitizeDiagnosticText((err as Error).message || String(err));
      console.error('[PQC] Built-in PQC engine persistence failed:', msg);
      return fail(msg);
    }
  }

  // Path 2: Primary store uses an external identity root (`vault.pqc`, OS
  // keychain, or legacy `rust-fips203`). Use external `pqc-secrets` CLI when
  // available so `vault.pqc` custody and audit logs stay intact.
  const bin = getPqcBinPath();
  if (!bin) {
    // Path 3: External store cannot be unlocked without external CLI; persist
    // safely in Local Router's isolated built-in FIPS 203 vault without ever
    // touching the external store or writing plaintext to disk.
    const fallbackDir = getBuiltinFallbackStoreDir();
    try {
      console.log(
        `[PQC] Primary store (${primaryDir}) uses ${primaryCompat.reason} and external pqc-secrets CLI is unavailable; ` +
        `encrypting keys in built-in FIPS 203 vault at ${fallbackDir}.`
      );
      return persistWithBuiltinEngine(fallbackDir, desiredEntries, packedEnvVars);
    } catch (err) {
      const msg = sanitizeDiagnosticText((err as Error).message || String(err));
      console.error('[PQC] Fallback built-in PQC engine persistence failed:', msg);
      return fail(msg);
    }
  }

  try {
    const managedEnvVars = new Set<string>();
    for (const summary of allProviderSummaries()) {
      managedEnvVars.add(localRouterEnvVarName(summary.keyEnvVar));
      managedEnvVars.add(summary.keyEnvVar);
    }
    const desiredNames = new Set<string>(Object.keys(desiredEntries));
    const desiredLines = Object.entries(desiredEntries).map(([k, v]) => `${k}=${v}`);

    // Preferred path (2026-10-29 skill): upsert only the names Local Router
    // owns with `set --stdin`, then reconcile deletions with `del`. Only invoke
    // when the sibling Python engine is present (packaged Desktop App bundles
    // use native `export` + `pack` below directly with zero Python stalls).
    if (hasExternalPqcPythonEngine(bin)) {
      try {
        if (desiredLines.length > 0) {
          execPqcBin(['set', '--stdin'], { input: desiredLines.join('\n') + '\n', timeout: 30000 });
        }
        if (fs.existsSync(getPqcBundlePath())) {
          const listed = JSON.parse(execPqcBin(['list', '--json'], { timeout: 15000 }));
          const existing: string[] = Array.isArray(listed?.names) ? listed.names : [];
          const stale = existing.filter((name) => {
            if (desiredNames.has(name)) return false;
            if (packedEnvVars.has(name)) return true;
            if (!/^LOCAL[_-]?ROUTER_/.test(name)) return false;
            return resolveProvidersForKey(name, allProviderSummaries()).length > 0;
          });
          if (stale.length > 0) {
            execPqcBin(['del', ...stale], { timeout: 30000 });
          }
          if (desiredNames.size > 0) {
            const verified = JSON.parse(execPqcBin(['list', '--json'], { timeout: 15000 }));
            const present = new Set<string>(Array.isArray(verified?.names) ? verified.names : []);
            const missing = Array.from(desiredNames).filter((name) => !present.has(name));
            if (missing.length > 0) {
              return fail(`bundle verification failed for ${missing.join(', ')}`);
            }
          }
          pqcBundleLoaded = true;
          pqcLastLoadError = null;
          console.log(`[PQC] Persisted ${desiredNames.size} key(s) to ${getPqcBundlePath()} via external pqc-secrets set/del (${stale.length} stale name(s) reconciled).`);
          return { ok: true, persisted: desiredNames.size, engine: 'external-cli' };
        }
        if (desiredNames.size === 0) {
          return { ok: true, persisted: 0, engine: 'external-cli' };
        }
      } catch {
        // Older vendored engine without set/del/list --json: fall through to
        // the legacy full rewrite so upgrades stay backward compatible.
      }
    }

    const preservedLines: string[] = [];
    if (fs.existsSync(getPqcBundlePath())) {
      let existingOutput: string | null = null;
      try {
        existingOutput = execPqcBin(['export'], { timeout: 120000 });
      } catch (err) {
        console.error('[PQC] Cannot persist safely: existing bundle export failed — not overwriting. Error:', sanitizeDiagnosticText(String((err as Error).message)));
        return fail('existing bundle export failed; write aborted');
      }
      for (const rawLine of (existingOutput || '').split(/\r?\n/)) {
        const line = rawLine.trim();
        const match = line.match(/^export\s+([A-Z0-9_]+)=(.+)$/);
        if (!match) continue;
        if (managedEnvVars.has(match[1])) continue;
        if (resolveProvidersForKey(match[1], allProviderSummaries()).length > 0) continue;
        preservedLines.push(`${match[1]}=${unquoteSecretValue(match[2])}`);
      }
    }

    const lines: string[] = [...preservedLines, ...desiredLines];
    if (lines.length === 0) return { ok: true, persisted: 0, engine: 'external-cli' };

    if (!ensurePqcKeypair(bin)) {
      console.error(`[PQC] Cannot persist: no keypair at ${getPqcPubkeyPath()}. Run 'bin/pqc-secrets keygen' manually.`);
      return fail('no PQC keypair available');
    }
    execPqcBin(['pack'], {
      input: lines.join('\n') + '\n',
      timeout: 30000
    });

    const verifyOutput = execPqcBin(['export'], { timeout: 120000 });
    const exported = new Set<string>();
    for (const rawLine of (verifyOutput || '').split(/\r?\n/)) {
      const match = rawLine.trim().match(/^export\s+([A-Z0-9_]+)=/);
      if (match) exported.add(match[1]);
    }
    const missing = Array.from(packedEnvVars).filter((name) => !exported.has(name));
    if (missing.length > 0) {
      console.error(`[PQC] Bundle verification failed; missing after pack: ${missing.join(', ')}`);
      return {
        ok: false,
        persisted: packedEnvVars.size - missing.length,
        error: `bundle verification failed for ${missing.join(', ')}`
      };
    }

    pqcBundleLoaded = true;
    pqcLastLoadError = null;
    pqcStoreNamesCache.clear();
    console.log(`[PQC] Persisted ${lines.length} key(s) to ${getPqcBundlePath()} (verified ${packedEnvVars.size} provider key(s)).`);
    return { ok: true, persisted: packedEnvVars.size, engine: 'external-cli' };
  } catch (err) {
    console.error('[PQC] Failed to persist secrets via external CLI:', sanitizeDiagnosticText((err as Error).message || String(err)));
    return fail((err as Error).message || String(err));
  }
}

app.head('/', (req: Request, res: Response) => {
  res.status(200).end();
});

app.get('/', (req: Request, res: Response) => {
  res.type('text/plain').send('Ollama is running');
});


app.get('/ui', (req: Request, res: Response) => {
  res.redirect('/config');
});

const configState = {
  get customProviderStore() { return customProviderStore; },
  set customProviderStore(val) { customProviderStore = val; },
  get thinkingProxyEnabled() { return thinkingProxyEnabled; },
  set thinkingProxyEnabled(val) { thinkingProxyEnabled = val; },
  get waferZdrEnabled() { return waferZdrEnabled; },
  set waferZdrEnabled(val) { waferZdrEnabled = val; },
  get endpointModelsCache() { return endpointModelsCache; },
  set endpointModelsCache(val) { endpointModelsCache = val; }
};

export const agentProxyConfig: AgentProxyConfig = loadAgentProxyConfig();

export function remapClaudeCodeModel(originalModel: string, config?: AgentProxyConfig): string {
  const cfg = config || agentProxyConfig;
  if (!cfg?.claudeCode?.enabled) return originalModel;

  const models = cfg.claudeCode.models || {};
  const lower = String(originalModel || '').toLowerCase().trim();

  const resolveTarget = (target?: string) => {
    if (!target) return undefined;
    const t = target.trim();
    if (t === '' || t === 'passthrough') return undefined;
    return t;
  };

  // 1. Sonnet 5 (1M context) slot
  if (lower.includes('sonnet-5') || lower.includes('sonnet 5')) {
    if (models.sonnet5_1m === 'passthrough') return originalModel;
    const target = resolveTarget(models.sonnet5_1m);
    if (target) return target;
  }

  // 2. Opus (1M context) slot
  if (lower.includes('opus')) {
    if (models.opus1m === 'passthrough') return originalModel;
    const target = resolveTarget(models.opus1m);
    if (target) return target;
  }

  // 3. Haiku slot
  if (lower.includes('haiku')) {
    if (models.haiku === 'passthrough') return originalModel;
    const target = resolveTarget(models.haiku);
    if (target) return target;
  }

  // 4. Sonnet slot
  if (lower.includes('sonnet')) {
    if (models.sonnet === 'passthrough') return originalModel;
    const target = resolveTarget(models.sonnet);
    if (target) return target;
  }

  // 5. Default slot
  if (models.default === 'passthrough') return originalModel;
  const defaultTarget = resolveTarget(models.default);
  if (defaultTarget && (lower === 'default' || lower === '' || lower.includes('claude'))) {
    return defaultTarget;
  }

  return originalModel;
}

const configApiDeps = {
  state: configState,
  keyStore,
  getProviderSummary,
  setProviderKeyForEnvVar,
  persistPqcSecrets,
  pqcStatusReport,
  pqcResync,
  providerSummariesForEnvVar,
  DEFAULT_OLLAMA_API_KEY,
  clearProviderKeyForProvider,
  modelSourceConfig,
  persistModelSourceConfig,
  canonicalProviderSlug,
  isLocalRouterProviderName,
  filterConfiguredModels,
  ensureOllamaBackend,
  queryAllProviderEndpoints,
  queryProviderEndpoints,
  refreshProviderEndpointModels,
  ensureCurationDefaultsForCache,
  reconcileOperatorClearedProviders,
  deselectAllProviderCurationKeys,
  snapshotFullCurationBackup,
  scheduleRecheckForFallbackReferences,
  writeProviderEndpointsDoc,
  evaluateCurationShrink,
  syncKeysFromPqcBundle,
  localRouterEnvVarName,
  mergeProviderEndpointModels,
  knownProviderModels,
  persistEndpointModelsCache,
  filterOllamaCloudPullTags,
  effectiveProviderModels,
  ollamaCloudRoutingAllowsPro,
  pullOllamaCloudModels,
  providerConfigs,
  parseProviderCatalogMode,
  catalogModelsForMode,
  providerModelsGroupedByProvider,
  persistProviderModels,
  parseSingleProviderModel,
  findPresentedNameConflict,
  parseCustomProviderPayload,
  persistCustomProviders,
  tombstoneLocalBackend,
  isCustomProvider,
  providerReferencedInRouting,
  fallbackModelStore,
  cloneFallbackModel,
  candidateAvailability,
  parseFallbackModel,
  normalizeFallbackRouteId,
  PORT,
  configureVSCodeModelPicker,
  systemPromptConfig,
  persistSystemPrompt,
  agentProxyConfig,
  thinkingLevelApiPayload,
  thinkingLevelStore,
  persistThinkingConfig,
  persistWaferConfig,
  waferZdrApiPayload,
  DEFAULT_FALLBACK_MODELS_TEXT,
  DEFAULT_CHAIN_OF_DRAFT_PROMPT,
  DEFAULT_THINKING_LEVEL,
  activeProviderModelList,
  activeFallbackModels,
  resolveModelTarget,
  topologyCandidateFor,
  candidateOrderForRoute,
  cloneProviderModel,
  editableProviderModels,
  ensureCuratedOverrideSelection,
  fallbackModelPresentation,
  fallbackPresentedModelId,
  findFallbackModel,
  findPresentedModel,
  findProviderModel,
  findCatalogModel,
  modelStore,
  parseProviderModels,
  persistFallbackModels,
  noteAppliedRouterSettings,
  getCurrentFallbackMeta,
  detectSplitBrainRouterSettings,
  runFallbackCloudSync,
  persistedProviderModelOverrides,
  providerModelSource,
  resolveCatalogModels,
  sanitizeDiagnosticText,
  validateFallbackReferences,
  isOAuthProvider,
  getOAuthStatus,
  getOAuthStateSafe,
  clearOAuthCredentials,
  refreshOAuthToken,
  fetchOAuthProviderModels
};

registerConfigApiRoutes(app, configApiDeps);

registerOpenAIStaticKeyResolver(() => {
  const stored = keyStore['openai'];
  return stored && !isLocalRouterPlaceholderKey(stored) ? stored : undefined;
});

// Statically bundled specialized providers (OAuth / Modal / Ollama).
// Static imports guarantee esbuild bundles them into the single-file Desktop
// CJS binary (`local-router-server.cjs`) where dynamic `import(\`./providers/${name}\`)`
// would fail with MODULE_NOT_FOUND and silently lose OAuth header resolution.
const STATIC_SPECIALIZED_PROVIDERS: Record<string, ProxyProvider> = {
  antigravity: antigravityProvider,
  cursor: cursorProvider,
  'github-copilot': githubCopilotProvider,
  'modal-proxy': modalProxyProvider,
  ollama: ollamaProvider,
  openai: openaiProvider
};

// Lazy load provider module
async function loadProvider(name: string): Promise<ProxyProvider | null> {
  if (STATIC_SPECIALIZED_PROVIDERS[name]) {
    return STATIC_SPECIALIZED_PROVIDERS[name];
  }
  try {
    const mod = await import(`./providers/${name}`);
    return mod.default || mod;
  } catch (err) {
    const summary = getProviderSummary(name);
    if (!summary) {
      console.error(`Failed to load provider: ${name}`);
      return null;
    }

    return {
      name: summary.name,
      baseUrl: providerBaseUrl(summary),
      getHeaders: (): Record<string, string> => {
        // A standard local backend (llama.cpp, Unsloth) is an on-machine app:
        // its key must never be sent anywhere but loopback. A provider record
        // pointed at a public host is refused here, before any request.
        const endpoint = providerBaseUrl(summary);
        if (standardLocalBackend(summary.name) && !localBackendKeyEgressAllowed(endpoint)) {
          throw new Error(
            `${summary.name} is a local backend; refusing to send its key to a non-loopback endpoint (${endpoint}). Point it at 127.0.0.1.`
          );
        }
        // Local loopback backends (llama.cpp `llama-server`, Unsloth) are
        // detected, never started. Unsloth Studio requires its own bearer key
        // (`sk-unsloth-…`), llama.cpp is normally keyless — so send auth only
        // when a key is actually configured. Throwing when a loopback backend
        // has no key broke offline-tolerant registration (2026-09-07).
        if (isLocalLoopbackProvider(summary.name)) {
          const localKey = keyStore[summary.name] || providerEnvKeyValue(summary.keyEnvVar);
          return localKey
            ? { 'Content-Type': 'application/json', Authorization: `Bearer ${localKey}` }
            : { 'Content-Type': 'application/json' };
        }
        const key = keyStore[summary.name] || providerEnvKeyValue(summary.keyEnvVar);
        if (!key) {
          throw new Error(`${summary.keyEnvVar} is not set for ${summary.name}`);
        }

        return {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        };
      },
      getModels: async () => {
        const models = effectiveProviderModels(summary.name);
        return models.map((model) => ({
          id: model.model,
          object: 'model',
          owned_by: summary.name
        }));
      }
    };
  }
}


function modelPresentationList() {
  const providers = allProviderSummaries();
  if (providers.length === 0) {
    return applyEndpointCuration(endpointModelsCache);
  }

  return providers.flatMap((provider) => effectiveProviderModels(provider.name));
}

type ProviderCatalogMode = 'active' | 'custom' | 'all';

function parseProviderCatalogMode(raw: unknown): ProviderCatalogMode {
  const value = String(raw || 'active').trim().toLowerCase();
  if (value === 'custom' || value === 'all' || value === 'active') {
    return value;
  }
  return 'active';
}

function customCatalogModels(): ProviderModel[] {
  // Single-catalog regime (2026-08-20): the management view is every known
  // model — curated ∪ untoggled discoveries ∪ overrides. Off-by-default
  // refresh (2026-08-22) means the curated set can legitimately be empty;
  // management surfaces must never show nothing while the catalog is known.
  return allCatalogModels();
}

function allCatalogModels(): ProviderModel[] {
  // Everything known: registry/override/custom inventory ∪ curated serving ∪
  // live cache discoveries. Registry entries are meaningful chain candidates
  // even when never curated or cached, so chain authoring (bootstrap,
  // validation, toggles) resolves against this full inventory.
  const byKey = new Map<string, ProviderModel>();
  for (const model of modelPresentationList()) {
    byKey.set(`${model.provider}::${model.model}`, model);
  }
  for (const model of endpointModelsCache) {
    byKey.set(`${model.provider}::${model.model}`, model);
  }
  // Local loopback backends: registered models resolve for routing, chain
  // authoring, and validation even while the backend is offline.
  for (const model of localLoopbackRegisteredModels()) {
    byKey.set(`${model.provider}::${model.model}`, model);
  }
  return Array.from(byKey.values()).sort((a, b) => a.id.localeCompare(b.id));
}

function catalogModelsForMode(mode: ProviderCatalogMode): ProviderModel[] {
  if (mode === 'all') {
    return allCatalogModels();
  }
  if (mode === 'custom') {
    return customCatalogModels();
  }
  return providerCatalogModels();
}

function providerModelsGroupedByProvider(models: ProviderModel[]) {
  const grouped = new Map<string, ProviderModel[]>();
  for (const model of models) {
    const bucket = grouped.get(model.provider) || [];
    bucket.push(model);
    grouped.set(model.provider, bucket);
  }

  return allProviderSummaries().map((provider) => ({
    provider: provider.name,
    source: providerModelSource(provider.name),
    models: (grouped.get(provider.name) || []).sort((a, b) => a.id.localeCompare(b.id))
  }));
}

ensureLocalRouterConfigDir();
migrateLegacyConfigIfNeeded();
loadCustomProviders();
// Model-source + toggle-store cache must load BEFORE persisted routes:
// route validation resolves candidates through the catalog, which is only
// populated after the legacy-catalog migration seeds it.
loadModelSourceConfig();

// Re-apply the configured default curation config at boot: a named saved
// selection the operator marked as the baseline for every server start.
if (modelSourceConfig.defaultCurationConfig) {
  const defaultConfig = loadCurationConfigs().find((config) => config.name === modelSourceConfig.defaultCurationConfig);
  if (defaultConfig) {
    modelSourceConfig.curatedEndpointModelKeys = Array.from(new Set(defaultConfig.selectedKeys))
      .slice(0, MAX_CURATED_ENDPOINT_MODEL_KEYS);
    modelSourceConfig.curationEnabled = true;
    try {
      persistModelSourceConfig();
      console.log(`[catalog] Applied default curation config "${defaultConfig.name}" (${modelSourceConfig.curatedEndpointModelKeys.length} models).`);
    } catch (error: unknown) {
      console.error('Failed to persist default curation config application:', sanitizeDiagnosticText(String(error instanceof Error ? error.message : error)));
    }
  } else {
    console.warn(`[catalog] Default curation config "${modelSourceConfig.defaultCurationConfig}" not found in curation-configs.json — leaving selection unchanged.`);
  }
}
loadEndpointModelsCache();
loadPersistedProviderModels();
seedRegistryBaselines();
reconcileRegistryMetadata();
if (shouldServe) {
  startCatalogHealthMonitor();
  startCatalogAutoRefresh();
}
mergeBaselineProviderModelOverrides();
seedRegistryCatalogIfNeeded();
ensureMissingProvidersSeededInCache();
ensureStandardLocalBackends();
loadPersistedFallbackModels();
if (waferZdrEnabled) {
  console.log('[Wafer] ZDR enabled for GLM-5.1, Kimi-K2.6, deepseek-v4-pro');
}
// A build that reads the checkout copy must not lose the chain an older build
// left in ~/.config/local-router, so the first boot copies it across once before
// the loader (and then the watcher) treats the checkout file as authoritative.
seedRouterSettings();
migrateLegacyFallbackModelsFile();
loadPersistedRouterSettings();
if (shouldServe) {
  watchRouterSettingsFile();
  startFallbackCloudSyncLoop();
}
loadPersistedSystemPrompt();
loadPersistedThinkingConfig();
loadWaferConfig();
migratePersistedRoutingConfig();

// Empty-by-default (2026-08-24): no curated chains are seeded at boot. Users
// author their own chains in /config/fallback, or declare the complete route
// set (plus optional curation) in a startup config file: `local-router start
// --config <file>` or LOCAL_ROUTER_ROUTES_CONFIG (template: config/routes.example.json).
// Boot only cleans long-deprecated route ids from pre-existing stores.

function cleanupObsoletePresetRoutes() {
  let changed = false;
  for (const obsoleteId of OBSOLETE_PRESET_ROUTE_IDS) {
    if (fallbackModelStore[obsoleteId]) {
      delete fallbackModelStore[obsoleteId];
      changed = true;
      console.log(`[router] Removed obsolete preset fallback "${obsoleteId}".`);
    }
  }
  if (changed) {
    try { persistFallbackModels({ bumpMeta: false, skipCloudPush: true }); } catch (e: any) {
      console.error('[router] Failed to persist obsolete preset cleanup:', sanitizeDiagnosticText(String(e?.message || e)));
    }
  }
}

type RoutesConfigFile = {
  fallbackModels?: Record<string, string[] | { models?: string[]; disabledModels?: string[] }>;
  curation?: { enabled?: boolean; selectedKeys?: string[] };
  filterConfigured?: boolean;
};

function routesConfigFatal(message: string): never {
  console.error(`[config] ${message}`);
  process.exit(1);
}

function applyRoutesConfigFileIfSet() {
  const rawPath = String(process.env.LOCAL_ROUTER_ROUTES_CONFIG || '').trim();
  if (!rawPath) return;

  const configPath = path.resolve(rawPath);
  if (!fs.existsSync(configPath)) {
    routesConfigFatal(`Routes config file not found: ${configPath}`);
  }

  let parsed: RoutesConfigFile;
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    parsed = JSON.parse(raw) as RoutesConfigFile;
  } catch (error: any) {
    routesConfigFatal(`Routes config is not valid JSON (${configPath}): ${sanitizeDiagnosticText(String(error?.message || error), 220)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    routesConfigFatal(`Routes config must be a JSON object (${configPath}).`);
  }

  if (parsed.fallbackModels !== undefined) {
    if (!parsed.fallbackModels || typeof parsed.fallbackModels !== 'object' || Array.isArray(parsed.fallbackModels)) {
      routesConfigFatal(`"fallbackModels" must be an object mapping route ids to model lists (${configPath}).`);
    }
    const nextStore: Record<string, FallbackModel> = {};
    for (const [rawId, rawRoute] of Object.entries(parsed.fallbackModels)) {
      const routeId = normalizeFallbackRouteId(String(rawId || ''));
      if (!routeId) {
        routesConfigFatal(`Route with empty id in ${configPath}.`);
      }
      const modelsRaw = Array.isArray(rawRoute) ? rawRoute : (rawRoute && typeof rawRoute === 'object' ? rawRoute.models : undefined);
      const disabledRaw = Array.isArray(rawRoute) ? [] : (rawRoute && typeof rawRoute === 'object' && Array.isArray(rawRoute.disabledModels) ? rawRoute.disabledModels : []);
      if (!Array.isArray(modelsRaw)) {
        routesConfigFatal(`Route "${rawId}" must be an array of model ids or { models, disabledModels } (${configPath}).`);
      }
      const parsedRoute = parseFallbackModel({
        id: routeId,
        models: modelsRaw,
        disabledModels: disabledRaw
      });
      if (!parsedRoute.ok) {
        routesConfigFatal(`Route "${rawId}" invalid (${configPath}): ${parsedRoute.error}`);
      }
      const referenceCheck = validateFallbackReferences(parsedRoute.model);
      if (!referenceCheck.ok) {
        routesConfigFatal(`Route "${rawId}" references unknown models (${configPath}): ${referenceCheck.error}`);
      }
      nextStore[parsedRoute.model.id] = cloneFallbackModel(parsedRoute.model);
    }
    for (const key of Object.keys(fallbackModelStore)) {
      delete fallbackModelStore[key];
    }
    Object.assign(fallbackModelStore, nextStore);
    persistFallbackModels();
    console.log(`[config] Applied ${Object.keys(nextStore).length} fallback route(s) from ${configPath} (replaces local chains).`);
  }

  if (parsed.curation !== undefined) {
    if (!parsed.curation || typeof parsed.curation !== 'object' || Array.isArray(parsed.curation)) {
      routesConfigFatal(`"curation" must be an object (${configPath}).`);
    }
    if (Array.isArray(parsed.curation.selectedKeys)) {
      const keys = parsed.curation.selectedKeys.map((key) => String(key || '').trim()).filter(Boolean);
      modelSourceConfig.curatedEndpointModelKeys = Array.from(new Set(keys)).slice(0, MAX_CURATED_ENDPOINT_MODEL_KEYS);
      modelSourceConfig.curationEnabled = parsed.curation.enabled !== false;
    }
    if (typeof parsed.curation.enabled === 'boolean') {
      modelSourceConfig.curationEnabled = parsed.curation.enabled;
    }
    persistModelSourceConfig();
    console.log(`[config] Applied curation selection (${modelSourceConfig.curatedEndpointModelKeys.length} models, curation ${modelSourceConfig.curationEnabled ? 'on' : 'off'}) from ${configPath}.`);
  }

  if (typeof parsed.filterConfigured === 'boolean') {
    modelSourceConfig.filterConfigured = parsed.filterConfigured;
    persistModelSourceConfig();
    console.log(`[config] Applied filterConfigured=${parsed.filterConfigured} from ${configPath}.`);
  }
}

cleanupObsoletePresetRoutes();
applyRoutesConfigFileIfSet();

// The system chain ALWAYS exists — empty by default (2026-08-24 follow-up):
// it is the permanent landing pad for "+ Fallback" staging and the cascade
// target for failed direct models. Zero curated steps are seeded; users add
// their own. A config file may populate it; an explicit { fallbackModels: {} }
// still leaves this one empty route present (by operator request).
function ensureSystemFallbackRouteExists() {
  if (fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID]) return;
  fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID] = { id: SYSTEM_FALLBACK_ROUTE_ID, models: [], disabledModels: [] };
  try {
    persistFallbackModels({ bumpMeta: false, skipCloudPush: true });
    console.log(`[router] Created empty system fallback chain "${SYSTEM_FALLBACK_ROUTE_ID}" (no curated steps — add your own).`);
  } catch (error: any) {
    console.error('[router] Failed to persist empty system fallback chain:', sanitizeDiagnosticText(String(error?.message || error)));
    delete fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID];
  }
}
ensureSystemFallbackRouteExists();

/**
 * Seeds the purpose-scoped routes (`fallback-embedding`, `fallback-decision`).
 *
 * These are created only when absent, so an operator edit is never overwritten: once the route
 * exists in `fallback-models.json`, this function leaves it alone. An empty curated list is
 * still "absent" in spirit — a route seeded with zero steps cannot serve anything — so the seed
 * is applied when the stored route has no models.
 */
function ensurePurposeFallbackRoutes() {
  // An explicit routes config file owns the route set: if the operator declared the store, honor
  // exactly what they declared instead of injecting routes they did not ask for.
  if (String(process.env.LOCAL_ROUTER_ROUTES_CONFIG || '').trim()) return;

  const seeds: Array<{ id: string; models: readonly string[]; label: string }> = [
    {
      id: EMBEDDING_FALLBACK_ROUTE_ID,
      models: EMBEDDING_FALLBACK_SEED,
      label: 'embedding (cheapest-first, width-safe)'
    },
    {
      id: DECISION_FALLBACK_ROUTE_ID,
      models: DECISION_FALLBACK_SEED,
      label: 'typed decisions (stable alias for the current Jev build)'
    }
  ];

  let created = 0;
  for (const seed of seeds) {
    const existing = fallbackModelStore[seed.id];
    if (existing && Array.isArray(existing.models) && existing.models.length > 0) continue;
    if (seed.models.length === 0) continue;
    fallbackModelStore[seed.id] = {
      id: seed.id,
      models: seed.models.slice(),
      disabledModels: existing?.disabledModels ? existing.disabledModels.slice() : []
    };
    created += 1;
    console.log(
      `[router] Seeded "${seed.id}" — ${seed.label}: ${seed.models.length} step(s).`
    );
  }

  if (created > 0) {
    try {
      persistFallbackModels({ bumpMeta: false, skipCloudPush: true });
    } catch (error: any) {
      console.error(
        '[router] Failed to persist purpose-scoped fallback routes:',
        sanitizeDiagnosticText(String(error?.message || error))
      );
    }
  }
}
ensurePurposeFallbackRoutes();
reconcileEmbeddingChainModels();
enforceEmbeddingProviderOrder();

/** True when a route id names a purpose-scoped (non-chat) chain. */
function isPurposeFallbackRoute(routeId: string): boolean {
  const id = normalizeFallbackRouteId(routeId);
  return (
    id === EMBEDDING_FALLBACK_ROUTE_ID ||
    id === DECISION_FALLBACK_ROUTE_ID ||
    id === IMAGE_FALLBACK_ROUTE_ID ||
    id === VIDEO_FALLBACK_ROUTE_ID ||
    id === AUDIO_TTS_FALLBACK_ROUTE_ID ||
    id === AUDIO_STT_FALLBACK_ROUTE_ID ||
    id === RERANK_FALLBACK_ROUTE_ID
  );
}

const WAFER_ZDR_PRIVATE_MODELS = new Set([
  'glm-5.1',
  'kimi-k2.6',
  'deepseek-v4-pro',
  'deepseek-v4.1-flash',
  'deepseek-v4.1-flash-1214',
  'glm-5.2',
  'glm-5.3',
  'glm-5.3-flash',
  'kimi-k3',
  'deepseek-v4-flash-0731-fast'
]);

/**
 * True ONLY when a target model qualifies for `local-router/private-tee`:
 *   1. Verified `:tee` confidential enclave model (hardware-encrypted, zero retention),
 *   2. Wafer ZDR-eligible model (sent with `Wafer-ZDR: required` header), or
 *   3. Local non-cloud backend (`ollama` local tag, `llama-cpp`, `llama-local`, `unsloth`).
 * Fails closed: never admits standard non-TEE/non-ZDR cloud endpoints.
 */
export function isPrivateTeeOrZdrModel(modelId: string): boolean {
  const target = resolveModelTarget(modelId);
  if (!target) return false;
  const catalog = findCatalogModel(modelId) || findProviderModel(modelId);
  const actual = String(target.actualModel || '');
  const provider = canonicalProviderSlug(target.providerName);

  if (
    catalog?.variant === 'confidential-tee' ||
    inferModelVariant(actual, catalog?.endpoints) === 'confidential-tee' ||
    /(?:^|[:/-])tee(?:-paid)?$/i.test(modelId)
  ) {
    return true;
  }
  if (provider === 'llama-cpp' || provider === 'llama-local' || provider === 'unsloth') {
    return true;
  }
  if (provider === 'ollama' && !/:cloud$/i.test(actual) && !/-cloud$/i.test(modelId)) {
    return true;
  }
  if (provider === 'wafer-serverless' && WAFER_ZDR_PRIVATE_MODELS.has(actual.toLowerCase())) {
    return true;
  }
  return false;
}

function isBatchOnlyModelStep(modelId: string): boolean {
  const catalog = findCatalogModel(modelId) || findProviderModel(modelId);
  const target = resolveModelTarget(modelId);
  const actual = target?.actualModel || modelId;
  return (
    isBatchOnlyEndpointList(catalog?.endpoints) ||
    /:batch$/i.test(actual) ||
    /-batch$/i.test(modelId) ||
    inferModelVariant(actual, catalog?.endpoints) === 'batch'
  );
}

/**
 * The upstream model id behind a route step, used only to compare steps for embedding-space
 * compatibility.
 *
 * This must resolve through the provider, not by string-slicing. A step is stored as a presented
 * catalog id (`mock-a-embed-model`) once the model is registered, and the provider prefix is not
 * always present in that form; two providers that both register `embed-model` produce two distinct
 * presented ids that name the SAME upstream model. Comparing presented ids would call them
 * different models and wrongly disable one.
 */
function embeddingStepModel(step: string): string {
  const resolved = resolveModelTarget(step);
  if (resolved?.actualModel) return resolved.actualModel;
  const slash = step.indexOf('/');
  return (slash < 0 ? step : step.slice(slash + 1)).trim();
}

/** The provider behind a chain step, resolved through the catalog rather than string-sliced. */
function embeddingStepProvider(step: string): string {
  const resolved = resolveModelTarget(step);
  if (resolved?.providerName) return canonicalProviderSlug(resolved.providerName);
  const slash = step.indexOf('/');
  return slash < 0 ? '' : canonicalProviderSlug(step.slice(0, slash));
}

type EmbeddingOrderPlan = {
  models: string[];
  changed: boolean;
};

/**
 * Pins OpenRouter ahead of ZenMux in the embedding chain.
 *
 * The operator requires every embedding request to reach OpenRouter before ZenMux. Cost cannot
 * express that — both bill $0.020/1M for `text-embedding-3-small` — so the order is a configured
 * rule, not a derived one. Seeding is one-shot, so a chain written before this rule (or reordered
 * in the UI against it) would keep the old order forever; this planner re-derives the order from
 * the chain on every boot and after every edit.
 *
 * Two things keep it from doing damage:
 *
 *  - It only acts when the chain actually carries an enabled ZenMux step. Without that step there
 *    is no pair to order, and a chain the operator built from other providers is left alone.
 *  - A missing OpenRouter step is derived from the ZenMux step's own upstream model and is only
 *    inserted when that provider/model resolves in the catalog. Injecting a step the router cannot
 *    confirm would either fail every request or, worse, answer from a different embedding space —
 *    a foreign vector is worse than no fallback at all.
 *
 * A step the operator explicitly disabled, or removed, is never re-added: `disabledModels` records
 * a per-step switch, but a deletion leaves no trace at all, so an absent step is indistinguishable
 * from one that was never configured. Re-inserting it would mean an operator could never take a
 * failing provider out of the chain — which is the opposite of resilience. Removal is therefore
 * honoured as a decision: the pin only reorders the steps that are present. It re-seeds the pair
 * only when the route is recreated from scratch (absent from the store), which `ensurePurposeFallbackRoutes`
 * already handles.
 */
function planEmbeddingProviderOrder(route: FallbackModel): EmbeddingOrderPlan {
  const steps = Array.isArray(route.models) ? route.models.slice() : [];
  const unchanged: EmbeddingOrderPlan = { models: steps, changed: false };
  if (steps.length === 0) return unchanged;

  const disabled = new Set(route.disabledModels || []);
  const active = steps.filter((step) => !disabled.has(step));
  const trailStep = active.find((step) => embeddingStepProvider(step) === EMBEDDING_TRAILING_PROVIDER);
  if (!trailStep) return unchanged;

  const leadStep = active.find((step) => embeddingStepProvider(step) === EMBEDDING_LEADING_PROVIDER);
  if (!leadStep) return unchanged;

  // OpenRouter leads; every other step keeps the relative order the operator gave it.
  const reordered = [leadStep, ...steps.filter((step) => step !== leadStep)];
  const changed = reordered.some((step, index) => step !== steps[index]);
  return changed ? { models: reordered, changed } : unchanged;
}

/**
 * Applies the pin to the in-memory store without persisting.
 *
 * Exported so every chain write path (boot, `/api/fallback-models`, reorder) shares one rule: a
 * chain is written in the operator's order and then corrected, so no surface can leave the route
 * pointing at ZenMux first.
 */
export function applyEmbeddingProviderOrderToStore(): EmbeddingOrderPlan & { applied: boolean } {
  const unchanged = { models: [] as string[], changed: false, applied: false };
  const route = fallbackModelStore[EMBEDDING_FALLBACK_ROUTE_ID];
  if (!route) return unchanged;

  const plan = planEmbeddingProviderOrder(route);
  if (!plan.changed) return { ...plan, applied: false };

  route.models = plan.models;
  return { ...plan, applied: true };
}

/**
 * Applies the OpenRouter-before-ZenMux pin and persists it.
 *
 * Runs at boot, so a chain written by an older build — or reordered while the router was stopped —
 * is corrected before it serves anything. `LOCAL_ROUTER_ROUTES_CONFIG` suppresses it: an explicit
 * routes file declares the route set and its order, which this must not rewrite.
 */
function enforceEmbeddingProviderOrder(): void {
  if (String(process.env.LOCAL_ROUTER_ROUTES_CONFIG || '').trim()) return;
  const route = fallbackModelStore[EMBEDDING_FALLBACK_ROUTE_ID];
  if (!route) return;

  const previous = route.models.slice();
  const plan = applyEmbeddingProviderOrderToStore();
  if (!plan.applied) return;

  try {
    persistFallbackModels({ bumpMeta: false, skipCloudPush: true });
  } catch (error: any) {
    route.models = previous;
    console.error(
      '[router] Failed to persist the embedding provider order:',
      sanitizeDiagnosticText(String(error?.message || error))
    );
    return;
  }
  console.log(
    `[router] "${EMBEDDING_FALLBACK_ROUTE_ID}" pinned to ${EMBEDDING_LEADING_PROVIDER} before ` +
      `${EMBEDDING_TRAILING_PROVIDER}: ${previous.join(' -> ')} becomes ${plan.models.join(' -> ')}.`
  );
}

/**
 * Warns when an embedding chain mixes models from different embedding spaces.
 *
 * Vectors from different models are not comparable, and a retrieval index cannot tell: it accepts
 * whatever width it is given and then ranks neighbours from a foreign space. The router cannot
 * prove two models are compatible without spending a request, so this checks the one signal it has
 * — the upstream model id — and reports mismatches instead of letting them pass silently. A chain
 * whose steps name different models is a configuration error worth surfacing, not a valid budget
 * ladder.
 */
function auditEmbeddingChainCompatibility(route: FallbackModel): string[] {
  const models = new Set(activeFallbackModels(route).map(embeddingStepModel));
  if (models.size <= 1) return [];
  return [...models];
}

/**
 * Keeps a chain usable rather than merely complain about it.
 *
 * Seeding is one-shot — it runs only when the route is absent — so a chain written by an older
 * build survives every later boot. A persisted chain that mixes embedding models is therefore a
 * live hazard: every retrieval that falls back to a different step silently returns vectors the
 * caller's index cannot compare. On boot, a mixed chain is narrowed to the steps that share the
 * upstream model of its first step, which is the cheapest step by construction, so the chain keeps
 * its cost ordering and becomes coherent. Steps are never invented; anything removed is logged.
 */
function reconcileEmbeddingChainModels(): void {
  const route = fallbackModelStore[EMBEDDING_FALLBACK_ROUTE_ID];
  if (!route) return;
  // Read `route.models`, not `activeFallbackModels`: the latter filters by whether a provider key
  // is resolved, so on a boot where keys load later the chain would look empty and the audit would
  // silently skip the very routes it exists to protect.
  const steps = route.models.slice();
  if (steps.length <= 1) return;

  const keeper = embeddingStepModel(steps[0]);
  const keep = steps.filter((step) => embeddingStepModel(step) === keeper);
  if (keep.length === steps.length) return;

  const dropped = steps.filter((step) => embeddingStepModel(step) !== keeper);
  const disabled = new Set(route.disabledModels || []);
  for (const step of dropped) disabled.add(step);

  route.models = keep;
  route.disabledModels = [...disabled];
  try {
    persistFallbackModels({ bumpMeta: false, skipCloudPush: true });
  } catch (error: any) {
    console.error(
      '[router] Failed to persist the reconciled embedding route:',
      sanitizeDiagnosticText(String(error?.message || error))
    );
  }
  console.warn(
    `[router] "${EMBEDDING_FALLBACK_ROUTE_ID}" mixed embedding models, which return vectors an ` +
      `index cannot compare. Kept the ${keeper} steps and disabled ${dropped.length} other ` +
      `model(s): ${dropped.map(embeddingStepModel).filter((v, i, a) => a.indexOf(v) === i).join(', ')}. ` +
      'Re-enable them at /config if you also rebuild the index.'
  );
}

function warnIfEmbeddingChainMixesModels() {
  const route = fallbackModelStore[EMBEDDING_FALLBACK_ROUTE_ID];
  if (!route) return;
  const distinct = auditEmbeddingChainCompatibility(route);
  if (distinct.length <= 1) return;
  console.warn(
    `[router] "${EMBEDDING_FALLBACK_ROUTE_ID}" mixes ${distinct.length} embedding models ` +
      `(${distinct.join(', ')}). Vectors from different models are not interchangeable, so a ` +
      'fallback step will return vectors this index cannot compare. Keep one model and vary the provider.'
  );
}


function ollamaImageToOpenAIUrl(image: unknown) {
  if (typeof image !== 'string' || !image.trim()) return null;
  const value = image.trim();
  if (/^(?:https?:|data:)/i.test(value)) return value;
  return `data:image/png;base64,${value}`;
}

function ollamaMessagesToOpenAI(messages: any[]) {
  return messages.map((message) => {
    if (!message || typeof message !== 'object') return message;
    const images = Array.isArray(message.images)
      ? message.images.map(ollamaImageToOpenAIUrl).filter(Boolean)
      : [];
    if (images.length === 0) return message;

    const contentParts: any[] = [];
    if (typeof message.content === 'string' && message.content) {
      contentParts.push({ type: 'text', text: message.content });
    } else if (Array.isArray(message.content)) {
      contentParts.push(...message.content);
    }
    for (const imageUrl of images) {
      contentParts.push({ type: 'image_url', image_url: { url: imageUrl } });
    }

    const { images: _images, ...rest } = message;
    return {
      ...rest,
      content: contentParts
    };
  });
}

function openAIToolCallToOllama(toolCall: any, index: number) {
  const rawArguments = toolCall?.function?.arguments;
  let parsedArguments: any = {};
  if (typeof rawArguments === 'string' && rawArguments.trim()) {
    try {
      parsedArguments = JSON.parse(rawArguments);
    } catch {
      parsedArguments = { value: rawArguments };
    }
  } else if (rawArguments && typeof rawArguments === 'object') {
    parsedArguments = rawArguments;
  }

  return {
    id: typeof toolCall?.id === 'string' ? toolCall.id : undefined,
    function: {
      index,
      name: typeof toolCall?.function?.name === 'string' ? toolCall.function.name : '',
      arguments: parsedArguments
    }
  };
}

function openAIToolCallsToOllama(toolCalls: any) {
  return Array.isArray(toolCalls)
    ? toolCalls.map((toolCall, index) => openAIToolCallToOllama(toolCall, index))
    : [];
}

function applyOllamaRequestOptions(openAiReq: any, ollamaBody: any) {
  const options = ollamaBody?.options && typeof ollamaBody.options === 'object'
    ? ollamaBody.options
    : {};

  if (typeof options.temperature === 'number') openAiReq.temperature = options.temperature;
  if (typeof options.top_p === 'number') openAiReq.top_p = options.top_p;
  if (typeof options.seed === 'number') openAiReq.seed = options.seed;
  if (typeof options.num_predict === 'number' && options.num_predict > 0) {
    openAiReq.max_tokens = options.num_predict;
  }
  if (Array.isArray(options.stop) || typeof options.stop === 'string') {
    openAiReq.stop = options.stop;
  }
  if (ollamaBody?.format === 'json') {
    openAiReq.response_format = { type: 'json_object' };
  } else if (ollamaBody?.format && typeof ollamaBody.format === 'object') {
    openAiReq.response_format = { type: 'json_schema', json_schema: ollamaBody.format };
  }
  if (Array.isArray(ollamaBody?.tools)) {
    openAiReq.tools = ollamaBody.tools;
  }
  if (ollamaBody?.think !== undefined) {
    openAiReq.think = ollamaBody.think;
  }
}

// Transform stream: converts OpenAI SSE chunks to Ollama NDJSON
function createOllamaStreamTransform(model: string, isGenerate: boolean) {
  let buffer = '';

  return new Transform({
    transform(chunk, encoding, callback) {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || ''; // Keep the last incomplete line

      for (const line of lines) {
        if (line.trim().startsWith('data: ')) {
          const dataStr = line.replace(/^data:\s*/, '').trim();
          if (dataStr === '[DONE]') continue;

          try {
            const data = JSON.parse(dataStr);
            const choice = data.choices?.[0] || {};
            const delta = choice.delta || {};
            const content = delta.content || '';
            // Ollama streams reasoning as `delta.thinking`. The upstream delta carries it under
            // `reasoning` / `reasoning_content`; forwarding it under Ollama's name is what lets a
            // client show thinking as it arrives instead of only in the final message.
            const thinking = delta.reasoning ?? delta.reasoning_content ?? delta.thinking ?? '';
            const thinkingText = typeof thinking === 'string' ? thinking : '';
            const toolCalls = openAIToolCallsToOllama(delta.tool_calls);
            const done = choice.finish_reason != null;

            if (!content && !thinkingText && toolCalls.length === 0 && !done) continue;

            let ollamaChunk: any = {
              model: model,
              created_at: new Date().toISOString(),
              done: done
            };

            if (isGenerate) {
              ollamaChunk.response = content;
              if (thinkingText) ollamaChunk.thinking = thinkingText;
            } else {
              ollamaChunk.message = {
                role: 'assistant',
                content: content
              };
              if (thinkingText) ollamaChunk.message.thinking = thinkingText;
              if (toolCalls.length > 0) {
                ollamaChunk.message.tool_calls = toolCalls;
              }
            }

            if (done) {
              ollamaChunk.done_reason = choice.finish_reason || 'stop';
            }

            this.push(JSON.stringify(ollamaChunk) + '\n');
          } catch (e) {
            // Ignore incomplete or parse error JSON in stream
          }
        }
      }
      callback();
    },
    flush(callback) {
      if (buffer.trim().startsWith('data: ') && buffer.includes('[DONE]')) {
        // flush complete
      }
      callback();
    }
  });
}

function createOpenAIReasoningStripTransform() {
  let buffer = '';

  return new Transform({
    transform(chunk, encoding, callback) {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const match = line.match(/^(\s*data:\s*)(.*)$/);
        if (!match) {
          this.push(`${line}\n`);
          continue;
        }

        const [, prefix, payload] = match;
        const trimmedPayload = payload.trim();
        if (!trimmedPayload || trimmedPayload === '[DONE]') {
          this.push(`${line}\n`);
          continue;
        }

        try {
          const parsed = JSON.parse(trimmedPayload);
          this.push(`${prefix}${JSON.stringify(stripReasoningMetadata(parsed))}\n`);
        } catch {
          this.push(`${line}\n`);
        }
      }

      callback();
    },
    flush(callback) {
      if (buffer) {
        const match = buffer.match(/^(\s*data:\s*)(.*)$/);
        if (match) {
          const [, prefix, payload] = match;
          const trimmedPayload = payload.trim();
          if (trimmedPayload && trimmedPayload !== '[DONE]') {
            try {
              this.push(`${prefix}${JSON.stringify(stripReasoningMetadata(JSON.parse(trimmedPayload)))}`);
              callback();
              return;
            } catch {
              // Fall through and flush the original buffered text.
            }
          }
        }
        this.push(buffer);
      }
      callback();
    }
  });
}

function ollamaCloudRoutingAllowsPro(): boolean {
  return isRealOllamaComApiKey(String(keyStore.ollama || resolveOllamaApiKey() || ''));
}

/**
 * Provider endpoint snapshot (2026-09-04, path moved 2026-10-27): every
 * provider's concrete endpoints, auth type, key env var, key status, and
 * curated model count. Written beside other runtime state under
 * ~/.config/local-router/ so a boot cannot dirty the git checkout and
 * break `git pull --ff-only` on the next update. The repo file
 * PROVIDER_ENDPOINTS.md stays the checked-in map.
 */
// ── Catalog health monitor (2026-09-04) ─────────────────────────────────────
// Masters' suggestions: watch for silent curated-count collapse, empty
// discovery cache, PQC load failure, missing bridge binaries, and upstream
// reachability of the first fallback target — warn loudly, persist state.



function binaryOnPath(binary: string): boolean {
  const locator = process.platform === 'win32' ? 'where' : 'which';
  try {
    const result = execFileSync(locator, [binary], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true
    });
    return Boolean(String(result || '').trim());
  } catch {
    return false;
  }
}

function catalogHealthSnapshot(): Record<string, unknown> {
  const curated = modelSourceConfig.curatedEndpointModelKeys.length;
  const cached = endpointModelsCache.length;
  const bridges: Record<string, boolean> = {
    copilot: Boolean(resolveCliBinary('copilot')),
    antigravity: Boolean(resolveCliBinary('agy')),
    cursor: Boolean(resolveCliBinary('cursor'))
  };
  return {
    timestamp: new Date().toISOString(),
    curatedCount: curated,
    cacheCount: cached,
    pqcBundleLoaded,
    bridges,
    systemChain: (fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID]?.models || []).slice(),
    // Fallback-chain quarantine (plan T5): which members are on health cooldown
    // right now and why — dead (key_rejected/out_of_funds) vs degraded (others).
    chainHealth: healthRegistry.snapshot()
  };
}

function persistHealthState(snapshot: Record<string, unknown>): void {
  try {
    ensureLocalRouterConfigDir();
    fs.writeFileSync(HEALTH_STATE_PATH, `${JSON.stringify(snapshot, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  } catch (error: any) {
    console.error('[health] Failed to persist health state:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

async function probeFirstFallbackTargetReachability(): Promise<void> {
  const chain = fallbackModelStore[SYSTEM_FALLBACK_ROUTE_ID]?.models || [];
  const first = chain.find((id) => (
    !id.startsWith('cursor-')
    && !id.startsWith('github-copilot-auto')
    && !id.startsWith('antigravity-')
    && !id.startsWith('antigravity/')
  ));
  if (!first) return;
  const target = resolveModelTarget(first);
  if (!target || !target.actualModel) return;
  const provider = getProviderSummary(target.providerName);
  if (!provider?.endpoint) return;
  try {
    const res = await safeFetch(`${provider.endpoint.replace(/\/+$/, '')}/models`, {
      headers: { Authorization: `Bearer ${keyStore[target.providerName] || providerEnvKeyValue(provider.keyEnvVar) || ''}` },
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) console.warn(`[health] First fallback target upstream ${provider.endpoint} answered HTTP ${res.status}`);
  } catch (error: any) {
    console.warn(`[health] First fallback target upstream unreachable: ${sanitizeDiagnosticText(String(error?.message || error), 120)}`);
  }
}

function runCatalogHealthCheck(): void {
  const snapshot = catalogHealthSnapshot();
  persistHealthState(snapshot);
  if (snapshot.curatedCount === 0) {
    console.warn('[health] WARN: curated model count is 0 — served catalog has collapsed.');
  }
  if (snapshot.cacheCount === 0) {
    console.warn('[health] WARN: endpoint models cache is empty.');
  }
  const hasBundleOnDisk = getPqcConfigDirCandidates().some((dir) => fs.existsSync(path.join(dir, 'secrets.bundle.json')));
  if (!snapshot.pqcBundleLoaded && (hasBundleOnDisk || pqcLastLoadError)) {
    console.warn(`[health] WARN: PQC bundle not loaded this run${pqcLastLoadError ? ` (${pqcLastLoadError})` : ''} — provider keys may be missing.`);
  }
  // Shared-bundle drift: another consumer rewriting the store must not go
  // unnoticed while this process keeps serving its in-memory copy.
  const drift = checkPqcBundleDrift();
  if (drift && (!drift.resyncOk || drift.removed.length > 0)) {
    console.warn(
      `[health] WARN: PQC bundle changed on disk — ${drift.removed.length} provider key(s) no longer mapped` +
      `${drift.removed.length > 0 ? `: ${drift.removed.join(', ')}` : ''}. Re-enter them or POST /api/pqc/resync.`
    );
  }
  const missing = Object.entries(snapshot.bridges as Record<string, boolean>).filter(([, ok]) => !ok).map(([name]) => name);
  if (missing.length > 0) {
    console.warn(`[health] WARN: auto bridge binaries not found on PATH: ${missing.join(', ')}`);
  }
}

function startCatalogHealthMonitor(): void {
  if (!shouldServe) return;
  runCatalogHealthCheck();
  const timer = setInterval(() => {
    runCatalogHealthCheck();
    void probeFirstFallbackTargetReachability();
  }, HEALTH_PROBE_INTERVAL_MS);
  timer.unref?.();
}

// ── Catalog auto-refresh (2026-11-12) ─────────────────────────────────────
// "Latest models every 3 hours if a valid key is present" (operator ask): each
// keyed provider is re-probed on a fixed cadence so the catalog view tracks
// what the upstream actually serves. Discoveries land UNCHECKED (plan §4.2);
// only the operator's toggle admits a model to tools.

function catalogRefreshIntervalMs(): number {
  const hours = Number(process.env.LOCAL_ROUTER_CATALOG_REFRESH_HOURS ?? '3');
  return Number.isFinite(hours) && hours > 0 ? hours * 60 * 60 * 1000 : 0;
}

async function runCatalogAutoRefresh(): Promise<void> {
  for (const summary of allProviderSummaries()) {
    // The local ollama backend has its own staleness refresh.
    if (summary.name === 'ollama') continue;
    if (!providerIsCallable(summary.name)) continue;
    try {
      const { models } = await refreshProviderEndpointModels(summary.name, { preserveCuration: true });
      console.log(`[catalog] auto-refresh ${summary.name}: ${models.length} model(s)`);
    } catch (error: any) {
      console.warn(`[catalog] auto-refresh ${summary.name} failed:`, sanitizeDiagnosticText(String(error?.message || error)));
    }
  }
}

function startCatalogAutoRefresh(): void {
  const intervalMs = catalogRefreshIntervalMs();
  if (!shouldServe || intervalMs === 0) return;
  // First tick a minute after boot (clear of startup traffic), then on cadence.
  const bootTimer = setTimeout(() => { void runCatalogAutoRefresh(); }, 60 * 1000);
  bootTimer.unref?.();
  const timer = setInterval(() => { void runCatalogAutoRefresh(); }, intervalMs);
  timer.unref?.();
}

function writeProviderEndpointsDoc(): void {
  // Dev runs and test runs use throwaway config dirs. Writing the snapshot
  // there would record sandbox key status. NODE_TEST_CONTEXT is set by the
  // node:test runner and is inherited by in-process imports of the build.
  // Guarding here covers every call site (boot, provider add, key save).
  if (
    process.env.LOCAL_ROUTER_DEV === 'true'
    || process.env.NODE_ENV === 'development'
    || process.env.NODE_TEST_CONTEXT
  ) {
    return;
  }
  try {
    ensureLocalRouterConfigDir();
    const outPath = path.join(LOCAL_ROUTER_CONFIG_DIR, 'provider-endpoints.md');
    const lines: string[] = [
      '# Provider Endpoints Registry',
      '',
      '> AUTO-GENERATED by the Local Router server — do not hand-edit.',
      '> Regenerated at server boot, on provider add, and on key save.',
      '',
      '| Provider | Auth | Base URL | Models Endpoint | Chat Endpoint | Key Env Var | Key Status | Curated Models | CLI Auto Bridge |',
      '|---|---|---|---|---|---|---|---|'
    ];
    const cliBridgeStatus = (slug: string): string => {
      if (slug === 'github-copilot') return resolveCliBinary('copilot') ? 'yes (`copilot` CLI — `auto`, auto tiers & CLI models)' : 'CLI not found';
      if (slug === 'antigravity') return resolveCliBinary('agy') ? 'yes (`agy` CLI — subscription models & 5h/weekly quota)' : 'CLI not found';
      if (slug === 'cursor') return resolveCliBinary('cursor') ? 'yes (`cursor-agent` CLI — `cursor-auto`)' : 'CLI not found';
      return '—';
    };
    for (const summary of allProviderSummaries()) {
      const slug = canonicalProviderSlug(summary.name);
      if (!slug || isLocalRouterProviderName(slug)) continue;
      const oauth = isOAuthProviderName(slug);
      const state = oauth ? getOAuthStateSafe(slug) : undefined;
      const auth = oauth
        ? (state?.accessToken ? 'OAuth (signed in)' : 'OAuth (not signed in)')
        : (isCustomProvider(slug) ? 'API key (custom)' : 'API key');
      const keyStatus = oauth
        ? (state?.accessToken ? 'token active' : 'not signed in')
        : (providerHasConfiguredKey(slug) ? 'configured' : 'missing');
      const base = String(summary.endpoint || '').replace(/\/+$/, '') || 'internal';
      const modelsEp = base === 'internal' ? 'internal' : `${base}/models`;
      const chatEp = base === 'internal' ? 'internal' : `${base}/chat/completions`;
      const curatedCount = modelSourceConfig.curatedEndpointModelKeys
        .filter((k) => k.startsWith(`${slug}::`)).length;
      lines.push(`| ${slug} | ${auth} | ${base} | ${modelsEp} | ${chatEp} | ${summary.keyEnvVar || '—'} | ${keyStatus} | ${curatedCount} | ${cliBridgeStatus(slug)} |`);
    }
    lines.push('', `_Generated ${new Date().toISOString()}._`, '');
    fs.writeFileSync(outPath, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
  } catch (error: any) {
    console.error('Failed to write provider-endpoints.md:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}

function cursorCliAuthenticated(): boolean {
  try {
    const configPath = path.join(os.homedir(), '.cursor', 'cli-config.json');
    if (!fs.existsSync(configPath)) return false;
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return Boolean(parsed?.authInfo?.authId || parsed?.authInfo?.userId);
  } catch {
    return false;
  }
}

function providerHasConfiguredKey(providerName: string) {
  if (providerName === 'ollama') {
    return true;
  }
  // Cursor CLI carries its own auth (outside the router's OAuth store):
  // treat the provider as configured when the CLI is signed in (2026-09-04).
  if (providerName === 'cursor' && !getLogoutMarker('cursor') && cursorCliAuthenticated()) {
    return true;
  }
  // GitHub Copilot CLI carries its own signed-in subscription session (keyring / ~/.copilot).
  if (providerName === 'github-copilot' && !getLogoutMarker('github-copilot')) {
    const cli = detectCopilotCliStatus();
    if (cli.installed && cli.authenticated) return true;
  }
  // Antigravity CLI (`agy`) carries its own signed-in Google OAuth subscription session.
  if (
    providerName === 'antigravity'
    && process.env.LOCAL_ROUTER_ANTIGRAVITY_CLI_BRIDGE !== '0'
    && !getLogoutMarker('antigravity')
    && isAntigravityCliConfiguredSync()
  ) {
    return true;
  }
  // Local loopback custom providers (llama-server/unsloth service shims)
  // have no auth — always considered configured.
  if (isLocalLoopbackProvider(providerName)) {
    return true;
  }
  // OAuth providers are considered "configured" when they have a stored
  // access token (regardless of whether it has expired — the proxy will
  // refresh on the next request).
  if (isOAuthProviderName(providerName)) {
    const oauthState = getOAuthStateSafe(providerName);
    if (oauthState?.accessToken) return true;
  }
  if (providerName === 'modal-proxy') {
    // Modal shared endpoints are workspace-specific: releases ship a
    // placeholder template only, so modal-proxy is configured only once the
    // user supplies BOTH their own MODAL_PROXY_ENDPOINT and a proxy token.
    if (!getModalProxyBaseUrl()) return false;
    return Boolean(keyStore['modal-proxy'] || getModalProxyApiKey());
  }
  const summary = getProviderSummary(providerName);
  if (!summary) return false;
  const storedKey = keyStore[summary.name];
  return Boolean((storedKey && !isLocalRouterPlaceholderKey(storedKey)) || providerEnvKeyValue(summary.keyEnvVar));
}

function shouldCascadeDirectModelToSystemFallback(modelName: string): boolean {
  const target = resolveModelTarget(modelName);
  if (target?.providerName === 'kilo' || target?.providerName === 'cline') {
    return false;
  }
  // A typed decision model is never a chat target: cascading it into a chat
  // chain would answer a calibration question with generated prose.
  if (isDecisionModelId(modelName) || (target ? isDecisionModelId(target.actualModel) : false)) {
    return false;
  }
  // A batch-only model (:batch / endpoints:["/api/v1/batches"]) is an async
  // Batch API target, never a synchronous chat model: return 400 pointing at
  // the batch endpoint instead of cascading into the fallback chain.
  const directCatalog = findCatalogModel(modelName) || findProviderModel(modelName);
  if (
    isBatchOnlyEndpointList(directCatalog?.endpoints)
    || (target ? /:batch$/i.test(target.actualModel) : /:batch$/i.test(modelName))
    || inferModelVariant(target?.actualModel || modelName, directCatalog?.endpoints) === 'batch'
  ) {
    return false;
  }
  // A local backend misconfigured off-loopback is a configuration error, not an
  // availability failure: cascading would hide the reason behind a chain error.
  if (target && standardLocalBackend(target.providerName)) {
    const summary = getProviderSummary(target.providerName);
    if (summary && !localBackendKeyEgressAllowed(providerBaseUrl(summary))) return false;
  }
  return true;
}

type CandidateAvailability = {
  model: string;
  provider: string | null;
  resolved: boolean;
  served: boolean;
  keyConfigured: boolean;
  status: 'ready' | 'no_key' | 'unavailable';
  /** Present only for purpose-scoped routes, which report their chain rather than a provider. */
  routeId?: string;
  steps?: number;
  activeSteps?: number;
  readySteps?: number;
  disabledSteps?: number;
  unkeyedSteps?: number;
};

function candidateAvailability(modelName: string): CandidateAvailability {
  // Typed decision models are not chat-served and their transport is the decisions route, so the
  // generic provider/key logic below would report them as "unavailable" or attribute them to a
  // provider that does not exist ("typesafe"). Report what actually backstops them: any keyed
  // decision provider.
  const decisionTarget = resolveDecisionModel(modelName);
  if (decisionTarget.matched) {
    const providers = decisionProvidersForModel(decisionTarget.canonical);
    const keyed = providers.filter((spec) => providerHasConfiguredKey(spec.name));
    return {
      model: modelName,
      provider: keyed.length > 0 ? keyed[0].name : (providers[0]?.name ?? null),
      resolved: providers.length > 0,
      // A typed decision model is served by the decisions API, never by chat completion.
      served: false,
      keyConfigured: keyed.length > 0,
      status: providers.length === 0 ? 'unavailable' : keyed.length > 0 ? 'ready' : 'no_key'
    } as const;
  }

  const target = resolveModelTarget(modelName);

  // A purpose-scoped route (`local-router/fallback-embedding`, `.../fallback-decision`) is not a
  // provider model at all, so the generic path below reports `resolved: false` for a route that
  // answers fine. That is the badge an operator trusts before pointing retrieval at the route, so
  // it has to reflect the chain: ready when at least one active step is ready.
  const purposeRoute = findFallbackModel(modelName);
  if (purposeRoute && isPurposeFallbackRoute(purposeRoute.id)) {
    // Count the CONFIGURED chain, not just the currently-keyed subset: `activeFallbackModels`
    // drops steps whose provider has no key, and an operator reading "1 step" on a three-step
    // chain cannot tell a shrinking chain from a missing key. Ready is still derived from what
    // can actually answer right now.
    const configured = Array.isArray(purposeRoute.models) ? purposeRoute.models : [];
    const disabled = new Set(purposeRoute.disabledModels || []);
    const active = activeFallbackModels(purposeRoute);
    const members = active.map((step) => candidateAvailability(step));
    const ready = members.filter((member) => member.status === 'ready');
    const unkeyed = configured.filter((step) => !disabled.has(step) && !active.includes(step));
    return {
      model: modelName,
      provider: FALLBACK_PROVIDER_NAME,
      resolved: configured.length > 0,
      served: members.length > 0,
      keyConfigured: ready.length > 0,
      status: members.length === 0 ? 'unavailable' : ready.length > 0 ? 'ready' : 'no_key',
      routeId: purposeRoute.id,
      steps: configured.length,
      activeSteps: members.length,
      readySteps: ready.length,
      disabledSteps: disabled.size,
      unkeyedSteps: unkeyed.length
    } as const;
  }

  // An embedding model is resolvable without being *served* as a chat model, so `served` alone is
  // the wrong signal. Known-to-the-catalog is what matters for a chain step.
  const served = Boolean(findProviderModel(modelName));
  const known = served || Boolean(findCatalogModel(modelName));
  const providerName = target?.providerName || '';
  const keyConfigured = providerName ? providerHasConfiguredKey(providerName) : false;
  let status: 'ready' | 'no_key' | 'unavailable';
  if (!target || isLocalRouterProviderName(providerName)) {
    status = 'unavailable';
  } else if (!keyConfigured) {
    status = 'no_key';
  } else if (!known) {
    status = 'unavailable';
  } else {
    status = 'ready';
  }
  return {
    model: modelName,
    provider: providerName || null,
    resolved: known,
    served,
    keyConfigured,
    status
  };
}

function fallbackStagePreflight(modelName: string, chainId?: string): AttemptFailure | null {
  // Health quarantine (plan T2): a member on cooldown is not attempted at all.
  // This is also the mid-request gate — a member that failed into quarantine
  // earlier in this request's wraparound stops being re-entered here.
  const verdict = healthRegistry.mayAttempt(chainId ?? null, modelName);
  if (!verdict.allowed) {
    return {
      errorType: 'health_cooldown',
      message: `Model "${modelName}" is quarantined until ${new Date(verdict.until).toISOString()} after ${verdict.errorType} — skipping to next stage.`,
      cooldownReason: verdict.reason
    };
  }

  const target = resolveModelTarget(modelName);
  if (!target || !target.actualModel || isLocalRouterProviderName(target.providerName)) {
    // Graceful cascade: an unresolvable stage is a soft skip, not a
    // chain-killer — wraparound moves to the next stage.
    return {
      errorType: 'unknown_model',
      message: `Unknown fallback model "${modelName}" — skipping to next stage.`
    };
  }

  const provider = getProviderSummary(target.providerName);
  if (!provider) {
    return {
      errorType: 'provider_not_found',
      providerName: target.providerName,
      actualModel: target.actualModel,
      message: `No provider for "${target.providerName}" — skipping to next stage.`
    };
  }

  if (!providerHasConfiguredKey(target.providerName)) {
    // Dead provider (no key/credits): skip with zero retries instead of
    // burning FALLBACK_PRIMARY_ATTEMPTS live upstream calls.
    return {
      errorType: 'provider_config',
      providerName: target.providerName,
      actualModel: target.actualModel,
      message: `Provider "${target.providerName}" is not configured (no key/credits) — skipping to next stage.`
    };
  }

  const catalogModel = findProviderModel(modelName);
  if (
    target.providerName === 'ollama'
    && isOllamaCloudPresentedIdBlocked(modelName, catalogModel?.model || target.actualModel, ollamaCloudRoutingAllowsPro())
  ) {
    return {
      errorType: 'provider_config',
      providerName: target.providerName,
      actualModel: target.actualModel,
      message: `Ollama Cloud model "${modelName}" is not on the free-tier routing allowlist (Pro-only or not curated) — skipping to next stage.`
    };
  }

  return null;
}

// Body-text evidence for money problems. Providers disagree on the status code
// for them (OpenAI reports `insufficient_quota` as 429; gateways answer
// 400/402), and an empty balance must never be counted as a usage limit.
const OUT_OF_FUNDS_RE = /insufficient[_\s-]?quota|exceeded your current quota|insufficient[_\s-]?(funds|credit|balance)|out[_\s-]?of[_\s-]?(funds|credit|balance|money)|zero[_\s-]?balance|billing|payment|invoice|overdue|past[_\s-]?due|subscription[_\s-]?expired|declined|top[_\s-]?up/;
// Auth evidence must be specific. A bare `auth` alternative matched ordinary
// completion prose — "The author of this request…", "authorized users only" —
// and, because the classifier used to run on 200 bodies too, booked healthy
// answers as rejected keys. `key_rejected` is a one-strike immediate
// quarantine (src/health-registry.ts), so that single alternative evicted
// working providers on every request whose reasoning text mentioned an author.
// Measured live 2026-11-20: 45 stages were 200 completions classified as auth.
const AUTH_RE = /invalid[_\s-]?api[_\s-]?key|unauthorized|(^|[^a-z])auth(entication|orization)?[_\s-]?(failed|error|required|denied)|credentials|access[_\s-]?denied|token[_\s-]?invalid|expired[_\s-]?key/;
// Free-tier / plan quota exhaustion patterns that often arrive on HTTP 429
// (e.g. OpenCode Zen `FreeUsageLimitError` or Xiaomi MiMo `quota exhausted`
// `type: "limitation"`) and must park as quota exhaustion rather than a short
// burst rate limit.
const QUOTA_EXHAUSTION_RE = /free[_\s-]?usage[_\s-]?limit|freeusagelimiterror|usage[_\s-]?limit[_\s-]?reached|daily[_\s-]?limit[_\s-]?(?:reached|exceeded)|monthly[_\s-]?limit[_\s-]?(?:reached|exceeded)|quota[_\s-]?(?:exceeded|exhausted)|out[_\s-]?of[_\s-]?quota|"type"\s*:\s*"limitation"/;
const USAGE_LIMIT_RE = /rate[_\s-]?limit|too many requests|usage[_\s-]?limit|quota|requests per/;
const USAGE_ERROR_RE = /api[_\s-]?usage[_\s-]?error|unknown model|context[_\s-]?length|invalid[_\s-]?request|bad[_\s-]?request|validation|does not support|maximum.*tokens/;
const UNAVAILABLE_RE = /unavailable|maintenance|downtime|temporarily[_\s-]?unavailable|service[_\s-]?unavailable/;
// A route or model that does not exist at the provider. Permanent: retrying it
// as if it were transient burns stages for as long as the misconfiguration
// lives. Measured live 2026-11-18: 93 of 202 catch-all failures were 404s whose
// body was literally "Route POST:/v1/chat/completions not found".
const ROUTE_NOT_FOUND_RE = /route .*not found|no route|endpoint .*not found|path .*not found|404 page/;
// Permanent provider-side model rejection shapes observed on HTTP 400/404/422:
// OpenRouter returns 400 "<id> is not a valid model ID", ZenMux returns 404
// "Requested model is not valid", OpenAI/Anthropic return 404 "model ... not found".
const MODEL_NOT_FOUND_RE = /model [^:]*not found|model .*does not exist|no such model|model_not_found|is not a valid model(?: id)?|requested model is not valid|invalid[_\s-]?model(?:[_\s-]?id)?/;

/**
 * Does this body look like an actual completion rather than an error report?
 *
 * Some surfaces answer 200 with `{"error": …}` for a real failure, so a 2xx
 * status alone cannot mean success — but a body carrying `choices` is a
 * completion, and completion *prose* is not evidence about the request.
 * Distinguishing the two is what stops classifier false positives: measured
 * live 2026-11-20, 45 completed answers were booked as `upstream_http_auth`
 * because their reasoning text happened to contain the word "auth".
 */
function bodyIsCompletion(bodyText: string): boolean {
  if (!bodyText) return false;
  try {
    const parsed = JSON.parse(bodyText);
    if (!parsed || typeof parsed !== 'object') return false;
    if (parsed.error) return false;
    return Array.isArray(parsed.choices) || Array.isArray(parsed.data);
  } catch {
    // Not JSON: could be an HTML error page or a raw SSE frame. Neither is a
    // parseable completion, so body evidence below is allowed to decide.
    return false;
  }
}

export function classifyHttpFailure(status: number, bodyText: string): AttemptFailure['errorType'] {
  const lower = String(bodyText || '').toLowerCase();
  // A 2xx is success unless the body reports an error. When it DOES report one,
  // the body decides the class (some surfaces use 200 for real failures). When
  // it is a completion, it is never auth/payment/limit evidence — classifying
  // completion prose was how healthy providers got one-strike quarantined.
  if (status >= 200 && status < 300 && bodyIsCompletion(bodyText)) return 'upstream_http';
  // Money next: 402 is unambiguous, and body evidence beats the status code
  // (an `insufficient_quota` 429 is a dead balance, not a rate limit).
  if (status === 402) return 'upstream_http_payment_required';
  if (OUT_OF_FUNDS_RE.test(lower)) return 'upstream_http_payment_required';
  if (status === 401 || status === 403) return 'upstream_http_auth';
  if (AUTH_RE.test(lower)) return 'upstream_http_auth';
  // Explicit quota / free-usage exhaustion (e.g. OpenCode Zen FreeUsageLimitError
  // on HTTP 429) must classify as quota so it parks immediately with a longer
  // cooldown rather than retrying as a burst rate limit every few minutes.
  if (status === 429 && QUOTA_EXHAUSTION_RE.test(lower)) return 'upstream_http_quota';
  if (status === 429) return 'upstream_http_rate_limit';
  if (status >= 500 && status < 600) return 'upstream_http_unavailable';
  if (UNAVAILABLE_RE.test(lower)) return 'upstream_http_unavailable';
  // 404 is permanent and must be named. Body evidence decides which kind; an
  // ambiguous 404 defaults to route-not-found (still permanent, still parked).
  if (status === 404) {
    if (MODEL_NOT_FOUND_RE.test(lower) || /unknown model/.test(lower)) return 'upstream_model_not_found';
    return 'upstream_route_not_found';
  }
  // OpenRouter and other gateways return HTTP 400/422 for permanently invalid
  // model IDs ("<id> is not a valid model ID"). Classify as permanent
  // `upstream_model_not_found` so it fails fast on attempt 1 and quarantines.
  if ((status === 400 || status === 422) && MODEL_NOT_FOUND_RE.test(lower)) {
    return 'upstream_model_not_found';
  }
  // 413 is payload-too-large: a request shape problem, not a rate limit.
  if (status === 400 || status === 413 || status === 422) return 'upstream_http_invalid_request';
  if (USAGE_LIMIT_RE.test(lower)) return 'upstream_http_quota';
  if (USAGE_ERROR_RE.test(lower)) return 'upstream_http_invalid_request';

  return 'upstream_http';
}

export function normalizeHttpFailure(error: AttemptFailure): AttemptFailure {
  if (error.errorType !== 'upstream_http') return error;
  const status = typeof error.status === 'number' ? error.status : 500;
  const bodyText = error.responseText || '';
  // A 2xx that is a COMPLETION has no failure class to derive: the content
  // classifier already decided the body was unusable, and `isNoUsableContent`
  // already said whether that is a model-budget outcome (`empty_completion`) or
  // a provider fault. A 2xx carrying an `error` payload is a different matter —
  // some surfaces report real failures that way and the body is the only
  // evidence there is — so it is classified like any other error body.
  if (status >= 200 && status < 300 && bodyIsCompletion(bodyText)) return error;
  const classified = classifyHttpFailure(status, bodyText);
  if (classified !== 'upstream_http') {
    return { ...error, errorType: classified };
  }
  return error;
}

export function isClassifiedFailoverError(errorType: string): boolean {
  return errorType === 'upstream_http_quota'
    || errorType === 'upstream_http_payment_required'
    || errorType === 'upstream_http_rate_limit'
    || errorType === 'upstream_http_unavailable'
    || errorType === 'upstream_http_invalid_request'
    // Permanent classes still fail over — they just do not retry the same stage.
    || errorType === 'upstream_route_not_found'
    || errorType === 'upstream_model_not_found'
    || errorType === 'empty_completion'
    || errorType === 'mid_stream_error';
}

/**
 * Does this failure deserve another attempt against the SAME member?
 *
 * A 404 route/model and an empty completion will not change on retry, so
 * retrying them three times per stage is pure waste — measured 2026-11-18,
 * 93 stage attempts were spent on 404s that could never answer.
 */
export function isRetryableAgainstSameMember(errorType: string): boolean {
  if (errorType === 'upstream_route_not_found') return false;
  if (errorType === 'upstream_model_not_found') return false;
  if (errorType === 'upstream_http_auth') return false;
  if (errorType === 'upstream_http_payment_required') return false;
  if (errorType === 'upstream_http_quota') return false;
  if (errorType === 'unknown_model') return false;
  if (errorType === 'provider_not_found') return false;
  if (errorType === 'provider_config') return false;
  if (errorType === 'upstream_http_invalid_request') return false;
  if (errorType === 'batch_model_requires_batch_api') return false;
  if (errorType === 'decision_model_requires_decisions_api') return false;
  return true;
}

export type ContentClassification = 'generated' | 'streaming' | 'instant_error';

/**
 * Classify a provider's RESPONSE BODY (not its status) for failover purposes.
 *
 * `instant_error` means "this answered but produced nothing usable, so the chain
 * must try the next step". The case that made this necessary was measured live on
 * 2026-11-09: `openrouter-lfm-3-1.7b-free` with `reasoning_effort:'high'` returned
 * HTTP 200, `finish_reason:'length'`, 900 billed reasoning tokens, and
 * `content: ''` — the model spent its whole budget thinking and never answered.
 * That classified as `generated`, so the chain accepted an empty answer as a
 * success and the caller received nothing while being billed for it.
 *
 * An EMPTY completion with no tool calls is never a valid answer, whatever the
 * provider claims. Reasoning text alone is not a reply either: every thinking
 * harness shows reasoning separately from content.
 */
export function classifyResponseContent(
  responseBody: string,
  isStreamResponse: boolean,
  httpStatus: number
): ContentClassification {
  if (httpStatus >= 400) return 'instant_error';

  if (isStreamResponse) {
    const chunks = responseBody.split(/\n\n/).filter((c: string) => c.trim().length > 0);
    if (chunks.length > 1) return 'streaming';
    const single = String(responseBody || '').toLowerCase();
    if (/"error"/.test(single) || /quota|rate.limit|balance|insufficient|invalid.api.key|unauthorized|expired|billing/.test(single)) return 'instant_error';
    return 'streaming';
  }

  try {
    const parsed = JSON.parse(responseBody);
    if (parsed?.error) return 'instant_error';
    // A body with no choices array is NOT an answer. This used to return
    // 'generated', which accepted `{"id":"x"}`, `{"choices":[]}`, and any
    // provider status page served with 200 as a successful completion.
    if (!Array.isArray(parsed?.choices) || parsed.choices.length === 0) return 'instant_error';

    // A 200 whose only choice carries no answer is a failed turn, not a success.
    // `reasoning` text alone does not count: every thinking harness renders it
    // separately from the reply, so a caller would see an empty answer.
    const choice = parsed.choices[0] || {};
    const message = choice.message || {};
    const content = message.content;
    const hasContent = typeof content === 'string'
      ? content.trim().length > 0
      : (Array.isArray(content) && content.some((part) => (
          part && typeof part === 'object' && typeof part.text === 'string' && part.text.trim().length > 0
        )));
    const hasToolCalls = Array.isArray(message.tool_calls) && message.tool_calls.length > 0;

    if (!hasContent && !hasToolCalls) {
      // `length` means it ran out of budget mid-thought: definitively unusable.
      // Any other finish reason with no content is equally unusable.
      return 'instant_error';
    }

    return 'generated';
  } catch {
    // Not valid JSON. For a non-streaming JSON response this is a provider error
    // page or truncated body — a failed turn, not an answer. Treating it as
    // 'generated' let an HTML 502 page through as a valid completion.
    return 'instant_error';
  }

  return 'generated';
}

export function isContentFailoverTrigger(classification: ContentClassification): boolean {
  return classification === 'instant_error';
}

/**
 * True when a 200 body parsed as a completion but carried nothing usable.
 *
 * This is the `empty_completion` distinction: the provider worked (it answered,
 * parsed, and was authenticated), the model just produced no content and no
 * tool calls. Booking that as provider ill-health would quarantine a healthy
 * provider because of a prompt/model-budget mismatch.
 */
export function isNoUsableContent(responseBody: string, httpStatus: number): boolean {
  if (httpStatus >= 400) return false;
  let parsed: any;
  try {
    parsed = JSON.parse(responseBody);
  } catch {
    // Unparseable body: that IS a provider fault, not an empty completion.
    return false;
  }
  if (parsed?.error) return false;
  const choice = parsed?.choices?.[0];
  if (!choice) return false;
  const message = choice.message || {};
  const content = message.content;
  const hasContent = typeof content === 'string'
    ? content.trim().length > 0
    : (Array.isArray(content) && content.some((part: any) => (
        part && typeof part === 'object' && typeof part.text === 'string' && part.text.trim().length > 0
      )));
  const hasToolCalls = Array.isArray(message.tool_calls) && message.tool_calls.length > 0;
  return !hasContent && !hasToolCalls;
}

/**
 * Does an SSE frame report a provider error?
 *
 * This existed but was never called (measured 2026-11-18: defined at one site,
 * referenced at none), so a stream that started fine and then emitted an error
 * event was forwarded to the client instead of failing over. It is now wired
 * into the streaming path.
 */
export function isStreamErrorFrame(chunk: string): boolean {
  if (!chunk) return false;
  try {
    const data = chunk.replace(/^data:\s*/, '').trim();
    if (data === '[DONE]') return false;
    const parsed = JSON.parse(data);
    if (parsed?.error) return true;
    // Some upstreams report the failure inside the choice instead of at the root.
    const choice = parsed?.choices?.[0];
    if (choice?.error) return true;
    if (typeof choice?.finish_reason === 'string' && /error/.test(choice.finish_reason)) return true;
  } catch {
    // not JSON — likely a content delta
  }
  return false;
}

/** Retained name for the previous internal helper. */
function classifyStreamChunkAsError(chunk: string): boolean {
  return isStreamErrorFrame(chunk);
}

/**
 * Inspect the first SSE frame of a 200 stream, and hand back a USABLE response.
 *
 * Why this exists: a provider can answer HTTP 200 and then report the real
 * outcome inside the stream ("error" event, or a `finish_reason` of `error`).
 * `isStreamErrorFrame` was written for that case and never wired anywhere, so
 * such a turn was forwarded to the client as a successful response and the
 * fallback chain never saw a failure. Peeking lets the chain try the next member
 * while the caller still has received nothing.
 *
 * The peek is deliberately shallow and non-destructive:
 *  - Only the FIRST frame is read, so a long generation is never buffered here.
 *  - If it is an error frame, the attempt fails with that text as evidence.
 *  - If it is real content (or a `[DONE]`), the consumed bytes are prepended
 *    back so the downstream pipe receives a byte-identical stream.
 *  - A body that cannot be read still comes back as a usable stream carrying
 *    whatever was consumed, then the underlying failure.
 *
 * The invariant this function must uphold (defect measured live 2026-11-20):
 * a ReadableStream can be locked by `getReader()` exactly once, and once read,
 * its bytes are gone. Returning the ORIGINAL response after locking it handed
 * the caller a locked body, and `Readable.fromWeb()` then threw
 * `TypeError [ERR_INVALID_STATE]: Invalid state: ReadableStream is locked` —
 * surfaced to the client as a 500 with that text instead of an answer. Every
 * return path below therefore returns a NEW Response over a rebuilt stream.
 */
const PRE_COMMIT_STREAM_BUFFER_BYTES = 65_536;
const PRE_COMMIT_STREAM_TIMEOUT_MS = 12_000;

function sseFrameHasSubstantiveOutput(frame: string): boolean {
  const dataLines = frame
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .filter((line) => line.length > 0 && line !== '[DONE]');
  for (const payload of dataLines) {
    try {
      const parsed = JSON.parse(payload);
      const choice = parsed?.choices?.[0];
      const delta = choice?.delta || choice?.message;
      if (delta) {
        if (typeof delta.content === 'string' && delta.content.length > 0) return true;
        if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) return true;
        if (delta.function_call && typeof delta.function_call === 'object') return true;
      }
      // Anthropic / Responses non-delta event shapes
      if (parsed?.type === 'content_block_delta' && parsed?.delta?.type === 'text_delta' && parsed?.delta?.text) return true;
      if (parsed?.type === 'response.output_text.delta' && parsed?.delta) return true;
    } catch {
      // non-JSON SSE line — keep reading
    }
  }
  return false;
}

/**
 * Bounded Pre-Commit Stream Guard: inspects SSE frames BEFORE HTTP 200 headers
 * commit to the client.
 *
 * Buffers frames (up to 64 KB / 12 s) until either:
 *   - the first substantive visible content / tool_calls delta arrives (commit & replay verbatim),
 *   - the 64 KB cap or 12 s pre-commit budget is reached (commit & replay verbatim so long thinking flows live),
 *   - an error frame arrives before commit (fail over cleanly with `errorText`), OR
 *   - the stream terminates (`[DONE]` or EOF) with ZERO visible content and ZERO tool calls
 *     (fail over cleanly with `emptyBeforeCommit: true`, preventing mid-thinking empty answers from breaking agent turns).
 */
async function peekStreamForErrorFrame(
  response: globalThis.Response
): Promise<{ response: globalThis.Response; errorText?: string; emptyBeforeCommit?: boolean }> {
  if (!response.body) return { response };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let consumed = '';
  let inspectedOffset = 0;
  let readError: unknown;
  let sawSubstantive = false;
  let sawErrorFrame: string | undefined;
  let streamEnded = false;
  const deadline = Date.now() + PRE_COMMIT_STREAM_TIMEOUT_MS;

  try {
    while (consumed.length < PRE_COMMIT_STREAM_BUFFER_BYTES && Date.now() < deadline) {
      const remainingMs = Math.max(50, deadline - Date.now());
      let timeoutHandle: NodeJS.Timeout | undefined;
      const chunkResult = await Promise.race([
        reader.read(),
        new Promise<{ timedOut: true }>((resolve) => {
          timeoutHandle = setTimeout(() => resolve({ timedOut: true }), remainingMs);
        })
      ]);
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if ('timedOut' in chunkResult) break;
      const { done, value } = chunkResult;
      if (done) {
        streamEnded = true;
        break;
      }
      consumed += decoder.decode(value, { stream: true });

      // Inspect every complete SSE frame arrived so far.
      let sepIdx: number;
      while ((sepIdx = consumed.indexOf('\n\n', inspectedOffset)) >= 0) {
        const frame = consumed.slice(inspectedOffset, sepIdx).trim();
        inspectedOffset = sepIdx + 2;
        if (!frame) continue;
        if (frame === 'data: [DONE]') {
          streamEnded = true;
          break;
        }
        if (isStreamErrorFrame(frame)) {
          sawErrorFrame = frame;
          break;
        }
        if (sseFrameHasSubstantiveOutput(frame)) {
          sawSubstantive = true;
          break;
        }
      }
      if (sawErrorFrame || sawSubstantive || streamEnded) break;
    }
    if (streamEnded && inspectedOffset < consumed.length) {
      const trailing = consumed.slice(inspectedOffset).trim();
      if (trailing && trailing !== 'data: [DONE]') {
        if (isStreamErrorFrame(trailing)) sawErrorFrame = trailing;
        else if (sseFrameHasSubstantiveOutput(trailing)) sawSubstantive = true;
      }
    }
  } catch (error) {
    readError = error;
  }

  /** Rebuild a stream that replays `consumed`, then continues (or fails). */
  const rebuild = (): globalThis.Response => {
    const rebuilt = new ReadableStream<Uint8Array>({
      start(controller) {
        if (consumed) controller.enqueue(new TextEncoder().encode(consumed));
        if (streamEnded && !readError) {
          controller.close();
        }
      },
      async pull(controller) {
        if (streamEnded && !readError) {
          controller.close();
          return;
        }
        if (readError) {
          controller.error(readError);
          return;
        }
        try {
          const { done, value } = await reader.read();
          if (done) { controller.close(); return; }
          if (value) controller.enqueue(value);
        } catch (error) {
          controller.error(error);
        }
      },
      cancel(reason) {
        return reader.cancel(reason).catch(() => undefined);
      }
    });
    const headers = new Headers(response.headers);
    return new globalThis.Response(rebuilt, { status: response.status, statusText: response.statusText, headers });
  };

  if (readError) return { response: rebuild() };

  if (sawErrorFrame) {
    try { await reader.cancel(); } catch { /* already closed */ }
    return { response, errorText: sawErrorFrame };
  }

  // Stream ended cleanly or abruptly BEFORE any visible content or tool calls arrived:
  // fail over silently before committing HTTP 200 to the agent harness.
  if (streamEnded && !sawSubstantive) {
    try { await reader.cancel(); } catch { /* already closed */ }
    return {
      response,
      errorText: 'Upstream stream completed with zero visible content or tool calls before commit.',
      emptyBeforeCommit: true
    };
  }

  return { response: rebuild() };
}

/**
 * Preserve the conversation and the failover marker without breaking role
 * ordering.
 *
 * The marker has caused two separate failures.
 *
 * 1. It was appended as a second `system` message, producing
 *    `system → user → system`. Several upstreams reject a system turn that is
 *    not first — Z.ai answers `{"error":{"code":1214,"message":"Incorrect role
 *    information"}}` — so the marker itself caused the failure it was meant to
 *    annotate. Measured live 2026-11-20: 21 stage failures were this shape.
 * 2. It was then moved to a trailing `user` message. A `user` turn is a thing the
 *    model answers, so the marker became the newest instruction in the
 *    conversation: a request whose last real turn was "Now summarize it." was
 *    answered with "That block is just a failover event from a local router …
 *    I can't treat it as a directive." The caller's question was dropped in
 *    favour of a routing note.
 *
 * The marker is routing metadata, so it belongs in the instructions, not in a
 * turn. It is appended to the FIRST system message (which stays first, so no
 * 1214), or inserted as a new leading system message when the caller sent none.
 * Nothing is added to the turn list, so no model can mistake the note for a
 * question it must answer.
 */
export function buildFailoverPreservedBody(body: any, preservedModel: string): any {
  const messages = Array.isArray(body?.messages) ? [...body.messages] : [];
  const systemEvent = {
    event: 'local_router.failover',
    data: {
      from: body.model,
      to: preservedModel,
      timestamp: new Date().toISOString()
    }
  };
  const marker = JSON.stringify(systemEvent);

  const next = messages.map((message: any) => ({ ...message }));
  const systemAt = next.findIndex((message: any) => message?.role === 'system');
  if (systemAt >= 0) {
    next[systemAt] = {
      ...next[systemAt],
      content: appendSystemNote(next[systemAt].content, marker)
    };
  } else {
    next.unshift({ role: 'system', content: marker });
  }

  return { ...body, model: preservedModel, messages: next };
}

/** Append a routing note to a system message's content, whatever shape it is. */
function appendSystemNote(content: any, note: string): any {
  if (typeof content === 'string') {
    return content.trim() ? `${content}\n\n${note}` : note;
  }
  if (Array.isArray(content)) {
    const parts = content.filter((part) => part && typeof part === 'object');
    const lastText = [...parts].reverse().find((part: any) => part.type === 'text');
    if (lastText) {
      const index = parts.lastIndexOf(lastText);
      const updated = [...parts];
      updated[index] = { ...lastText, text: `${lastText.text || ''}\n\n${note}` };
      return updated;
    }
    return [...parts, { type: 'text', text: note }];
  }
  return note;
}

export function extractMessageText(content: any): string {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part: any) => {
        if (!part) return '';
        if (typeof part === 'string') return part;
        if (typeof part === 'object') {
          if (typeof part.text === 'string') return part.text;
          if (part.type === 'text' && typeof part.text === 'string') return part.text;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

export function stripCacheControl(body: any): any {
  if (!body) return body;
  const newBody = { ...body };
  if (Array.isArray(newBody.messages)) {
    newBody.messages = newBody.messages.map((msg: any) => {
      if (!msg) return msg;
      if (Array.isArray(msg.content)) {
        const cleanedContent = msg.content.map((part: any) => {
          if (part && typeof part === 'object') {
            const { cache_control, ...rest } = part;
            return rest;
          }
          return part;
        });
        if (cleanedContent.length === 1 && cleanedContent[0]?.type === 'text' && typeof cleanedContent[0]?.text === 'string') {
          return { ...msg, content: cleanedContent[0].text };
        }
        return { ...msg, content: cleanedContent };
      }
      return msg;
    });
  }
  if (Array.isArray(newBody.tools)) {
    newBody.tools = newBody.tools.map((tool: any) => {
      if (tool && typeof tool === 'object' && 'cache_control' in tool) {
        const { cache_control, ...rest } = tool;
        return rest;
      }
      return tool;
    });
  }
  return newBody;
}

export function getPromptCacheKey(messages: any[], existingKey?: string): string | undefined {
  if (existingKey && typeof existingKey === 'string' && existingKey.trim()) {
    return existingKey.trim();
  }
  if (!Array.isArray(messages) || messages.length === 0) return undefined;

  // Filter out any synthetic failover notifications
  const realMessages = messages.filter((m: any) => {
    if (!m || typeof m !== 'object') return false;
    const txt = extractMessageText(m.content);
    return !txt.includes('local_router.failover');
  });

  const firstSystemMsg = realMessages.find((m: any) => m?.role === 'system');
  const firstUserMsg = realMessages.find((m: any) => m?.role === 'user');

  const firstSystem = firstSystemMsg ? extractMessageText(firstSystemMsg.content) : '';
  const firstUser = firstUserMsg ? extractMessageText(firstUserMsg.content) : '';

  const contentToHash = firstSystem + '|' + firstUser;
  if (!contentToHash.trim()) return undefined;

  let hash = 0;
  for (let i = 0; i < contentToHash.length; i++) {
    const char = contentToHash.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return 'lr_' + Math.abs(hash).toString(16);
}

/**
 * Re-stamp caller-supplied breakpoints with the policy's marker.
 *
 * A marker a client sent for provider A is normalised for provider B, so a stale
 * TTL cannot survive onto a surface that does not accept it. The policy's TTL is
 * the maximum that surface documents, which is the purpose of injecting at all: a
 * client asking for `{type:'ephemeral'}` is asking for "whatever caching you can
 * give me", and the policy knows that surface's maximum window.
 */
export function upgradeUntimedCacheMarkers(body: any, marker: Record<string, unknown>): any {
  const upgrade = (part: any) => {
    if (!part || typeof part !== 'object' || !part.cache_control) return part;
    return { ...part, cache_control: { ...marker } };
  };

  const next = { ...body };
  if (Array.isArray(next.messages)) {
    next.messages = next.messages.map((message: any) => {
      if (!message || !Array.isArray(message.content)) return message;
      return { ...message, content: message.content.map(upgrade) };
    });
  }
  if (Array.isArray(next.tools)) {
    next.tools = next.tools.map(upgrade);
  }
  return next;
}

/**
 * Remove `cache_control` markers from the OLDEST breakpoint until at most
 * `budget` remain, so a client that already marked its own prefixes (Claude
 * Code ships four) cannot push the request over the upstream's cap and earn a
 * 400 instead of a cache hit.
 */
export function trimCacheMarkers(body: any, budget: number): any {
  if (!Array.isArray(body?.messages)) return body;
  let remaining = countCacheMarkers(body);
  if (remaining <= budget) return body;

  const messages = [...body.messages];
  for (let i = 0; i < messages.length && remaining > budget; i += 1) {
    const message = messages[i];
    if (!message || !Array.isArray(message.content)) continue;
    const parts = message.content.map((part: any) => {
      if (!part || typeof part !== 'object' || !part.cache_control) return part;
      if (remaining <= budget) return part;
      remaining -= 1;
      const { cache_control, ...rest } = part;
      return rest;
    });
    messages[i] = { ...message, content: parts };
  }

  if (remaining > budget && Array.isArray(body.tools)) {
    const tools = body.tools.map((tool: any) => {
      if (!tool || typeof tool !== 'object' || !tool.cache_control) return tool;
      if (remaining <= budget) return tool;
      remaining -= 1;
      const { cache_control, ...rest } = tool;
      return rest;
    });
    return { ...body, messages, tools };
  }

  return { ...body, messages };
}

/**
 * Mark a content slot as a cache breakpoint without disturbing anything else in
 * it. A string body is expanded to the content-block array the marker needs;
 * an array is marked on its last block, which is what caching the whole prefix
 * up to that point requires.
 */
function markCacheBreakpoint(content: any, marker: Record<string, unknown>): { content: any; changed: boolean } {
  if (typeof content === 'string') {
    if (!content) return { content, changed: false };
    return { content: [{ type: 'text', text: content, cache_control: marker }], changed: true };
  }
  if (Array.isArray(content) && content.length > 0) {
    const lastIdx = content.length - 1;
    const last = content[lastIdx];
    if (last && typeof last === 'object' && last.cache_control) return { content, changed: false };
    return {
      content: content.map((part: any, idx: number) => (
        idx === lastIdx && part && typeof part === 'object' ? { ...part, cache_control: marker } : part
      )),
      changed: true
    };
  }
  return { content, changed: false };
}

/**
 * Apply the provider's caching contract.
 *
 * Every decision here comes from `resolveCachingPolicy` (src/provider-policy.ts)
 * rather than from the provider's name, because the facts differ per provider
 * and per model family:
 *
 *   - `anthropic-cache-control` — explicit breakpoints, budgeted so a client
 *     that marked its own prefixes stays inside the upstream cap.
 *   - `openai-prompt-cache` / `implicit-prefix` / `kv-resident` — nothing to
 *     mark; the levers are a sticky key and, where documented, a retention hint.
 *   - `none` — markers are stripped so schema validation does not reject them.
 *
 * `includeStreamUsage` asks for the trailing usage chunk. Without it a streamed
 * response frequently carries no `usage`, `cached_tokens` reads as 0, and
 * `src/expert-logs.ts` reports `cold_start_or_eviction` for a cache that is in
 * fact warm — caching cannot be verified at all.
 */
export function injectPromptCaching(body: any, providerName: string, modelName?: string): any {
  const provider = canonicalProviderSlug(providerName);
  const model = String(modelName || body?.model || '');
  const policy = resolveCachingPolicy(provider, model);
  let newBody: any = { ...body };

  // 1. Prevent any tool/IDE from disabling caching via body flags.
  const cacheOverrideKeys = ['cache', 'use_cache', 'no_cache', 'bypass_cache'];
  for (const k of cacheOverrideKeys) {
    if (k in newBody) delete newBody[k];
  }

  // 2. A manually pinned provider list disables sticky routing upstream, which
  //    is the opposite of what a cache-warm request wants.
  if (policy.stickyKey === 'session_id') {
    if (newBody.provider && typeof newBody.provider === 'object') {
      if ('order' in newBody.provider) {
        const cleanedProvider = { ...newBody.provider };
        delete cleanedProvider.order;
        if (Object.keys(cleanedProvider).length === 0) {
          delete newBody.provider;
        } else {
          newBody.provider = cleanedProvider;
        }
      }
    }
  }

  const cacheKey = getPromptCacheKey(
    newBody.messages,
    newBody.prompt_cache_key || newBody.session_id
  );

  // 3. Retention hint: only where the upstream documents one. The old code sent
  //    `prompt_cache_retention:'24h'` to every id starting with `gpt-`, which
  //    included models that never accepted the field.
  if (policy.retention) {
    newBody.prompt_cache_retention = policy.retention;
  } else {
    delete newBody.prompt_cache_retention;
  }

  // 4. Residency / cache-warmth levers that are not request markers.
  if (policy.extraBodyFields) {
    for (const [key, value] of Object.entries(policy.extraBodyFields)) {
      if (newBody[key] === undefined) newBody[key] = value;
    }
  }
  if (policy.stickyKey === 'keep_alive' && newBody.keep_alive === undefined) {
    newBody.keep_alive = '24h';
  }

  if (policy.stripsCacheControl || policy.mechanism !== 'anthropic-cache-control') {
    newBody = stripCacheControl(newBody);
  }

  if (policy.mechanism === 'anthropic-cache-control' && policy.maxBreakpoints > 0) {
    const marker: Record<string, unknown> = { type: 'ephemeral' };
    if (policy.ttl === '1h') marker.ttl = '1h';

    // Extend a caller's marker only where they left the TTL open. An explicit
    // TTL is a cost decision (Anthropic bills a 1h write at 2x), so it is kept.
    if (policy.ttl === '1h') {
      newBody = upgradeUntimedCacheMarkers(newBody, marker);
    }

    // Budget: the caller's own markers count against the same cap.
    newBody = trimCacheMarkers(newBody, policy.maxBreakpoints);

    let available = policy.maxBreakpoints - countCacheMarkers(newBody);

    if (policy.toolBreakpoint && available > 0 && Array.isArray(newBody.tools) && newBody.tools.length > 0) {
      const tools = [...newBody.tools];
      const lastIdx = tools.length - 1;
      const last = tools[lastIdx];
      if (last && typeof last === 'object' && !last.cache_control) {
        tools[lastIdx] = { ...last, cache_control: marker };
        newBody.tools = tools;
        available -= 1;
      }
    }

    if (available > 0 && Array.isArray(newBody.messages) && newBody.messages.length > 0) {
      const messages = [...newBody.messages];

      // Breakpoint 1: the system prompt — the most stable, largest prefix.
      const systemIdx = messages.findIndex((m: any) => m && m.role === 'system');
      if (systemIdx !== -1 && messages[systemIdx]) {
        const marked = markCacheBreakpoint(messages[systemIdx].content, marker);
        if (marked.changed) {
          messages[systemIdx] = { ...messages[systemIdx], content: marked.content };
          available -= 1;
        }
      }

      // Breakpoint 2: the turn before the newest user message — the rolling
      // conversation prefix, which grows append-only across an agent loop.
      if (available > 0) {
        let lastUserIdx = -1;
        for (let i = messages.length - 1; i >= 0; i -= 1) {
          if (messages[i] && messages[i].role === 'user') {
            lastUserIdx = i;
            break;
          }
        }
        const targetIdx = lastUserIdx > 0 ? lastUserIdx - 1 : messages.length - 2;
        if (targetIdx > 0 && targetIdx !== systemIdx && messages[targetIdx]) {
          const marked = markCacheBreakpoint(messages[targetIdx].content, marker);
          if (marked.changed) {
            messages[targetIdx] = { ...messages[targetIdx], content: marked.content };
          }
        }
      }

      newBody.messages = messages;
    }
  }

  // 5. Sticky key, in the field this upstream reads.
  if (cacheKey) {
    if (policy.stickyKey === 'session_id') {
      newBody.session_id = cacheKey;
      newBody.prompt_cache_key = cacheKey;
    } else if (policy.stickyKey === 'prompt_cache_key') {
      newBody.prompt_cache_key = cacheKey;
    }
  }

  // 6. Usage visibility on a streamed response.
  if (policy.includeStreamUsage && newBody.stream) {
    const streamOptions = (newBody.stream_options && typeof newBody.stream_options === 'object')
      ? { ...newBody.stream_options }
      : {};
    if (streamOptions.include_usage === undefined) {
      streamOptions.include_usage = true;
      newBody.stream_options = streamOptions;
    }
  }

  return newBody;
}

const execFileAsync = promisify(execFileCallback);

async function proxyModelAttempt(
  body: any,
  requestRoute: string,
  outputFormat: CompletionOutputFormat,
  presentedModelName: string,
  targetModelName: string,
  stream: boolean,
  requestStartedAt: number,
  fallbackData?: Record<string, unknown>
): Promise<AttemptResult> {
  const target = resolveModelTarget(targetModelName);
  if (!target || !target.actualModel) {
    const exampleModel = presentedModelList()[0]?.id || 'groq/llama3-8b-8192';
    return {
      ok: false,
      error: {
        errorType: 'unknown_model',
        message: `Unknown model "${targetModelName}". Configure it at /config or use a known model such as "${exampleModel}".`
      }
    };
  }

  if (target.providerName === FALLBACK_PROVIDER_NAME) {
    return {
      ok: false,
      error: {
        errorType: 'unknown_model',
        message: `Fallback model "${targetModelName}" cannot be nested inside another fallback route.`
      }
    };
  }

  // Batch-only variants (:batch / endpoints:["/api/v1/batches"]) are async Batch
  // API endpoints, not synchronous chat completions. Fail fast with the exact
  // batch URL so callers (and fallback chains) never stall on an opaque error.
  // Look up `targetModelName` (the stage being attempted), NEVER
  // `presentedModelName` (the original request, which would falsely classify
  // every subsequent fallback step as batch-only).
  const targetCatalog = findCatalogModel(targetModelName) || findProviderModel(targetModelName);
  const targetIsBatchOnly = isBatchOnlyEndpointList(targetCatalog?.endpoints)
    || /:batch$/i.test(target.actualModel)
    || inferModelVariant(target.actualModel, targetCatalog?.endpoints) === 'batch';
  if (targetIsBatchOnly) {
    const batchUrl = targetCatalog?.batchEndpoint
      ?? resolveBatchEndpointUrl(providerBaseUrlForBatch(target.providerName), target.actualModel, targetCatalog?.endpoints)
      ?? '/api/v1/batches';
    return {
      ok: false,
      error: {
        errorType: 'batch_model_requires_batch_api',
        status: 400,
        providerName: target.providerName,
        actualModel: target.actualModel,
        message:
          `"${targetModelName}" is an asynchronous Batch API model served at ${batchUrl}, not synchronous /v1/chat/completions. ` +
          `Use the non-batch model variant for real-time chat completions.`
      }
    };
  }

  // Typed decision models (typesafe/jev-*) are not chat models. Answering a
  // chat request for one would silently hand the caller general-model prose in
  // place of a calibrated probability, so point at the decisions transport.
  if (
    isDecisionModelId(targetModelName) ||
    isDecisionModelId(target.actualModel) ||
    isDecisionModelId(presentedModelName)
  ) {
    return {
      ok: false,
      error: {
        errorType: 'decision_model_requires_decisions_api',
        status: 400,
        providerName: target.providerName,
        actualModel: target.actualModel,
        message:
          `"${targetModelName}" is a typed decision model; it is served by the decisions API, not chat completions. ` +
          `POST the same {model, state, questions} payload to http://127.0.0.1:${PORT}/api/alpha/decisions ` +
          `(equivalent aliases: /v1/decisions, /decisions).`
      }
    };
  }

  // First-party CLI/ADK subscription bridges (2026-12-29):
  // Keep subscription inference inside each vendor's official signed-in CLI
  // (`copilot`, `agy`, `cursor-agent`) with stdin transport, live streaming,
  // deterministic tool-call bridging, fail-closed host isolation, and
  // reset-aware quota cooldowns for long-running fallback chains.
  if (target.providerName === 'github-copilot') {
    const isCopilotAuto = target.actualModel === 'auto'
      || /^auto[:/-](balance|balanced|intelligence)$/i.test(target.actualModel);
    const copilotCliAll = process.env.LOCAL_ROUTER_COPILOT_CLI_MODE === 'all';
    const copilotHasApiOAuth = Boolean(getOAuthStateSafe('github-copilot')?.accessToken);
    const copilotCli = detectCopilotCliStatus();
    if (isCopilotAuto || copilotCliAll || (!copilotHasApiOAuth && copilotCli.installed && copilotCli.authenticated)) {
      const bridgeRes = await runCopilotCliBridge(body, target.actualModel, targetModelName, stream, requestStartedAt);
      if (bridgeRes.ok) {
        console.log(`[copilot-cli] served ${bridgeRes.value.resolvedUpstreamModel || target.actualModel} in ${bridgeRes.value.elapsedMs}ms`);
        return bridgeRes;
      }
      console.warn(`[copilot-cli] failed (${bridgeRes.error.errorType}): ${sanitizeDiagnosticText(bridgeRes.error.message)}`);
      return bridgeRes;
    }
  }

  if (
    target.providerName === 'antigravity'
    && process.env.LOCAL_ROUTER_ANTIGRAVITY_CLI_BRIDGE !== '0'
    && Boolean(resolveCliBinary('agy'))
  ) {
    const bridgeRes = await runAntigravityCliBridge(body, target.actualModel, targetModelName, stream, requestStartedAt);
    if (bridgeRes.ok) {
      console.log(`[antigravity-cli] served ${target.actualModel} in ${bridgeRes.value.elapsedMs}ms`);
      return bridgeRes;
    }
    console.warn(`[antigravity-cli] failed (${bridgeRes.error.errorType}): ${sanitizeDiagnosticText(bridgeRes.error.message)}`);
    return bridgeRes;
  }

  if (target.providerName === 'cursor' && target.actualModel === 'auto') {
    const bridgeRes = await runCursorCliBridge(body, 'auto', targetModelName, stream, requestStartedAt);
    if (bridgeRes.ok) {
      console.log(`[cursor-cli] served auto in ${bridgeRes.value.elapsedMs}ms`);
      return bridgeRes;
    }
    console.warn(`[cursor-cli] failed (${bridgeRes.error.errorType}): ${sanitizeDiagnosticText(bridgeRes.error.message)}`);
    return bridgeRes;
  }

  const provider = await loadProvider(target.providerName);
  if (!provider || !provider.baseUrl) {
    const missingMsg = target.providerName === 'modal-proxy'
      ? `modal-proxy requires your own Modal Shared Endpoint URL (set MODAL_PROXY_ENDPOINT, e.g. ${MODAL_PROXY_TEMPLATE_URL}) — skipping to next stage.`
      : `No provider for "${target.providerName}" — skipping to next stage.`;
    return {
      ok: false,
      error: {
        errorType: 'provider_not_found',
        providerName: target.providerName,
        actualModel: target.actualModel,
        message: missingMsg
      }
    };
  }

  let providerHeaders: Record<string, string>;
  try {
    // Pass the request messages to getHeadersAsync so per-request dynamic
    // headers (e.g. Copilot's X-Initiator) can inspect the conversation
    // (oh-my-pi pattern).
    providerHeaders = provider.getHeadersAsync
      ? await provider.getHeadersAsync({ messages: body?.messages })
      : provider.getHeaders();
  } catch (error: any) {
    return {
      ok: false,
      error: {
        errorType: 'provider_config',
        providerName: target.providerName,
        actualModel: target.actualModel,
        message: sanitizeDiagnosticText(String(error?.message || 'Provider key is missing.'))
      }
    };
  }

  // Inject Wafer AI ZDR header for eligible models
  if (
    target.providerName === 'wafer-serverless' &&
    (waferZdrEnabled || Boolean(fallbackData?.requirePrivateTee)) &&
    WAFER_ZDR_PRIVATE_MODELS.has(String(target.actualModel || '').toLowerCase())
  ) {
    providerHeaders['Wafer-ZDR'] = 'required';
  }
  if (target.providerName === 'openrouter' || target.providerName === 'openrouter-presets') {
    providerHeaders['X-OpenRouter-Cache'] = 'true';
    const cacheKey = getPromptCacheKey(body?.messages, body?.prompt_cache_key || body?.session_id);
    if (cacheKey) {
      providerHeaders['X-Session-Id'] = cacheKey;
    }
  }
  if (target.providerName === 'modal-proxy') {
    if (!providerHeaders['Modal-Session-ID']) {
      const cacheKey = getPromptCacheKey(body?.messages, body?.prompt_cache_key || body?.session_id);
      if (cacheKey) {
        providerHeaders['Modal-Session-ID'] = cacheKey;
      }
    }
  }

  const rawRequestBody = {
    ...body,
    model: target.actualModel
  };
  // In-situ cross-model context translation: normalize roles (`developer` -> `system`),
  // strip foreign reasoning fields on failover, normalize tool_call_ids bidirectionally,
  // stringify array tool outputs, heal orphaned tool results, and adapt `max_completion_tokens`.
  const contextTranslated = translateContextForTarget(rawRequestBody, {
    providerName: target.providerName,
    modelName: target.actualModel,
    isFailover: Boolean(fallbackData && fallbackData.primaryStage === false)
  });
  const contextTranslationSummary = compactTranslationTrace(contextTranslated.trace);
  const requestBody = contextTranslated.body;
  // Operator contract (2026-09-04): the proxy never invents a thinking level.
  // The caller's own level is re-expressed in whichever dialect this provider
  // reads (`src/provider-policy.ts`).
  //
  // The one exception is the operator's explicit opt-in: `PUT /api/thinking-level`
  // with `enabled: true` states a level that must actually be sent, otherwise the
  // control is a no-op. It is applied only when the caller expressed nothing, so a
  // harness that configures its own thinking still wins.
  const effectiveBody = thinkingProxyEnabled
    ? applyConfiguredThinkingLevel(requestBody, target.providerName)
    : requestBody;
  const reasoningResult = sanitizeProviderRequestBodyWithTrace(effectiveBody, {
    providerName: target.providerName,
    modelName: target.actualModel
  });
  const safeRequestBody = reasoningResult.body;
  // Output ceiling (measured live 2026-11-20: 30 failures were a client max
  // budget above the target's own limit, rejected as invalid_request). Applied
  // after dialect sanitizing so it sees the field name this provider will read,
  // and before caching/formatBody so nothing downstream re-introduces it.
  const targetModel = findCatalogModel(targetModelName) || findProviderModel(targetModelName) || resolveFallbackAliasMetadata(targetModelName);
  const clamped = clampOutputTokens(
    safeRequestBody,
    targetModel ? modelMaxOutputTokens(targetModel) : DEFAULT_OUTPUT_TOKENS
  );
  const cachedRequestBody = injectPromptCaching(clamped.body, target.providerName, target.actualModel);
  // Strict-schema gate LAST: it must see everything the router itself injected
  // (sticky keys, retention hints) as well as the caller's passthrough fields,
  // because a strict surface rejects a router-injected field exactly as hard as
  // a caller's. A lenient surface is untouched.
  const fieldGate = dropUnsupportedRequestFields(cachedRequestBody, target.providerName, target.actualModel);
  let finalBody = provider.formatBody ? provider.formatBody(fieldGate.body) : fieldGate.body;
  // OpenAI ChatGPT / Codex subscription OAuth targets the strict Codex
  // Responses SSE wire (`https://chatgpt.com/backend-api/codex/responses`),
  // whereas an OpenAI Platform API key uses standard `/v1/chat/completions`.
  const openaiCodexOAuth = target.providerName === 'openai' && isOpenAICodexOAuthMode();
  if (openaiCodexOAuth) {
    finalBody = chatBodyToCodexResponsesBody(finalBody);
  }
  // Captured once, attached to BOTH outcomes: the failure path is where an
  // outbound body is most needed (a router-authored 400) and where it was
  // previously unavailable. The trajectory spills it and keeps only a sha:
  // handle, so this string does not outlive the attempt.
  let outboundBody = JSON.stringify(finalBody);
  const allDroppedFields = Array.from(new Set([...reasoningResult.trace.strippedFields, ...fieldGate.dropped]));
  let autoHealedFields: string[] | undefined;
  const buildShaping = () => ({
    ...(clamped.clamped ? { clampedTokens: clamped.clamped } : {}),
    ...(allDroppedFields.length > 0 ? { droppedFields: allDroppedFields } : {}),
    ...(reasoningResult.trace.coerced ? { reasoningCoerced: reasoningResult.trace.coerced } : {}),
    ...(contextTranslationSummary ? { contextTranslation: contextTranslationSummary as Record<string, unknown> } : {}),
    ...(autoHealedFields && autoHealedFields.length > 0 ? { autoHealedFields } : {})
  });

  const attemptStartedAt = Date.now();
  try {
    const chatUrl = openaiCodexOAuth
      ? `${getOpenAIResolvedBaseUrl('oauth')}/responses`
      : target.providerName === 'openai'
        ? `${getOpenAIResolvedBaseUrl('api-key')}/chat/completions`
        : `${provider.baseUrl}/chat/completions`;
    const firstByteMs = stream ? STREAM_FIRST_BYTE_TIMEOUT_MS : NON_STREAM_TIMEOUT_MS;
    const executeUpstreamFetch = async (serializedBody: string): Promise<globalThis.Response> => {
      const attemptAbort = new AbortController();
      const firstByteTimer = setTimeout(() => {
        attemptAbort.abort(new Error(`No response headers within ${firstByteMs} ms`));
      }, firstByteMs);
      try {
        const chatFetchInit: RequestInit = {
          method: 'POST',
          headers: providerHeaders,
          body: serializedBody,
          signal: attemptAbort.signal
        };
        return isCustomProvider(target.providerName)
          ? await safeFetch(chatUrl, chatFetchInit)
          : await fetch(chatUrl, chatFetchInit);
      } finally {
        clearTimeout(firstByteTimer);
      }
    };

    let response = await executeUpstreamFetch(outboundBody);

    // Deterministic in-situ self-healing for recoverable schema HTTP 400/422 rejections:
    // if upstream rejected a specific optional field or strict `json_schema`, strip/adapt
    // ONLY what was rejected and retry once cleanly without wasting a failover step.
    if (!response.ok && (response.status === 400 || response.status === 422)) {
      const firstErrText = await response.text();
      const healed = buildSelfHealedRetryBody(finalBody, response.status, firstErrText);
      if (healed) {
        finalBody = healed.body;
        outboundBody = JSON.stringify(finalBody);
        autoHealedFields = healed.healedFields;
        console.log(
          `[self-heal] ${target.providerName}/${target.actualModel}: adapted rejected schema field(s) [${healed.healedFields.join(', ')}] and retrying in-situ.`
        );
        response = await executeUpstreamFetch(outboundBody);
      } else {
        const responseHeaders: Record<string, string | undefined> = {};
        for (const name of ['retry-after', 'x-ratelimit-reset', 'x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens']) {
          const value = response.headers.get(name);
          if (value) responseHeaders[name] = value;
        }
        const rawError: AttemptFailure = {
          errorType: 'upstream_http',
          providerName: target.providerName,
          actualModel: target.actualModel,
          status: response.status,
          message: `Provider error (${response.status})`,
          responseText: firstErrText,
          outboundBody,
          ...buildShaping(),
          ...(Object.keys(responseHeaders).length > 0 ? { responseHeaders } : {})
        };
        return { ok: false, error: normalizeHttpFailure(rawError) };
      }
    }

    // Translate Codex Responses SSE back into standard OpenAI Chat Completions
    // (streaming chunks or buffered JSON) before downstream stream/content guards.
    if (response.ok && openaiCodexOAuth) {
      response = await codexResponsesStreamToChatResponse(response, {
        stream: Boolean(stream),
        model: target.actualModel
      });
    }

    // Pre-commit stream guard: buffer up to first visible output/tool_call (or cap)
    // so an upstream that answers 200 then errors or ends empty fails over silently
    // before HTTP 200 headers ever commit to the agent harness.
    let effectiveResponse = response;
    if (response.ok && stream) {
      const peeked = await peekStreamForErrorFrame(response);
      if (peeked.errorText) {
        return {
          ok: false,
          error: {
            ...normalizeHttpFailure({
              errorType: peeked.emptyBeforeCommit ? 'empty_completion' : 'upstream_http',
              providerName: target.providerName,
              actualModel: target.actualModel,
              status: response.status,
              message: peeked.emptyBeforeCommit
                ? 'Provider stream ended with zero visible content or tool calls before commit.'
                : 'Provider answered 200 but the stream reported an error before any content.',
              responseText: peeked.errorText,
              outboundBody,
              ...buildShaping()
            })
          }
        };
      }
      effectiveResponse = peeked.response;
    }

    if (!response.ok) {
      const responseText = await response.text();
      // Capture the reset headers before the body is consumed — they are the
      // strongest evidence for how long this member should be parked.
      const responseHeaders: Record<string, string | undefined> = {};
      for (const name of ['retry-after', 'x-ratelimit-reset', 'x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens']) {
        const value = response.headers.get(name);
        if (value) responseHeaders[name] = value;
      }
      const rawError: AttemptFailure = {
        errorType: 'upstream_http',
        providerName: target.providerName,
        actualModel: target.actualModel,
        status: response.status,
        message: `Provider error (${response.status})`,
        responseText,
        outboundBody,
        ...buildShaping(),
        ...(Object.keys(responseHeaders).length > 0 ? { responseHeaders } : {})
      };
      return { ok: false, error: normalizeHttpFailure(rawError) };
    }

    // Classify 200 responses that contain error payloads (some providers return 200 with error JSON)
    const contentType = response.headers.get('content-type') || '';
    const isJsonResponse = contentType.includes('application/json');
    const isStreamRequest = Boolean(stream);

    if (!isStreamRequest && isJsonResponse) {
      const responseClone = response.clone();
      try {
        const responseBodyText = await responseClone.text();
        const contentClass = classifyResponseContent(responseBodyText, false, response.status);
        if (isContentFailoverTrigger(contentClass)) {
          // Distinguish "the provider is broken" from "this model answered
          // nothing". A 200 carrying an error payload or an empty completion is
          // the latter: it is a prompt/model outcome, so it must route on but
          // must NOT quarantine a healthy provider.
          const emptyCompletion = isNoUsableContent(responseBodyText, response.status);
          const bodyError: AttemptFailure = {
            errorType: emptyCompletion ? 'empty_completion' : 'upstream_http',
            providerName: target.providerName,
            actualModel: target.actualModel,
            status: response.status,
            message: emptyCompletion
              ? 'Provider returned 200 with no usable content or tool calls'
              : 'Provider returned error in 200 response body',
            responseText: responseBodyText,
            outboundBody,
            ...buildShaping()
          };
          return { ok: false, error: normalizeHttpFailure(bodyError) };
        }
      } catch {
        // classification failed — proceed with original response
      }
    }

    return {
      ok: true,
      value: {
        providerName: target.providerName,
        actualModel: target.actualModel,
        servedModelId: targetModel?.id || target.presentedModel || targetModelName,
        requestBody: finalBody,
        outboundBody,
        response: effectiveResponse,
        ...(contextTranslated.toolCallIdReverseMap.size > 0 ? { toolCallIdReverseMap: contextTranslated.toolCallIdReverseMap } : {}),
        ...buildShaping()
      }
    };
  } catch (error: any) {
    noteWanOfflineIfApplicable(target.providerName, error);
    return {
      ok: false,
      error: {
        errorType: 'proxy_runtime',
        providerName: target.providerName,
        actualModel: target.actualModel,
        message: formatRuntimeErrorMessage(error, 'Proxy runtime failure')
      }
    };
  }
}

const WAN_OFFLINE_ERROR_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH']);
const DEFAULT_WAN_OFFLINE_CIRCUIT_MS = 12_000;
let wanOfflineUntil = 0;
let wanOfflineCode = '';

function wanOfflineCircuitTtlMs(): number {
  const raw = process.env.LOCAL_ROUTER_WAN_OFFLINE_CIRCUIT_MS;
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.min(parsed, 60_000);
  }
  return DEFAULT_WAN_OFFLINE_CIRCUIT_MS;
}

/**
 * True when a provider is a local-machine backend (e.g. Ollama, llama-cpp,
 * unsloth). Local backends MUST NEVER be short-circuited during a WAN outage
 * so local fallback steps keep answering while internet connectivity is down.
 */
export function isLocalBackendProvider(providerName: string | null | undefined): boolean {
  if (!providerName) return false;
  return usagePolicyFor(providerName).class === 'local';
}

/**
 * Detect explicit local socket/DNS outage codes (`ENOTFOUND`, `EAI_AGAIN`,
 * `ENETUNREACH`, `EHOSTUNREACH`). Deliberately excludes `ECONNREFUSED`,
 * timeouts, and upstream HTTP errors so a single down vendor never trips the
 * WAN-offline fast-circuit.
 */
export function isWanOfflineError(error: unknown): { offline: boolean; code?: string } {
  const errObj = error as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } } | null | undefined;
  const causeCode = typeof errObj?.cause?.code === 'string' ? errObj.cause.code.trim().toUpperCase() : '';
  if (WAN_OFFLINE_ERROR_CODES.has(causeCode)) return { offline: true, code: causeCode };
  const directCode = typeof errObj?.code === 'string' ? errObj.code.trim().toUpperCase() : '';
  if (WAN_OFFLINE_ERROR_CODES.has(directCode)) return { offline: true, code: directCode };
  const msg = `${String(errObj?.message || '')} ${String(errObj?.cause?.message || '')}`;
  const match = /\b(ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)\b/i.exec(msg);
  if (match) return { offline: true, code: match[1].toUpperCase() };
  return { offline: false };
}

export function noteWanOfflineIfApplicable(
  providerName: string | null | undefined,
  error: unknown,
  now: number = Date.now()
): boolean {
  if (isLocalBackendProvider(providerName)) return false;
  const ttl = wanOfflineCircuitTtlMs();
  if (ttl <= 0) return false;
  const check = isWanOfflineError(error);
  if (!check.offline) return false;
  wanOfflineUntil = now + ttl;
  wanOfflineCode = check.code || 'ENOTFOUND';
  return true;
}

export function getWanOfflineStatus(
  providerName: string | null | undefined,
  now: number = Date.now()
): { skip: boolean; code?: string; until?: number } {
  if (isLocalBackendProvider(providerName)) return { skip: false };
  if (wanOfflineUntil > now) {
    return { skip: true, code: wanOfflineCode || 'ENOTFOUND', until: wanOfflineUntil };
  }
  return { skip: false };
}

export function resetWanOfflineCircuit(): void {
  wanOfflineUntil = 0;
  wanOfflineCode = '';
}

/**
 * Format runtime/network errors (especially Node `fetch failed` TypeErrors)
 * with sanitized `cause` code/message so local DNS/network outages (`ENOTFOUND`,
 * `EAI_AGAIN`, `ENETUNREACH`, `ECONNREFUSED`) are immediately distinguishable
 * from upstream HTTP failures.
 */
export function formatRuntimeErrorMessage(error: unknown, fallback = 'Proxy runtime failure', maxLen = 220): string {
  const errObj = error as { message?: unknown; code?: unknown; cause?: { code?: unknown; message?: unknown; hostname?: unknown } } | null | undefined;
  const base = String(errObj?.message || (typeof error === 'string' ? error : '') || fallback).trim() || fallback;
  const cause = errObj?.cause;
  const causeParts: string[] = [];
  const causeCode = typeof cause?.code === 'string' && cause.code.trim()
    ? cause.code.trim()
    : (typeof errObj?.code === 'string' && errObj.code.trim() ? errObj.code.trim() : '');
  const causeMsg = typeof cause?.message === 'string' && cause.message.trim() ? cause.message.trim() : '';
  if (causeCode && !base.includes(causeCode)) {
    causeParts.push(causeCode);
  }
  if (causeMsg && !base.includes(causeMsg) && causeMsg !== causeCode) {
    causeParts.push(causeMsg);
  }
  const combined = causeParts.length > 0 ? `${base} (${causeParts.join(': ')})` : base;
  return sanitizeDiagnosticText(combined, maxLen);
}

/**
 * A pass-through that watches for an error frame arriving AFTER content has
 * already reached the client.
 *
 * At that point the response headers and deltas are sent, so the chain cannot
 * retry — but silently forwarding an error frame as if it were an answer is how
 * a failed turn looks like a successful one. The observer records
 * `mid_stream_error` (the errorType that previously had no producer) so the log
 * and the health registry see the failure the client experienced.
 */
function createStreamErrorObserver(
  onError: (frameText: string) => void
): Transform {
  let sawContent = false;
  let reported = false;
  return new Transform({
    transform(chunk: Buffer, _enc, callback) {
      const text = chunk.toString('utf8');
      for (const frame of text.split('\n\n')) {
        const trimmed = frame.trim();
        if (!trimmed || trimmed === 'data: [DONE]') continue;
        if (isStreamErrorFrame(trimmed)) {
          if (sawContent && !reported) {
            reported = true;
            onError(trimmed);
          }
          continue;
        }
        // Any non-error frame means the upstream has begun answering.
        sawContent = true;
      }
      callback(null, chunk);
    }
  });
}

function attachServingResponseHeaders(res: Response, success: AttemptSuccess): void {
  if (!res || (res as any).headersSent || typeof res.setHeader !== 'function') return;
  const spec = (success.servedModelId
    ? (findProviderModel(success.servedModelId) || findCatalogModel(success.servedModelId))
    : undefined)
    || activeProviderModelList().find((m) => m.provider === success.providerName && m.model === success.actualModel)
    || allCatalogModels().find((m) => m.provider === success.providerName && m.model === success.actualModel);
  const servedId = spec?.id || success.servedModelId || `${success.providerName}/${success.actualModel}`;
  const contextLength = spec?.contextLength && spec.contextLength > 0 ? spec.contextLength : DEFAULT_CONTEXT_LENGTH;
  const maxOutputTokens = spec ? modelMaxOutputTokens(spec) : DEFAULT_OUTPUT_TOKENS;
  try {
    res.setHeader('x-local-router-provider', success.providerName);
    res.setHeader('x-local-router-model', success.actualModel);
    res.setHeader('x-local-router-served-model', servedId);
    res.setHeader('x-local-router-context-length', String(contextLength));
    res.setHeader('x-local-router-max-output-tokens', String(maxOutputTokens));
  } catch {
    // Non-standard fake response objects in translators may omit header storage.
  }
}

async function sendSuccessfulProxyResponse(
  res: Response,
  model: string,
  stream: boolean,
  requestRoute: string,
  requestStartedAt: number,
  outputFormat: CompletionOutputFormat,
  success: AttemptSuccess,
  logTracker?: LogEntryTracker
) {
  const fetchResponse = success.response;
  attachServingResponseHeaders(res, success);

  if (stream) {
    if (outputFormat.startsWith('ollama')) {
      res.setHeader('Content-Type', 'application/x-ndjson');
    } else {
      res.setHeader('Content-Type', 'text/event-stream');
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (!outputFormat.startsWith('ollama')) {
      // SSE idle keepalive: comment lines injected during upstream silence keep
      // idle-timeout proxies (Cloudflare ~100 s read timeout on the HTTPS bridge)
      // from killing the stream during tool-run / silent-reasoning pauses.
      // NDJSON (ollama wire) outputs are exempt — a `: ping` line would break
      // JSON-per-line parsers.
      attachSseKeepalive(res);
    }

    if (fetchResponse.body) {
      // @ts-ignore
      const nodeStream = Readable.fromWeb(fetchResponse.body);
      let streamTornDown = false;

      // Upstream death must reach the client (measured live 2026-11-20).
      // `Readable.fromWeb(...).pipe(...).pipe(res)` only forwards data: when the
      // upstream socket reset or its body was aborted, the error was logged and
      // the client's response stayed open forever — no `end`, no `error`. A Claude
      // client shows that as "The response stream was malformed" only after its own
      // timeout; a Codex client simply hangs. Every failure below therefore
      // destroys the destination with the reason attached, and records a failure on
      // the log so the trajectory is not left claiming success.
      //
      // `destroy(err)` is the one signal both destinations understand: an Express
      // response closes the socket, and the Anthropic translator wraps this call in
      // a Writable that turns the destruction into a complete closing frame
      // sequence (see the `close` handler on its fake response).
      const teardown = (reason: string, detail: string) => {
        if (streamTornDown) return;
        streamTornDown = true;
        console.error(`[proxy] stream teardown (${success.providerName}/${success.actualModel}): ${reason}: ${detail}`);
        if (logTracker) logTracker.onFailure(502, reason, detail);
        const err = Object.assign(new Error(detail), { errorType: reason });
        // The failure is already recorded above, so the destroy below is a
        // notification, not something a handler still has to act on. Without a
        // listener the destination emits 'error' on the next tick and Node kills
        // the whole router — measured live 2026-11-20: one mid-stream death took
        // the daemon down after the client had already been served correctly.
        try {
          // @ts-ignore -- every destination in this file is a writable response.
          if (typeof res.once === 'function') res.once('error', () => { /* recorded above */ });
          // @ts-ignore
          res.destroy(err);
        } catch {
          try { res.end(); } catch { /* already gone */ }
        }
      };

      nodeStream.on('error', (err: unknown) => {
        teardown('upstream_stream_error', err instanceof Error ? err.message : String(err));
      });
      // An aborted body ends without an 'end' event on the source; `close` with
      // `readableEnded === false` is the reliable "died mid-flight" signal.
      nodeStream.on('close', () => {
        if (!nodeStream.readableEnded) {
          teardown('upstream_stream_reset', 'Upstream closed the stream before it finished.');
        }
      });

      // Late-error observer: a stream that dies after content cannot be retried,
      // but it must not be invisible either.
      const errorObserver = createStreamErrorObserver((frameText) => {
        const message = `Upstream reported an error mid-stream after content: ${sanitizeDiagnosticText(frameText, 240)}`;
        console.error(`[proxy] mid_stream_error (${success.providerName}/${success.actualModel}): ${message}`);
        if (logTracker) logTracker.onFailure(502, 'mid_stream_error', message);
      });
      errorObserver.on('error', (err: unknown) => {
        console.error('[proxy] errorObserver stream error:', err instanceof Error ? err.message : String(err));
      });

      const spyStream = logTracker ? createUsageSpyStream((data) => logTracker.onUsage(data)) : null;
      if (spyStream) {
        spyStream.on('error', (err: unknown) => {
          console.error('[proxy] spyStream error:', err instanceof Error ? err.message : String(err));
        });
      }

      const idRestoreTransform = success.toolCallIdReverseMap
        ? createToolCallIdRestoreTransform(success.toolCallIdReverseMap)
        : null;
      if (idRestoreTransform) {
        idRestoreTransform.on('error', (err: unknown) => {
          console.error('[proxy] idRestoreTransform stream error:', err instanceof Error ? err.message : String(err));
        });
      }
      const headStream = idRestoreTransform
        ? nodeStream.pipe(errorObserver).pipe(idRestoreTransform)
        : nodeStream.pipe(errorObserver);

      if (outputFormat.startsWith('ollama')) {
        const isGenerate = outputFormat === 'ollama_generate';
        const transform = createOllamaStreamTransform(model, isGenerate);
        transform.on('error', (err: unknown) => {
          teardown('ollama_transform_error', err instanceof Error ? err.message : String(err));
        });
        if (spyStream) {
          headStream.pipe(transform).pipe(spyStream).pipe(res);
        } else {
          headStream.pipe(transform).pipe(res);
        }
      } else {
        const stripTransform = createOpenAIReasoningStripTransform();
        stripTransform.on('error', (err: unknown) => {
          teardown('strip_transform_error', err instanceof Error ? err.message : String(err));
        });
        if (spyStream) {
          headStream.pipe(stripTransform).pipe(spyStream).pipe(res);
        } else {
          headStream.pipe(stripTransform).pipe(res);
        }
      }

      // Idle watchdog: a stream that is alive but silent forever is as unusable
      // as a dead one, and without this an upstream that simply stops writing
      // holds the client's socket open indefinitely. Refreshed by every chunk, so
      // a slow-but-progressing generation (a long thinking turn) is never cut —
      // only genuine silence is.
      let lastActivity = Date.now();
      let idleTimer: NodeJS.Timeout | null = null;
      const touch = () => { lastActivity = Date.now(); };
      nodeStream.on('data', touch);
      idleTimer = setInterval(() => {
        if (Date.now() - lastActivity >= STREAM_IDLE_TIMEOUT_MS) {
          clearInterval(idleTimer!);
          idleTimer = null;
          teardown(
            'upstream_stream_idle',
            `Upstream sent nothing for ${Math.round((Date.now() - lastActivity) / 1000)} s.`
          );
        }
      }, Math.min(STREAM_IDLE_TIMEOUT_MS, 15000));
      // @ts-ignore -- unref keeps a finished request from pinning the event loop.
      idleTimer.unref?.();
      res.on('close', () => {
        if (idleTimer) {
          clearInterval(idleTimer);
          idleTimer = null;
        }
      });

      res.on('finish', () => {
        if (idleTimer) {
          clearInterval(idleTimer);
          idleTimer = null;
        }
        if (logTracker) {
          logTracker.onFinish(Date.now() - requestStartedAt);
        }
      });
    } else {
      if (logTracker) {
        logTracker.onFinish(Date.now() - requestStartedAt);
      }
      res.end();
    }
    return;
  }

  let upstreamData: any;
  try {
    upstreamData = await fetchResponse.json();
  } catch (parseError: any) {
    const errMsg = `Failed to parse upstream response body from ${success.providerName}: ${parseError?.message || parseError}`;
    console.error(`[sendSuccessfulProxyResponse] ${errMsg}`);
    if (logTracker) {
      logTracker.onFailure(502, 'upstream_parse_error', errMsg);
      logTracker.onFinish(Date.now() - requestStartedAt);
    }
    if (!res.headersSent) {
      if (outputFormat.startsWith('ollama')) {
        return res.status(502).json({ error: errMsg });
      }
      return res.status(502).json({
        error: {
          message: errMsg,
          type: 'upstream_error',
          code: 502
        }
      });
    }
    return;
  }
  let normalizedUpstream = normalizeGatewayChatCompletionBody(success.providerName, upstreamData);
  if (success.toolCallIdReverseMap && success.toolCallIdReverseMap.size > 0) {
    try {
      normalizedUpstream = JSON.parse(
        restoreToolCallIdsInText(JSON.stringify(normalizedUpstream), success.toolCallIdReverseMap)
      );
    } catch {
      // Keep original object if serialization round-trip ever fails
    }
  }
  const data = stripReasoningMetadata(normalizedUpstream) as Record<string, unknown>;

  if (logTracker) {
    logTracker.onUsage(data);
    logTracker.onFinish(Date.now() - requestStartedAt);
  }

  if (outputFormat.startsWith('ollama')) {
    const choices = data.choices as Record<string, unknown>[] | undefined;
    const message = (choices?.[0]?.message as Record<string, unknown> | undefined) || {};
    const content = String(message.content || '');
    // Ollama names the reasoning text `thinking` on the message. A client on this wire reads only
    // that key, so dropping it means a reasoning model looks like it produced none — StarNet's
    // adapter does exactly this. The upstream reasoning is carried through under both names it uses.
    const reasoningText = String(
      message.reasoning ?? message.reasoning_content ?? message.thinking ?? ''
    );
    const toolCalls = openAIToolCallsToOllama(message.tool_calls);
    // Ollama's own usage fields. An Ollama-native harness reads prompt_eval_count
    // (input) and eval_count (output); omitting them made every completion look
    // like it consumed nothing, which hides both cost and cache behaviour.
    const usageBlock = (data.usage || {}) as Record<string, unknown>;
    const promptTokens = typeof usageBlock.prompt_tokens === 'number' ? usageBlock.prompt_tokens : 0;
    const completionTokens = typeof usageBlock.completion_tokens === 'number' ? usageBlock.completion_tokens : 0;
    const usageFields = {
      prompt_eval_count: promptTokens,
      eval_count: completionTokens,
      ...(promptTokens + completionTokens > 0 ? { total_duration: Date.now() - requestStartedAt } : {})
    };
    if (outputFormat === 'ollama_generate') {
      res.json({
        model, created_at: new Date().toISOString(), response: content, done: true, done_reason: 'stop',
        ...(reasoningText ? { thinking: reasoningText } : {}),
        ...usageFields
      });
    } else {
      const responseMessage: Record<string, unknown> = { role: 'assistant', content };
      if (reasoningText) responseMessage.thinking = reasoningText;
      if (toolCalls.length > 0) responseMessage.tool_calls = toolCalls;
      res.json({
        model,
        created_at: new Date().toISOString(),
        message: responseMessage,
        done: true,
        done_reason: 'stop',
        ...usageFields
      });
    }
  } else {
    res.json(data);
  }
}

export function isFallbackStageEnabled(fallbackRoute: FallbackModel, modelName: string): boolean {
  if (!fallbackRoute.disabledModels || fallbackRoute.disabledModels.length === 0) return true;
  return !fallbackRoute.disabledModels.includes(modelName);
}

export function activeFallbackModels(fallbackRoute: FallbackModel): string[] {
  const disabled = new Set(fallbackRoute.disabledModels || []);
  return fallbackRoute.models.filter((model) => {
    if (disabled.has(model)) return false;
    const target = resolveModelTarget(model);
    // Key-presence filtering applies to resolvable catalog providers only.
    // Unknown/unresolvable entries stay in the plan so execution-shaped logic
    // (wraparound, disabled stages) holds for direct/arbitrary model ids;
    // they fail-and-cascade at execution time instead of vanishing here.
    if (!target) return true;
    if (!getProviderSummary(target.providerName)) return true;
    return providerHasConfiguredKey(target.providerName);
  });
}

export function fallbackExecutionPlan(fallbackRoute: FallbackModel, body?: any) {
  const active = activeFallbackModels(fallbackRoute);
  const eligible = (() => {
    if (!body) return active;
    return filterEligibleFallbackModels(active, body, (modelId) => {
      const m = findCatalogModel(modelId) || findProviderModel(modelId) || resolveFallbackAliasMetadata(modelId);
      return {
        contextLength: m?.contextLength || DEFAULT_CONTEXT_LENGTH,
        outputTokens: m ? modelMaxOutputTokens(m) : DEFAULT_OUTPUT_TOKENS,
        supportsImages: m ? modelSupportsImages(m) : false,
        supportsTools: m?.supportsTools ?? true,
        supportsCache: Boolean(m?.supportsCache),
        supportsReasoning: m ? modelSupportsReasoning(m) : false,
        // The dial count, not the capability: a caller who chose a level needs a
        // model that can be told that level.
        reasoningLevelCount: m ? reasoningEffortLevels(m).length : 0,
        isBatchOnly: isBatchOnlyModelStep(modelId)
      };
    }).eligible;
  })();
  // Escalating wraparound (2026-09-04): failure → next model; after two
  // fallback failures retry the top of the list (usage-reset), then escalate
  // the per-cycle failure threshold (3, 4, …) until the list is exhausted.
  // Wraparound revisits of health-quarantined members are omitted (plan T3):
  // their first occurrence stays (the preflight records the cooldown skip),
  // but dead members are not re-entered every cycle.
  return buildEscalatingWraparoundPlan(eligible, {
    skipRevisitsFor: (model) => !healthRegistry.mayAttempt(fallbackRoute.id, model).allowed
  });
}

type EmbeddingSuccess = {
  providerName: string;
  actualModel: string;
  response: globalThis.Response;
};

type EmbeddingAttemptResult =
  | { ok: true; value: EmbeddingSuccess }
  | { ok: false; error: AttemptFailure };

async function proxyEmbeddingAttempt(
  body: any,
  presentedModelName: string,
  targetModelName: string,
  expectedDimensions?: number
): Promise<EmbeddingAttemptResult> {
  const target = resolveModelTarget(targetModelName);
  if (!target || !target.actualModel) {
    return {
      ok: false,
      error: {
        errorType: 'unknown_model',
        message: `Unknown embedding model "${targetModelName}". Configure it at /config or use a known embedding model.`
      }
    };
  }
  if (target.providerName === FALLBACK_PROVIDER_NAME) {
    return {
      ok: false,
      error: {
        errorType: 'unknown_model',
        message: `Fallback model "${targetModelName}" cannot be nested inside another fallback route.`
      }
    };
  }
  if (isDecisionModelId(targetModelName) || isDecisionModelId(target.actualModel) || isDecisionModelId(presentedModelName)) {
    return {
      ok: false,
      error: {
        errorType: 'decision_model_requires_decisions_api',
        status: 400,
        providerName: target.providerName,
        actualModel: target.actualModel,
        message: `"${targetModelName}" is a typed decision model; it is served by the decisions API, not embeddings.`
      }
    };
  }

  const provider = await loadProvider(target.providerName);
  if (!provider || !provider.baseUrl) {
    const missingMsg = target.providerName === 'modal-proxy'
      ? `modal-proxy requires your own Modal Shared Endpoint URL (set MODAL_PROXY_ENDPOINT, e.g. ${MODAL_PROXY_TEMPLATE_URL}) — skipping to next embedding stage.`
      : `No provider for "${target.providerName}" — skipping to next embedding stage.`;
    return {
      ok: false,
      error: {
        errorType: 'provider_not_found',
        providerName: target.providerName,
        actualModel: target.actualModel,
        message: missingMsg
      }
    };
  }

  let providerHeaders: Record<string, string>;
  try {
    providerHeaders = provider.getHeadersAsync
      ? await provider.getHeadersAsync()
      : provider.getHeaders();
  } catch (error: any) {
    return {
      ok: false,
      error: {
        errorType: 'provider_config',
        providerName: target.providerName,
        actualModel: target.actualModel,
        message: sanitizeDiagnosticText(String(error?.message || 'Provider key is missing.'))
      }
    };
  }

  const requestBody = provider.formatBody
    ? provider.formatBody({ ...body, model: target.actualModel })
    : { ...body, model: target.actualModel };
  const endpoint = `${provider.baseUrl}/embeddings`;
  try {
    const response = isCustomProvider(target.providerName)
      ? await safeFetch(endpoint, {
        method: 'POST',
        headers: providerHeaders,
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(30000)
      })
      : await fetch(endpoint, {
        method: 'POST',
        headers: providerHeaders,
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(30000)
      });
    if (!response.ok) {
      const responseText = await response.text();
      return {
        ok: false,
        error: {
          errorType: 'upstream_http',
          status: response.status,
          providerName: target.providerName,
          actualModel: target.actualModel,
          message: `Embedding upstream returned ${response.status}.`,
          responseText
        }
      };
    }
    const parsed = await response.clone().json().catch(() => null);
    if (!parsed || !Array.isArray(parsed.data)) {
      return {
        ok: false,
        error: {
          errorType: 'upstream_parse_error',
          status: 502,
          providerName: target.providerName,
          actualModel: target.actualModel,
          message: 'Embedding upstream returned no data array.'
        }
      };
    }
    // Width consistency: a vector whose length differs from the index's width is worse than no
    // answer at all, because it is accepted silently and then compared against incompatible
    // neighbours. Reject it and let the next step answer.
    if (expectedDimensions) {
      const offending = (parsed.data as any[]).find(
        (row) => Array.isArray(row?.embedding) && row.embedding.length !== expectedDimensions
      );
      if (offending) {
        return {
          ok: false,
          error: {
            errorType: 'embedding_dimension_mismatch',
            status: 502,
            providerName: target.providerName,
            actualModel: target.actualModel,
            message: sanitizeDiagnosticText(
              `Embedding returned width ${offending.embedding.length} but the chain is pinned to ${expectedDimensions}.`
            )
          }
        };
      }
    }
    return { ok: true, value: { providerName: target.providerName, actualModel: target.actualModel, response } };
  } catch (error: any) {
    return {
      ok: false,
      error: {
        errorType: 'upstream_http',
        status: 502,
        providerName: target.providerName,
        actualModel: target.actualModel,
        message: sanitizeDiagnosticText(String(error?.message || 'Embedding upstream request failed.'))
      }
    };
  }
}

/**
 * The outbound-body receipt plus shaping facts for a DIRECT model call.
 *
 * The direct path had the same blind spot the fallback path did: it recorded the
 * client's request and the provider's error, never the body in between — so a
 * router-authored 400 on a direct model was as undiagnosable as one on a chain
 * hop. Measured live 2026-11-20 on a direct antigravity call whose 401 was real
 * but whose request shape could not be inspected from the record.
 */
function directShapingFacts(source: {
  outboundBody?: string;
  clampedTokens?: { requested: number; clamped: number };
  droppedFields?: string[];
  reasoningCoerced?: { from: string; to: string; reason: string };
  contextTranslation?: Record<string, unknown>;
  autoHealedFields?: string[];
}): {
  outbound?: TrajectoryReceipt;
  clampedTokens?: { requested: number; clamped: number };
  droppedFields?: string[];
  reasoningCoerced?: { from: string; to: string; reason: string };
  contextTranslation?: Record<string, unknown>;
  autoHealedFields?: string[];
} {
  const receipt = source.outboundBody ? storeReceipt(source.outboundBody) : undefined;
  return {
    ...(receipt ? { outbound: receipt } : {}),
    ...(source.clampedTokens ? { clampedTokens: source.clampedTokens } : {}),
    ...(source.droppedFields && source.droppedFields.length > 0 ? { droppedFields: source.droppedFields } : {}),
    ...(source.reasoningCoerced ? { reasoningCoerced: source.reasoningCoerced } : {}),
    ...(source.contextTranslation ? { contextTranslation: source.contextTranslation } : {}),
    ...(source.autoHealedFields && source.autoHealedFields.length > 0 ? { autoHealedFields: source.autoHealedFields } : {})
  };
}

// Feed the health registry (plan T1) at stage resolution, not at request end:
// a failure must quarantine BEFORE the wraparound re-enters the member later
// in the same request (T3's goal is "not re-entered mid-request"). The
// trajectory log stays purely observational; quarantine is derived eagerly
// from the same evidence, one outcome per executed stage.
function recordStageOutcome(
  chainId: string | null,
  model: string,
  outcome: 'answered' | 'failed',
  errorType?: string | null,
  evidence?: { provider?: string | null; headers?: Record<string, string | undefined>; bodyText?: string }
): void {
  healthRegistry.recordOutcome({
    chainId,
    model,
    outcome,
    errorType: errorType ?? null,
    ...(evidence?.provider ? { provider: evidence.provider } : {}),
    ...(evidence?.headers ? { headers: evidence.headers } : {}),
    ...(evidence?.bodyText ? { bodyText: evidence.bodyText } : {})
  });
  // Persist after every state change: a restart is the one moment the quarantine
  // memory would otherwise evaporate, and the write is a small JSON snapshot.
  healthRegistry.save();
}

async function handleEmbeddingRequest(req: Request, res: Response) {
  const body = req.body || {};
  const presentedModel = String(body.model || '').trim();
  if (!presentedModel) return res.status(400).json({ error: 'Model is required in request body.' });
  const fallbackRoute = findFallbackModel(presentedModel);
  // Purpose-scoped routes must not go through the chat capability filter.
  //
  // `fallbackExecutionPlan` filters each step on chat-oriented specs (context window, image
  // support) looked up by model id. An embedding model is not in that catalog with useful
  // values, so every step is filtered out and the chain resolves to zero candidates — which is
  // exactly what happened before this guard. An embedding chain is ordered for cost and width,
  // not for chat capability, so the plan is the route's active steps in order.
  const candidates = fallbackRoute
    ? (isPurposeFallbackRoute(fallbackRoute.id)
        ? activeFallbackModels(fallbackRoute).map((model) => ({ model }))
        : fallbackExecutionPlan(fallbackRoute, body))
    : resolveEmbeddingTargets(presentedModel).map((target) => ({ model: presentedModel, target }));
  if (candidates.length === 0) {
    return res.status(502).json({
      error: `Embedding fallback "${presentedModel}" has no active or eligible targets.`,
      provider: 'local-router',
      fallback: fallbackRoute?.id || null
    });
  }

  // Health quarantine (plan T2): quarantined members are not attempted on the
  // embedding path either. They become cooldown exclusions and run only as the
  // §4.2 force-try tail after every runnable candidate has failed.
  const cooldownReasonByModel = new Map<string, string>();
  const runnableCandidates: typeof candidates = [];
  const quarantinedCandidates: typeof candidates = [];
  for (const stage of candidates) {
    const verdict = fallbackRoute
      ? healthRegistry.mayAttempt(fallbackRoute.id, stage.model)
      : { allowed: true as const };
    if (verdict.allowed) {
      runnableCandidates.push(stage);
    } else {
      cooldownReasonByModel.set(stage.model, verdict.reason);
      quarantinedCandidates.push(stage);
    }
  }

  // Trajectory capture (2026-11-12) — same record shape as chat, so an agent
  // reading trajectories.jsonl sees every model call, not only chat calls.
  const embeddingStartedAt = Date.now();
  const embeddingClientResolution = resolveTrajectoryClient(
    req.headers['x-local-router-client'],
    typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    req.headers
  );
  const embeddingClient = embeddingClientResolution.client;
  const embeddingAttribution = getRequestKeyAttribution(req);
  const trajectory = new TrajectoryTracker(
    {
      client: embeddingClient,
      clientSource: embeddingClientResolution.clientSource,
      ...(embeddingClientResolution.userAgent ? { userAgent: embeddingClientResolution.userAgent } : {}),
      ...(embeddingAttribution ? { attribution: embeddingAttribution } : {}),
      presentedModel,
      routeKind: fallbackRoute ? 'fallback' : 'direct',
      routeId: fallbackRoute ? fallbackRoute.id : null
    },
    body
  );
  if (fallbackRoute) {
    const excluded: TrajectoryExcludedTarget[] = [];
    const runnableModels = new Set(runnableCandidates.map((c) => c.model));
    const disabledSet = new Set(fallbackRoute.disabledModels || []);
    for (const model of fallbackRoute.models) {
      if (runnableModels.has(model)) continue;
      excluded.push({
        model,
        reason: cooldownReasonByModel.get(model) || (disabledSet.has(model) ? 'disabled_toggle' : 'no_configured_key')
      });
    }
    trajectory.setChain({
      routeId: fallbackRoute.id,
      configuredTargets: fallbackRoute.models.slice(),
      excludedTargets: excluded,
      eligibleTargets: runnableCandidates.map((c) => c.model),
      requiredContext: 0,
      requiresMultimodal: false,
      requiresTools: false,
      planStageCount: candidates.length
    });
  }

  // Width pinning. Providers disagree on default width for the same model family (1536 vs 3072),
  // and a fallback step that silently returns a different width poisons the caller's vector
  // index — the vectors are accepted, then compared against incompatible neighbours. When the
  // caller pins `dimensions`, every step in the chain is held to it; a step that comes back with
  // another width is rejected and the next step answers. Without a pin there is nothing to hold
  // the chain to, so the request passes through unchanged.
  const requestedDimensions = Number((body as any).dimensions ?? (body as any).dimension);
  const pinnedDimensions = Number.isFinite(requestedDimensions) && requestedDimensions > 0
    ? Math.trunc(requestedDimensions)
    : undefined;
  const chainPinsWidth = pinnedDimensions !== undefined && Boolean(fallbackRoute);
  const attempts: Array<Record<string, unknown>> = [];
  // Runnable candidates first; quarantined ones last as the §4.2 force-try tail
  // (reached only when everything else failed — a stale answer beats a 502).
  const orderedCandidates = [...runnableCandidates, ...quarantinedCandidates];
  for (let candidateIndex = 0; candidateIndex < orderedCandidates.length; candidateIndex += 1) {
    const stage = orderedCandidates[candidateIndex];
    const forced = candidateIndex >= runnableCandidates.length;
    const stageTarget = 'target' in stage && isModelTarget(stage.target) ? stage.target : undefined;
    const stageModelName = stageTarget
      ? `${stageTarget.providerName}/${stageTarget.actualModel}`
      : stage.model;
    const result = await proxyEmbeddingAttempt(
      body,
      presentedModel,
      stageModelName,
      chainPinsWidth ? pinnedDimensions : undefined
    );
    if (result.ok) {
      recordStageOutcome(fallbackRoute ? fallbackRoute.id : null, stage.model, 'answered');
      if (fallbackRoute) {
        recordFallbackServingModel(
          fallbackRoute.id,
          stage.model,
          result.value.providerName,
          result.value.actualModel
        );
      }
      trajectory.addStage({
        stage: 'stage' in stage ? String(stage.stage) : 'direct',
        targetModel: stage.model,
        provider: result.value.providerName,
        actualModel: result.value.actualModel,
        attempt: 1,
        stageAttempts: 1,
        outcome: 'answered',
        status: result.value.response.status,
        ms: Date.now() - embeddingStartedAt,
        ...(forced ? { forced: true } : {})
      });
      trajectory.finish({
        status: result.value.response.status,
        durationMs: Date.now() - embeddingStartedAt
      });
      res.status(result.value.response.status);
      // Observability for a multi-provider chain (2026-11-07): without this, a fallback is
      // invisible — the caller sees a 200 and cannot tell which provider answered, so "is my
      // resilience working?" is unanswerable in production. Expose the answered step plus any
      // failed attempts as non-standard trace headers; the body stays byte-identical to upstream.
      res.setHeader('x-local-router-embedding-provider', result.value.providerName);
      res.setHeader('x-local-router-embedding-model', result.value.actualModel);
      if (attempts.length > 0) {
        res.setHeader(
          'x-local-router-embedding-attempts',
          attempts.map((a) => `${a.provider}:${a.errorType}`).join(',')
        );
      }
      // `response.arrayBuffer()` yields the *decoded* body, so forwarding the upstream
      // `content-encoding` (or the length it described) would tell the client to gunzip plain
      // JSON — every conforming client then fails with "incorrect header check". Drop every
      // header that describes the removed transfer encoding and let Express set its own.
      const DROPPED_RESPONSE_HEADERS = new Set([
        'content-length',
        'content-encoding',
        'transfer-encoding',
        'connection',
        'keep-alive'
      ]);
      result.value.response.headers.forEach((value, key) => {
        const header = key.toLowerCase();
        if (!DROPPED_RESPONSE_HEADERS.has(header)) res.setHeader(key, value);
      });
      return res.send(Buffer.from(await result.value.response.arrayBuffer()));
    }
    recordStageOutcome(fallbackRoute ? fallbackRoute.id : null, stage.model, 'failed', result.error.errorType, {
      provider: result.error.providerName,
      headers: result.error.responseHeaders,
      bodyText: result.error.responseText
    });
    attempts.push({
      stage: 'stage' in stage ? stage.stage : 'direct',
      targetModel: stage.model,
      provider: result.error.providerName || null,
      actualModel: result.error.actualModel || null,
      errorType: result.error.errorType,
      status: result.error.status || 502,
      message: result.error.message,
      ...(forced ? { forcedAfterQuarantine: true } : {})
    });
    trajectory.addStage({
      stage: 'stage' in stage ? String(stage.stage) : 'direct',
      targetModel: stage.model,
      provider: result.error.providerName || null,
      actualModel: result.error.actualModel || null,
      attempt: 1,
      stageAttempts: 1,
      outcome: 'failed',
      errorType: result.error.errorType,
      status: result.error.status || 502,
      errorMessage: result.error.message,
      ms: Date.now() - embeddingStartedAt,
      ...(forced ? { forced: true } : {})
    });
  }

  // A failure where every candidate was an unkeyed provider is a configuration problem, not an
  // upstream error: say so instead of returning a bare 502 that looks like a provider outage.
  const allUnkeyed = attempts.length > 0 && attempts.every((a) => a.errorType === 'provider_config');
  const last = attempts[attempts.length - 1] || {};
  trajectory.finish({
    status: Number(last.status) || 502,
    durationMs: Date.now() - embeddingStartedAt,
    errorType: typeof last.errorType === 'string' ? last.errorType : 'fallback_exhaustion',
    errorMessage: allUnkeyed
      ? `No keyed provider can serve embedding model "${presentedModel}".`
      : 'All embedding fallback stages failed.'
  });
  return res.status(Number(last.status) || 502).json({
    error: allUnkeyed
      ? `No keyed provider can serve embedding model "${presentedModel}". Set a key for: ${attempts
          .map((a) => String(a.provider))
          .join(', ')}.`
      : 'All embedding fallback stages failed.',
    provider: 'local-router',
    fallback: fallbackRoute?.id || null,
    attempts
  });
}

async function handleChatCompletion(req: Request, res: Response, bodyOverrides?: any, options?: { outputFormat?: CompletionOutputFormat }) {
  const outputFormat = options?.outputFormat || 'openai';
  const requestStartedAt = Date.now();
  try {
    const body = bodyOverrides || req.body;
    const { model, stream } = body;
    const requestRoute = req.path || '/v1/chat/completions';

    if (!model) {
      return res.status(400).json({ error: 'Model is required in request body.' });
    }
    // Inject custom system prompt when enabled
    if (systemPromptConfig.enabled && systemPromptConfig.prompt && Array.isArray(body.messages)) {
      body.messages.unshift({ role: 'system', content: systemPromptConfig.prompt });
    }
    // Client attribution (2026-11-14): an explicit header wins, otherwise fall
    // back to the User-Agent. Before this, every live record said "unknown"
    // because pi sends no x-local-router-client header but does send
    // `pi/1.5.2 (darwin; node/...; arm64)`.
    const clientResolution = resolveTrajectoryClient(
      req.headers['x-local-router-client'],
      typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      req.headers
    );
    const clientName = clientResolution.client;
    const normalizedRequested = normalizeFallbackRouteId(String(model));
    const isPrivateTeeRequest = normalizedRequested === PRIVATE_TEE_ROUTE_ID;
    let fallbackRoute = findFallbackModel(model);
    if (isPrivateTeeRequest) {
      const sourceRoute = fallbackRoute || findSystemFallback();
      const activeSourceModels = sourceRoute ? activeFallbackModels(sourceRoute) : [];
      const privateModels = activeSourceModels.filter((step) => isPrivateTeeOrZdrModel(step));
      if (privateModels.length === 0) {
        return res.status(503).json({
          error: 'local-router/private-tee failed closed: no verified :tee confidential enclave, Wafer ZDR, or local backend models are configured in your fallback chain.',
          errorType: 'private_tee_unavailable',
          provider: 'local-router'
        });
      }
      fallbackRoute = {
        id: PRIVATE_TEE_ROUTE_ID,
        models: privateModels,
        disabledModels: []
      };
    }
    const logTracker = new LogEntryTracker(
      clientName,
      String(model),
      fallbackRoute ? 'fallback' : 'direct'
    );
    logTracker.setRequestDetails(body);

    // Trajectory capture (2026-11-12, DeepSeek-harness pattern): every request
    // gets a full stage timeline — including models skipped before execution —
    // flushed through the expert-log completion hook so no error path is lost.
    const keyAttribution = getRequestKeyAttribution(req);
    const trajectory = new TrajectoryTracker(
      {
        client: clientName,
        clientSource: clientResolution.clientSource,
        ...(clientResolution.userAgent ? { userAgent: clientResolution.userAgent } : {}),
        ...(keyAttribution ? { attribution: keyAttribution } : {}),
        presentedModel: String(model),
        routeKind: fallbackRoute ? 'fallback' : 'direct',
        routeId: fallbackRoute ? fallbackRoute.id : null
      },
      body
    );
    logTracker.onComplete = (finishedLog) => {
      trajectory.finish(finishedLog);
    };

    if (fallbackRoute) {
      return executeFallbackRoute(fallbackRoute, body, model, stream, requestRoute, outputFormat, requestStartedAt, res, logTracker, trajectory);
    }

    // Direct model — try it, then cascade to system fallback on failure
    logTracker.markAttemptStart(Date.now());
    const directModelResult = await proxyModelAttempt(
      body,
      requestRoute,
      outputFormat,
      model,
      model,
      Boolean(stream),
      requestStartedAt
    );

    if (directModelResult.ok) {
      logTracker.onSuccess(directModelResult.value.providerName, directModelResult.value.actualModel, directModelResult.value.response.status);
      trajectory.addStage({
        stage: 'direct',
        targetModel: String(model),
        provider: directModelResult.value.providerName,
        actualModel: directModelResult.value.actualModel,
        attempt: 1,
        stageAttempts: 1,
        outcome: 'answered',
        status: directModelResult.value.response.status,
        ms: Date.now() - requestStartedAt,
        ...directShapingFacts(directModelResult.value)
      });
      return sendSuccessfulProxyResponse(
        res,
        model,
        Boolean(stream),
        requestRoute,
        requestStartedAt,
        outputFormat,
        directModelResult.value,
        logTracker
      );
    }

    const sysFallback = findSystemFallback();

    if (sysFallback && shouldCascadeDirectModelToSystemFallback(model)) {
      const cascadeDetail = `${directModelResult.error.errorType} (status ${directModelResult.error.status || 500})`;
      console.warn(
        `[proxy] Direct model "${model}" failed on provider "${directModelResult.error.providerName}" — ` +
        `${cascadeDetail} — cascading to system fallback "${sysFallback.id}".`
      );
      trajectory.addStage({
        stage: 'direct',
        targetModel: String(model),
        provider: directModelResult.error.providerName || null,
        actualModel: directModelResult.error.actualModel || null,
        attempt: 1,
        stageAttempts: 1,
        outcome: 'failed',
        errorType: directModelResult.error.errorType,
        status: directModelResult.error.status || null,
        errorMessage: sanitizeDiagnosticText(directModelResult.error.message, 220),
        providerErrorPreview: sanitizeDiagnosticText(directModelResult.error.responseText || '', 280),
        ...directShapingFacts(directModelResult.error)
      });
      trajectory.markCascade(sysFallback.id);
      return executeFallbackRoute(sysFallback, body, model, stream, requestRoute, outputFormat, requestStartedAt, res, logTracker, trajectory);
    }
    if (directModelResult.error.errorType === 'upstream_http') {
      const errorBody = directModelResult.error.responseText || directModelResult.error.message;
      const errStatus = directModelResult.error.status || 502;
      logTracker.onFailure(errStatus, directModelResult.error.errorType, directModelResult.error.message);
      trajectory.addStage({
        stage: 'direct',
        targetModel: String(model),
        provider: directModelResult.error.providerName || null,
        actualModel: directModelResult.error.actualModel || null,
        attempt: 1,
        stageAttempts: 1,
        outcome: 'failed',
        errorType: directModelResult.error.errorType,
        status: errStatus,
        errorMessage: sanitizeDiagnosticText(directModelResult.error.message, 220),
        providerErrorPreview: sanitizeDiagnosticText(directModelResult.error.responseText || '', 280),
        ...directShapingFacts(directModelResult.error)
      });
      logTracker.onFinish(Date.now() - requestStartedAt);
      return res.status(errStatus).send(errorBody);
    }

    const directStatus = directModelResult.error.errorType === 'unknown_model'
      ? 400
      : directModelResult.error.errorType === 'provider_not_found'
        ? 400
        : directModelResult.error.errorType === 'provider_config'
          ? 400
          : directModelResult.error.errorType === 'decision_model_requires_decisions_api'
            || directModelResult.error.errorType === 'batch_model_requires_batch_api'
            ? 400
            : 500;

    logTracker.onFailure(directStatus, directModelResult.error.errorType, directModelResult.error.message);
    trajectory.addStage({
      stage: 'direct',
      targetModel: String(model),
      provider: directModelResult.error.providerName || null,
      actualModel: directModelResult.error.actualModel || null,
      attempt: 1,
      stageAttempts: 1,
      outcome: 'failed',
      errorType: directModelResult.error.errorType,
      status: directStatus,
      errorMessage: sanitizeDiagnosticText(directModelResult.error.message, 220),
      ...directShapingFacts(directModelResult.error)
    });
    logTracker.onFinish(Date.now() - requestStartedAt);

    return res.status(directStatus).json({
      error: directModelResult.error.message,
      provider: directModelResult.error.providerName,
      model: directModelResult.error.actualModel
    });
  } catch (err: any) {
    console.error('[handleChatCompletion] Unhandled error:', err?.stack || err?.message || err);
    if (!res.headersSent) {
      if (outputFormat.startsWith('ollama')) {
        return res.status(500).json({ error: err?.message || 'Internal error processing completion' });
      }
      return res.status(500).json({
        error: {
          message: err?.message || 'Internal error processing completion',
          type: 'internal_error'
        }
      });
    }
  }
}

async function executeFallbackRoute(
  fallbackRoute: FallbackModel,
  body: any,
  presentedModel: string,
  stream: boolean,
  requestRoute: string,
  outputFormat: CompletionOutputFormat,
  requestStartedAt: number,
  res: Response,
  logTracker?: LogEntryTracker,
  trajectory?: TrajectoryTracker
) {
  const activeModels = activeFallbackModels(fallbackRoute);
  const filterResult = filterEligibleFallbackModels(activeModels, body, (modelId) => {
    const m = findCatalogModel(modelId) || findProviderModel(modelId) || resolveFallbackAliasMetadata(modelId);
    return {
      contextLength: m?.contextLength || DEFAULT_CONTEXT_LENGTH,
      outputTokens: m ? modelMaxOutputTokens(m) : DEFAULT_OUTPUT_TOKENS,
      supportsImages: m ? modelSupportsImages(m) : false,
      supportsTools: m?.supportsTools ?? true,
      supportsCache: Boolean(m?.supportsCache),
      supportsReasoning: m ? modelSupportsReasoning(m) : false,
      reasoningLevelCount: m ? reasoningEffortLevels(m).length : 0,
      isBatchOnly: isBatchOnlyModelStep(modelId)
    };
  });

  // Trajectory chain snapshot: operator intent (configured), what could not
  // even be planned (with the reason), and what the request actually ran.
  // Disabled/no-key models are invisible in `attemptLog` — this is where the
  // "a configured model silently stopped being tried" bug class becomes
  // detectable after the fact.
  const advertisedSummary = buildFallbackServingSummary(resolveCurrentFallbackTarget(fallbackRoute));
  const chainSnapshot: TrajectoryChain = {
    routeId: fallbackRoute.id,
    configuredTargets: fallbackRoute.models.slice(),
    excludedTargets: [],
    eligibleTargets: filterResult.eligible.slice(),
    ...(filterResult.degraded.length > 0 ? { degradedTargets: filterResult.degraded.slice() } : {}),
    requiredContext: filterResult.requiredContext,
    requiresMultimodal: filterResult.requiresMultimodal,
    requiresTools: filterResult.requiresTools,
    planStageCount: 0,
    ...(currentFallbackMeta ? { fallbackRevision: currentFallbackMeta.revision } : {}),
    ...(advertisedSummary
      ? {
          advertisedServingModel: {
            id: advertisedSummary.id,
            contextLength: advertisedSummary.context_length,
            maxOutputTokens: advertisedSummary.max_output_tokens,
            source: advertisedSummary.source
          }
        }
      : {}),
    pqcBundleLoaded
  };
  const activeSet = new Set(activeModels);
  const disabledSet = new Set(fallbackRoute.disabledModels || []);
  let hasUnkeyedExclusion = false;
  for (const model of fallbackRoute.models) {
    if (activeSet.has(model)) continue;
    const reason = disabledSet.has(model) ? 'disabled_toggle' : 'no_configured_key';
    if (reason === 'no_configured_key') hasUnkeyedExclusion = true;
    chainSnapshot.excludedTargets.push({ model, reason });
  }
  if (hasUnkeyedExclusion || !pqcBundleLoaded) {
    chainSnapshot.pqcError = pqcLastLoadError;
  }
  for (const s of filterResult.skipped) {
    chainSnapshot.excludedTargets.push({ model: s.model, reason: s.reason });
  }
  trajectory?.setChain(chainSnapshot);

  const attemptLog: Array<Record<string, unknown>> = [];

  // Record skipped models in the attempt log so clients have full observability
  for (const s of filterResult.skipped) {
    attemptLog.push({
      fallbackRoute: fallbackRoute.id,
      targetModel: s.model,
      skipped: true,
      reason: s.reason,
      contextLength: s.contextLength,
      supportsImages: s.supportsImages,
      requiredContext: filterResult.requiredContext,
      requiresMultimodal: filterResult.requiresMultimodal,
      requiresTools: filterResult.requiresTools,
      requiresReasoningDial: filterResult.requiresReasoningDial
    });
  }

  // The tier-2 tail: members that can serve this request only at their own
  // fixed reasoning depth. Planned after every dial-capable member, and each
  // stage from this set is stamped `reasoningDialDowngraded` so the record
  // never implies the caller's level reached the model.
  const degraded = filterResult.degraded;
  const degradedSet = new Set(degraded);
  // The level the caller chose, recorded on a tier-2 stage for the same reason.
  const requestedThinkingLevelValue = requestedThinkingLevel(body);

  if (filterResult.error === 'no_multimodal_models') {
    const status = 400;
    const errorMsg = `Fallback model "${fallbackRoute.id}" has no multimodal-capable targets to process request containing image inputs.`;
    if (logTracker) {
      logTracker.onFailure(status, 'unsupported_multimodal', errorMsg);
      logTracker.onFinish(Date.now() - requestStartedAt);
    }
    return res.status(status).json({
      error: errorMsg,
      provider: 'local-router',
      fallback: {
        id: fallbackRoute.id,
        requiredContext: filterResult.requiredContext,
        requiresMultimodal: true,
        requiresTools: filterResult.requiresTools,
        configuredTargets: fallbackRoute.models,
        attempts: attemptLog
      }
    });
  }

  const eligible = filterResult.eligible;
  if (eligible.length === 0 && degraded.length === 0) {
    const status = 502;
    const errorMsg = `Fallback model "${fallbackRoute.id}" has no active or eligible targets (requiredContext: ${filterResult.requiredContext}).`;
    if (logTracker) {
      logTracker.onFailure(status, 'fallback_exhaustion', errorMsg);
      logTracker.onFinish(Date.now() - requestStartedAt);
    }
    return res.status(status).json({
      error: errorMsg,
      provider: 'local-router',
      fallback: {
        id: fallbackRoute.id,
        requiredContext: filterResult.requiredContext,
        requiresMultimodal: filterResult.requiresMultimodal,
        requiresTools: filterResult.requiresTools,
        configuredTargets: fallbackRoute.models,
        attempts: attemptLog
      }
    });
  }

  const tier1Plan = eligible.length > 0 ? fallbackExecutionPlan(fallbackRoute, body) : [];
  // Tier 2: the same escalating wraparound over the dial-less members, appended
  // so it is reached only after every dial-capable member has failed across its
  // full retry budget (or immediately when all dial-capable members were
  // excluded/unkeyed/disabled). Labelled `degraded-` so a reader of the plan
  // (and of the trajectory stage name) can tell the two tiers apart at a glance.
  const tier2Plan = degraded.length > 0
    ? buildEscalatingWraparoundPlan(degraded, {
        skipRevisitsFor: (model) => !healthRegistry.mayAttempt(fallbackRoute.id, model).allowed
      }).map((stage) => ({ ...stage, stage: `degraded-${stage.stage}` }))
    : [];
  const plan = [...tier1Plan, ...tier2Plan];
  chainSnapshot.planStageCount = plan.length;
  let lastFailure: AttemptFailure | null = null;
  const attemptedModels = new Set<string>();

  /**
   * The tier-2 marker for a stage, or an empty object for a tier-1 stage.
   *
   * A stage belongs to tier 2 when its model is in the degraded set. The plan
   * label alone is not enough to decide: escalating wraparound can revisit a
   * model later, and the model is the durable fact.
   */
  const degradedMarker = (model: string): { reasoningDialDowngraded?: true; requestedLevel?: string } => {
    if (!degradedSet.has(model)) return {};
    return {
      reasoningDialDowngraded: true,
      ...(requestedThinkingLevelValue ? { requestedLevel: requestedThinkingLevelValue } : {})
    };
  };

  /**
   * The outbound-body receipt plus the two shaping facts, for either outcome.
   *
   * A successful stage records them so a reader can answer "what did the router
   * actually send when this worked", which is the baseline every later failure
   * is compared against.
   */
  const outboundFacts = (source: {
    outboundBody?: string;
    clampedTokens?: { requested: number; clamped: number };
    droppedFields?: string[];
    reasoningCoerced?: { from: string; to: string; reason: string };
    contextTranslation?: Record<string, unknown>;
    autoHealedFields?: string[];
  }): {
    outbound?: TrajectoryReceipt;
    clampedTokens?: { requested: number; clamped: number };
    droppedFields?: string[];
    reasoningCoerced?: { from: string; to: string; reason: string };
    contextTranslation?: Record<string, unknown>;
    autoHealedFields?: string[];
  } => {
    const receipt = source.outboundBody ? storeReceipt(source.outboundBody) : undefined;
    return {
      ...(receipt ? { outbound: receipt } : {}),
      ...(source.clampedTokens ? { clampedTokens: source.clampedTokens } : {}),
      ...(source.droppedFields && source.droppedFields.length > 0 ? { droppedFields: source.droppedFields } : {}),
      ...(source.reasoningCoerced ? { reasoningCoerced: source.reasoningCoerced } : {}),
      ...(source.contextTranslation ? { contextTranslation: source.contextTranslation } : {}),
      ...(source.autoHealedFields && source.autoHealedFields.length > 0 ? { autoHealedFields: source.autoHealedFields } : {})
    };
  };

  let clientDisconnected = false;
  const onClientClose = () => {
    if (!res.writableEnded) clientDisconnected = true;
  };
  if (typeof (res as any)?.on === 'function') {
    (res as any).on('close', onClientClose);
  }
  const abortIfClientGone = (): boolean => {
    if (!clientDisconnected && !res.writableEnded) return false;
    if (logTracker) {
      logTracker.onFailure(499, 'client_disconnected', 'Client closed connection before fallback route answered.');
      logTracker.onFinish(Date.now() - requestStartedAt);
    }
    return true;
  };

  try {
  for (let stageIndex = 0; stageIndex < plan.length; stageIndex += 1) {
    if (abortIfClientGone()) return;
    const stage = plan[stageIndex];

    const preflightFailure = fallbackStagePreflight(stage.model, fallbackRoute.id);
    if (preflightFailure) {
      lastFailure = preflightFailure;
      const skipReason = preflightFailure.cooldownReason || preflightFailure.errorType;
      attemptLog.push({
        fallbackRoute: fallbackRoute.id,
        stage: stage.stage,
        targetModel: stage.model,
        attempt: 0,
        stageAttempts: stage.attempts,
        provider: preflightFailure.providerName || null,
        actualModel: preflightFailure.actualModel || null,
        status: preflightFailure.status || null,
        errorType: preflightFailure.errorType,
        reason: skipReason,
        errorMessage: sanitizeDiagnosticText(preflightFailure.message, 220),
        skipped: true,
        ...degradedMarker(stage.model)
      });
      trajectory?.addStage({
        stage: stage.stage,
        targetModel: stage.model,
        provider: preflightFailure.providerName || null,
        actualModel: preflightFailure.actualModel || null,
        attempt: 0,
        stageAttempts: stage.attempts,
        outcome: 'skipped',
        skipReason,
        errorType: preflightFailure.errorType,
        status: preflightFailure.status || null,
        errorMessage: sanitizeDiagnosticText(preflightFailure.message, 220),
        ...degradedMarker(stage.model)
      });
      continue;
    }

    const stageResolvedTarget = resolveModelTarget(stage.model);
    const wanSkip = getWanOfflineStatus(stageResolvedTarget?.providerName);
    if (wanSkip.skip) {
      const skipMsg = `Skipped cloud stage while WAN-offline fast-circuit is active (${wanSkip.code}; local backends remain eligible).`;
      attemptLog.push({
        fallbackRoute: fallbackRoute.id,
        stage: stage.stage,
        targetModel: stage.model,
        attempt: 0,
        stageAttempts: stage.attempts,
        provider: stageResolvedTarget?.providerName || null,
        actualModel: stageResolvedTarget?.actualModel || null,
        status: null,
        errorType: 'proxy_runtime',
        reason: 'wan_offline_fast_circuit',
        errorMessage: skipMsg,
        skipped: true,
        ...degradedMarker(stage.model)
      });
      trajectory?.addStage({
        stage: stage.stage,
        targetModel: stage.model,
        provider: stageResolvedTarget?.providerName || null,
        actualModel: stageResolvedTarget?.actualModel || null,
        attempt: 0,
        stageAttempts: stage.attempts,
        outcome: 'skipped',
        skipReason: 'wan_offline_fast_circuit',
        errorType: 'proxy_runtime',
        status: null,
        errorMessage: skipMsg,
        ...degradedMarker(stage.model)
      });
      continue;
    }

    const preservedBody = stage.primary
      ? { ...body, model: stage.model }
      : buildFailoverPreservedBody(body, stage.model);

    // Half-open recovery probe: when a previously parked free or subscription
    // model's cooldown/re-probe timer expires, probe it ONCE (zero sleep retry)
    // so recovered capacity immediately reclaims top priority while still-spent
    // windows fail fast in <1s and cascade smoothly down the list.
    const probeVerdict = healthRegistry.mayAttempt(fallbackRoute.id, stage.model);
    const isHalfOpenProbe = probeVerdict.allowed && Boolean(probeVerdict.halfOpen);
    const effectiveStageAttempts = isHalfOpenProbe ? 1 : stage.attempts;

    for (let attempt = 1; attempt <= effectiveStageAttempts; attempt += 1) {
      if (abortIfClientGone()) return;
      const fallbackData = {
        route: fallbackRoute.id,
        stage: stage.stage,
        stageIndex: stageIndex + 1,
        stageAttempts: effectiveStageAttempts,
        attempt,
        targetModel: stage.model,
        totalStages: plan.length,
        primaryStage: stage.primary,
        ...(isHalfOpenProbe ? { halfOpenProbe: true } : {}),
        requirePrivateTee: fallbackRoute.id === PRIVATE_TEE_ROUTE_ID,
        failoverErrorType: isClassifiedFailoverError(lastFailure?.errorType || '') ? (lastFailure as AttemptFailure).errorType : undefined
      };

      const attemptStartedAt = Date.now();
      logTracker?.markAttemptStart(attemptStartedAt);
      attemptedModels.add(stage.model);
      const result = await proxyModelAttempt(
        preservedBody,
        requestRoute,
        outputFormat,
        presentedModel,
        stage.model,
        Boolean(stream),
        requestStartedAt,
        fallbackData
      );

      if (result.ok) {
        if (!isLocalBackendProvider(result.value.providerName)) {
          resetWanOfflineCircuit();
        }
        recordStageOutcome(fallbackRoute.id, stage.model, 'answered');
        recordFallbackServingModel(
          fallbackRoute.id,
          stage.model,
          result.value.providerName,
          result.value.actualModel
        );
        if (logTracker) {
          logTracker.onSuccess(result.value.providerName, result.value.actualModel, result.value.response.status);
        }
        trajectory?.addStage({
          stage: stage.stage,
          targetModel: stage.model,
          provider: result.value.providerName,
          actualModel: result.value.actualModel,
          attempt,
          stageAttempts: stage.attempts,
          outcome: 'answered',
          status: result.value.response.status,
          ms: Date.now() - attemptStartedAt,
          ...degradedMarker(stage.model),
          ...outboundFacts(result.value)
        });
        return sendSuccessfulProxyResponse(
          res,
          presentedModel,
          Boolean(stream),
          requestRoute,
          requestStartedAt,
          outputFormat,
          result.value,
          logTracker
        );
      }

      lastFailure = result.error;
      recordStageOutcome(fallbackRoute.id, stage.model, 'failed', result.error.errorType, {
        provider: result.error.providerName,
        headers: result.error.responseHeaders,
        bodyText: result.error.responseText
      });
      const entry: Record<string, unknown> = {
        fallbackRoute: fallbackRoute.id,
        stage: stage.stage,
        targetModel: stage.model,
        attempt,
        stageAttempts: stage.attempts,
        provider: result.error.providerName || null,
        actualModel: result.error.actualModel || null,
        status: result.error.status || null,
        errorType: result.error.errorType,
        errorMessage: sanitizeDiagnosticText(result.error.message, 220),
        providerErrorPreview: sanitizeDiagnosticText(result.error.responseText || '', 280)
      };

      const wanTripped = result.error.errorType === 'proxy_runtime'
        && getWanOfflineStatus(result.error.providerName).skip;
      const canRetrySameMember = !isHalfOpenProbe
        && !wanTripped
        && isRetryableAgainstSameMember(result.error.errorType);
      const willRetrySameMember = canRetrySameMember && attempt < effectiveStageAttempts;

      if (willRetrySameMember || stageIndex < plan.length - 1) {
        const waitSeconds = willRetrySameMember ? fallbackRetryDelaySeconds(attempt) : 0;
        entry.waitBeforeRetrySeconds = waitSeconds;
        attemptLog.push(entry);
        trajectory?.addStage({
          stage: stage.stage,
          targetModel: stage.model,
          provider: result.error.providerName || null,
          actualModel: result.error.actualModel || null,
          attempt,
          stageAttempts: stage.attempts,
          outcome: 'failed',
          errorType: result.error.errorType,
          status: result.error.status || null,
          errorMessage: sanitizeDiagnosticText(result.error.message, 220),
          providerErrorPreview: sanitizeDiagnosticText(result.error.responseText || '', 280),
          waitBeforeRetrySeconds: waitSeconds,
          ms: Date.now() - attemptStartedAt,
          ...degradedMarker(stage.model),
          ...outboundFacts(result.error)
        });
        if (!canRetrySameMember) {
          break;
        }
        if (waitSeconds > 0) {
          await waitMs(waitSeconds * 1000);
          if (abortIfClientGone()) return;
        }
      } else {
        attemptLog.push(entry);
        trajectory?.addStage({
          stage: stage.stage,
          targetModel: stage.model,
          provider: result.error.providerName || null,
          actualModel: result.error.actualModel || null,
          attempt,
          stageAttempts: stage.attempts,
          outcome: 'failed',
          errorType: result.error.errorType,
          status: result.error.status || null,
          errorMessage: sanitizeDiagnosticText(result.error.message, 220),
          providerErrorPreview: sanitizeDiagnosticText(result.error.responseText || '', 280),
          ms: Date.now() - attemptStartedAt,
          ...degradedMarker(stage.model),
          ...outboundFacts(result.error)
        });
        if (!canRetrySameMember) {
          break;
        }
      }
    }
  }

  // §4.2 last pass: the plan is exhausted and the only members left are on
  // health cooldown. A stale answer beats a 502 — force-try each quarantined
  // member ONCE, but only those this request never actually attempted: a
  // member that failed mid-request carries the freshest possible evidence, and
  // re-hammering it is exactly what the cooldown exists to stop. Attempts are
  // recorded as forced stages so the trajectory stays honest about why an
  // attempt happened despite the cooldown.
  const eligiblePlanModels = Array.from(new Set(plan.map((stage) => stage.model)));
  const forcedMembers = selectForcedLastPassMembers(
    healthRegistry.quarantined(fallbackRoute.id),
    eligiblePlanModels,
    attemptedModels
  );
  for (let i = 0; i < forcedMembers.length; i += 1) {
    if (abortIfClientGone()) return;
    const member = forcedMembers[i];
    const forcedStage = `last-pass-${i + 1}`;
    const attemptStartedAt = Date.now();
    logTracker?.markAttemptStart(attemptStartedAt);
    const result = await proxyModelAttempt(
      buildFailoverPreservedBody(body, member.model),
      requestRoute,
      outputFormat,
      presentedModel,
      member.model,
      Boolean(stream),
      requestStartedAt,
      {
        route: fallbackRoute.id,
        stage: forcedStage,
        stageIndex: plan.length + i + 1,
        stageAttempts: 1,
        attempt: 1,
        targetModel: member.model,
        totalStages: plan.length + forcedMembers.length,
        primaryStage: false,
        failoverErrorType: isClassifiedFailoverError(lastFailure?.errorType || '') ? (lastFailure as AttemptFailure).errorType : undefined
      }
    );

    if (result.ok) {
      recordStageOutcome(fallbackRoute.id, member.model, 'answered');
      recordFallbackServingModel(
        fallbackRoute.id,
        member.model,
        result.value.providerName,
        result.value.actualModel
      );
      if (logTracker) {
        logTracker.onSuccess(result.value.providerName, result.value.actualModel, result.value.response.status);
      }
      trajectory?.addStage({
        stage: forcedStage,
        targetModel: member.model,
        provider: result.value.providerName,
        actualModel: result.value.actualModel,
        attempt: 1,
        stageAttempts: 1,
        outcome: 'answered',
        status: result.value.response.status,
        ms: Date.now() - attemptStartedAt,
        forced: true,
        ...degradedMarker(member.model),
        ...outboundFacts(result.value)
      });
      return sendSuccessfulProxyResponse(
        res,
        presentedModel,
        Boolean(stream),
        requestRoute,
        requestStartedAt,
        outputFormat,
        result.value,
        logTracker
      );
    }

    lastFailure = result.error;
    recordStageOutcome(fallbackRoute.id, member.model, 'failed', result.error.errorType, {
      provider: result.error.providerName,
      headers: result.error.responseHeaders,
      bodyText: result.error.responseText
    });
    attemptLog.push({
      fallbackRoute: fallbackRoute.id,
      stage: forcedStage,
      targetModel: member.model,
      attempt: 1,
      stageAttempts: 1,
      provider: result.error.providerName || null,
      actualModel: result.error.actualModel || null,
      status: result.error.status || null,
      errorType: result.error.errorType,
      errorMessage: sanitizeDiagnosticText(result.error.message, 220),
      providerErrorPreview: sanitizeDiagnosticText(result.error.responseText || '', 280),
      forcedAfterQuarantine: true
    });
    trajectory?.addStage({
      stage: forcedStage,
      targetModel: member.model,
      provider: result.error.providerName || null,
      actualModel: result.error.actualModel || null,
      attempt: 1,
      stageAttempts: 1,
      outcome: 'failed',
      errorType: result.error.errorType,
      status: result.error.status || null,
      errorMessage: sanitizeDiagnosticText(result.error.message, 220),
      providerErrorPreview: sanitizeDiagnosticText(result.error.responseText || '', 280),
      ms: Date.now() - attemptStartedAt,
      forced: true,
      ...degradedMarker(member.model),
      ...outboundFacts(result.error)
    });
  }

  const terminalFailure = lastFailure as AttemptFailure | null;
  // Exhaustion is OUR failure, not the caller's. Returning the last upstream
  // status (which could be 401 or 429) made an agent believe its own credentials
  // or quota were at fault, when the router holds every key and the caller only
  // sent a placeholder that the router never forwards. 503 + `chain_exhausted`
  // says "the router could not answer" while the detail block still names what
  // each stage returned, so the truth is not lost — it is relocated from the
  // status line into evidence.
  const status = 503;
  const totalCandidates = eligible.length + degraded.length;
  const terminalMessage = `Fallback model "${fallbackRoute.id}" exhausted all ${totalCandidates} eligible targets across ${DEFAULT_FALLBACK_ROUNDS} retry passes.`;

  if (logTracker) {
    logTracker.onFailure(
      status,
      terminalFailure?.errorType || 'fallback_exhaustion',
      terminalFailure?.message || terminalMessage
    );
    logTracker.onFinish(Date.now() - requestStartedAt);
  }

  return res.status(status).json({
    error: terminalMessage,
    errorType: 'chain_exhausted',
    provider: 'local-router',
    // Say plainly that the caller's own key was not the problem, so an agent
    // harness does not surface a credential prompt for a router-side outage.
    hint: 'The router holds all provider keys; the caller\'s key was not used upstream. '
      + 'This is a router/provider failure, not a caller credential problem.',
    fallback: {
      id: fallbackRoute.id,
      configuredTargets: fallbackRoute.models,
      eligibleTargets: eligible,
      ...(degraded.length > 0 ? { degradedTargets: degraded } : {}),
      requiredContext: filterResult.requiredContext,
      requiresMultimodal: filterResult.requiresMultimodal,
      requiresTools: filterResult.requiresTools,
      passesCompleted: DEFAULT_FALLBACK_ROUNDS,
      terminalErrorType: terminalFailure?.errorType || null,
      terminalErrorMessage: terminalFailure?.message || null,
      // The last upstream status is preserved as evidence, never as the
      // response status.
      terminalUpstreamStatus: terminalFailure?.status || null,
      attempts: attemptLog
    }
  });
  } finally {
    if (typeof (res as any)?.off === 'function') {
      (res as any).off('close', onClientClose);
    }
  }
}

app.post(['/v1/chat/completions', '/chat/completions'], async (req: Request, res: Response) => {
  await handleChatCompletion(req, res);
});

app.post(['/v1/embeddings', '/embeddings'], async (req: Request, res: Response) => {
  await handleEmbeddingRequest(req, res);
});

const JOB_ID_SAFE_RE = /^[a-zA-Z0-9_-]{1,128}$/;

async function resolveModalityProxyTarget(
  req: Request,
  options: {
    endpointPath: string;
    modelName?: string;
    fallbackPath?: string;
    requireApiKey?: boolean;
  }
): Promise<
  | { ok: true; providerName: string; provider: ProxyProvider; actualModel?: string; targetUrl: string; headers: Record<string, string> }
  | { ok: false; status: number; error: string }
> {
  const queryProvider = String(req.query.provider || req.headers['x-local-router-provider'] || '').trim();
  let providerName = queryProvider ? canonicalProviderSlug(queryProvider) : '';
  let actualModel: string | undefined;

  if (options.modelName) {
    const resolved = resolveModelTarget(options.modelName);
    if (resolved && (!providerName || resolved.providerName === providerName)) {
      if (!providerName) providerName = resolved.providerName;
      actualModel = resolved.actualModel;
    } else if (providerName) {
      // Explicit ?provider= with a raw upstream "vendor/model" id (e.g. models
      // published only on /images/models or /videos/models): preserve verbatim.
      actualModel = options.modelName;
    }
  }
  if (!providerName) {
    return {
      ok: false,
      status: 400,
      error: `Specify a model or ?provider=<slug> (e.g. openrouter, nous-portal) for ${options.endpointPath}.`
    };
  }
  const provider = await loadProvider(providerName);
  if (!provider || !provider.baseUrl) {
    return { ok: false, status: 404, error: `Unknown provider "${providerName}".` };
  }
  const catalogMatch = options.modelName
    ? (findCatalogModel(options.modelName) || findProviderModel(options.modelName))
    : undefined;
  const resolvedFromCatalog = catalogMatch?.endpointUrls?.[options.endpointPath]
    ?? (catalogMatch?.endpoints?.find((ep) => ep.toLowerCase().endsWith(options.endpointPath.replace(/^\/api\/(?:v1|alpha)/i, '').toLowerCase()))
      ? resolveEndpointUrl(
          provider.baseUrl,
          catalogMatch.endpoints.find((ep) => ep.toLowerCase().endsWith(options.endpointPath.replace(/^\/api\/(?:v1|alpha)/i, '').toLowerCase()))!
        )
      : undefined);
  const targetUrl = resolvedFromCatalog
    ?? resolveEndpointUrl(provider.baseUrl, options.fallbackPath || options.endpointPath);
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    return { ok: false, status: 400, error: `Provider "${providerName}" has no valid upstream URL for ${options.endpointPath}.` };
  }
  try {
    await assertSafeUpstreamUrl(targetUrl);
  } catch (err: any) {
    return { ok: false, status: 400, error: `Refused unsafe upstream URL: ${sanitizeDiagnosticText(String(err?.message || err))}` };
  }
  let headers: Record<string, string> = {};
  if (options.requireApiKey !== false) {
    try {
      headers = provider.getHeaders();
    } catch (err: any) {
      return { ok: false, status: 503, error: sanitizeDiagnosticText(String(err?.message || err)) };
    }
  } else {
    try {
      headers = provider.getHeaders();
    } catch {
      headers = {};
    }
  }
  return { ok: true, providerName, provider, actualModel, targetUrl, headers };
}

type ModalityKind = 'image' | 'video' | 'audio-tts' | 'audio-stt' | 'rerank' | 'extraction' | 'batch';

function extractMultipartFormField(buf: Buffer, fieldName: string): string | undefined {
  // Scan only the non-binary header/small-field text safely via latin1 (1:1 byte preserving).
  const text = buf.toString('latin1');
  const escaped = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`Content-Disposition:\\s*form-data;[^\\r\\n]*name="${escaped}"[^\\r\\n]*\\r?\\n\\r?\\n([^\\r\\n]+)`, 'i');
  const m = text.match(re);
  return m && m[1] ? m[1].trim() : undefined;
}

function replaceMultipartFormField(buf: Buffer, fieldName: string, nextValue: string): Buffer {
  const text = buf.toString('latin1');
  const escaped = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(Content-Disposition:\\s*form-data;[^\\r\\n]*name="${escaped}"[^\\r\\n]*\\r?\\n\\r?\\n)([^\\r\\n]+)`, 'i');
  if (!re.test(text)) return buf;
  return Buffer.from(text.replace(re, `$1${nextValue}`), 'latin1');
}

async function forwardModalityProxyRequest(
  req: Request,
  res: Response,
  options: {
    method: 'GET' | 'POST';
    endpointPath: string;
    modality?: ModalityKind;
    suffix?: string;
    fallbackPath?: string;
    fallbackRouteId?: string;
    binaryResponse?: boolean;
    requireApiKey?: boolean;
    modelName?: string;
    /** Optional query string keys forwarded upstream (allowlisted). */
    forwardQueryKeys?: string[];
    /** When true, convert JSON `{ file_b64, filename, mime_type, ... }` into multipart FormData upstream. */
    multipartAudioJson?: boolean;
  }
): Promise<void> {
  const startedAt = Date.now();
  const multipartModel = options.method === 'POST' && Buffer.isBuffer(req.body)
    ? extractMultipartFormField(req.body, 'model')
    : undefined;
  const queryModel = typeof req.query.model === 'string' && req.query.model.trim()
    ? req.query.model.trim()
    : undefined;
  const requestedModel = options.modelName
    ?? (options.method === 'POST' && typeof req.body?.model === 'string' ? req.body.model.trim() : undefined)
    ?? multipartModel
    ?? queryModel;

  const clientResolution = resolveTrajectoryClient(
    req.headers['x-local-router-client'],
    typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    req.headers
  );
  const modalityAttribution = getRequestKeyAttribution(req) ?? undefined;

  // Check if the caller targeted a purpose-scoped modality fallback route
  // (e.g. `local-router/fallback-image`, `local-router/fallback-audio-tts`, `local-router/fallback-rerank`).
  const matchedFallbackRoute = requestedModel ? findFallbackModel(requestedModel) : undefined;
  const isUnconfiguredModalityFallback = !matchedFallbackRoute
    && Boolean(requestedModel)
    && Boolean(options.fallbackRouteId)
    && normalizeFallbackRouteId(requestedModel!) === options.fallbackRouteId;
  const candidateModels: Array<string | undefined> = matchedFallbackRoute && options.method === 'POST'
    ? activeFallbackModels(matchedFallbackRoute)
    : isUnconfiguredModalityFallback
      ? []
      : [requestedModel];

  if ((matchedFallbackRoute || isUnconfiguredModalityFallback) && candidateModels.length === 0) {
    const routeId = matchedFallbackRoute?.id || options.fallbackRouteId || requestedModel || options.endpointPath;
    const errMsg = `Modality fallback route "${routeId}" has no active configured targets.`;
    if (options.modality) {
      recordModalityTrajectory({
        modality: options.modality,
        endpointPath: options.endpointPath,
        presentedModel: requestedModel || options.endpointPath,
        routeId,
        client: clientResolution.client,
        clientSource: clientResolution.clientSource,
        userAgent: clientResolution.userAgent,
        ...(modalityAttribution ? { attribution: modalityAttribution } : {}),
        status: 503,
        durationMs: Date.now() - startedAt,
        errorType: 'fallback_exhaustion',
        errorMessage: errMsg,
        stages: []
      });
    }
    res.status(503).json({ error: errMsg, routeId });
    return;
  }

  const stages: TrajectoryStage[] = [];
  let lastStatus = 502;
  let lastErrorText = 'Upstream modality request failed.';

  for (let idx = 0; idx < candidateModels.length; idx += 1) {
    const candidateModel = candidateModels[idx];
    const stageStart = Date.now();
    const target = await resolveModalityProxyTarget(req, {
      endpointPath: options.endpointPath,
      modelName: candidateModel,
      fallbackPath: options.fallbackPath,
      requireApiKey: options.requireApiKey
    });
    if (!target.ok) {
      lastStatus = target.status;
      lastErrorText = target.error;
      stages.push({
        stage: matchedFallbackRoute ? `step-${idx + 1}` : 'direct',
        targetModel: candidateModel || options.endpointPath,
        provider: null,
        actualModel: null,
        attempt: 1,
        stageAttempts: 1,
        outcome: 'failed',
        errorType: 'modality_target_error',
        status: target.status,
        errorMessage: sanitizeDiagnosticText(target.error, 220),
        ms: Date.now() - stageStart
      });
      if (idx < candidateModels.length - 1) continue;
      if (options.modality) {
        recordModalityTrajectory({
          modality: options.modality,
          endpointPath: options.endpointPath,
          presentedModel: requestedModel || options.endpointPath,
          routeId: matchedFallbackRoute?.id ?? null,
          client: clientResolution.client,
          clientSource: clientResolution.clientSource,
          userAgent: clientResolution.userAgent,
          ...(modalityAttribution ? { attribution: modalityAttribution } : {}),
          status: target.status,
          durationMs: Date.now() - startedAt,
          errorType: 'modality_target_error',
          errorMessage: target.error,
          stages
        });
      }
      res.status(target.status).json({ error: target.error });
      return;
    }

    const urlObj = new URL(`${target.targetUrl.replace(/\/+$/, '')}${options.suffix || ''}`);
    if (options.forwardQueryKeys) {
      for (const key of options.forwardQueryKeys) {
        const val = req.query[key];
        if (typeof val === 'string' && val.length > 0 && val.length <= 256) {
          urlObj.searchParams.set(key, val);
        }
      }
    }

    try {
      const fetchHeaders: Record<string, string> = { ...target.headers };
      let fetchBody: any = undefined;

      if (options.method === 'POST') {
        const reqContentType = String(req.headers['content-type'] || '');
        if (options.multipartAudioJson && reqContentType.includes('multipart/form-data') && Buffer.isBuffer(req.body)) {
          delete fetchHeaders['content-type'];
          fetchHeaders['Content-Type'] = reqContentType;
          fetchBody = target.actualModel && multipartModel && target.actualModel !== multipartModel
            ? replaceMultipartFormField(req.body, 'model', target.actualModel)
            : req.body;
        } else if (options.multipartAudioJson && req.body && typeof req.body === 'object' && typeof req.body.file_b64 === 'string') {
          delete fetchHeaders['Content-Type'];
          delete fetchHeaders['content-type'];
          const form = new FormData();
          const audioBuf = Buffer.from(req.body.file_b64, 'base64');
          const mimeType = typeof req.body.mime_type === 'string' && req.body.mime_type.trim() ? req.body.mime_type.trim() : 'audio/wav';
          const filename = typeof req.body.filename === 'string' && req.body.filename.trim() ? req.body.filename.trim() : 'audio.wav';
          form.append('file', new Blob([audioBuf], { type: mimeType }), filename);
          if (target.actualModel) form.append('model', target.actualModel);
          for (const [k, v] of Object.entries(req.body)) {
            if (k === 'file_b64' || k === 'filename' || k === 'mime_type' || k === 'model') continue;
            if (v !== undefined && v !== null) form.append(k, String(v));
          }
          fetchBody = form;
        } else if (req.body && typeof req.body === 'object') {
          fetchHeaders['Content-Type'] = 'application/json';
          fetchBody = JSON.stringify({
            ...req.body,
            ...(target.actualModel ? { model: target.actualModel } : {})
          });
        }
      }

      const upstreamRes = await safeFetch(urlObj.toString(), {
        method: options.method,
        headers: fetchHeaders,
        ...(fetchBody !== undefined ? { body: fetchBody } : {})
      });
      const contentType = upstreamRes.headers.get('content-type') || 'application/json';
      const isBinary = Boolean(options.binaryResponse) || /^(video|image|audio|application\/octet-stream)/i.test(contentType);

      if (!upstreamRes.ok && idx < candidateModels.length - 1) {
        const errPreview = sanitizeDiagnosticText(await upstreamRes.text().catch(() => ''), 260);
        lastStatus = upstreamRes.status;
        lastErrorText = errPreview || `HTTP ${upstreamRes.status}`;
        stages.push({
          stage: matchedFallbackRoute ? `step-${idx + 1}` : 'direct',
          targetModel: candidateModel || options.endpointPath,
          provider: target.providerName,
          actualModel: target.actualModel || null,
          attempt: 1,
          stageAttempts: 1,
          outcome: 'failed',
          errorType: `upstream_http_${upstreamRes.status}`,
          status: upstreamRes.status,
          errorMessage: `Provider error (${upstreamRes.status})`,
          providerErrorPreview: errPreview,
          ms: Date.now() - stageStart
        });
        continue;
      }

      res.setHeader('x-local-router-provider', target.providerName);
      if (target.actualModel) res.setHeader('x-local-router-model', target.actualModel);
      res.setHeader('x-local-router-upstream-endpoint', options.endpointPath);

      let bytesOut = 0;
      let errPreview = '';
      if (isBinary && upstreamRes.ok) {
        const buf = Buffer.from(await upstreamRes.arrayBuffer());
        bytesOut = buf.length;
        res.status(upstreamRes.status).type(contentType).send(buf);
      } else {
        const text = await upstreamRes.text();
        bytesOut = Buffer.byteLength(text, 'utf8');
        if (!upstreamRes.ok) errPreview = sanitizeDiagnosticText(text, 260);
        res.status(upstreamRes.status).type(contentType).send(text);
      }

      stages.push({
        stage: matchedFallbackRoute ? `step-${idx + 1}` : 'direct',
        targetModel: candidateModel || options.endpointPath,
        provider: target.providerName,
        actualModel: target.actualModel || null,
        attempt: 1,
        stageAttempts: 1,
        outcome: upstreamRes.ok ? 'answered' : 'failed',
        status: upstreamRes.status,
        ...(errPreview ? { providerErrorPreview: errPreview, errorMessage: `Provider error (${upstreamRes.status})` } : {}),
        ms: Date.now() - stageStart
      });

      if (options.modality) {
        recordModalityTrajectory({
          modality: options.modality,
          endpointPath: options.endpointPath,
          presentedModel: requestedModel || options.endpointPath,
          routeId: matchedFallbackRoute?.id ?? null,
          client: clientResolution.client,
          clientSource: clientResolution.clientSource,
          userAgent: clientResolution.userAgent,
          ...(modalityAttribution ? { attribution: modalityAttribution } : {}),
          status: upstreamRes.status,
          durationMs: Date.now() - startedAt,
          bytesOut,
          answeredBy: upstreamRes.ok ? { provider: target.providerName, model: target.actualModel || options.endpointPath } : null,
          errorType: upstreamRes.ok ? null : `upstream_http_${upstreamRes.status}`,
          errorMessage: errPreview || null,
          stages
        });
      }
      return;
    } catch (err: any) {
      const msg = formatRuntimeErrorMessage(err, 'Proxy runtime failure', 220);
      lastStatus = 502;
      lastErrorText = msg;
      stages.push({
        stage: matchedFallbackRoute ? `step-${idx + 1}` : 'direct',
        targetModel: candidateModel || options.endpointPath,
        provider: target.providerName,
        actualModel: target.actualModel || null,
        attempt: 1,
        stageAttempts: 1,
        outcome: 'failed',
        errorType: 'proxy_runtime',
        status: 502,
        errorMessage: msg,
        ms: Date.now() - stageStart
      });
      if (idx < candidateModels.length - 1) continue;
    }
  }

  if (options.modality) {
    recordModalityTrajectory({
      modality: options.modality,
      endpointPath: options.endpointPath,
      presentedModel: requestedModel || options.endpointPath,
      routeId: matchedFallbackRoute?.id ?? null,
      client: clientResolution.client,
      clientSource: clientResolution.clientSource,
      userAgent: clientResolution.userAgent,
      ...(modalityAttribution ? { attribution: modalityAttribution } : {}),
      status: lastStatus,
      durationMs: Date.now() - startedAt,
      errorType: 'fallback_exhaustion',
      errorMessage: lastErrorText,
      stages
    });
  }
  res.status(lastStatus).json({
    error: `Upstream ${options.endpointPath} request failed: ${lastErrorText}`,
    attempts: stages
  });
}

function allDiscoveredCatalogModels(): ProviderModel[] {
  const byKey = new Map<string, ProviderModel>();
  for (const model of endpointModelsCache) {
    byKey.set(endpointModelCurationKey(model), model);
  }
  for (const model of activeProviderModelList()) {
    const key = endpointModelCurationKey(model);
    if (!byKey.has(key)) byKey.set(key, model);
  }
  return Array.from(byKey.values());
}

app.get('/api/model-endpoints', (_req: Request, res: Response) => {
  const allModels = allDiscoveredCatalogModels();
  const endpoints = collectDiscoveredEndpointPaths(allModels);
  const modalities = {
    totalModels: allModels.length,
    vision: allModels.filter((m) => modelSupportsImages(m)).length,
    reasoning: allModels.filter((m) => modelSupportsReasoning(m)).length,
    tools: allModels.filter((m) => Boolean(m.supportsTools)).length,
    embeddings: allModels.filter((m) => (
      (Array.isArray(m.endpoints) && m.endpoints.some((ep) => /\/embeddings$/i.test(ep)))
      || /embed/i.test(`${m.id} ${m.model}`)
    )).length,
    images: allModels.filter((m) => (
      (Array.isArray(m.endpoints) && m.endpoints.some((ep) => /\/images(\/|$)/i.test(ep)))
      || /image|flux|imagen|nano-banana|muse-image|seedream|sdxl/i.test(`${m.id} ${m.model}`)
    )).length,
    videos: allModels.filter((m) => (
      (Array.isArray(m.endpoints) && m.endpoints.some((ep) => /\/videos(\/|$)/i.test(ep)))
      || /video|veo|sora|kling|hailuo|seedance|wan2|luma|runway/i.test(`${m.id} ${m.model}`)
    )).length,
    audio: allModels.filter((m) => (
      (Array.isArray(m.endpoints) && m.endpoints.some((ep) => /\/audio\//i.test(ep)))
      || /audio|tts|whisper|transcrib|speech|voice|lyria|kokoro/i.test(`${m.id} ${m.model}`)
    )).length,
    rerank: allModels.filter((m) => (
      (Array.isArray(m.endpoints) && m.endpoints.some((ep) => /\/rerank$/i.test(ep)))
      || /rerank/i.test(`${m.id} ${m.model}`)
    )).length,
    batch: allModels.filter((m) => isBatchOnlyEndpointList(m.endpoints) || /:batch$/i.test(m.model)).length,
    decisions: allModels.filter((m) => isDecisionModelId(m.model) || isDecisionModelId(m.id)).length,
    confidentialTee: allModels.filter((m) => (
      m.variant === 'confidential-tee'
      || inferModelVariant(m.model, m.endpoints) === 'confidential-tee'
      || /:tee$/i.test(m.model)
    )).length
  };
  res.json({
    totalModels: allModels.length,
    endpointCount: endpoints.length,
    modalities,
    endpoints
  });
});

// ---- Batches API (async /api/v1/batches) ----
app.post('/v1/batches', async (req: Request, res: Response) => {
  await forwardModalityProxyRequest(req, res, { method: 'POST', endpointPath: '/api/v1/batches', modality: 'batch' });
});

app.get('/v1/batches', async (req: Request, res: Response) => {
  await forwardModalityProxyRequest(req, res, {
    method: 'GET',
    endpointPath: '/api/v1/batches',
    forwardQueryKeys: ['limit', 'after']
  });
});

app.get('/v1/batches/:batchId', async (req: Request, res: Response) => {
  const batchId = String(req.params.batchId || '').trim();
  if (!JOB_ID_SAFE_RE.test(batchId)) {
    res.status(400).json({ error: 'Invalid batchId format.' });
    return;
  }
  await forwardModalityProxyRequest(req, res, {
    method: 'GET',
    endpointPath: '/api/v1/batches',
    suffix: `/${encodeURIComponent(batchId)}`
  });
});

app.post('/v1/batches/:batchId/cancel', async (req: Request, res: Response) => {
  const batchId = String(req.params.batchId || '').trim();
  if (!JOB_ID_SAFE_RE.test(batchId)) {
    res.status(400).json({ error: 'Invalid batchId format.' });
    return;
  }
  await forwardModalityProxyRequest(req, res, {
    method: 'POST',
    endpointPath: '/api/v1/batches',
    modality: 'batch',
    suffix: `/${encodeURIComponent(batchId)}/cancel`
  });
});

// ---- Images API (/v1/images, /v1/images/generations, /v1/images/edits, /v1/images/models) ----
app.get('/v1/images/models', async (req: Request, res: Response) => {
  if (typeof req.query.provider === 'string' && req.query.provider.trim()) {
    await forwardModalityProxyRequest(req, res, {
      method: 'GET',
      endpointPath: '/api/v1/images/models',
      requireApiKey: false
    });
    return;
  }
  const data = allDiscoveredCatalogModels()
    .filter((m) => (
      (Array.isArray(m.endpoints) && m.endpoints.some((ep) => /\/images(\/|$)/i.test(ep)))
      || /image|flux|imagen|nano-banana|muse-image|seedream|sdxl/i.test(`${m.id} ${m.model}`)
    ))
    .map((m) => openAIModelEntry(m));
  res.json({ object: 'list', data });
});

app.post(['/v1/images', '/v1/images/generations'], async (req: Request, res: Response) => {
  await forwardModalityProxyRequest(req, res, {
    method: 'POST',
    endpointPath: '/api/v1/images',
    fallbackPath: '/v1/images/generations',
    modality: 'image',
    fallbackRouteId: IMAGE_FALLBACK_ROUTE_ID,
    binaryResponse: false
  });
});

app.post('/v1/images/edits', async (req: Request, res: Response) => {
  await forwardModalityProxyRequest(req, res, {
    method: 'POST',
    endpointPath: '/api/v1/images/edits',
    fallbackPath: '/api/v1/images',
    modality: 'image',
    fallbackRouteId: IMAGE_FALLBACK_ROUTE_ID
  });
});

// ---- Videos API (/v1/videos, /v1/videos/models, /v1/videos/:videoId, /v1/videos/:videoId/content) ----
app.get('/v1/videos/models', async (req: Request, res: Response) => {
  if (typeof req.query.provider === 'string' && req.query.provider.trim()) {
    await forwardModalityProxyRequest(req, res, {
      method: 'GET',
      endpointPath: '/api/v1/videos/models',
      requireApiKey: false
    });
    return;
  }
  const data = allDiscoveredCatalogModels()
    .filter((m) => (
      (Array.isArray(m.endpoints) && m.endpoints.some((ep) => /\/videos(\/|$)/i.test(ep)))
      || /video|veo|sora|kling|hailuo|seedance|wan2|luma|runway/i.test(`${m.id} ${m.model}`)
    ))
    .map((m) => openAIModelEntry(m));
  res.json({ object: 'list', data });
});

app.post('/v1/videos', async (req: Request, res: Response) => {
  await forwardModalityProxyRequest(req, res, {
    method: 'POST',
    endpointPath: '/api/v1/videos',
    fallbackPath: '/v1/videos',
    modality: 'video',
    fallbackRouteId: VIDEO_FALLBACK_ROUTE_ID
  });
});

app.get('/v1/videos/:videoId', async (req: Request, res: Response) => {
  const videoId = String(req.params.videoId || '').trim();
  if (!JOB_ID_SAFE_RE.test(videoId)) {
    res.status(400).json({ error: 'Invalid videoId format.' });
    return;
  }
  await forwardModalityProxyRequest(req, res, {
    method: 'GET',
    endpointPath: '/api/v1/videos',
    suffix: `/${encodeURIComponent(videoId)}`
  });
});

app.get('/v1/videos/:videoId/content', async (req: Request, res: Response) => {
  const videoId = String(req.params.videoId || '').trim();
  if (!JOB_ID_SAFE_RE.test(videoId)) {
    res.status(400).json({ error: 'Invalid videoId format.' });
    return;
  }
  await forwardModalityProxyRequest(req, res, {
    method: 'GET',
    endpointPath: '/api/v1/videos',
    suffix: `/${encodeURIComponent(videoId)}/content`,
    binaryResponse: true
  });
});

// ---- Audio API (/v1/audio/models, /v1/audio/speech, /v1/audio/transcriptions, /v1/audio/translations) ----
app.get('/v1/audio/models', (_req: Request, res: Response) => {
  const data = allDiscoveredCatalogModels()
    .filter((m) => (
      (Array.isArray(m.endpoints) && m.endpoints.some((ep) => /\/audio\//i.test(ep)))
      || /audio|tts|whisper|transcrib|speech|voice|lyria|kokoro/i.test(`${m.id} ${m.model}`)
    ))
    .map((m) => openAIModelEntry(m));
  res.json({ object: 'list', data });
});

app.post('/v1/audio/speech', async (req: Request, res: Response) => {
  await forwardModalityProxyRequest(req, res, {
    method: 'POST',
    endpointPath: '/api/v1/audio/speech',
    fallbackPath: '/v1/audio/speech',
    modality: 'audio-tts',
    fallbackRouteId: AUDIO_TTS_FALLBACK_ROUTE_ID,
    binaryResponse: true
  });
});

const rawAudioMultipart = express.raw({ type: 'multipart/form-data', limit: '50mb' });

app.post('/v1/audio/transcriptions', rawAudioMultipart, async (req: Request, res: Response) => {
  await forwardModalityProxyRequest(req, res, {
    method: 'POST',
    endpointPath: '/api/v1/audio/transcriptions',
    fallbackPath: '/v1/audio/transcriptions',
    modality: 'audio-stt',
    fallbackRouteId: AUDIO_STT_FALLBACK_ROUTE_ID,
    multipartAudioJson: true
  });
});

app.post('/v1/audio/translations', rawAudioMultipart, async (req: Request, res: Response) => {
  await forwardModalityProxyRequest(req, res, {
    method: 'POST',
    endpointPath: '/api/v1/audio/translations',
    fallbackPath: '/v1/audio/translations',
    modality: 'audio-stt',
    fallbackRouteId: AUDIO_STT_FALLBACK_ROUTE_ID,
    multipartAudioJson: true
  });
});

// ---- Rerank API (/v1/rerank/models, /v1/rerank) ----
app.get('/v1/rerank/models', (_req: Request, res: Response) => {
  const data = allDiscoveredCatalogModels()
    .filter((m) => (
      (Array.isArray(m.endpoints) && m.endpoints.some((ep) => /\/rerank$/i.test(ep)))
      || /rerank/i.test(`${m.id} ${m.model}`)
    ))
    .map((m) => openAIModelEntry(m));
  res.json({ object: 'list', data });
});

app.post('/v1/rerank', async (req: Request, res: Response) => {
  await forwardModalityProxyRequest(req, res, {
    method: 'POST',
    endpointPath: '/api/v1/rerank',
    fallbackPath: '/v1/rerank',
    modality: 'rerank',
    fallbackRouteId: RERANK_FALLBACK_ROUTE_ID
  });
});

// ---- Extractions API (/v1/extractions, /api/alpha/extractions — legacy; prefer /v1/decisions Value Questions) ----
app.post(['/v1/extractions', '/api/alpha/extractions'], async (req: Request, res: Response) => {
  await forwardModalityProxyRequest(req, res, {
    method: 'POST',
    endpointPath: '/api/alpha/extractions',
    modality: 'extraction'
  });
});

function chatCompletionToAnthropicResponse(chatData: any, requestedModel?: string): any {
  const choice = chatData?.choices?.[0] || {};
  const message = choice.message || {};
  const content: any[] = [];

  // Anthropic carries reasoning as a dedicated content block, and a Claude client renders thinking
  // ONLY from a block whose type is "thinking". Reporting the reasoning text under a "text" block
  // would put the model's scratchwork into the visible answer, and omitting it entirely (what this
  // did) made a reasoning model look like it had none on the Anthropic wire.
  const reasoningText = String(
    message.reasoning ?? message.reasoning_content ?? message.thinking ?? ''
  );
  if (reasoningText) {
    content.push({ type: 'thinking', thinking: reasoningText, signature: '' });
  }

  if (message.content) {
    content.push({
      type: 'text',
      text: message.content
    });
  }

  if (Array.isArray(message.tool_calls)) {
    for (const tc of message.tool_calls) {
      if (tc.function) {
        let inputObj = {};
        try {
          inputObj = JSON.parse(tc.function.arguments || '{}');
        } catch (e) {
          inputObj = { raw: tc.function.arguments };
        }
        content.push({
          type: 'tool_use',
          id: tc.id || `toolu_${cryptoRandomId()}`,
          name: tc.function.name,
          input: inputObj
        });
      }
    }
  }

  let stopReason = 'end_turn';
  if (choice.finish_reason === 'length') stopReason = 'max_tokens';
  else if (choice.finish_reason === 'tool_calls') stopReason = 'tool_use';
  else if (choice.finish_reason === 'stop') stopReason = 'end_turn';

  const usage = chatData?.usage || {};
  // A Claude client renders cache savings from these two fields, and Anthropic
  // bills input_tokens as the UNCACHED remainder. Reporting the full prompt as
  // input_tokens while omitting the cache counters showed a warm cache as a full
  // price request.
  const cacheRead = usage.prompt_tokens_details?.cached_tokens
    ?? usage.cache_read_input_tokens
    ?? 0;
  const cacheWrite = usage.prompt_tokens_details?.cache_write_tokens
    ?? usage.cache_creation_input_tokens
    ?? 0;
  const inputTokens = typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : 0;

  return {
    id: `msg_${chatData?.id || cryptoRandomId()}`,
    type: 'message',
    role: 'assistant',
    model: requestedModel || chatData?.model || 'claude-3-5-sonnet',
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: Math.max(0, inputTokens - cacheRead - cacheWrite),
      output_tokens: usage.completion_tokens || 0,
      ...(cacheRead > 0 ? { cache_read_input_tokens: cacheRead } : {}),
      ...(cacheWrite > 0 ? { cache_creation_input_tokens: cacheWrite } : {})
    }
  };
}

/**
 * Translate Anthropic `/v1/messages` content into the chat-completions message
 * list, which is the only shape an upstream of this router understands.
 *
 * The defect this replaces (measured live 2026-11-20): the previous inline
 * mapping renamed the *part types* but never the *message types*, so an
 * Anthropic conversation was forwarded to chat-completions upstreams with
 * `{"type":"thinking",…,"signature":…}` parts, `{"type":"tool_result",…}` parts
 * inside a `user` message, and a `{"type":"tool_calls"}` content part where the
 * wire expects `assistant.tool_calls[]`. None of those three is legal on the
 * target wire; an upstream that validates its schema 400s, and one that does not
 * simply never sees the tool result — so the model re-issues the same call.
 *
 * The mapping each Anthropic construct needs:
 *
 *   text                 → text part (cache_control preserved)
 *   image                → image_url part
 *   thinking             → DROPPED (an upstream that produced this text will not
 *                          accept it back; a Claude signature is meaningless there)
 *   tool_use (assistant) → collected into the assistant message's `tool_calls[]`
 *   tool_result (user)   → its own `role:'tool'` message, keyed by tool_call_id
 *
 * A user turn may carry text and tool results together; Anthropic allows that
 * shape and chat-completions does not, so the text becomes the user message and
 * each result becomes a tool message after it.
 */
export function anthropicMessagesToChat(messages: any[]): any[] {
  const out: any[] = [];

  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    const role = msg.role === 'assistant' ? 'assistant' : msg.role;
    const content = msg.content;

    if (typeof content === 'string') {
      if (content.length > 0 || role !== 'assistant') out.push({ role, content });
      else out.push({ role, content: '' });
      continue;
    }
    if (!Array.isArray(content)) {
      out.push({ role, content: content ?? '' });
      continue;
    }

    const textParts: any[] = [];
    const imageParts: any[] = [];
    const toolCalls: any[] = [];
    const toolResults: any[] = [];

    for (const part of content) {
      if (!part || typeof part !== 'object') continue;
      switch (part.type) {
        case 'text':
          textParts.push({
            type: 'text',
            text: part.text ?? '',
            ...(part.cache_control ? { cache_control: part.cache_control } : {})
          });
          break;
        case 'image': {
          const source = part.source || {};
          const url = source.type === 'url'
            ? String(source.url || '')
            : source.data ? `data:${source.media_type};base64,${source.data}` : '';
          imageParts.push({ type: 'image_url', image_url: { url } });
          break;
        }
        case 'tool_use':
          toolCalls.push({
            id: part.id,
            type: 'function',
            function: {
              name: part.name,
              arguments: JSON.stringify(part.input ?? {})
            }
          });
          break;
        case 'tool_result': {
          // A tool result's content is a string, or an array of text/image blocks.
          let text = '';
          if (typeof part.content === 'string') {
            text = part.content;
          } else if (Array.isArray(part.content)) {
            text = part.content
              .map((block: any) => {
                if (typeof block === 'string') return block;
                if (block?.type === 'text') return block.text ?? '';
                if (block?.type === 'image') return '[image omitted]';
                return '';
              })
              .join('\n');
          } else if (part.content != null) {
            text = JSON.stringify(part.content);
          }
          toolResults.push({ role: 'tool', tool_call_id: part.tool_use_id, content: text });
          break;
        }
        case 'thinking':
        case 'redacted_thinking':
          // Deliberately dropped: see the docblock.
          break;
        default:
          // Unknown part: keep the text if it has any, never forward an
          // Anthropic-only type verbatim.
          if (typeof part.text === 'string' && part.text) {
            textParts.push({ type: 'text', text: part.text });
          }
          break;
      }
    }

    if (role === 'assistant') {
      if (toolCalls.length > 0) {
        out.push({
          role: 'assistant',
          // Anthropic always expects content alongside tool calls; chat-completions
          // accepts an empty string, but null is rejected by some strict upstreams.
          content: textParts.length > 0 ? textParts : '',
          tool_calls: toolCalls
        });
      } else if (textParts.length > 0 || imageParts.length > 0) {
        out.push({ role: 'assistant', content: [...textParts, ...imageParts] });
      }
      continue;
    }

    // user (or any non-assistant role)
    if (textParts.length > 0 || imageParts.length > 0) {
      const parts = [...textParts, ...imageParts];
      const onlyText = parts.length === 1 && parts[0].type === 'text' && !parts[0].cache_control;
      out.push({ role, content: onlyText ? parts[0].text : parts });
    }
    out.push(...toolResults);
  }

  return out;
}

app.post(['/v1/messages', '/messages'], async (req: Request, res: Response) => {
  const body = req.body || {};

  if (!body.model) {
    return res.status(400).json({
      error: { type: 'invalid_request_error', message: 'model is required' }
    });
  }

  const requestedModel = body.model;
  const effectiveModel = remapClaudeCodeModel(requestedModel);
  if (effectiveModel !== requestedModel) {
    console.log(`[claude-proxy] Remapped Claude Code model "${requestedModel}" -> "${effectiveModel}"`);
  }

  const chatBody: any = {
    model: effectiveModel,
    max_tokens: body.max_tokens,
    temperature: body.temperature,
    top_p: body.top_p,
    stream: body.stream || false,
    stop: body.stop_sequences
  };

  // A Claude client states its reasoning as `thinking:{type:'enabled',budget_tokens}`
  // — a shape no chat-completions upstream understands. Dropping it (what this
  // did) meant a Claude client's thinking level never left the router, so the
  // model fell back to whatever its own default is and the operator's choice had
  // no effect. Translate the budget into effort here; `sanitizeProviderRequestBody`
  // then re-expresses it in the target provider's dialect.
  Object.assign(chatBody, anthropicThinkingToChatFields(body.thinking));
  if (typeof body.reasoning_effort === 'string') {
    chatBody.reasoning_effort = body.reasoning_effort;
  }

  const messages: any[] = [];
  if (typeof body.system === 'string' && body.system.trim()) {
    messages.push({ role: 'system', content: body.system });
  } else if (Array.isArray(body.system)) {
    const hasCacheControl = body.system.some((part: any) => part && typeof part === 'object' && part.cache_control);
    if (hasCacheControl) {
      const parts = body.system.map((part: any) => {
        if (typeof part === 'string') return { type: 'text', text: part };
        return {
          type: 'text',
          text: part.text || '',
          ...(part.cache_control ? { cache_control: part.cache_control } : {})
        };
      });
      messages.push({ role: 'system', content: parts });
    } else {
      const systemText = body.system
        .map((part: any) => (typeof part === 'string' ? part : part.text || ''))
        .join('\n');
      if (systemText.trim()) {
        messages.push({ role: 'system', content: systemText });
      }
    }
  }

  if (Array.isArray(body.messages)) {
    messages.push(...anthropicMessagesToChat(body.messages));
  }
  chatBody.messages = messages;

  if (Array.isArray(body.tools)) {
    chatBody.tools = body.tools.map((t: any) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description || '',
        parameters: t.input_schema
      },
      ...(t.cache_control ? { cache_control: t.cache_control } : {})
    }));
  }

  if (body.stream) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    // SSE idle keepalive on the real client socket (see src/sse-keepalive.ts):
    // the Anthropic wire's long silent pauses (tool runs, reasoning) must keep
    // bytes moving through the HTTPS bridge or the tunnel kills the stream.
    attachSseKeepalive(res);

    let messageStarted = false;
    let messageDeltaSent = false;
    let messageStopped = false;
    let openAiSseBuffer = '';
    // Every open content block, by its Anthropic index. The previous code kept a
    // single `toolBlockStarted` boolean and one `textIndex`, so with two parallel
    // tool calls it closed index 1 twice and never closed index 2 — a sequence
    // Anthropic clients reject. A map is the only correct structure: N blocks can
    // be open and they must be closed exactly once each.
    const openBlocks = new Set<number>();
    let nextIndex = 0;
    let thinkingIndex: number | null = null;
    let textIndex: number | null = null;
    const toolBlockByOpenAiIndex = new Map<number, number>();
    let pendingFinishTimer: NodeJS.Timeout | null = null;
    let finalStopReason = 'end_turn';
    let outputTokens = 0;
    let promptTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;

    // Anthropic SSE frames are `event: <name>\ndata: <json>\n\n`. Every frame
    // must be newline-terminated or the client concatenates the next `event:`
    // line into the previous JSON blob (Claude Code reports exactly that as
    // "Could not parse message into JSON").
    const writeSse = (event: string, payload: Record<string, unknown>) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const openBlock = (block: Record<string, unknown>) => {
      const index = nextIndex++;
      writeSse('content_block_start', { type: 'content_block_start', index, content_block: block });
      openBlocks.add(index);
      return index;
    };

    const closeBlock = (index: number) => {
      if (!openBlocks.has(index)) return;
      openBlocks.delete(index);
      writeSse('content_block_stop', { type: 'content_block_stop', index });
    };

    const ensureMessageStart = (data?: any) => {
      if (messageStarted) return;
      messageStarted = true;
      // Usage on `message_start` must reflect the upstream's prompt count when it
      // is already known. The old code read `data.usage` only for
      // `completion_tokens`, so a streamed turn always reported 0 input tokens.
      const usage = data?.usage || {};
      promptTokens = typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : promptTokens;
      writeSse('message_start', {
        type: 'message_start',
        message: {
          id: `msg_${data?.id || cryptoRandomId()}`,
          type: 'message',
          role: 'assistant',
          model: requestedModel || data?.model || 'claude-3-5-sonnet',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: promptTokens, output_tokens: 0 }
        }
      });
    };

    const closeOpenBlocks = () => {
      for (const index of [...openBlocks].sort((a, b) => a - b)) closeBlock(index);
    };

    // Exactly one message_delta and one message_stop per stream, after every
    // open content block is closed — a duplicate delta (from `[DONE]` after a
    // finish_reason) makes strict clients drop usage or error.
    const finishMessage = (stopReason: string) => {
      if (messageStopped) return;
      ensureMessageStart();
      closeOpenBlocks();
      if (!messageDeltaSent) {
        messageDeltaSent = true;
        // The final usage report is the one a Claude client bills and displays.
        // Anthropic reports cache reads and writes separately from input_tokens,
        // and the upstream's prompt_tokens already includes both.
        const billedInput = Math.max(0, promptTokens - cacheReadTokens - cacheWriteTokens);
        writeSse('message_delta', {
          type: 'message_delta',
          delta: { stop_reason: stopReason, stop_sequence: null },
          usage: {
            input_tokens: billedInput,
            output_tokens: outputTokens,
            ...(cacheReadTokens > 0 ? { cache_read_input_tokens: cacheReadTokens } : {}),
            ...(cacheWriteTokens > 0 ? { cache_creation_input_tokens: cacheWriteTokens } : {})
          }
        });
      }
      writeSse('message_stop', { type: 'message_stop' });
      messageStopped = true;
    };

    const processOpenAIToAnthropicStream = (chunk: any) => {
      openAiSseBuffer += chunk.toString();
      const lines = openAiSseBuffer.split('\n');
      openAiSseBuffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const dataStr = trimmed.slice(5).trim();
        if (dataStr === '[DONE]') {
          if (pendingFinishTimer) {
            clearTimeout(pendingFinishTimer);
            pendingFinishTimer = null;
          }
          finishMessage(finalStopReason);
          continue;
        }

        try {
          const data = JSON.parse(dataStr);
          // Usage arrives on its own chunk when `stream_options.include_usage` is
          // set — and that chunk comes AFTER the one carrying `finish_reason`. The
          // old code therefore fired `finishMessage` with `outputTokens` still 0,
          // and every streamed Anthropic turn reported zero output tokens. Usage is
          // captured here; finalization is deferred (below) so the closing delta can
          // carry it.
          if (data.usage && typeof data.usage === 'object') {
            if (typeof data.usage.completion_tokens === 'number') {
              outputTokens = data.usage.completion_tokens;
            }
            if (typeof data.usage.prompt_tokens === 'number') {
              promptTokens = data.usage.prompt_tokens;
            }
            const read = data.usage.prompt_tokens_details?.cached_tokens
              ?? data.usage.cache_read_input_tokens;
            if (typeof read === 'number') cacheReadTokens = read;
            const write = data.usage.prompt_tokens_details?.cache_write_tokens
              ?? data.usage.cache_creation_input_tokens;
            if (typeof write === 'number') cacheWriteTokens = write;
          }
          const choice = data.choices?.[0] || {};
          const delta = choice.delta || {};
          // A pure usage chunk carries no choices and must not open the message.
          if (!choice || Object.keys(choice).length === 0) continue;
          ensureMessageStart(data);

          // Thinking first: Anthropic orders blocks, and a Claude client renders the thinking
          // panel only from a "thinking_delta". Without this the model's reasoning was dropped on
          // the streaming wire even though the non-streaming path could return it.
          const deltaThinking = delta.reasoning ?? delta.reasoning_content ?? delta.thinking;
          if (typeof deltaThinking === 'string' && deltaThinking) {
            if (thinkingIndex === null) {
              // Reasoning and the answer are separate blocks; reasoning closes as
              // soon as text starts so the client stops attributing deltas to it.
              if (textIndex !== null) closeBlock(textIndex);
              textIndex = null;
              thinkingIndex = openBlock({ type: 'thinking', thinking: '', signature: '' });
            }
            writeSse('content_block_delta', {
              type: 'content_block_delta',
              index: thinkingIndex,
              delta: { type: 'thinking_delta', thinking: deltaThinking }
            });
          }

          if (delta.content) {
            if (thinkingIndex !== null) {
              closeBlock(thinkingIndex);
              thinkingIndex = null;
            }
            if (textIndex === null) {
              textIndex = openBlock({ type: 'text', text: '' });
            }
            writeSse('content_block_delta', {
              type: 'content_block_delta',
              index: textIndex,
              delta: { type: 'text_delta', text: delta.content }
            });
          }

          if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
            // A tool call forces every non-tool block closed first: Anthropic
            // requires blocks to open and close in index order, so text cannot
            // remain open while a tool block starts after it.
            if (thinkingIndex !== null) {
              closeBlock(thinkingIndex);
              thinkingIndex = null;
            }
            if (textIndex !== null) {
              closeBlock(textIndex);
              textIndex = null;
            }

            for (const tc of delta.tool_calls) {
              // OpenAI streams a parallel call's fragments under its own
              // `index`; that is the only way to tell two concurrent calls
              // apart. Falling back to `0` keeps a provider that omits it
              // working, and matches OpenAI's own single-call shape.
              const openAiIndex = typeof tc.index === 'number' ? tc.index : 0;
              let anthropicIndex = toolBlockByOpenAiIndex.get(openAiIndex) ?? null;

              // A new call is identified by an id. Some providers send the id
              // only on the first fragment; others repeat it. Opening a block
              // when one is already open for this index is the bug that produced
              // duplicate starts, so the id only opens when no block exists.
              if (anthropicIndex === null) {
                anthropicIndex = openBlock({
                  type: 'tool_use',
                  id: tc.id || `toolu_${cryptoRandomId()}`,
                  name: tc.function?.name || '',
                  input: {}
                });
                toolBlockByOpenAiIndex.set(openAiIndex, anthropicIndex);
              }
              if (typeof tc.function?.arguments === 'string' && tc.function.arguments) {
                writeSse('content_block_delta', {
                  type: 'content_block_delta',
                  index: anthropicIndex,
                  delta: { type: 'input_json_delta', partial_json: tc.function.arguments }
                });
              }
            }
          }

          if (choice.finish_reason) {
            let stopReason = 'end_turn';
            if (choice.finish_reason === 'length') stopReason = 'max_tokens';
            else if (choice.finish_reason === 'tool_calls' || choice.finish_reason === 'function_call') stopReason = 'tool_use';
            else if (choice.finish_reason === 'content_filter') stopReason = 'refusal';
            // Defer: the usage chunk that follows still has to be read, and the
            // closing message_delta is where it belongs.
            finalStopReason = stopReason;
            if (pendingFinishTimer) clearTimeout(pendingFinishTimer);
            // If the upstream closes without a usage chunk (or never sends
            // [DONE]), finalize shortly after the finish rather than hanging.
            pendingFinishTimer = setTimeout(() => {
              pendingFinishTimer = null;
              finishMessage(finalStopReason);
            }, 250);
            // @ts-ignore -- do not pin the event loop.
            pendingFinishTimer.unref?.();
          }
        } catch {
          // Malformed upstream chunk — keep the stream alive and let the
          // closing frames normalise the result.
        }
      }
    };

    const fakeRes = new Writable({
      write(chunk, encoding, callback) {
        try {
          processOpenAIToAnthropicStream(chunk);
        } catch (e) {
          // ignore
        }
        callback();
      },
      // The upstream died mid-body. `sendSuccessfulProxyResponse` reports that by
      // destroying this writable, and the client still owes a valid Anthropic
      // sequence: close whatever is open, state the reason, and stop. Passing the
      // error on (rather than swallowing it) is what makes the response end
      // instead of hanging forever.
      destroy(error, callback) {
        try {
          if (pendingFinishTimer) {
            clearTimeout(pendingFinishTimer);
            pendingFinishTimer = null;
          }
          const reason = (error as any)?.errorType === 'upstream_stream_idle'
            ? 'The upstream model stopped responding.'
            : 'The upstream model closed the stream before finishing.';
          ensureMessageStart();
          closeOpenBlocks();
          if (!messageDeltaSent) {
            messageDeltaSent = true;
            const billedInput = Math.max(0, promptTokens - cacheReadTokens - cacheWriteTokens);
            writeSse('message_delta', {
              type: 'message_delta',
              delta: { stop_reason: 'end_turn', stop_sequence: null },
              usage: {
                input_tokens: billedInput,
                output_tokens: outputTokens,
                ...(cacheReadTokens > 0 ? { cache_read_input_tokens: cacheReadTokens } : {}),
                ...(cacheWriteTokens > 0 ? { cache_creation_input_tokens: cacheWriteTokens } : {})
              }
            });
          }
          writeSse('message_stop', { type: 'message_stop' });
          messageStopped = true;
          console.error(`[claude-proxy] stream interrupted: ${reason}`);
        } catch {
          // Best effort: a torn tail must still not hold the socket open.
        }
        if (!res.writableEnded) {
          try { res.end(); } catch { /* already gone */ }
        }
        // `callback(error)` would make this Writable emit 'error', and an
        // unhandled 'error' on a stream destroys the process. The failure is
        // already recorded (logTracker.onFailure in sendSuccessfulProxyResponse)
        // and the client has been given a complete sequence, so the destruction
        // is finished from this side: report success to the stream and stop.
        callback(null);
      }
    }) as any;
    fakeRes.statusCode = 200;
    // Translator fake: bytes written here feed the OpenAI→Anthropic translator,
    // not the client socket. Keepalive must target the real res only.
    markNonTerminal(fakeRes);
    fakeRes.setHeader = (name: string, value: string | number | readonly string[]) => {
      if (typeof name === 'string' && name.toLowerCase().startsWith('x-local-router-') && !res.headersSent) {
        res.setHeader(name, value as any);
      }
    };
    fakeRes.status = (code: number) => {
      fakeRes.statusCode = code;
      return fakeRes;
    };
    fakeRes.json = (errData: any) => {
      res.status(fakeRes.statusCode).json(errData);
    };
    fakeRes.on('finish', () => {
      // An upstream that closes without finish_reason still owes the client a
      // complete Anthropic frame sequence.
      try {
        if (pendingFinishTimer) {
          clearTimeout(pendingFinishTimer);
          pendingFinishTimer = null;
        }
        finishMessage(finalStopReason);
      } catch {
        // Best effort: never hold the connection open on a malformed tail.
      }
      if (!res.writableEnded) res.end();
    });

    req.body = chatBody;
    try {
      await handleChatCompletion(req, fakeRes);
    } catch (err: any) {
      res.status(500).json({ error: { type: 'api_error', message: err?.message || 'Anthropic stream failure' } });
    }
  } else {
    const fakeRes: any = {
      statusCode: 200,
      setHeader: (name: string, value: string | number | readonly string[]) => {
        if (typeof name === 'string' && name.toLowerCase().startsWith('x-local-router-') && !res.headersSent) {
          res.setHeader(name, value as any);
        }
      },
      status: (code: number) => {
        fakeRes.statusCode = code;
        return fakeRes;
      },
      json: (data: any) => {
        if (fakeRes.statusCode >= 400 || data.error) {
          res.status(fakeRes.statusCode).json(data);
        } else {
          const anthropicMsg = chatCompletionToAnthropicResponse(data, requestedModel);
          res.json(anthropicMsg);
        }
      }
    };

    req.body = chatBody;
    try {
      await handleChatCompletion(req, fakeRes);
    } catch (err: any) {
      res.status(500).json({ error: { type: 'api_error', message: err?.message || 'Anthropic response failure' } });
    }
  }
});

// =====================================================================
// OpenAI Responses API → chat-completions translation shim
// =====================================================================
// Codex CLI 0.135+ dropped wire_api="chat" and now requires
// wire_api="responses", which targets POST /v1/responses. local-router
// speaks the legacy /v1/chat/completions surface, so this route accepts
// the Responses request shape, normalizes it to a chat-completions body,
// calls the existing handleChatCompletion pipeline, and re-wraps the
// upstream chat-completion response in the Responses response envelope.
//
// Supports: input (string | item array), instructions, model, max_output_tokens,
// temperature, top_p, stream, tools, tool_choice, stop, user, metadata, store.
// Non-streaming via res.json intercept; streaming via HTTP SSE and WebSocket.
// =====================================================================

type ResponsesInputItem =
  | { type?: string; role?: 'system' | 'developer' | 'user' | 'assistant'; content?: any; [key: string]: any }
  | string;

function responsesInputToMessages(input: any, instructions?: string): any[] {
  const messages: any[] = [];

  if (typeof instructions === 'string' && instructions.trim()) {
    messages.push({ role: 'system', content: instructions });
  }

  if (typeof input === 'string') {
    messages.push({ role: 'user', content: input });
    return messages;
  }

  if (!Array.isArray(input)) {
    // OpenAI also accepts a bare string; anything else is malformed.
    return messages;
  }

  for (const item of input as ResponsesInputItem[]) {
    if (typeof item === 'string') {
      messages.push({ role: 'user', content: item });
      continue;
    }
    if (!item || typeof item !== 'object') continue;

    // Codex replays its own turns as typed items. Chat-completions has no such
    // items: a function call becomes an assistant `tool_calls` entry and its
    // output becomes a `tool` message keyed by `tool_call_id`. Falling through
    // to the role branch below used to append them as empty user messages, so
    // the model never saw the tool result and re-issued the same call forever.
    if (item.type === 'function_call') {
      const call = item as any;
      messages.push({
        role: 'assistant',
        content: '',
        tool_calls: [{
          id: call.call_id || call.id,
          type: 'function',
          function: {
            name: call.name,
            arguments: typeof call.arguments === 'string'
              ? call.arguments
              : JSON.stringify(call.arguments ?? {})
          }
        }]
      });
      continue;
    }

    if (item.type === 'function_call_output') {
      const result = item as any;
      messages.push({
        role: 'tool',
        tool_call_id: result.call_id,
        content: typeof result.output === 'string' ? result.output : JSON.stringify(result.output ?? '')
      });
      continue;
    }

    // Map developer/system to system, preserve user/assistant
    let role = item.role;
    if (role === 'developer') role = 'system';

    // Content can be a string or an array of typed parts
    let content: any = item.content;
    if (Array.isArray(content)) {
      // Translate Responses content parts → chat-completion parts.
      // We keep text and image_url; we drop other part types with a best-effort
      // text extraction so multi-modal prompts don't silently break.
      const textParts: string[] = [];
      const imageUrls: string[] = [];
      for (const part of content) {
        if (!part || typeof part !== 'object') continue;
        if (part.type === 'input_text' || part.type === 'text') {
          textParts.push(String(part.text ?? ''));
        } else if (part.type === 'input_image' || part.type === 'image_url') {
          const url = part.image_url?.url || part.url;
          if (typeof url === 'string') imageUrls.push(url);
        } else if (typeof part.text === 'string') {
          textParts.push(part.text);
        }
      }
      if (imageUrls.length > 0) {
        content = [
          ...(textParts.length ? [{ type: 'text', text: textParts.join('\n') }] : []),
          ...imageUrls.map((u) => ({ type: 'image_url', image_url: { url: u } }))
        ];
      } else {
        content = textParts.join('\n');
      }
    }

    if (!role) role = 'user';
    if (role !== 'system' && role !== 'user' && role !== 'assistant' && role !== 'tool') {
      role = 'user';
    }

    messages.push({ role, content });
  }

  return messages;
}

function flattenResponsesTool(tool: any, namespacePrefix?: string): any {
  if (!tool || typeof tool !== 'object') return null;
  // Already in chat-completions shape — pass through untouched.
  if (tool.type === 'function' && tool.function && typeof tool.function === 'object') return tool;
  if (tool.type !== 'function' || typeof tool.name !== 'string' || !tool.name.trim()) return null;
  const name = namespacePrefix ? `${namespacePrefix}__${tool.name}` : tool.name;
  return {
    type: 'function',
    function: {
      name,
      description: tool.description || '',
      parameters: tool.parameters || { type: 'object', properties: {} }
    }
  };
}

/**
 * `POST /v1/responses` → chat-completions body.
 *
 * Exported so the contract matrix can drive the real Codex translation instead
 * of a hand-built approximation: an approximation would keep passing after the
 * route stopped calling this function.
 */
export function translateResponsesRequestToChatBody(body: any): any {
  const translated: any = {};

  if (typeof body.model === 'string') translated.model = body.model;
  translated.messages = responsesInputToMessages(body.input, body.instructions);

  if (body.max_output_tokens != null) translated.max_tokens = body.max_output_tokens;
  if (body.temperature != null) translated.temperature = body.temperature;
  if (body.top_p != null) translated.top_p = body.top_p;
  if (body.frequency_penalty != null) translated.frequency_penalty = body.frequency_penalty;
  if (body.presence_penalty != null) translated.presence_penalty = body.presence_penalty;
  if (body.user != null) translated.user = body.user;
  if (Array.isArray(body.stop) || typeof body.stop === 'string') translated.stop = body.stop;
  if (body.metadata != null) translated.metadata = body.metadata;

  // Codex sends `reasoning: {effort: 'high'}`. Forwarded verbatim it means
  // nothing to a chat-completions upstream, and dropping it silently pinned
  // every Codex session to the provider's own default.
  Object.assign(translated, responsesReasoningToChatFields(body.reasoning));

  // Tools: the Responses API declares a function tool flat
  // ({type:'function', name, parameters}); chat-completions nests the same
  // fields under `function`. Forwarded verbatim, an upstream rejects or
  // ignores every tool and Codex appears to hang. Non-function tool types
  // (web_search, namespace, ...) have no chat-completions equivalent and are
  // dropped rather than sent as something no provider understands.
  if (Array.isArray(body.tools)) {
    const tools = body.tools
      .filter((tool: any) => tool && typeof tool === 'object')
      .map((tool: any) => {
        if (tool.type === 'namespace' && Array.isArray(tool.tools)) {
          // Codex groups tools under a namespace; flatten to plain functions so
          // sub-agent tools stay reachable instead of vanishing with the group.
          return tool.tools.map((inner: any) => flattenResponsesTool(inner, tool.name));
        }
        return [flattenResponsesTool(tool)];
      })
      .flat()
      .filter((tool: any) => Boolean(tool));
    if (tools.length > 0) translated.tools = tools;
  }
  if (body.tool_choice != null) translated.tool_choice = body.tool_choice;
  if (body.stream != null) translated.stream = Boolean(body.stream);

  return translated;
}

app.post(['/v1/responses', '/responses'], async (req: Request, res: Response) => {
  const requestStartedAt = Date.now();
  const body = req.body || {};

  if (!body.model) {
    return res.status(400).json({
      error: { message: 'You must provide a `model` parameter.', type: 'invalid_request_error' }
    });
  }

  const chatBody = translateResponsesRequestToChatBody(body);
  if (chatBody.messages.length === 0) {
    return res.status(400).json({
      error: {
        message: '`input` is required and must contain at least one message.',
        type: 'invalid_request_error'
      }
    });
  }

  if (body.stream) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    // SSE idle keepalive on the real client socket (see src/sse-keepalive.ts).
    attachSseKeepalive(res);

    const modelId = String(body.model);
    const responseId = `resp_${cryptoRandomId()}`;
    const emitSse = (event: { type: string; [key: string]: unknown }) => {
      res.write(formatResponsesSseEvent(event));
    };

    emitSse(buildResponseCreatedEvent(responseId, modelId));

    const fakeReq: any = {
      body: { ...chatBody, stream: true },
      get: (name: string) => req.get(name),
      protocol: req.protocol,
      headers: req.headers,
      path: '/v1/responses'
    };

    let streamEnded = false;
    const endStream = () => {
      if (!streamEnded) {
        streamEnded = true;
        res.end();
      }
    };

    const fakeRes = createResponsesFakeResponse({
      emit: (event) => {
        emitSse(event);
        if (event.type === 'response.completed' || event.type === 'response.failed') {
          endStream();
        }
      },
      modelId,
      responseId,
      onFinished: endStream
    });
    markNonTerminal(fakeRes);

    try {
      await handleChatCompletion(fakeReq, fakeRes as any);
      // Streaming responses end when the upstream SSE pipe closes (fakeRes final/onFinished).
    } catch (err: any) {
      if (!streamEnded) {
        emitSse({
          type: 'response.failed',
          response_id: responseId,
          error: { message: err?.message || 'Responses shim failure', type: 'server_error' }
        });
        endStream();
      }
    }
    return;
  }

  // Drive the existing chat-completions pipeline by faking a Request whose
  // body is the translated chat-completions shape. We use Express's req.res
  // and mutate req.body so handleChatCompletion picks it up.
  req.body = chatBody;

  // Capture the upstream response by intercepting res.json. We swap res.json
  // once, then restore it after the call. This avoids duplicating the entire
  // proxy/router/fallback pipeline.
  const originalJson = res.json.bind(res);
  let captured: any = null;
  let capturedStatus = 200;
  res.json = ((payload: any) => {
    captured = payload;
    return res;
  }) as any;
  res.status = ((code: number) => {
    capturedStatus = code;
    return res;
  }) as any;

  try {
    await handleChatCompletion(req, res);
  } catch (err: any) {
    res.json = originalJson;
    return res.status(500).json({
      error: { message: err?.message || 'Responses shim failure', type: 'server_error' }
    });
  }

  res.json = originalJson;

  if (!captured) {
    // The pipeline wrote to res directly (streaming or empty); pass through.
    return;
  }

  if (capturedStatus >= 400 || captured?.error) {
    // Forward upstream errors in Responses shape so Codex can parse them.
    return originalJson({
      error: captured.error || {
        message: 'Upstream returned an error',
        type: 'upstream_error'
      }
    });
  }

  const presented = String(body.model);
  const wrapped = chatCompletionToResponsesResponse(captured, presented);
  return originalJson(wrapped);
});

app.get(['/v1/models', '/models'], async (req: Request, res: Response) => {
  const requestedProvider = typeof req.query.provider === 'string'
    ? req.query.provider.trim()
    : '';
  const live = String(req.query.live || '').toLowerCase() === 'true';

  if (requestedProvider) {
    if (live && modelSourceConfig.source === 'custom') {
      console.log(`[catalog] live upstream model list requested for ${requestedProvider}`);
    }

    const models = await resolveCatalogModels({
      provider: requestedProvider,
      live
    });
    // Decision models are not chat models: expose them on the provider-scoped
    // listing too (pinned, and replacing any same-id catalog row), so
    // `/v1/models?provider=openrouter` matches unfiltered discovery.
    const decisionRows = decisionModelEntries().filter(
      (entry) => entry.provider === canonicalProviderSlug(requestedProvider)
    );
    const pinnedIds = new Set(decisionRows.map((entry) => entry.id));
    const scoped = models.filter((model) => !pinnedIds.has(model.id));

    return res.json({
      object: 'list',
      data: [...scoped, ...decisionRows].map((model) => openAIModelEntry(model))
    });
  }

  const providerModels = await discoveryModelList(live);
  const filtered = filterConfiguredModels(providerModels);

  res.json({
    object: 'list',
    data: filtered.map((model) => openAIModelEntry(model)),
    catalog_mode: modelSourceConfig.source,
    filter_configured: modelSourceConfig.filterConfigured
  });
});

// Single-model OpenAI retrieval (`GET /v1/models/local-router/fallback-models`,
// `GET /v1/models/<id>`). Lets tools refresh the currently serving model's live
// context/output configuration without scanning the full catalog list.
app.get(/^\/(?:v1\/)?models\/(.+)$/, (req: Request, res: Response) => {
  const raw = String(req.params[0] || '');
  let modelName = '';
  try {
    modelName = decodeURIComponent(raw).trim();
  } catch {
    return res.status(400).json({
      error: { message: 'Malformed model identifier.', type: 'invalid_request_error', code: 'invalid_model_id' }
    });
  }
  if (!modelName || modelName.length > 256 || /[\x00-\x1f\x7f]/.test(modelName)) {
    return res.status(400).json({
      error: { message: 'Invalid model identifier.', type: 'invalid_request_error', code: 'invalid_model_id' }
    });
  }
  const model = findPresentedModel(modelName);
  if (!model) {
    return res.status(404).json({
      error: {
        message: `The model '${modelName}' does not exist`,
        type: 'invalid_request_error',
        code: 'model_not_found'
      }
    });
  }
  return res.json(openAIModelEntry(model));
});

// ==========================================
// Ollama API Emulation Layer
// ==========================================

// GET /api/tags
app.head('/api/tags', (req: Request, res: Response) => {
  res.status(200).end();
});

app.get('/api/tags', async (req: Request, res: Response) => {
  const live = String(req.query.live || '').toLowerCase() === 'true';
  const providerModels = await discoveryModelList(live);
  const filtered = filterConfiguredModels(providerModels);

  res.json({
    models: filtered.map((model) => ollamaTag(model))
  });
});

app.get('/api/ps', (req: Request, res: Response) => {
  res.json({ models: [] });
});

app.post('/api/show', (req: Request, res: Response) => {
  // Ollama 0.31.x client sends the model in `name` with `model` as an empty
  // string. Accept `name` whenever `model` is missing or blank — non-empty
  // `model` still wins.
  const rawModel = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const modelName = rawModel || rawName;

  if (!modelName) {
    return res.status(400).json({ error: 'model is required.' });
  }

  const model = findPresentedModel(modelName);
  if (!model) {
    return res.status(404).json({ error: `model '${modelName}' not found` });
  }

  return res.json(ollamaShowPayload(model));
});

app.get('/api/show/:model', (req: Request, res: Response) => {
  const modelName = String(req.params.model || '').trim();
  if (!modelName) {
    return res.status(400).json({ error: 'model is required.' });
  }

  const model = findPresentedModel(modelName);
  if (!model) {
    return res.status(404).json({ error: `model '${modelName}' not found` });
  }

  return res.json(ollamaShowPayload(model));
});

app.get(/^\/api\/show\/(.+)$/, (req: Request, res: Response) => {
  const modelName = decodeURIComponent(String(req.params[0] || '')).trim();
  if (!modelName) {
    return res.status(400).json({ error: 'model is required.' });
  }

  const model = findPresentedModel(modelName);
  if (!model) {
    return res.status(404).json({ error: `model '${modelName}' not found` });
  }

  return res.json(ollamaShowPayload(model));
});

// POST /api/chat
app.post('/api/chat', async (req: Request, res: Response) => {
  try {
    // Translate Ollama req -> OpenAI request
    const openAiReq: any = {
      model: req.body.model,
      messages: ollamaMessagesToOpenAI(Array.isArray(req.body.messages) ? req.body.messages : []),
      stream: req.body.stream !== false
    };
    applyOllamaRequestOptions(openAiReq, req.body);

    await handleChatCompletion(req, res, openAiReq, { outputFormat: 'ollama_chat' });
  } catch (err: any) {
    console.error('[POST /api/chat] Unhandled error:', err?.stack || err?.message || err);
    if (!res.headersSent) {
      res.status(500).json({ error: err?.message || 'Internal server error in /api/chat' });
    }
  }
});

// POST /api/generate
app.post('/api/generate', async (req: Request, res: Response) => {
  try {
    const message: any = { role: 'user', content: typeof req.body.prompt === 'string' ? req.body.prompt : '' };
    if (Array.isArray(req.body.images)) {
      message.images = req.body.images;
    }

    // Translate to /chat/completions
    const openAiReq: any = {
      model: req.body.model,
      messages: ollamaMessagesToOpenAI([message]),
      stream: req.body.stream !== false
    };
    applyOllamaRequestOptions(openAiReq, req.body);

    await handleChatCompletion(req, res, openAiReq, { outputFormat: 'ollama_generate' });
  } catch (err: any) {
    console.error('[POST /api/generate] Unhandled error:', err?.stack || err?.message || err);
    if (!res.headersSent) {
      res.status(500).json({ error: err?.message || 'Internal server error in /api/generate' });
    }
  }
});

// ==========================================
// Typed decision models (System One / Jev)
// ==========================================
// Local Router is the loopback transport for typed, calibrated decisions.
// `openrouter-jev-router` stays a chat alias; real decision models are served
// by /api/alpha/decisions, /v1/decisions, and /decisions through the same
// per-provider key store the chat proxy uses (PQC bundle -> resolved env).
const decisionService = new DecisionService({
  hasProviderKey: (providerName) => providerHasConfiguredKey(providerName),
  resolveProviderHeaders: async (providerName) => {
    const summary = getProviderSummary(providerName);
    if (!summary) {
      throw new Error(`Unknown decision provider "${providerName}".`);
    }
    const key = keyStore[summary.name] || providerEnvKeyValue(summary.keyEnvVar);
    if (!key) {
      throw new Error(`${summary.keyEnvVar} is not set for ${providerName}.`);
    }
    const spec = decisionProvider(providerName);
    return {
      Authorization: `Bearer ${key}`,
      ...(spec?.extraHeaders || {})
    };
  }
});
registerDecisionRoutes(app, decisionService);

const isDevMode = process.env.LOCAL_ROUTER_DEV === 'true' || process.env.NODE_ENV === 'development';

// Central error handler — never leak stack traces to clients.
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  const status = typeof err?.status === 'number'
    ? err.status
    : (typeof err?.statusCode === 'number' ? err.statusCode : 500);
  const message = status >= 500 && !isDevMode
    ? 'Internal server error'
    : (err?.message || 'Request failed');
  if (status >= 500) {
    console.error('[error-handler]', err?.stack || err?.message || err);
  }
  res.status(status).json({
    error: { message, type: err?.type || 'server_error' }
  });
});

loadExpertLogs();
migrateLegacyTracesIfNeeded();
loadPqcSecrets();
runCatalogHealthCheck();
// Boot-time config round-trip: once keys are in memory, re-check provider
// catalogs whose fallback-referenced models are missing (new-machine import).
setTimeout(() => scheduleRecheckForFallbackReferences(), 4000).unref?.();
// Registry baselines (2026-09-04): make registry-only entries (copilot/cursor
// `auto`, curated premiums) catalogable without waiting for a live refresh.
function seedRegistryBaselines(): void {
  try {
    let seeded = 0;
    for (const summary of allProviderSummaries()) {
      const slug = canonicalProviderSlug(summary.name);
      if (!slug || isLocalRouterProviderName(slug) || isCustomProvider(slug)) continue;
      const known = new Set(endpointModelsCache.filter((m) => m.provider === slug).map((m) => m.model));
      const extras = providerRegistryModels(slug)
        .filter((raw) => !known.has(String(raw.id)))
        .map((raw) => mapLiveRawModelsToCatalog(slug, [raw])[0])
        .filter(Boolean);
      if (extras.length > 0) {
        // Cache seeding only (2026-09-04): registry baselines are DISCOVERABLE
        // after boot, but never auto-curated — curation stays operator- and
        // fallback-healer-driven, otherwise every restart balloons the served
        // catalog back up to the full registry.
        // Union, never replace (2026-10-29): passing only `extras` dropped
        // every live-discovered model of that provider from the cache on each
        // boot, which is how live-only variants lost their metadata.
        const existing = endpointModelsCache.filter((m) => m.provider === slug);
        mergeProviderEndpointModels(slug, [...existing, ...extras]);
        seeded += extras.length;
      }
    }
    if (seeded > 0) {
      modelSourceConfig.curatedEndpointModelKeys.sort();
      persistEndpointModelsCache();
      persistModelSourceConfig();
      console.log(`[catalog] Seeded ${seeded} registry baseline model(s) into the cache.`);
    }
  } catch (error: any) {
    console.error('[catalog] Registry baseline seed failed:', sanitizeDiagnosticText(String(error?.message || error)));
  }
}
/**
 * Fill default-window limits on cached models from curated registry rows.
 *
 * A provider that publishes no limits (z.ai's coding plan, Xiaomi's token
 * plan) leaves new variants at the 64K default, and because the cache was
 * also the mapping baseline that default survived every refresh. Registry
 * knowledge now corrects defaults at boot; provider-specific live values are
 * never overwritten.
 */
function reconcileRegistryMetadata(options?: { persist?: boolean }): number {
  try {
    if (endpointModelsCache.length === 0) return 0;
    const registryByProvider: Record<string, Array<{
      model: string;
      contextLength?: number;
      outputTokens?: number;
      supportsImages?: boolean;
      supportsReasoning?: boolean;
    }>> = {};
    for (const provider of Object.keys(PROVIDER_MODEL_REGISTRY)) {
      registryByProvider[provider] = (PROVIDER_MODEL_REGISTRY[provider] || []).map((entry) => ({
        model: entry.id,
        contextLength: entry.contextLength,
        outputTokens: entry.outputTokens,
        supportsImages: entry.supportsImages,
        supportsReasoning: entry.supportsReasoning
      }));
    }

    const result = reconcileCrossProviderMetadata({
      models: endpointModelsCache,
      registryByProvider,
      defaultContextLength: DEFAULT_CONTEXT_LENGTH,
      defaultOutputTokens: DEFAULT_OUTPUT_TOKENS
    });

    if (result.changed > 0) {
      const grouped = new Map<string, ProviderModel[]>();
      const changedProviders = new Set<string>();
      for (let i = 0; i < result.models.length; i += 1) {
        const nextModel = result.models[i];
        const prevModel = endpointModelsCache[i];
        const list = grouped.get(nextModel.provider) || [];
        list.push(nextModel);
        grouped.set(nextModel.provider, list);
        if (nextModel !== prevModel) {
          changedProviders.add(nextModel.provider);
        }
      }
      for (const provider of changedProviders) {
        mergeProviderEndpointModels(provider, grouped.get(provider) || []);
      }
      if (options?.persist !== false) {
        persistEndpointModelsCache();
      }
      console.log(`[catalog] Reconciled ${result.changed} cached model(s) with curated and cross-provider limits.`);
    }
    return result.changed;
  } catch (error: any) {
    console.error('[catalog] Registry metadata reconcile failed:', sanitizeDiagnosticText(String(error?.message || error)));
    return 0;
  }
}
if (shouldServe) {
  enableNonBlockingHostOAuthMode(true);
  writeProviderEndpointsDoc();
}

// shouldServe and isMainModule defined at top

const bindHost = process.env.LOCAL_ROUTER_BIND_ALL === 'true' ? '0.0.0.0' : '127.0.0.1';
const PROXY_STATE_FILE = path.join(LOCAL_ROUTER_CONFIG_DIR, 'proxy-state.json');

function writeActiveProxyState(): void {
  try {
    fs.mkdirSync(LOCAL_ROUTER_CONFIG_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      PROXY_STATE_FILE,
      `${JSON.stringify({
        pid: process.pid,
        port: PORT,
        host: bindHost,
        version: process.env.LOCAL_ROUTER_BUNDLED_VERSION || process.env.npm_package_version || null,
        startedAt: new Date().toISOString()
      }, null, 2)}\n`,
      { mode: 0o600 }
    );
  } catch { /* non-fatal */ }
}

function clearOwnProxyState(): void {
  try {
    if (!fs.existsSync(PROXY_STATE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(PROXY_STATE_FILE, 'utf8'));
    if (raw && raw.pid === process.pid) {
      fs.unlinkSync(PROXY_STATE_FILE);
    }
  } catch { /* non-fatal */ }
}

let serverV6: ReturnType<typeof app.listen> | null = null;
const server = shouldServe ? app.listen(PORT, bindHost, () => {
  console.log(`Local Router OpenAI-compatible proxy running on http://localhost:${PORT}`);
  console.log(`[Security] Bound to ${bindHost}${bindHost === '127.0.0.1' ? ' (loopback only — set LOCAL_ROUTER_BIND_ALL=true for all interfaces)' : ' (all interfaces)'}`);
  writeActiveProxyState();

  // Bind IPv6 loopback ONLY after winning the primary IPv4 bind so a racing
  // duplicate instance can never split-bind ::1 or spawn a duplicate tunnel.
  if (bindHost === '127.0.0.1') {
    serverV6 = app.listen(PORT, '::1', () => {
      console.log('[Security] Also bound to ::1 (IPv6 loopback — dual-stack localhost)');
    });
    serverV6.on('error', (err: any) => {
      console.warn('[Security] IPv6 loopback bind failed; continuing IPv4-only:',
        sanitizeDiagnosticText(String(err?.message || err)));
    });
    serverV6.on('upgrade', handleHttpUpgrade);
  }
  // Restore quarantine/health memory before any request is served, so the first
  // request after a restart does not re-walk members that were known dead.
  // Fails open: a missing or corrupt file starts clean with a warning.
  healthRegistry.load();
  // State-location warning (found live 2026-11-20): the daemon had been started
  // with `LOCAL_ROUTER_TRAJECTORY_DIR=/tmp/lr-verify/traj` and
  // `LOCAL_ROUTER_HEALTH_STATE=/tmp/lr-verify/quarantine.json` left over from a
  // verification run. Every record then went to a scratch directory and the
  // trajectories page showed a log the operator never looks at, which is exactly
  // the invisibility the log exists to remove. Those variables are for tests, so a
  // long-lived process that inherits them must say so rather than look healthy.
  for (const [name, value] of [
    ['LOCAL_ROUTER_TRAJECTORY_DIR', process.env.LOCAL_ROUTER_TRAJECTORY_DIR],
    ['LOCAL_ROUTER_HEALTH_STATE', process.env.LOCAL_ROUTER_HEALTH_STATE]
  ] as const) {
    if (!value) continue;
    const inTemp = /^\/(tmp|var\/folders|private\/var\/folders)\b/.test(value)
      || value.toLowerCase().startsWith(os.tmpdir().toLowerCase());
    console.warn(
      `[state] ${name}=${value}${inTemp ? ' — WARNING: recording to a temporary directory; observations will not survive a reboot or be visible on the config pages' : ''}`
    );
  }
  console.log(`Point your VS Code extension to: http://localhost:${PORT}/v1`);
  // Self-heal an already-existing env.sh if it holds stale loopback/placeholder
  // exports for a harness whose interception toggle is OFF (e.g. after upgrading
  // from an older install). Never creates env.sh in fresh/test homes.
  try {
    const existingEnvPath = path.join(os.homedir(), '.config', 'local-router', 'env.sh');
    if (fs.existsSync(existingEnvPath)) {
      syncSystemAgentEnv({
        baseUrl: `http://127.0.0.1:${PORT}`,
        claudeEnabled: Boolean(agentProxyConfig.claudeCode?.enabled),
        codexEnabled: Boolean(agentProxyConfig.codex?.enabled),
        skipOsEnvironment: process.env.LOCAL_ROUTER_SKIP_OS_ENV === '1'
      });
    }
  } catch {
    // Non-fatal: manual re-sync remains available on /config/agents.
  }
  bootCompleted = true;
  installShutdown([server, serverV6], {
    graceMs: Number(process.env.LOCAL_ROUTER_SHUTDOWN_GRACE_MS) > 0
      ? Number(process.env.LOCAL_ROUTER_SHUTDOWN_GRACE_MS)
      : 10 * 60 * 1000,
    onDrain: () => {
      // Flush health/quarantine memory so a restart does not immediately re-walk
      // members that were already known dead.
      try { healthRegistry.save(); } catch { /* best effort */ }
      // Gracefully terminate any managed cloudflared child while preserving
      // autoStart intent so the next launch/update resumes HTTPS routing automatically.
      try { stopBridgeTunnel({ preserveAutoStart: true, syncControlPlane: false }); } catch { /* best effort */ }
      clearOwnProxyState();
    }
  });

  // Auto-resume the managed named-token Cloudflare Tunnel if the user previously enabled it.
  void maybeAutoStartManagedBridge(PORT).then((st) => {
    if (st?.running) {
      console.log(`[bridge] Auto-resumed managed HTTPS tunnel (${st.mode}${st.publicUrl ? ` → ${st.publicUrl}` : ''})`);
    }
  }).catch(() => {});

  // Hydrate host Cursor / Antigravity OAuth sessions and first-party CLI
  // subscription bridges (`agy` login status, models, 5h/weekly quota)
  // asynchronously AFTER 127.0.0.1:11434 is already serving so boot never stalls.
  void warmHostOAuthSessionsAsync({ log: true }).catch(() => {});
  void warmCliSubscriptionBridgesAsync().catch(() => {});

  // Log rotation on a long cadence. Every log this deployment writes is
  // append-only, and a router meant to run for days would otherwise fill the
  // operator's config directory. Hourly is frequent enough that a 10 MB cap is
  // never reached by normal traffic between checks, and cheap enough to ignore.
  const logRotationTimer = setInterval(() => {
    try {
      const rotated = rotateKnownLogs(LOCAL_ROUTER_CONFIG_DIR, PORT);
      if (rotated.length > 0) {
        console.log(`[logs] rotated ${rotated.map((file) => path.basename(file)).join(', ')}`);
      }
    } catch (error) {
      console.warn('[logs] rotation failed:', sanitizeDiagnosticText(String(error)));
    }
  }, 60 * 60 * 1000);
  logRotationTimer.unref?.();
  // One pass at boot so a long-dead previous run's oversized log is handled
  // before it grows again.
  try {
    rotateKnownLogs(LOCAL_ROUTER_CONFIG_DIR, PORT);
  } catch { /* non-fatal */ }
  if (isDevMode) {
    console.log(`[DEV] Hot reload enabled — file changes will restart the server automatically.`);
    console.log(`[DEV] Config UI: http://localhost:${PORT}/config`);
    console.log(`[DEV] Set PORT=11435 to run alongside production Ollama on 11434.`);
    console.log(`[DEV] Use 'npm run dev' for tsx watch mode or 'npm run build:watch' for tsc --watch.`);
  }

  void (async () => {
    ollamaBackendLastLive = await ensureOllamaBackend();
    refreshStaleLocalBackends();
    const ollamaTags = filterOllamaCloudPullTags(
      effectiveProviderModels('ollama').map((model) => model.model),
      ollamaCloudRoutingAllowsPro()
    );
    await pullOllamaCloudModels(ollamaTags);
  })();
  const localBackendProbeTimer = setInterval(() => {
    refreshStaleLocalBackends();
    void pollOllamaBackendLiveness();
  }, 15000);
  localBackendProbeTimer.unref?.();
}) : null;

server?.on('error', (err: any) => {
  if (err?.code === 'EADDRINUSE') {
    console.warn(`[daemon] Port ${PORT} on ${bindHost} is already bound by an active instance; exiting duplicate cleanly.`);
    process.exit(0);
  }
  console.error(`[daemon] Fatal HTTP listen error on ${bindHost}:${PORT}:`, sanitizeDiagnosticText(String(err?.message || err)));
  process.exit(1);
});

const wss = new WebSocketServer({ noServer: true });

wss.on('connection', (ws: WebSocket) => {
  let isGenerating = false;

  ws.on('message', async (messageData: string) => {
    try {
      const event = JSON.parse(messageData);
      if (event.type === 'response.create') {
        if (isGenerating) {
          ws.send(JSON.stringify({
            type: 'response.failed',
            error: { message: 'Another response is currently in progress.', type: 'invalid_request_error' }
          }));
          return;
        }

        const body = event.response || {};
        if (!body.model) {
          ws.send(JSON.stringify({
            type: 'response.failed',
            error: { message: 'You must provide a `model` parameter.', type: 'invalid_request_error' }
          }));
          return;
        }

        const chatBody = translateResponsesRequestToChatBody(body);
        if (chatBody.messages.length === 0) {
          ws.send(JSON.stringify({
            type: 'response.failed',
            error: { message: '`input` is required and must contain at least one message.', type: 'invalid_request_error' }
          }));
          return;
        }

        isGenerating = true;

        const responseId = `resp_${cryptoRandomId()}`;
        const modelId = String(body.model);

        ws.send(JSON.stringify(buildResponseCreatedEvent(responseId, modelId)));

        const fakeReq: any = {
          body: chatBody,
          get: (name: string) => {
            if (name.toLowerCase() === 'x-local-router-client') return 'codex';
            return undefined;
          },
          protocol: 'http',
          headers: {},
          path: '/v1/responses'
        };

        const fakeRes = createResponsesFakeResponse({
          emit: (streamEvent) => ws.send(JSON.stringify(streamEvent)),
          modelId,
          responseId,
          onFinished: () => {
            isGenerating = false;
          }
        });
        markNonTerminal(fakeRes);

        try {
          fakeReq.body.stream = true;
          await handleChatCompletion(fakeReq, fakeRes as any);
        } catch (err: any) {
          ws.send(JSON.stringify({
            type: 'response.failed',
            response_id: responseId,
            error: { message: err?.message || 'Responses WS shim failure', type: 'server_error' }
          }));
          isGenerating = false;
        }
      }
    } catch (err) {
      ws.send(JSON.stringify({
        type: 'response.failed',
        error: { message: 'Malformed JSON payload.', type: 'invalid_request_error' }
      }));
    }
  });

  ws.on('close', () => {
    isGenerating = false;
  });
});

function handleHttpUpgrade(request: any, socket: any, head: any) {
  // WebSocket upgrades bypass Express middleware entirely, so the same
  // inbound verdict that guards HTTP routes guards the upgrade: a public
  // (tunnel / non-loopback) client needs the access key even for /v1/responses.
  const verdict = evaluateInboundAccess(request);
  if (!verdict.allow) {
    console.log(`[inbound-auth] rejected public upgrade -> ${verdict.status}`);
    socket.end(inboundUpgradeRejectionResponse(verdict.status, verdict.body));
    return;
  }
  const urlObj = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;
  if (pathname === '/v1/responses') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
}

server?.on('upgrade', handleHttpUpgrade);

export {
  estimateRequestContext,
  requestRequiresMultimodal,
  filterEligibleFallbackModels,
  MAX_OUTPUT_HEADROOM_TOKENS,
  getPqcBinPath,
  defaultChildPathEnv
};

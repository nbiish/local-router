/**
 * In-code provider registry — the factual successor to the providers.txt
 * summary table (retired 2026-08-20). One row per upstream provider the
 * router knows how to reach: slug, OpenAI-compatible base endpoint, and the
 * PQC-bundle/env key variable that authenticates it.
 *
 * Model lists live in src/provider-model-registries.ts (factual per-provider
 * catalogs for discovery); this file is providers only. Adding a provider is
 * a code edit here (plus registry models, pricing, routing defaults).
 */

export interface ProviderRegistryEntry {
  name: string;
  endpoint: string;
  keyEnvVar: string;
  /** Short factual note shown in docs/PRD where useful. */
  note?: string;
}

export const PROVIDER_REGISTRY: readonly ProviderRegistryEntry[] = [
  {
    name: 'wafer-serverless',
    endpoint: 'https://pass.wafer.ai/v1',
    keyEnvVar: 'WAFER_SERVERLESS_API_KEY',
    note: 'Wafer serverless pass (replaced deprecated wafer-pass 2026-05-26)'
  },
  { name: 'zenmux', endpoint: 'https://zenmux.ai/api/v1', keyEnvVar: 'ZENMUX_API_KEY' },
  { name: 'nebius', endpoint: 'https://api.tokenfactory.nebius.com/v1', keyEnvVar: 'NEBIUS_API_KEY' },
  {
    name: 'nebius-us-north1',
    endpoint: 'https://api.tokenfactory.us-north1.nebius.com/v1',
    keyEnvVar: 'NEBIUS_API_KEY',
    note: 'Token Factory region-pinned gateway (us-north1). Same credential as `nebius`; serves a subset of the global catalog (8 of 24, measured 2026-11-20)'
  },
  { name: 'moonshot', endpoint: 'https://api.moonshot.ai/v1', keyEnvVar: 'MOONSHOT_API_KEY' },
  {
    name: 'deepseek',
    endpoint: 'https://api.deepseek.com/v1',
    keyEnvVar: 'DEEPSEEK_API_KEY',
    note: 'Direct DeepSeek API (OpenAI-compatible at /v1; Anthropic-compatible at https://api.deepseek.com/anthropic). Active V4 models: deepseek-flash, deepseek-v4-pro.'
  },
  { name: 'nvidia-nim', endpoint: 'https://integrate.api.nvidia.com/v1', keyEnvVar: 'NVIDIA_NIM_API_KEY' },
  {
    name: 'modal',
    endpoint: 'https://inference.us-west.modal.direct/v1',
    keyEnvVar: 'MODAL_API_KEY',
    note: 'Modal inference gateway (generic gateway; models are routed on the `model` field using an `ak-`/`as-` API token). For your own workspace-specific Modal Shared Endpoint, configure `modal-proxy` with `MODAL_PROXY_ENDPOINT` + `MODAL_PROXY_TOKEN_ID`/`MODAL_PROXY_TOKEN_SECRET` (or add a Custom Provider).'
  },
  {
    name: 'modal-proxy',
    endpoint: 'https://<your-workspace>--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1',
    keyEnvVar: 'MODAL_PROXY_API_KEY',
    note: 'User-configured Modal Shared Endpoint template (DeepSeek-V4.1-Flash-1214 example). Create your own endpoint on Modal, set MODAL_PROXY_ENDPOINT to your unique *.modal.direct/v1 URL, and authenticate with `wk-`/`ws-` proxy tokens (MODAL_PROXY_TOKEN_ID.MODAL_PROXY_TOKEN_SECRET) or MODAL_PROXY_API_KEY.'
  },
  { name: 'openrouter', endpoint: 'https://openrouter.ai/api/v1', keyEnvVar: 'OPENROUTER_API_KEY' },
  {
    name: 'typesafe',
    // The chat-compatible base is registered for key resolution and discovery; typed decisions go
    // to /v1/systemone on the same host (see decisions/catalog.ts). TypeSafe trains Jev, so this is
    // the source provider the other two resell.
    endpoint: 'https://api.typesafe.ai/v1',
    keyEnvVar: 'TYPESAFE_API_KEY',
    note: 'Direct TypeSafe System One (Jev) API; decisions use /v1/systemone'
  },
  { name: 'xiaomi-mimo', endpoint: 'https://token-plan-sgp.xiaomimimo.com/v1', keyEnvVar: 'XIAOMI_MIMO_API_KEY' },
  {
    name: 'opencode-go',
    endpoint: 'https://opencode.ai/inference/openai/v1',
    keyEnvVar: 'OPENCODE_API_KEY',
    note: 'Console inference (2026-11); keys are oc_sk_…; free-tier models 403 outside OpenCode — paid balance or Go subscription required'
  },
  {
    name: 'opencode-zen',
    endpoint: 'https://opencode.ai/inference/openai/v1',
    keyEnvVar: 'OPENCODE_ZEN_API_KEY',
    note: 'Console inference (2026-11); keys are oc_sk_…; free-tier models 403 outside OpenCode — paid balance required'
  },
  { name: 'zai', endpoint: 'https://api.z.ai/api/coding/paas/v4', keyEnvVar: 'ZAI_API_KEY', note: 'GLM Coding Plan; anthropic base at /api/anthropic' },
  { name: 'ollama', endpoint: 'http://127.0.0.1:11435/v1', keyEnvVar: 'OLLAMA_API_KEY', note: 'Local backend; cloud tags served via ollama signin session' },
  { name: 'cline', endpoint: 'https://api.cline.bot/api/v1', keyEnvVar: 'CLINE_API_KEY' },
  { name: 'kilo', endpoint: 'https://api.kilo.ai/api/gateway', keyEnvVar: 'KILO_API_KEY' },
  { name: 'commandcode', endpoint: 'https://api.commandcode.ai/provider/v1', keyEnvVar: 'COMMANDCODE_API_KEY', note: 'Provider API base; /alpha/generate retired' },
  { name: 'antigravity', endpoint: 'https://generativelanguage.googleapis.com/v1beta', keyEnvVar: 'ANTIGRAVITY_API_KEY', note: 'Google AI Studio (Gemini API) surface' },
  { name: 'github-copilot', endpoint: 'https://api.githubcopilot.com', keyEnvVar: 'GITHUB_COPILOT_API_KEY' },
  { name: 'cursor', endpoint: 'https://api2.cursor.sh/v1', keyEnvVar: 'CURSOR_API_KEY', note: 'Cursor subscription / CLI OAuth session' },
  { name: 'openai', endpoint: 'https://api.openai.com/v1', keyEnvVar: 'OPENAI_API_KEY', note: 'OpenAI Platform API key (/v1) or ChatGPT / Codex subscription OAuth (chatgpt.com/backend-api/codex/responses)' },
  { name: 'fastino', endpoint: 'https://api.fastino.ai/v1', keyEnvVar: 'FASTINO_API_KEY', note: 'formerly pioneer (api.pioneer.ai); legacy pioneer-* ids still resolve' },
  { name: 'nous-portal', endpoint: 'https://inference-api.nousresearch.com/v1', keyEnvVar: 'NOUS_API_KEY' }
] as const;

/** Cached summary shape consumed by the router (mirrors the old parser output). */
export interface CatalogProviderSummary {
  name: string;
  endpoint: string;
  keyEnvVar: string;
  defaultTool: string;
  source: 'catalog';
}

let summaryCache: CatalogProviderSummary[] | null = null;

/** Provider summaries in stable registry order. */
export function catalogProviderSummaries(): CatalogProviderSummary[] {
  if (summaryCache) return summaryCache;
  summaryCache = PROVIDER_REGISTRY.map((entry) => ({
    name: entry.name,
    endpoint: entry.endpoint,
    keyEnvVar: entry.keyEnvVar,
    defaultTool: '',
    source: 'catalog' as const
  }));
  return summaryCache;
}

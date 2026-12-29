import { ProxyProvider } from '../types';
import {
  fetchOAuthProviderModels,
  getOAuthState,
  getOAuthUpstreamHeaders,
  isLocalRouterPlaceholderKey
} from '../oauth-providers';

export const OPENAI_API_BASE_URL = 'https://api.openai.com/v1';
export const OPENAI_CODEX_BASE_URL = 'https://chatgpt.com/backend-api/codex';

let staticOpenAIKeyResolver: (() => string | undefined) | null = null;

/**
 * Register a live resolver for the in-memory/PQC `openai` static API key so
 * `src/providers/openai.ts` can fall back cleanly from ChatGPT / Codex OAuth
 * to a real OpenAI Platform API key without creating a circular import on
 * `src/index.ts`.
 */
export function registerOpenAIStaticKeyResolver(resolver: () => string | undefined): void {
  staticOpenAIKeyResolver = resolver;
}

export function getOpenAIStaticApiKey(): string | undefined {
  const candidates = [
    staticOpenAIKeyResolver?.(),
    process.env.LOCALROUTER_OPENAI_API_KEY,
    process.env.LOCAL_ROUTER_OPENAI_API_KEY,
    process.env.OPENAI_API_KEY
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || isLocalRouterPlaceholderKey(trimmed)) continue;
    return trimmed;
  }
  return undefined;
}

export function getOpenAIAuthMode(): 'oauth' | 'api-key' | 'none' {
  if (getOAuthState('openai')?.accessToken) return 'oauth';
  if (getOpenAIStaticApiKey()) return 'api-key';
  return 'none';
}

export function isOpenAICodexOAuthMode(): boolean {
  return getOpenAIAuthMode() === 'oauth';
}

export function getOpenAIResolvedBaseUrl(mode: 'oauth' | 'api-key' = isOpenAICodexOAuthMode() ? 'oauth' : 'api-key'): string {
  const override = (process.env.LOCAL_ROUTER_PROVIDER_OPENAI_BASE_URL || '').trim();
  if (override) return override.replace(/\/+$/, '');
  return mode === 'oauth' ? OPENAI_CODEX_BASE_URL : OPENAI_API_BASE_URL;
}

async function fetchOpenAIStaticModels(apiKey: string): Promise<Array<{ id: string; object: string; owned_by: string }>> {
  const baseUrl = getOpenAIResolvedBaseUrl('api-key');
  try {
    const res = await fetch(`${baseUrl}/models`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(8_000)
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({})) as any;
      const list = Array.isArray(data?.data) ? data.data : [];
      const models = list
        .map((m: any) => ({
          id: String(m?.id || '').trim(),
          object: 'model',
          owned_by: String(m?.owned_by || 'openai')
        }))
        .filter((m: { id: string }) => m.id.length > 0);
      if (models.length > 0) return models;
    }
  } catch {
    // Fall back to curated registry models.
  }
  return fetchOAuthProviderModels('openai');
}

const provider: ProxyProvider = {
  name: 'openai',
  baseUrl: OPENAI_API_BASE_URL,
  getHeaders: () => {
    const staticKey = getOpenAIStaticApiKey();
    if (staticKey && !isOpenAICodexOAuthMode()) {
      return {
        Authorization: `Bearer ${staticKey}`,
        'Content-Type': 'application/json'
      };
    }
    throw new Error('OpenAI requires async headers — sign in via ChatGPT / Codex OAuth or save an OPENAI_API_KEY in /config/providers');
  },
  getHeadersAsync: async (opts) => {
    if (isOpenAICodexOAuthMode()) {
      return getOAuthUpstreamHeaders('openai', opts);
    }
    const staticKey = getOpenAIStaticApiKey();
    if (staticKey) {
      return {
        Authorization: `Bearer ${staticKey}`,
        'Content-Type': 'application/json'
      };
    }
    throw new Error('OpenAI is not configured. Sign in with ChatGPT / Codex OAuth or save an OPENAI_API_KEY in /config/providers.');
  },
  getModels: async () => {
    if (isOpenAICodexOAuthMode()) {
      return fetchOAuthProviderModels('openai');
    }
    const staticKey = getOpenAIStaticApiKey();
    if (staticKey) {
      return fetchOpenAIStaticModels(staticKey);
    }
    return fetchOAuthProviderModels('openai');
  }
};

export default provider;

import { ProxyProvider } from "../types";

/**
 * Non-routable example URL shown in docs, registry metadata, and setup guides.
 * Shipped releases never route to any personal Modal workspace; each user creates
 * their own Modal Shared Endpoint and configures MODAL_PROXY_ENDPOINT (or adds
 * a Custom Provider in Local Router).
 */
export const MODAL_PROXY_TEMPLATE_URL =
  "https://<your-workspace>--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1";

export const MODAL_PROXY_DEFAULT_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1214";

export function isModalProxyPlaceholderUrl(rawUrl: string | undefined | null): boolean {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return true;
  if (/[<>]/.test(trimmed) || /your-workspace/i.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol !== "https:";
  } catch {
    return true;
  }
}

export function normalizeModalProxyBaseUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/chat\/completions$/, "")
    .replace(/\/models$/, "");
}

/**
 * Resolve the user's configured Modal endpoint base URL.
 * Returns "" (fail-closed) when unconfigured or still pointing at a placeholder.
 */
export function getModalProxyBaseUrl(): string {
  const candidates = [
    process.env.MODAL_PROXY_ENDPOINT,
    process.env.LOCALROUTER_MODAL_PROXY_ENDPOINT,
    process.env.LOCAL_ROUTER_PROVIDER_MODAL_PROXY_BASE_URL,
    process.env.MODAL_PROXY_URL,
    process.env.LOCALROUTER_MODAL_PROXY_URL
  ];
  for (const candidate of candidates) {
    if (!candidate || isModalProxyPlaceholderUrl(candidate)) continue;
    const normalized = normalizeModalProxyBaseUrl(candidate);
    if (!isModalProxyPlaceholderUrl(normalized)) {
      return normalized;
    }
  }
  return "";
}

export function getModalProxyApiKey(): string {
  const tokenId = (
    process.env.MODAL_PROXY_TOKEN_ID ||
    process.env.LOCALROUTER_MODAL_PROXY_TOKEN_ID ||
    ""
  ).trim();
  const tokenSecret = (
    process.env.MODAL_PROXY_TOKEN_SECRET ||
    process.env.LOCALROUTER_MODAL_PROXY_TOKEN_SECRET ||
    ""
  ).trim();
  if (tokenId && tokenSecret) {
    return `${tokenId}.${tokenSecret}`;
  }
  return (
    process.env.MODAL_PROXY_API_KEY ||
    process.env.LOCALROUTER_MODAL_PROXY_API_KEY ||
    ""
  ).trim();
}

function getModalSessionId(): string {
  return (
    process.env.MODAL_SESSION_ID ||
    process.env.LOCALROUTER_MODAL_SESSION_ID ||
    ""
  ).trim();
}

function defaultModalProxyModels(baseUrl: string): Array<{ id: string; object: string; owned_by: string }> {
  const models = [
    { id: MODAL_PROXY_DEFAULT_MODEL, object: "model", owned_by: "modal-proxy" },
    { id: "DeepSeek-V4.1-Flash-1214", object: "model", owned_by: "modal-proxy" },
    { id: "deepseek-v4.1-flash-1214", object: "model", owned_by: "modal-proxy" }
  ];
  // Modal's endpoint-integration contract also accepts the user's own Endpoint
  // hostname as the `model` value, so derive it dynamically from baseUrl rather
  // than hardcoding any workspace hostname.
  if (baseUrl && !isModalProxyPlaceholderUrl(baseUrl)) {
    try {
      const host = new URL(baseUrl).hostname;
      if (host && host.endsWith(".modal.direct")) {
        models.push({ id: host, object: "model", owned_by: "modal-proxy" });
      }
    } catch {
      // Ignore unparseable host
    }
  }
  return models;
}

const provider: ProxyProvider = {
  name: "modal-proxy",
  // Dynamic getter so env vars exported from the PQC bundle after module load
  // take effect immediately, and unconfigured releases fail closed with "".
  get baseUrl(): string {
    return getModalProxyBaseUrl();
  },
  getHeaders: () => {
    const baseUrl = getModalProxyBaseUrl();
    if (!baseUrl) {
      throw new Error(
        `MODAL_PROXY_ENDPOINT is not configured. Create your own Modal Shared Endpoint (example: ${MODAL_PROXY_TEMPLATE_URL}) and set MODAL_PROXY_ENDPOINT, or register it as a Custom Provider.`
      );
    }
    const key = getModalProxyApiKey();
    if (!key) {
      throw new Error(
        "MODAL_PROXY_API_KEY (or MODAL_PROXY_TOKEN_ID + MODAL_PROXY_TOKEN_SECRET) is not set"
      );
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`
    };
    const sessionId = getModalSessionId();
    if (sessionId) {
      headers["Modal-Session-ID"] = sessionId;
    }
    return headers;
  },
  getModels: async () => {
    const baseUrl = getModalProxyBaseUrl();
    if (!baseUrl) {
      return defaultModalProxyModels("");
    }
    const key = getModalProxyApiKey();
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (key) {
      headers.Authorization = `Bearer ${key}`;
    }
    const sessionId = getModalSessionId();
    if (sessionId) {
      headers["Modal-Session-ID"] = sessionId;
    }

    try {
      const res = await fetch(`${baseUrl}/models`, {
        headers,
        signal: AbortSignal.timeout(6000)
      });
      if (res.ok) {
        const payload = await res.json() as any;
        const list = Array.isArray(payload?.data)
          ? payload.data
          : Array.isArray(payload?.models)
            ? payload.models
            : Array.isArray(payload)
              ? payload
              : [];
        const models = list
          .map((m: any) => {
            const id = m?.id ?? m?.name ?? m?.model;
            if (typeof id !== "string" || id.trim().length === 0) return null;
            // Metadata passthrough: keep context/output hints the upstream
            // publishes so the catalog shows real limits, not defaults.
            return { ...m, id: id.trim(), object: "model", owned_by: "modal-proxy" };
          })
          .filter((m: any): m is { id: string; [key: string]: unknown } => m !== null);
        if (models.length > 0) return models;
      }
    } catch {
      // Fall through to registry defaults
    }

    return defaultModalProxyModels(baseUrl);
  }
};

export default provider;

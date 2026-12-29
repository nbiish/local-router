import { renderLayout, escapeHtml } from './layout';
import { listOAuthProviders, getOAuthStatus } from '../../oauth-providers';

function renderOAuthProviderCards(): string {
  const providers = [...listOAuthProviders()].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  return providers.map((id) => {
    const status = getOAuthStatus(id);
    const configured = status.configured;
    const pending = status.pendingDeviceCode;
    const accountLabel = status.accountLabel || "not signed in";
    let html = `<section class="provider-card${configured ? " active" : ""}">` +
      `<h4>${escapeHtml(status.displayName || id)}</h4>` +
      `<div class="muted">Account: ${escapeHtml(accountLabel)}</div>` +
      `<div class="muted">Auth: ${escapeHtml(status.authType || "")}</div>`;
    if (pending) {
      const openLabel = id === 'openai' ? 'Open OpenAI ↗' : 'Open GitHub ↗';
      html += `<div class="pill status-pill pending" style="font-size:13px;font-weight:bold;margin:4px 0;">Code: ${escapeHtml(pending.userCode)}</div>` +
        `<div class="muted" style="margin:4px 0 8px;">Enter code at <a href="${escapeHtml(pending.verificationUri)}" target="_blank" rel="noopener noreferrer" style="color:var(--link);font-weight:bold;text-decoration:underline;">${escapeHtml(pending.verificationUri)}</a></div>` +
        `<div class="row row-actions" style="gap:6px;">` +
          `<button type="button" data-copy-code="${escapeHtml(pending.userCode)}">📋 Copy Code</button>` +
          `<a href="${escapeHtml(pending.verificationUri)}" target="_blank" rel="noopener noreferrer" class="button button-secondary" style="display:inline-flex;align-items:center;padding:4px 8px;font-size:12px;text-decoration:none;">${openLabel}</a>` +
        `</div>`;
    }
    if (configured) {
      html += `<div class="pill status-pill configured">Logged in</div>` +
        `<div class="row row-actions">` +
          `<button data-oauth-logout="${escapeHtml(id)}">Log out</button>` +
        `</div>`;
    } else {
      const extraBtn = id === 'openai'
        ? `<button type="button" class="button-secondary" data-oauth-login="openai" data-oauth-login-flow="device">Device code</button>`
        : '';
      html += `<div class="pill status-pill pending">Not logged in</div>` +
        `<div class="row row-actions" style="gap:6px;flex-wrap:wrap;">` +
          `<button data-oauth-login="${escapeHtml(id)}">Log in with ${escapeHtml(status.displayName || id)}</button>` +
          extraBtn +
        `</div>`;
    }
    html += `</section>`;
    return html;
  }).join("");
}

export function renderProvidersPage(params: {
  defaultFallbackModelsText: string;
}): string {
  const body = `
      <div class="card">
        <h2>Provider API Keys (PQC Vault)</h2>
        <p class="muted">Keys are encrypted locally with <strong>FIPS 203 ML-KEM-768 + AES-256-GCM</strong> and kept in memory only while serving — never written in plaintext to <code>.env</code> or config files.</p>
        <div id="pqcVaultStatus" class="muted" style="margin:8px 0 12px;padding:8px 12px;border-radius:6px;border:1px solid var(--border);font-size:12px;">Checking built-in PQC key vault status…</div>
        <div class="provider-picker">
          <div class="form-group">
            <label for="providerSelect">Provider</label>
            <select id="providerSelect"></select>
          </div>
          <div class="form-group">
            <label for="providerEnvVar">Vault Key Name</label>
            <input id="providerEnvVar" type="text" disabled>
          </div>
        </div>
        <div id="customProviderPanel" class="custom-provider-panel" style="display:none;">
          <h3 id="customProviderPanelTitle">Add custom provider</h3>
          <p class="muted">Register any OpenAI-compatible HTTPS upstream. Only metadata is saved in <code>custom-providers.json</code>; keys stay in the PQC vault.</p>
          <input type="hidden" id="customProviderEditMode" value="">
          <div class="provider-picker">
            <div class="form-group">
              <label for="customProviderSlug">Provider ID (slug)</label>
              <input id="customProviderSlug" type="text" placeholder="my-vendor" pattern="[a-z0-9]([a-z0-9-]*[a-z0-9])?">
            </div>
            <div class="form-group">
              <label for="customProviderDisplayName">Display name</label>
              <input id="customProviderDisplayName" type="text" placeholder="My Vendor">
            </div>
          </div>
          <div class="provider-picker">
            <div class="form-group">
              <label for="customProviderKeyEnv">Key env var</label>
              <input id="customProviderKeyEnv" type="text" placeholder="MY_VENDOR_API_KEY">
            </div>
            <div class="form-group">
              <label for="customProviderEndpoint">Upstream base URL</label>
              <input id="customProviderEndpoint" type="url" placeholder="https://api.example.com/v1">
            </div>
          </div>
          <div class="form-group">
            <label for="customProviderDefaultTool">Default tool label</label>
            <input id="customProviderDefaultTool" type="text" value="OpenAI Compatible">
          </div>
          <div class="button-row">
            <button type="button" onclick="saveCustomProvider()">Save custom provider</button>
            <button type="button" class="button-secondary" onclick="cancelCustomProviderPanel()">Cancel</button>
          </div>
        </div>
        <div id="providerKeySection">
          <div class="form-group">
            <label for="providerKey">API Key</label>
            <input type="password" id="providerKey" placeholder="Paste provider API key (encrypted immediately on save)">
          </div>
          <div class="button-row" style="align-items:center;">
            <button onclick="saveProviderKey()">Save Provider Key</button>
            <button type="button" class="button-secondary" onclick="syncPqcBundleKeys(true)" title="Re-read encrypted API keys from local PQC vaults without calling upstream APIs">🔁 Reload Vault Keys</button>
          </div>
        </div>

        <details id="manualModelManagerDetails" class="endpoint-help" style="margin-top:16px;">
          <summary>Advanced: Add or override individual models for selected provider</summary>
          <p class="muted" style="margin-top:8px;">Registry defaults remain available. Use this drawer only when adding a custom alias or overriding context/capability limits for a single model.</p>
          <div class="provider-picker">
            <div class="form-group">
              <label for="modelUpstream">Upstream Model ID</label>
              <input id="modelUpstream" type="text" placeholder="@preset/chain-of-draft">
            </div>
            <div class="form-group">
              <label for="modelPresented">Presented Model Name (alias)</label>
              <input id="modelPresented" type="text" placeholder="openrouter-chain-of-draft">
            </div>
          </div>
          <div class="provider-picker">
            <div class="form-group">
              <label for="modelContextLength">Context Length</label>
              <input id="modelContextLength" type="number" min="1" step="1" value="64000">
            </div>
            <div class="form-group">
              <label for="modelOutputTokens">Max Output Tokens</label>
              <input id="modelOutputTokens" type="number" min="1" step="1" value="4096">
            </div>
          </div>
          <div class="model-flag-grid">
            <label class="flag-toggle"><input id="modelSupportsTools" type="checkbox" checked>Tools</label>
            <label class="flag-toggle"><input id="modelSupportsImages" type="checkbox">Vision</label>
            <label class="flag-toggle"><input id="modelSupportsCache" type="checkbox">Cache</label>
            <label class="flag-toggle"><input id="modelSupportsReasoning" type="checkbox">Reasoning</label>
          </div>
          <div class="button-row" style="margin-top:12px;">
            <button onclick="saveProviderModel()">Add / Update Model</button>
            <button class="button-secondary" onclick="clearProviderModelForm()">Clear Form</button>
            <button class="button-secondary" onclick="resetSelectedProviderModels()">Reset Provider Overrides</button>
          </div>
          <div class="form-group" style="margin-top:14px;margin-bottom:0;">
            <label>Selected Provider Models</label>
            <div id="providerModelList" class="provider-model-list">
              <div class="provider-model-empty">Loading selected provider models...</div>
            </div>
          </div>
        </details>

        <details class="endpoint-help" style="margin-top:10px;">
          <summary>Endpoint reference &amp; custom Modal template</summary>
          <p class="muted" style="margin-top:6px;">Clients talk to Local Router at <code>http://127.0.0.1:11434</code>. Custom vendors must expose an OpenAI-compatible HTTPS API ending in <code>/v1</code>.</p>
          <table>
            <thead><tr><th>Local Router (clients)</th><th>Role</th></tr></thead>
            <tbody>
              <tr><td><code>POST /v1/chat/completions</code></td><td>Primary inference</td></tr>
              <tr><td><code>GET /v1/models</code>, <code>GET /api/tags</code></td><td>Discovery</td></tr>
              <tr><td><code>POST /api/chat</code>, <code>POST /api/generate</code></td><td>Ollama-compat (translated)</td></tr>
              <tr><td><code>POST /v1/responses</code>, <code>POST /v1/messages</code></td><td>Codex / Anthropic shims</td></tr>
            </tbody>
          </table>
          <p class="muted" style="margin-top:10px;"><strong>Modal Shared Endpoint template:</strong> Local Router releases do not route to a maintainer&apos;s personal Modal workspace. Create your own unique Modal Shared Endpoint (for example, <code>deepseek-ai/DeepSeek-V4.1-Flash-1214</code>) and connect it either by setting <code>MODAL_PROXY_ENDPOINT</code> + <code>MODAL_PROXY_TOKEN_ID</code> / <code>MODAL_PROXY_TOKEN_SECRET</code> for <code>modal-proxy</code>, or by selecting <strong>+ Add custom provider</strong> above with your endpoint URL and saving <code>$MODAL_PROXY_TOKEN_ID.$MODAL_PROXY_TOKEN_SECRET</code> as the API key.</p>
          <pre style="overflow-x:auto;padding:10px;border-radius:6px;font-size:12px;margin-top:6px;"><code>curl &quot;https://&lt;your-workspace&gt;--ep-deepseek-v4-1-flash-1214-server.us-west.modal.direct/v1/chat/completions&quot; \
  -H &quot;Content-Type: application/json&quot; \
  -H &quot;Authorization: Bearer $MODAL_PROXY_TOKEN_ID.$MODAL_PROXY_TOKEN_SECRET&quot; \
  -d &apos;{
    &quot;model&quot;: &quot;deepseek-ai/DeepSeek-V4.1-Flash-1214&quot;,
    &quot;messages&quot;: [
      { &quot;role&quot;: &quot;system&quot;, &quot;content&quot;: &quot;You are a concise technical assistant.&quot; },
      { &quot;role&quot;: &quot;user&quot;, &quot;content&quot;: &quot;Explain why low latency matters for LLM endpoints in three bullets.&quot; }
    ],
    &quot;temperature&quot;: 0.3,
    &quot;max_tokens&quot;: 2048,
    &quot;top_p&quot;: 0.9,
    &quot;stream&quot;: false,
    &quot;reasoning_effort&quot;: &quot;high&quot;
  }&apos;</code></pre>
        </details>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Providers, Keys &amp; Models</h2>
            <p class="muted" id="catalogDescription">Providers are organized alphabetically (A–Z), including Antigravity, Cursor, GitHub Copilot, and OpenAI so you can review live endpoint models even when a subscription tier restricts runtime execution. Check models to serve them across OpenAI and Ollama endpoints (saves automatically).</p>
          </div>
          <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px; flex-shrink: 0;">
            <div class="muted" id="providerCount">Loading providers...</div>
            <div class="muted" id="catalogCount">Loading catalog...</div>
          </div>
        </div>

        <div class="button-row" style="margin-top: 12px; align-items: center;">
          <button id="refreshEndpointsBtn" class="button-secondary" onclick="refreshEndpointModels()" style="padding: 6px 12px; font-size: 13px;" title="Query each configured provider's live /models API and merge newly available models">🔄 Fetch Live Upstream Models</button>
          <button type="button" class="button-secondary" onclick="configureVSCodePicker()" style="padding: 6px 12px; font-size: 13px;" title="Sync currently served models into VS Code Copilot Chat BYOK Ollama picker settings">Refresh VS Code Picker</button>
        </div>

        <form id="catalogSearchForm" class="catalog-search-bar" onsubmit="event.preventDefault(); searchAllProviderModels();">
          <input id="catalogSearch" type="search" placeholder="Search models across all providers (e.g. claude, deepseek, openrouter)…" oninput="onCatalogSearchInput()" aria-label="Search models across all providers">
          <button id="catalogSearchBtn" type="submit">🔍 Search</button>
          <button id="catalogSearchClearBtn" type="button" class="button-secondary" onclick="clearCatalogSearch()" style="display: none;">Clear</button>
        </form>
        <div class="muted" id="catalogSearchStatus" style="margin-top: 6px; font-size: 13px;"></div>

        <div style="margin-top: 10px; display: flex; align-items: center; gap: 16px; flex-wrap: wrap;">
          <label class="flag-toggle">
            <input id="filterConfiguredToggle" type="checkbox" checked onchange="setFilterConfigured(this.checked)">
            <span style="font-weight: 500;">Hide unconfigured providers from served model lists</span>
          </label>
        </div>

        <div id="curationControls" style="display: none; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border);">
          <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
            <label class="flag-toggle">
              <input id="curationToggle" type="checkbox" onchange="toggleCuration(this.checked)">
              <span style="font-weight: 500;">Serve only checked models</span>
            </label>
            <button type="button" class="button-secondary" onclick="saveCuration()" style="padding: 4px 10px; font-size: 12px;" title="Checkboxes save automatically; click to force-sync the served list immediately">Force Sync Selection</button>
            <span class="muted" id="curationStatus" style="font-size: 12px;"></span>
          </div>
          <details class="endpoint-help" style="margin: 10px 0 0;">
            <summary>Model presets (save, load &amp; switch named model sets)</summary>
            <div style="margin-top: 10px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <label for="curationConfigSelect" style="font-weight: 500; margin: 0;">Preset</label>
              <select id="curationConfigSelect" onchange="onCurationConfigSelected()" style="width: auto; min-width: 170px;"></select>
              <button type="button" class="button-secondary" onclick="loadCurationConfig()" style="padding: 5px 10px; font-size: 12px;">Load</button>
              <input id="curationConfigName" type="text" placeholder="new preset name…" maxlength="128" style="width: 170px;">
              <button type="button" class="button-secondary" onclick="saveCurationConfig()" style="padding: 5px 10px; font-size: 12px;">Save as…</button>
              <button type="button" class="button-secondary" onclick="setDefaultCurationConfig()" style="padding: 5px 10px; font-size: 12px;" title="Apply this preset automatically on startup">Set default</button>
              <button type="button" class="button-secondary" onclick="clearDefaultCurationConfig()" style="padding: 5px 10px; font-size: 12px;">Clear default</button>
              <button type="button" class="button-danger" onclick="deleteCurationConfig()" style="padding: 5px 10px; font-size: 12px;">Delete</button>
            </div>
          </details>
        </div>

        <details class="endpoint-help" style="margin-top: 10px;">
          <summary>Model suffix badges &amp; IDE compatibility notes</summary>
          <ul style="margin: 6px 0 8px 18px; padding: 0; font-size: 12px; line-height: 1.55;">
            <li><code>:tee</code> — <strong>Confidential Enclave (TEE)</strong>: hardware-encrypted, zero-retention compute; separate paid rate (<em>not</em> <code>:free</code>).</li>
            <li><code>:batch</code> — <strong>Batch API only</strong>: async <code>/batches</code> endpoint (discounted; <em>not</em> sync <code>/v1/chat/completions</code>).</li>
            <li><code>:free</code> — Free-tier upstream variant (may be rate-limited).</li>
            <li><code>:thinking</code> — Reasoning-focused variant · <code>:us</code> — US-region pinned · <code>:cloud</code> — Remote cloud-hosted tag.</li>
            <li><code>:fast</code> / <code>:nitro</code> / <code>:floor</code> — Speed-, throughput-, or lowest-price-biased upstream routing modifiers.</li>
          </ul>
          <div class="muted" id="discoveredEndpointsSummary" style="font-size: 12px; margin-bottom: 8px;">Loading discovered upstream endpoints…</div>
          <div style="border-top: 1px solid var(--border); padding-top: 8px;">
            <strong style="font-size: 12px;">IDE compatibility — VS Code &quot;Unable to verify Ollama server version&quot;</strong>
            <p class="muted" style="font-size: 12px; margin: 4px 0 0;">VS Code Copilot Chat checks <code>GET /api/version</code> (≥ 0.6.4), <code>GET /api/tags</code>, and <code>POST /api/show</code>. Local Router listens on both <code>127.0.0.1</code> and <code>::1</code> and keeps real Ollama on port <code>11435</code>. If VS Code still errors, point <code>github.copilot.chat.byok.ollamaEndpoint</code> at <code>http://localhost:11434</code>, reload VS Code, and click <em>Refresh VS Code Picker</em>.</p>
          </div>
        </details>

        <div id="catalog" class="catalog"></div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>OAuth Provider Logins &amp; CLI Subscription Bridges</h2>
            <p class="muted">Sign in to OAuth providers (Antigravity, Cursor, GitHub Copilot, OpenAI) or use your signed-in first-party CLIs (<code>agy</code>, <code>cursor-agent</code>, <code>copilot</code>) so usage stays inside each tool while remaining selectable in <code>local-router/fallback-models</code>.</p>
          </div>
          <button type="button" class="button-secondary" onclick="loadSubscriptionUsage(true)" style="padding: 5px 10px; font-size: 12px;">🔄 Refresh CLI Usage</button>
        </div>
        <div id="cliSubscriptionUsagePanel" class="muted" style="margin: 10px 0 14px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 6px; font-size: 12px;">Checking first-party CLI subscription bridges (<code>copilot</code>, <code>agy</code>, <code>cursor-agent</code>)…</div>
        <div id="oauthProviderList" class="provider-grid">${renderOAuthProviderCards()}</div>
      </div>
`;
  return renderLayout('Providers & Models', body, params);
}

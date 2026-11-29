import { renderLayout } from './layout';

export function renderAgentsPage(params: {
  defaultFallbackModelsText: string;
}): string {
  const body = `
      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Harness Readiness</h2>
            <p class="muted">
              What Local Router can prove right now for the two agent harnesses it manages:
              Anthropic's <code>claude</code> CLI (Messages API) and OpenAI's <code>codex</code> CLI (Responses API).
            </p>
          </div>
          <div class="muted" id="harnessStatusStamp">Checking wiring&hellip;</div>
        </div>

        <div id="harnessStatusRows" style="margin-top:14px;">
          <div class="harness-row" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 14px;border:1px solid var(--border);border-radius:8px;background:var(--surface-soft);margin-bottom:10px;">
            <div style="min-width:200px;">
              <strong>Claude Code</strong>
              <div class="muted" style="font-size:12px;"><code>claude</code> &rarr; <code>POST /v1/messages</code></div>
            </div>
            <div style="font-size:12px;"><span class="muted">CLI</span> <span id="claudeCliState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Interception</span> <span id="claudeInterceptState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Env</span> <span id="claudeEnvState">checking&hellip;</span></div>
            <div style="font-size:12px;flex:1;min-width:180px;" id="claudeProbeState"><span class="muted">Not probed yet</span></div>
            <button class="button-secondary" id="claudeProbeBtn" onclick="verifyHarness('claude')" style="padding:4px 12px;">Verify messages</button>
          </div>

          <div class="harness-row" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 14px;border:1px solid var(--border);border-radius:8px;background:var(--surface-soft);margin-bottom:10px;">
            <div style="min-width:200px;">
              <strong>Codex CLI</strong>
              <div class="muted" style="font-size:12px;"><code>codex</code> &rarr; <code>POST /v1/responses</code></div>
            </div>
            <div style="font-size:12px;"><span class="muted">CLI</span> <span id="codexCliState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Interception</span> <span id="codexInterceptState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Config</span> <span id="codexConfigState">checking&hellip;</span></div>
            <div style="font-size:12px;flex:1;min-width:180px;" id="codexProbeState"><span class="muted">Not probed yet</span></div>
            <button class="button-secondary" id="codexProbeBtn" onclick="verifyHarness('codex')" style="padding:4px 12px;">Verify responses</button>
          </div>

          <div class="harness-row" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 14px;border:1px solid var(--border);border-radius:8px;background:var(--surface-soft);margin-bottom:10px;">
            <div style="min-width:200px;">
              <strong>Hermes Agent</strong>
              <div class="muted" style="font-size:12px;"><code>hermes</code> &rarr; <code>POST /v1/chat/completions</code></div>
            </div>
            <div style="font-size:12px;"><span class="muted">CLI</span> <span id="hermesCliState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Interception</span> <span id="hermesInterceptState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Config</span> <span id="hermesConfigState">checking&hellip;</span></div>
            <div style="font-size:12px;flex:1;min-width:180px;" id="hermesProbeState"><span class="muted">Not probed yet</span></div>
            <button class="button-secondary" id="hermesProbeBtn" onclick="verifyHarness('hermes')" style="padding:4px 12px;">Verify chat</button>
          </div>

          <div class="harness-row" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 14px;border:1px solid var(--border);border-radius:8px;background:var(--surface-soft);">
            <div style="min-width:200px;">
              <strong>pi CLI</strong>
              <div class="muted" style="font-size:12px;"><code>pi</code> &rarr; <code>POST /v1/chat/completions</code></div>
            </div>
            <div style="font-size:12px;"><span class="muted">CLI</span> <span id="piCliState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Interception</span> <span id="piInterceptState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Config</span> <span id="piConfigState">checking&hellip;</span></div>
            <div style="font-size:12px;flex:1;min-width:180px;" id="piProbeState"><span class="muted">Not probed yet</span></div>
            <button class="button-secondary" id="piProbeBtn" onclick="verifyHarness('pi')" style="padding:4px 12px;">Verify chat</button>
          </div>
        </div>
        <p class="muted" style="font-size:12px;margin:10px 0 0;line-height:1.5;">
          Verification sends one 16-token request through the active fallback chain with the same credentials as normal agent
          traffic &mdash; it proves the wire shape, not just that a port is open. Readiness alone costs nothing.
        </p>
        <p class="muted" style="font-size:12px;margin:10px 0 0;line-height:1.5;">
          For external agents, generate the account <code>lrk_</code> key on
          <a href="https://local-router.com/dashboard" target="_blank" rel="noopener">local-router.com/dashboard</a>
          and select the ★ Primary machine there. Set agent Base URL to
          <code>https://inference.local-router.com/v1</code>, Model to
          <code>fallback-models</code>, and load the key from <code>pqc-secrets</code> at runtime.
        </p>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Remote Bridge &amp; Cloudflared (Built-in PQC)</h2>
            <p class="muted">
              Per-machine <code>ML-KEM-768</code> + <code>SHA3-256</code> bridge access key, hardware/app PQC hash binding,
              and packaged <code>cloudflared</code> tunnel control &mdash; zero external <code>pqc-secrets</code> setup required.
            </p>
          </div>
          <span class="pill catalog" id="bridgeKeySourcePill">checking&hellip;</span>
        </div>
        <div style="margin-top:12px;display:flex;flex-direction:column;gap:10px;">
          <div id="bridgeKeyMeta" class="muted" style="font-size:12px;">Loading machine PQC bridge key metadata&hellip;</div>
          <div id="bridgeTunnelMeta" class="muted" style="font-size:12px;">Checking Cloudflared bridge &amp; tier entitlement&hellip;</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <button class="button-primary" id="copyBridgeKeyBtn" type="button" onclick="copyBridgeAccessKey()">Copy Bridge Key</button>
            <button class="button-secondary" id="copyTeamConfigBtn" type="button" onclick="copyTeamHarnessConfig()">Copy Team / Harness Config</button>
            <button class="button-secondary" id="toggleBridgeKeyBtn" type="button" onclick="toggleRevealBridgeKey()">Show Key</button>
            <button class="button-secondary" id="rotateBridgeKeyBtn" type="button" onclick="rotateBridgeAccessKey()">Rotate Machine Key</button>
            <button class="button-secondary" id="startBridgeTunnelBtn" type="button" onclick="startCloudflaredBridge()">Start Bridge</button>
            <button class="button-secondary" id="stopBridgeTunnelBtn" type="button" onclick="stopCloudflaredBridge()" style="display:none;">Stop Bridge</button>
            <span id="bridgeKeyFeedback" class="muted" style="font-size:12px;"></span>
          </div>
          <pre id="bridgeKeyRevealBox" style="display:none;background:var(--log-bg);color:var(--log-text);padding:10px;border-radius:6px;font-size:12px;overflow-x:auto;margin:0;"></pre>
          <details style="font-size:12px;border:1px solid var(--border);border-radius:6px;padding:8px 10px;background:var(--surface-soft);">
            <summary style="cursor:pointer;font-weight:600;">Configure Named Cloudflare Tunnel Token (stored 0600, never in argv)</summary>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px;">
              <input id="bridgeTunnelTokenInput" type="password" placeholder="Paste Cloudflare Tunnel token…" autocomplete="off" style="flex:1;min-width:240px;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);">
              <button class="button-secondary" type="button" onclick="saveCloudflaredToken()">Save Token (0600)</button>
            </div>
          </details>
          <div class="muted" style="font-size:12px;">
            CLI: <code>localrouter bridge-key --copy</code> &middot; <code>localrouter bridge-key --inject-pqc</code> &middot; <code>localrouter bridge status</code> &middot; Remote endpoint must end in <code>/v1</code>.
          </div>
        </div>
      </div>

      <script>
        (function initBridgeKeyCard() {
          let revealedKey = null;

          async function loadBridgeKeyStatus() {
            const pill = document.getElementById('bridgeKeySourcePill');
            const meta = document.getElementById('bridgeKeyMeta');
            const tunnelMeta = document.getElementById('bridgeTunnelMeta');
            const startBtn = document.getElementById('startBridgeTunnelBtn');
            const stopBtn = document.getElementById('stopBridgeTunnelBtn');
            try {
              const [keyRes, bridgeRes] = await Promise.all([
                fetch('/api/bridge-key/status'),
                fetch('/api/bridge/status').catch(() => null)
              ]);
              if (!keyRes.ok) throw new Error('HTTP ' + keyRes.status);
              const data = await keyRes.json();
              const labels = {
                'machine-pqc': 'Built-in Machine PQC',
                'pqc-vault': 'pqc-secrets Vault',
                'env': 'Environment Override',
                'none': 'Not Configured'
              };
              if (pill) pill.textContent = labels[data.source] || data.source;
              if (meta) {
                const overrideNote = data.overriddenBy
                  ? ' (active key overridden by ' + data.overriddenBy + ')'
                  : '';
                const hwShort = data.machineIdHash ? data.machineIdHash.slice(0, 12) + '…' : 'n/a';
                const appShort = data.appMachineHash ? data.appMachineHash.slice(0, 17) + '…' : 'n/a';
                meta.textContent = 'Device: ' + (data.deviceId || 'n/a') + ' · Epoch: ' + (data.epoch || 1) + ' · Fingerprint: ' + (data.fingerprint || 'n/a') + ' · Machine: ' + hwShort + ' · App: ' + appShort + overrideNote;
              }
              if (bridgeRes && bridgeRes.ok && tunnelMeta) {
                const b = await bridgeRes.json();
                const runText = b.running
                  ? ('Running (' + b.mode + (b.publicUrl ? ' → ' + b.publicUrl : '') + ')')
                  : (b.cloudflaredInstalled ? 'Stopped (cloudflared ready)' : 'cloudflared not installed (' + b.installHint + ')');
                const gateText = b.bridgeAllowed
                  ? ('Tier: ' + b.tier + (b.paired ? ' (paired)' : ' (local OSS)'))
                  : ('Blocked: ' + b.blockedReason);
                tunnelMeta.textContent = 'Cloudflared: ' + runText + ' · Token: ' + (b.tokenFileConfigured ? 'saved (0600)' : 'not set') + ' · ' + gateText;
                if (startBtn) startBtn.style.display = b.managedByRouter ? 'none' : 'inline-block';
                if (stopBtn) stopBtn.style.display = b.managedByRouter ? 'inline-block' : 'none';
              }
            } catch (err) {
              if (pill) pill.textContent = 'Unavailable';
              if (meta) meta.textContent = 'Could not load bridge key status.';
            }
          }

          window.startCloudflaredBridge = async function startCloudflaredBridge() {
            const fb = document.getElementById('bridgeKeyFeedback');
            if (fb) fb.textContent = 'Starting Cloudflared bridge…';
            try {
              const res = await fetch('/api/bridge/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Failed to start bridge');
              if (fb) fb.textContent = 'Bridge running (' + data.mode + (data.publicUrl ? ' · ' + data.publicUrl : '') + ').';
              loadBridgeKeyStatus();
            } catch (err) {
              if (fb) fb.textContent = 'Error: ' + (err && err.message ? err.message : String(err));
            }
          };

          window.stopCloudflaredBridge = async function stopCloudflaredBridge() {
            const fb = document.getElementById('bridgeKeyFeedback');
            if (fb) fb.textContent = 'Stopping Cloudflared bridge…';
            try {
              const res = await fetch('/api/bridge/stop', { method: 'POST' });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Failed to stop bridge');
              if (fb) fb.textContent = data.stopped ? 'Bridge stopped.' : 'No managed bridge was running.';
              loadBridgeKeyStatus();
            } catch (err) {
              if (fb) fb.textContent = 'Error: ' + (err && err.message ? err.message : String(err));
            }
          };

          window.saveCloudflaredToken = async function saveCloudflaredToken() {
            const input = document.getElementById('bridgeTunnelTokenInput');
            const fb = document.getElementById('bridgeKeyFeedback');
            const token = input ? input.value.trim() : '';
            if (!token) { if (fb) fb.textContent = 'Paste a tunnel token first.'; return; }
            try {
              const res = await fetch('/api/bridge/token', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ token })
              });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Failed to save token');
              if (input) input.value = '';
              if (fb) fb.textContent = 'Saved Cloudflare Tunnel token (0600).';
              loadBridgeKeyStatus();
            } catch (err) {
              if (fb) fb.textContent = 'Error: ' + (err && err.message ? err.message : String(err));
            }
          };

          window.copyTeamHarnessConfig = async function copyTeamHarnessConfig() {
            const fb = document.getElementById('bridgeKeyFeedback');
            if (fb) fb.textContent = 'Building shareable endpoint & key config…';
            try {
              const [revRes, acctRes] = await Promise.all([
                fetch('/api/bridge-key/reveal', { method: 'POST' }),
                fetch('/api/account/status').catch(() => null)
              ]);
              const rev = await revRes.json();
              if (!revRes.ok || !rev.accessKey) throw new Error(rev.error || 'Failed to read bridge key');
              const acct = acctRes && acctRes.ok ? await acctRes.json() : {};
              const endpoint = acct.inferenceEndpoint || 'https://inference.local-router.com/v1';
              const snippet = [
                'Base URL: ' + endpoint,
                'Model: fallback-models',
                'API Key: ' + rev.accessKey
              ].join('\\n');
              if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(snippet);
                if (fb) fb.textContent = 'Copied endpoint + key config for employee chat / agent harnesses (' + rev.fingerprint + ').';
              } else {
                const box = document.getElementById('bridgeKeyRevealBox');
                if (box) { box.style.display = 'block'; box.textContent = snippet; }
                if (fb) fb.textContent = 'Clipboard API unavailable — snippet shown below.';
              }
            } catch (err) {
              if (fb) fb.textContent = 'Error: ' + (err && err.message ? err.message : String(err));
            }
          };

          window.copyBridgeAccessKey = async function copyBridgeAccessKey() {
            const fb = document.getElementById('bridgeKeyFeedback');
            if (fb) fb.textContent = 'Deriving key in memory…';
            try {
              const res = await fetch('/api/bridge-key/reveal', { method: 'POST' });
              const data = await res.json();
              if (!res.ok || !data.accessKey) throw new Error(data.error || 'Failed to read bridge key');
              if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(data.accessKey);
                if (fb) fb.textContent = 'Copied to clipboard (' + data.source + ', ' + data.fingerprint + ').';
              } else {
                const box = document.getElementById('bridgeKeyRevealBox');
                if (box) { box.style.display = 'block'; box.textContent = data.accessKey; }
                if (fb) fb.textContent = 'Clipboard API unavailable — key shown below.';
              }
            } catch (err) {
              if (fb) fb.textContent = 'Error: ' + (err && err.message ? err.message : String(err));
            }
          };

          window.toggleRevealBridgeKey = async function toggleRevealBridgeKey() {
            const box = document.getElementById('bridgeKeyRevealBox');
            const btn = document.getElementById('toggleBridgeKeyBtn');
            const fb = document.getElementById('bridgeKeyFeedback');
            if (!box || !btn) return;
            if (box.style.display !== 'none') {
              box.style.display = 'none';
              box.textContent = '';
              revealedKey = null;
              btn.textContent = 'Show Key';
              return;
            }
            try {
              const res = await fetch('/api/bridge-key/reveal', { method: 'POST' });
              const data = await res.json();
              if (!res.ok || !data.accessKey) throw new Error(data.error || 'Failed to reveal key');
              revealedKey = data.accessKey;
              box.textContent = revealedKey;
              box.style.display = 'block';
              btn.textContent = 'Hide Key';
              if (fb) fb.textContent = 'Source: ' + data.source + ' (' + data.fingerprint + ')';
            } catch (err) {
              if (fb) fb.textContent = 'Error: ' + (err && err.message ? err.message : String(err));
            }
          };

          window.rotateBridgeAccessKey = async function rotateBridgeAccessKey() {
            const fb = document.getElementById('bridgeKeyFeedback');
            const box = document.getElementById('bridgeKeyRevealBox');
            const btn = document.getElementById('toggleBridgeKeyBtn');
            if (fb) fb.textContent = 'Rotating machine PQC key…';
            try {
              const res = await fetch('/api/bridge-key/rotate', { method: 'POST' });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Rotation failed');
              if (box) { box.style.display = 'none'; box.textContent = ''; }
              if (btn) btn.textContent = 'Show Key';
              revealedKey = null;
              if (fb) fb.textContent = 'Rotated to epoch ' + data.epoch + ' (' + data.machineFingerprint + ').' + (data.overriddenBy ? ' Note: active key is still overridden by ' + data.overriddenBy + '.' : '');
              loadBridgeKeyStatus();
            } catch (err) {
              if (fb) fb.textContent = 'Error: ' + (err && err.message ? err.message : String(err));
            }
          };

          if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', loadBridgeKeyStatus);
          } else {
            loadBridgeKeyStatus();
          }
        })();
      </script>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Claude Code CLI Interception</h2>
            <p class="muted">
              Intercept Anthropic's official <code>claude</code> CLI across the entire system.
              Transparently replace Claude Code's internal models with your selected Local Router models.
            </p>
          </div>
          <div class="muted" id="claudeProxyStatus">Not checked</div>
        </div>
        <div style="margin-top:14px;">
          <label style="display:inline-flex;align-items:center;gap:10px;font-weight:bold;cursor:pointer;font-size:15px;">
            <input type="checkbox" id="claudeProxyToggle" onchange="toggleClaudeProxy()" style="width:18px;height:18px;">
            Enable Claude Code proxy interception
          </label>
        </div>
        <div id="claudeConfigFields" style="margin-top:16px; display:none;">
          <p class="muted" style="margin-bottom:14px;line-height:1.5;">
            Select which active Local Router model replaces each internal Claude Code model slot.
            Options include all currently toggled models and your configured Fallback Routes.
          </p>

          <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(320px, 1fr));gap:16px;">
            <!-- 1. Default -->
            <div class="form-group" style="background:var(--surface-soft);padding:14px;border:1px solid var(--border);border-radius:8px;">
              <label for="claudeModelDefault" style="display:flex;justify-content:space-between;align-items:center;">
                <span>Default Model Slot</span>
                <span class="pill catalog">default</span>
              </label>
              <p class="muted" style="font-size:12px;margin:2px 0 8px;">Used for general CLI prompts when no explicit <code>--model</code> is given.</p>
              <select id="claudeModelDefault" class="agent-model-select" onchange="saveClaudeAgentConfig()">
                <option value="">Loading models...</option>
              </select>
            </div>

            <!-- 2. Opus (1M context) -->
            <div class="form-group" style="background:var(--surface-soft);padding:14px;border:1px solid var(--border);border-radius:8px;">
              <label for="claudeModelOpus1m" style="display:flex;justify-content:space-between;align-items:center;">
                <span>Opus (1M context)</span>
                <span class="pill catalog">claude-opus-*</span>
              </label>
              <p class="muted" style="font-size:12px;margin:2px 0 8px;">Triggered for deep reasoning and massive multi-file codebase operations.</p>
              <select id="claudeModelOpus1m" class="agent-model-select" onchange="saveClaudeAgentConfig()">
                <option value="">Loading models...</option>
              </select>
            </div>

            <!-- 3. Sonnet -->
            <div class="form-group" style="background:var(--surface-soft);padding:14px;border:1px solid var(--border);border-radius:8px;">
              <label for="claudeModelSonnet" style="display:flex;justify-content:space-between;align-items:center;">
                <span>Sonnet</span>
                <span class="pill catalog">claude-sonnet-*</span>
              </label>
              <p class="muted" style="font-size:12px;margin:2px 0 8px;">Standard daily coding, multi-turn pair programming, and planning.</p>
              <select id="claudeModelSonnet" class="agent-model-select" onchange="saveClaudeAgentConfig()">
                <option value="">Loading models...</option>
              </select>
            </div>

            <!-- 4. Sonnet 5 (1M context) -->
            <div class="form-group" style="background:var(--surface-soft);padding:14px;border:1px solid var(--border);border-radius:8px;">
              <label for="claudeModelSonnet5_1m" style="display:flex;justify-content:space-between;align-items:center;">
                <span>Sonnet 5 (1M context)</span>
                <span class="pill catalog">claude-sonnet-5</span>
              </label>
              <p class="muted" style="font-size:12px;margin:2px 0 8px;">Next-generation high-context model for complex agentic workflows.</p>
              <select id="claudeModelSonnet5_1m" class="agent-model-select" onchange="saveClaudeAgentConfig()">
                <option value="">Loading models...</option>
              </select>
            </div>

            <!-- 5. Haiku -->
            <div class="form-group" style="background:var(--surface-soft);padding:14px;border:1px solid var(--border);border-radius:8px;">
              <label for="claudeModelHaiku" style="display:flex;justify-content:space-between;align-items:center;">
                <span>Haiku</span>
                <span class="pill catalog">claude-haiku-*</span>
              </label>
              <p class="muted" style="font-size:12px;margin:2px 0 8px;">High-speed low-cost tasks: git commits, summaries, file triage.</p>
              <select id="claudeModelHaiku" class="agent-model-select" onchange="saveClaudeAgentConfig()">
                <option value="">Loading models...</option>
              </select>
            </div>
          </div>

          <div class="button-row" style="margin-top:16px;">
            <button onclick="saveClaudeAgentConfig()">Save Configuration</button>
            <button class="button-secondary" onclick="resetClaudeAgentConfigToDefault()">Reset All to System Fallback Chain</button>
            <button class="button-secondary" id="claudeTestBtn" onclick="verifyHarness('claude')">Test Proxy Endpoint</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Codex CLI Interception</h2>
            <p class="muted">
              Route OpenAI's <code>codex</code> CLI through the loopback Responses shim. Local Router writes a managed
              provider table in <code>~/.codex/config.toml</code> and a <code>local-router</code> profile; the
              <code>bin/codex</code> shim selects that profile automatically.
            </p>
          </div>
          <div class="muted" id="codexProxyStatus">Not checked</div>
        </div>
        <div style="margin-top:14px;">
          <label style="display:inline-flex;align-items:center;gap:10px;font-weight:bold;cursor:pointer;font-size:15px;">
            <input type="checkbox" id="codexProxyToggle" onchange="toggleCodexProxy()" style="width:18px;height:18px;">
            Enable Codex proxy interception
          </label>
        </div>
        <div id="codexConfigFields" style="margin-top:16px; display:none;">
          <div class="form-group" style="background:var(--surface-soft);padding:14px;border:1px solid var(--border);border-radius:8px;max-width:520px;">
            <label for="codexModelSelect">Model for the Codex profile</label>
            <p class="muted" style="font-size:12px;margin:2px 0 8px;">
              Written to <code>model</code> in <code>~/.codex/local-router.config.toml</code>. Codex has a single model
              slot, so every <code>codex</code> run through the profile asks Local Router for this model.
            </p>
            <select id="codexModelSelect" class="agent-model-select" onchange="saveCodexAgentConfig()">
              <option value="">Loading models...</option>
            </select>
          </div>

          <div style="margin-top:14px;background:var(--surface-soft);padding:12px 16px;border-radius:6px;border:1px solid var(--border);font-size:12px;line-height:1.7;">
            <div>Provider: <code>local-router</code> &middot; wire API: <code>responses</code> &middot; base URL: <code>http://127.0.0.1:11434/v1</code></div>
            <div>Profile: <code>~/.codex/local-router.config.toml</code> &middot; config: <code>~/.codex/config.toml</code> (managed block only)</div>
            <div>Launch: <code>codex --profile local-router</code> &mdash; the <code>bin/codex</code> shim adds the flag for you</div>
          </div>

          <div class="button-row" style="margin-top:16px;">
            <button onclick="saveCodexAgentConfig()">Save Codex Configuration</button>
            <button class="button-secondary" onclick="resetCodexAgentConfigToDefault()">Reset to System Fallback Chain</button>
            <button class="button-secondary" id="codexTestBtn" onclick="verifyHarness('codex')">Test Responses Endpoint</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Hermes Agent Interception</h2>
            <p class="muted">
              Register Local Router inside Hermes Agent&apos;s <code>config.yaml</code> (and optionally sync all
              <code>context-*</code> and <code>consolidate-*</code> profiles to route through port 11434).
            </p>
          </div>
          <div class="muted" id="hermesProxyStatus">Not checked</div>
        </div>
        <div style="margin-top:14px;">
          <label style="display:inline-flex;align-items:center;gap:10px;font-weight:bold;cursor:pointer;font-size:15px;">
            <input type="checkbox" id="hermesProxyToggle" onchange="toggleHermesProxy()" style="width:18px;height:18px;">
            Enable Hermes Local Router provider wiring
          </label>
        </div>
        <div id="hermesConfigFields" style="margin-top:16px; display:none;">
          <div class="form-group" style="background:var(--surface-soft);padding:14px;border:1px solid var(--border);border-radius:8px;max-width:520px;">
            <label for="hermesModelSelect">Model for Hermes Local Router provider</label>
            <p class="muted" style="font-size:12px;margin:2px 0 8px;">
              Written into <code>providers.local-router</code> in Hermes <code>config.yaml</code> and context profiles.
            </p>
            <select id="hermesModelSelect" class="agent-model-select" onchange="saveHermesAgentConfig()">
              <option value="">Loading models...</option>
            </select>
            <label style="display:inline-flex;align-items:center;gap:8px;margin-top:10px;font-size:13px;cursor:pointer;">
              <input type="checkbox" id="hermesSyncProfilesToggle" onchange="saveHermesAgentConfig()" checked>
              Sync <code>context-*</code> &amp; <code>consolidate-*</code> profiles automatically
            </label>
          </div>
          <div class="button-row" style="margin-top:16px;">
            <button onclick="saveHermesAgentConfig()">Save Hermes Configuration</button>
            <button class="button-secondary" onclick="resetHermesAgentConfigToDefault()">Reset to System Fallback Chain</button>
            <button class="button-secondary" id="hermesTestBtn" onclick="verifyHarness('hermes')">Test Chat Endpoint</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>pi CLI Interception</h2>
            <p class="muted">
              Manage the <code>local-router</code> provider inside <code>~/.pi/agent/models.json</code> so
              <code>pi --model local-router/fallback-models</code> resolves cleanly on every host.
            </p>
          </div>
          <div class="muted" id="piProxyStatus">Not checked</div>
        </div>
        <div style="margin-top:14px;">
          <label style="display:inline-flex;align-items:center;gap:10px;font-weight:bold;cursor:pointer;font-size:15px;">
            <input type="checkbox" id="piProxyToggle" onchange="togglePiProxy()" style="width:18px;height:18px;">
            Enable pi CLI Local Router provider
          </label>
        </div>
        <div id="piConfigFields" style="margin-top:16px; display:none;">
          <div class="form-group" style="background:var(--surface-soft);padding:14px;border:1px solid var(--border);border-radius:8px;max-width:520px;">
            <label for="piModelSelect">Default model for pi Local Router provider</label>
            <p class="muted" style="font-size:12px;margin:2px 0 8px;">
              Written into <code>providers[&quot;local-router&quot;]</code> in <code>~/.pi/agent/models.json</code>.
            </p>
            <select id="piModelSelect" class="agent-model-select" onchange="savePiAgentConfig()">
              <option value="">Loading models...</option>
            </select>
          </div>
          <div class="button-row" style="margin-top:16px;">
            <button onclick="savePiAgentConfig()">Save pi Configuration</button>
            <button class="button-secondary" onclick="resetPiAgentConfigToDefault()">Reset to System Fallback Chain</button>
            <button class="button-secondary" id="piTestBtn" onclick="verifyHarness('pi')">Test Chat Endpoint</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>System-Wide Interception Hook</h2>
            <p class="muted">
              How Local Router keeps <code>claude</code> and <code>codex</code> pointed at port 11434 everywhere on the system.
            </p>
          </div>
          <div class="muted" id="envSyncStatus">Not checked</div>
        </div>
        <div style="margin-top:12px;font-size:13px;line-height:1.6;">
          <div style="background:var(--surface-soft);padding:12px 16px;border-radius:6px;border:1px solid var(--border);margin-bottom:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <strong>Active Environment Interceptors:</strong>
              <button class="button-secondary" onclick="syncAgentEnv()" style="padding:2px 10px;font-size:12px;">Re-sync Environment</button>
            </div>
            <ul style="margin:6px 0 0 18px;padding:0;">
              <li><code>ANTHROPIC_BASE_URL="http://127.0.0.1:11434"</code> + <code>ANTHROPIC_AUTH_TOKEN="local-router"</code> (Windows User environment &amp; WSL <code>~/.config/local-router/env.sh</code>)</li>
              <li><code>OPENAI_BASE_URL="http://127.0.0.1:11434/v1"</code> + <code>OPENAI_API_KEY="local-router"</code> (same stores; also used by scripts and OpenAI-compatible tools)</li>
              <li>CLI shims: <code>bin/claude.cmd</code> &amp; <code>bin/claude</code> (Claude Code), <code>bin/codex.cmd</code> &amp; <code>bin/codex</code> (Codex profile selector)</li>
            </ul>
          </div>
          <div class="endpoint-help">
            <details>
              <summary>CLI Verification Commands</summary>
              <div style="margin-top:8px;">
                <p>Verify the active endpoint inside each harness:</p>
                <pre style="background:var(--log-bg);color:var(--log-text);padding:10px;border-radius:6px;font-size:12px;overflow-x:auto;">claude /status
codex --profile local-router
codex exec --profile local-router "say OK"</pre>
                <p style="margin-top:8px;">Test the raw wire shapes Local Router proxies:</p>
                <pre style="background:var(--log-bg);color:var(--log-text);padding:10px;border-radius:6px;font-size:12px;overflow-x:auto;">curl http://127.0.0.1:11434/v1/messages \\
  -H "Content-Type: application/json" \\
  -d '{"model":"claude-3-7-sonnet-20250219","max_tokens":100,"messages":[{"role":"user","content":"Hello"}]}'

curl http://127.0.0.1:11434/v1/responses \\
  -H "Content-Type: application/json" \\
  -d '{"model":"local-router/fallback-models","input":"Hello","max_output_tokens":64}'</pre>
              </div>
            </details>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Agent Ecosystem &amp; CLI Shims</h2>
            <p class="muted">
              Unified agent proxy architecture for developer tooling (similar to <code>fcc-server</code> and <code>unsloth start {claude / codex}</code>).
            </p>
          </div>
          <span class="pill custom">Extensible</span>
        </div>
        <div style="margin-top:12px;font-size:13px;line-height:1.6;color:var(--muted);">
          <p>
            Local Router provides drop-in shims for both OpenAI-compatible and Anthropic-compatible coding agents:
          </p>
          <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(220px, 1fr));gap:10px;margin-top:10px;">
            <div style="padding:10px;border:1px solid var(--border);border-radius:6px;background:var(--surface-raised);">
              <strong style="color:var(--text);">Claude Code</strong>
              <div style="font-size:12px;">Endpoint: <code>/v1/messages</code></div>
              <div style="font-size:12px;color:var(--success-text);">Env + shim + 5 remappable slots</div>
            </div>
            <div style="padding:10px;border:1px solid var(--border);border-radius:6px;background:var(--surface-raised);">
              <strong style="color:var(--text);">Codex CLI</strong>
              <div style="font-size:12px;">Endpoint: <code>/v1/responses</code></div>
              <div style="font-size:12px;color:var(--success-text);">Managed provider + <code>local-router</code> profile</div>
            </div>
            <div style="padding:10px;border:1px solid var(--border);border-radius:6px;background:var(--surface-raised);">
              <strong style="color:var(--text);">Cursor / Copilot</strong>
              <div style="font-size:12px;">Endpoint: <code>/chat/completions</code></div>
              <div style="font-size:12px;color:var(--primary);">Auto bridge supported</div>
            </div>
          </div>
        </div>
      </div>
`;
  return renderLayout('Agents', body, params);
}

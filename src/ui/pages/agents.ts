import { renderLayout } from './layout';

export function renderAgentsPage(params: {
  defaultFallbackModelsText: string;
}): string {
  const body = `
      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Harness Readiness &amp; Inference Shimming</h2>
            <p class="muted">
              Live wiring and Local Router inference shimming toggles for all 4 managed agent harnesses: <strong>Claude Code</strong> (<code>/v1/messages</code>),
              <strong>Codex CLI</strong> (<code>/v1/responses</code>), <strong>Hermes Agent</strong>, and <strong>pi CLI</strong> (<code>/v1/chat/completions</code>).
              Turn any harness <strong>OFF</strong> to use its native subscription directly (ChatGPT/Codex, Claude Pro/Max, etc.) without loopback env hijacking.
            </p>
          </div>
          <div class="muted" id="harnessStatusStamp">Checking wiring&hellip;</div>
        </div>

        <div id="harnessStatusRows" style="margin-top:14px;">
          <div class="harness-row" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 14px;border:1px solid var(--border);border-radius:8px;background:var(--surface-soft);margin-bottom:10px;">
            <div style="min-width:190px;">
              <strong>Claude Code</strong>
              <div class="muted" style="font-size:12px;"><code>claude</code> &rarr; <code>POST /v1/messages</code></div>
            </div>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;cursor:pointer;margin:0;" title="Turn Local Router inference shimming ON or OFF for Claude Code">
              <input type="checkbox" id="claudeQuickShimToggle" onchange="quickToggleHarnessShim('claude', this.checked)" style="width:15px;height:15px;">
              Shim
            </label>
            <div style="font-size:12px;"><span class="muted">CLI</span> <span id="claudeCliState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Interception</span> <span id="claudeInterceptState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Env</span> <span id="claudeEnvState">checking&hellip;</span></div>
            <div style="font-size:12px;flex:1;min-width:180px;" id="claudeProbeState"><span class="muted">Not probed yet</span></div>
            <button class="button-secondary" id="claudeProbeBtn" onclick="verifyHarness('claude')" style="padding:4px 12px;" title="Send a 16-token live request through the active fallback chain">Verify messages</button>
          </div>

          <div class="harness-row" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 14px;border:1px solid var(--border);border-radius:8px;background:var(--surface-soft);margin-bottom:10px;">
            <div style="min-width:190px;">
              <strong>Codex CLI</strong>
              <div class="muted" style="font-size:12px;"><code>codex</code> &rarr; <code>POST /v1/responses</code></div>
            </div>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;cursor:pointer;margin:0;" title="Turn Local Router inference shimming ON or OFF for Codex CLI (turn OFF to use native ChatGPT/Codex subscription)">
              <input type="checkbox" id="codexQuickShimToggle" onchange="quickToggleHarnessShim('codex', this.checked)" style="width:15px;height:15px;">
              Shim
            </label>
            <div style="font-size:12px;"><span class="muted">CLI</span> <span id="codexCliState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Interception</span> <span id="codexInterceptState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Env</span> <span id="codexEnvState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Config</span> <span id="codexConfigState">checking&hellip;</span></div>
            <div style="font-size:12px;flex:1;min-width:180px;" id="codexProbeState"><span class="muted">Not probed yet</span></div>
            <button class="button-secondary" id="codexProbeBtn" onclick="verifyHarness('codex')" style="padding:4px 12px;" title="Send a 16-token live request through the active fallback chain">Verify responses</button>
          </div>
          <div id="codexUnmanagedWarning" class="routing-info-box" style="display:none;margin:-4px 0 10px;border-color:#d97706;font-size:12px;"></div>

          <div class="harness-row" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 14px;border:1px solid var(--border);border-radius:8px;background:var(--surface-soft);margin-bottom:10px;">
            <div style="min-width:190px;">
              <strong>Hermes Agent</strong>
              <div class="muted" style="font-size:12px;"><code>hermes</code> &rarr; <code>POST /v1/chat/completions</code></div>
            </div>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;cursor:pointer;margin:0;" title="Turn Local Router provider wiring ON or OFF for Hermes Agent">
              <input type="checkbox" id="hermesQuickShimToggle" onchange="quickToggleHarnessShim('hermes', this.checked)" style="width:15px;height:15px;">
              Shim
            </label>
            <div style="font-size:12px;"><span class="muted">CLI</span> <span id="hermesCliState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Interception</span> <span id="hermesInterceptState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Config</span> <span id="hermesConfigState">checking&hellip;</span></div>
            <div style="font-size:12px;flex:1;min-width:180px;" id="hermesProbeState"><span class="muted">Not probed yet</span></div>
            <button class="button-secondary" id="hermesProbeBtn" onclick="verifyHarness('hermes')" style="padding:4px 12px;" title="Send a 16-token live request through the active fallback chain">Verify chat</button>
          </div>

          <div class="harness-row" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 14px;border:1px solid var(--border);border-radius:8px;background:var(--surface-soft);">
            <div style="min-width:190px;">
              <strong>pi CLI</strong>
              <div class="muted" style="font-size:12px;"><code>pi</code> &rarr; <code>POST /v1/chat/completions</code></div>
            </div>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;cursor:pointer;margin:0;" title="Turn Local Router provider wiring ON or OFF for pi CLI">
              <input type="checkbox" id="piQuickShimToggle" onchange="quickToggleHarnessShim('pi', this.checked)" style="width:15px;height:15px;">
              Shim
            </label>
            <div style="font-size:12px;"><span class="muted">CLI</span> <span id="piCliState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Interception</span> <span id="piInterceptState">checking&hellip;</span></div>
            <div style="font-size:12px;"><span class="muted">Config</span> <span id="piConfigState">checking&hellip;</span></div>
            <div style="font-size:12px;flex:1;min-width:180px;" id="piProbeState"><span class="muted">Not probed yet</span></div>
            <button class="button-secondary" id="piProbeBtn" onclick="verifyHarness('pi')" style="padding:4px 12px;" title="Send a 16-token live request through the active fallback chain">Verify chat</button>
          </div>
        </div>
        <p class="muted" style="font-size:12px;margin:10px 0 0;line-height:1.5;">
          <strong>Verify</strong> sends one 16-token request through your active fallback chain to prove end-to-end wire compatibility; readiness checks alone cost nothing.
        </p>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h3 style="margin:0 0 4px;">Remote Agents &amp; Bridge</h3>
            <div id="agentsBridgeSummary" class="muted" style="font-size:12px;">Checking local &amp; remote bridge status&hellip;</div>
          </div>
          <div class="button-row" style="margin:0;">
            <a class="button-secondary" href="/config/account#acctHostedInferenceGuide" style="text-decoration:none;padding:6px 12px;border-radius:4px;font-size:13px;">API Keys (<code>lrk_</code> / Teams)</a>
            <a class="button-secondary" href="/config/account#acctConnectionsCard" style="text-decoration:none;padding:6px 12px;border-radius:4px;font-size:13px;">Manage Bridge &amp; Tunnel &rarr;</a>
          </div>
        </div>
      </div>

      <script>
        (function initAgentsBridgeSummary() {
          async function loadSummary() {
            var el = document.getElementById('agentsBridgeSummary');
            if (!el) return;
            try {
              var res = await fetch('/api/bridge/status');
              if (!res.ok) throw new Error('HTTP ' + res.status);
              var b = await res.json();
              var remoteState = b.running
                ? ('Bridge running (' + b.mode + (b.publicUrl ? ' · ' + b.publicUrl : '') + ')')
                : 'Localhost only (http://127.0.0.1:11434/v1 · remote bridge stopped)';
              el.textContent = remoteState + ' — manage account lrk_ keys, team sub-keys, and Cloudflared tunnel controls on Account & Machines.';
            } catch {
              el.textContent = 'Local apps connect to http://127.0.0.1:11434/v1. Manage remote HTTPS keys and Cloudflared tunnel on Account & Machines.';
            }
          }
          if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', loadSummary);
          } else {
            loadSummary();
          }
        })();
      </script>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Claude Code CLI</h2>
            <p class="muted">Route Anthropic&apos;s <code>claude</code> CLI through port 11434 and remap each internal Claude model slot to any served model or fallback chain.</p>
          </div>
          <div class="muted" id="claudeProxyStatus">Not checked</div>
        </div>
        <div style="margin-top:12px;">
          <label style="display:inline-flex;align-items:center;gap:10px;font-weight:bold;cursor:pointer;font-size:15px;">
            <input type="checkbox" id="claudeProxyToggle" onchange="toggleClaudeProxy()" style="width:18px;height:18px;">
            Enable Claude Code proxy interception
          </label>
        </div>
        <div id="claudeConfigFields" style="margin-top:14px; display:none;">
          <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(280px, 1fr));gap:12px;">
            <div class="form-group" style="background:var(--surface-soft);padding:12px;border:1px solid var(--border);border-radius:8px;margin-bottom:0;">
              <label for="claudeModelDefault" style="display:flex;justify-content:space-between;align-items:center;">
                <span>Default Slot</span>
                <span class="pill catalog">default</span>
              </label>
              <p class="muted" style="font-size:12px;margin:2px 0 8px;">General prompts without an explicit <code>--model</code>.</p>
              <select id="claudeModelDefault" class="agent-model-select" onchange="saveClaudeAgentConfig()">
                <option value="">Loading models...</option>
              </select>
            </div>

            <div class="form-group" style="background:var(--surface-soft);padding:12px;border:1px solid var(--border);border-radius:8px;margin-bottom:0;">
              <label for="claudeModelOpus1m" style="display:flex;justify-content:space-between;align-items:center;">
                <span>Opus (1M)</span>
                <span class="pill catalog">claude-opus-*</span>
              </label>
              <p class="muted" style="font-size:12px;margin:2px 0 8px;">Deep reasoning and large multi-file work.</p>
              <select id="claudeModelOpus1m" class="agent-model-select" onchange="saveClaudeAgentConfig()">
                <option value="">Loading models...</option>
              </select>
            </div>

            <div class="form-group" style="background:var(--surface-soft);padding:12px;border:1px solid var(--border);border-radius:8px;margin-bottom:0;">
              <label for="claudeModelSonnet" style="display:flex;justify-content:space-between;align-items:center;">
                <span>Sonnet</span>
                <span class="pill catalog">claude-sonnet-*</span>
              </label>
              <p class="muted" style="font-size:12px;margin:2px 0 8px;">Daily coding, pair programming, and planning.</p>
              <select id="claudeModelSonnet" class="agent-model-select" onchange="saveClaudeAgentConfig()">
                <option value="">Loading models...</option>
              </select>
            </div>

            <div class="form-group" style="background:var(--surface-soft);padding:12px;border:1px solid var(--border);border-radius:8px;margin-bottom:0;">
              <label for="claudeModelSonnet5_1m" style="display:flex;justify-content:space-between;align-items:center;">
                <span>Sonnet 5 (1M)</span>
                <span class="pill catalog">claude-sonnet-5</span>
              </label>
              <p class="muted" style="font-size:12px;margin:2px 0 8px;">High-context agentic workflows.</p>
              <select id="claudeModelSonnet5_1m" class="agent-model-select" onchange="saveClaudeAgentConfig()">
                <option value="">Loading models...</option>
              </select>
            </div>

            <div class="form-group" style="background:var(--surface-soft);padding:12px;border:1px solid var(--border);border-radius:8px;margin-bottom:0;">
              <label for="claudeModelHaiku" style="display:flex;justify-content:space-between;align-items:center;">
                <span>Haiku</span>
                <span class="pill catalog">claude-haiku-*</span>
              </label>
              <p class="muted" style="font-size:12px;margin:2px 0 8px;">Fast, low-cost commits, summaries, and triage.</p>
              <select id="claudeModelHaiku" class="agent-model-select" onchange="saveClaudeAgentConfig()">
                <option value="">Loading models...</option>
              </select>
            </div>
          </div>

          <div class="button-row" style="margin-top:14px;align-items:center;">
            <button class="button-secondary" onclick="resetClaudeAgentConfigToDefault()">Reset All to Fallback Chain</button>
            <span class="muted" style="font-size:12px;">Slot selections save automatically.</span>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Codex CLI</h2>
            <p class="muted">
              Route OpenAI&apos;s <code>codex</code> CLI through the loopback Responses shim via a managed <code>local-router</code> profile in <code>~/.codex/config.toml</code> (launched automatically by <code>bin/codex</code> or <code>codex --profile local-router</code>).
            </p>
          </div>
          <div class="muted" id="codexProxyStatus">Not checked</div>
        </div>
        <div style="margin-top:12px;">
          <label style="display:inline-flex;align-items:center;gap:10px;font-weight:bold;cursor:pointer;font-size:15px;">
            <input type="checkbox" id="codexProxyToggle" onchange="toggleCodexProxy()" style="width:18px;height:18px;">
            Enable Codex proxy interception
          </label>
        </div>
        <div id="codexConfigFields" style="margin-top:14px; display:none;">
          <div class="form-group" style="background:var(--surface-soft);padding:12px;border:1px solid var(--border);border-radius:8px;max-width:520px;margin-bottom:0;">
            <label for="codexModelSelect">Codex Profile Model</label>
            <p class="muted" style="font-size:12px;margin:2px 0 8px;">Written to <code>~/.codex/local-router.config.toml</code> (<code>wire_api = responses</code>, <code>http://127.0.0.1:11434/v1</code>).</p>
            <select id="codexModelSelect" class="agent-model-select" onchange="saveCodexAgentConfig()">
              <option value="">Loading models...</option>
            </select>
          </div>
          <div class="button-row" style="margin-top:12px;align-items:center;">
            <button class="button-secondary" onclick="resetCodexAgentConfigToDefault()">Reset to Fallback Chain</button>
            <span class="muted" style="font-size:12px;">Saves automatically on change.</span>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Hermes Agent</h2>
            <p class="muted">Register Local Router inside Hermes Agent&apos;s <code>config.yaml</code> (and optionally sync <code>context-*</code> / <code>consolidate-*</code> profiles).</p>
          </div>
          <div class="muted" id="hermesProxyStatus">Not checked</div>
        </div>
        <div style="margin-top:12px;">
          <label style="display:inline-flex;align-items:center;gap:10px;font-weight:bold;cursor:pointer;font-size:15px;">
            <input type="checkbox" id="hermesProxyToggle" onchange="toggleHermesProxy()" style="width:18px;height:18px;">
            Enable Hermes Local Router provider wiring
          </label>
        </div>
        <div id="hermesConfigFields" style="margin-top:14px; display:none;">
          <div class="form-group" style="background:var(--surface-soft);padding:12px;border:1px solid var(--border);border-radius:8px;max-width:520px;margin-bottom:0;">
            <label for="hermesModelSelect">Hermes Model</label>
            <p class="muted" style="font-size:12px;margin:2px 0 8px;">Written into <code>providers.local-router</code> in Hermes <code>config.yaml</code>.</p>
            <select id="hermesModelSelect" class="agent-model-select" onchange="saveHermesAgentConfig()">
              <option value="">Loading models...</option>
            </select>
            <label style="display:inline-flex;align-items:center;gap:8px;margin-top:10px;font-size:13px;cursor:pointer;">
              <input type="checkbox" id="hermesSyncProfilesToggle" onchange="saveHermesAgentConfig()" checked style="width:auto;">
              Sync <code>context-*</code> &amp; <code>consolidate-*</code> profiles automatically
            </label>
          </div>
          <div class="button-row" style="margin-top:12px;align-items:center;">
            <button class="button-secondary" onclick="resetHermesAgentConfigToDefault()">Reset to Fallback Chain</button>
            <span class="muted" style="font-size:12px;">Saves automatically on change.</span>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>pi CLI</h2>
            <p class="muted">Manage the <code>local-router</code> provider inside <code>~/.pi/agent/models.json</code> so <code>pi --model local-router/fallback-models</code> resolves cleanly.</p>
          </div>
          <div class="muted" id="piProxyStatus">Not checked</div>
        </div>
        <div style="margin-top:12px;">
          <label style="display:inline-flex;align-items:center;gap:10px;font-weight:bold;cursor:pointer;font-size:15px;">
            <input type="checkbox" id="piProxyToggle" onchange="togglePiProxy()" style="width:18px;height:18px;">
            Enable pi CLI Local Router provider
          </label>
        </div>
        <div id="piConfigFields" style="margin-top:14px; display:none;">
          <div class="form-group" style="background:var(--surface-soft);padding:12px;border:1px solid var(--border);border-radius:8px;max-width:520px;margin-bottom:0;">
            <label for="piModelSelect">Default pi Model</label>
            <p class="muted" style="font-size:12px;margin:2px 0 8px;">Written into <code>providers[&quot;local-router&quot;]</code> in <code>~/.pi/agent/models.json</code>.</p>
            <select id="piModelSelect" class="agent-model-select" onchange="savePiAgentConfig()">
              <option value="">Loading models...</option>
            </select>
          </div>
          <div class="button-row" style="margin-top:12px;align-items:center;">
            <button class="button-secondary" onclick="resetPiAgentConfigToDefault()">Reset to Fallback Chain</button>
            <span class="muted" style="font-size:12px;">Saves automatically on change.</span>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Environment &amp; CLI Shims</h2>
            <p class="muted">Keeps local agent CLIs pointed at <code>http://127.0.0.1:11434</code> across macOS, Linux/WSL, and Windows.</p>
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            <div class="muted" id="envSyncStatus">Not checked</div>
            <button class="button-secondary" onclick="syncAgentEnv()" style="padding:5px 10px;font-size:12px;" title="Rewrite managed environment exports and CLI shims for this host">Re-sync Environment</button>
          </div>
        </div>
        <details class="endpoint-help" style="margin:12px 0 0;">
          <summary>Managed environment variables, per-harness toggling &amp; CLI verification commands</summary>
          <ul style="margin:8px 0 10px 18px;padding:0;font-size:12px;line-height:1.6;">
            <li><strong>Claude Code (when ON):</strong> <code>ANTHROPIC_BASE_URL="http://127.0.0.1:11434"</code> + <code>ANTHROPIC_AUTH_TOKEN="local-router"</code>. When <strong>OFF</strong>, removed from <code>env.sh</code> / User env and scrubbed inside the <code>claude</code> shim so native Claude subscriptions work immediately.</li>
            <li><strong>Codex CLI (when ON):</strong> <code>OPENAI_BASE_URL="http://127.0.0.1:11434/v1"</code> + <code>OPENAI_API_KEY="local-router"</code> + managed <code>~/.codex/local-router.config.toml</code>. When <strong>OFF</strong>, removed from <code>env.sh</code> / User env and scrubbed inside the <code>codex</code> shim so native ChatGPT/Codex subscriptions work immediately.</li>
            <li><strong>One-shot shell bypass:</strong> set <code>LOCAL_ROUTER_NO_SHIM=1</code>, <code>LOCAL_ROUTER_BYPASS_CODEX=1</code>, or <code>LOCAL_ROUTER_BYPASS_CLAUDE=1</code> for a single command without changing saved settings.</li>
          </ul>
          <pre style="background:var(--log-bg);color:var(--log-text);padding:10px;border-radius:6px;font-size:12px;overflow-x:auto;">localrouter agents status
localrouter agents disable codex     # use native ChatGPT/Codex subscription
localrouter agents enable codex      # route Codex through local-router/fallback-models
claude /status
codex exec --profile local-router "say OK"</pre>
        </details>
      </div>
`;
  return renderLayout('Agents', body, params);
}

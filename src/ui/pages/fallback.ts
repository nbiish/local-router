import { renderLayout } from './layout';
import { routerSettingsLocation } from '../../config-persistence';
import { describeConfigLocation } from '../../config-paths';

/** Paths are operator-controlled, so they are escaped before entering the page. */
function escapePathText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function renderFallbackPage(params: {
  defaultFallbackModelsText: string;
}): string {
  const chainConfig = escapePathText(describeConfigLocation(routerSettingsLocation()));
  const body = `
      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Fallback Model Routes</h2>
            <p class="muted">Build ordered retry chains (<code>local-router/&lt;chain&gt;</code>) exposed on all OpenAI &amp; Ollama endpoints. <strong>fallback-models</strong> is the automatic safety net when any direct model fails; drag or toggle steps to auto-save.</p>
          </div>
          <div class="muted" id="fallbackCount">Loading fallback routes...</div>
        </div>

        <div class="provider-picker">
          <div class="form-group">
            <label for="fallbackRouteSelect">Fallback Chain</label>
            <select id="fallbackRouteSelect" onchange="selectFallbackRouteToEdit(this.value)"></select>
            <input id="fallbackRouteNewName" type="text" placeholder="new-chain-name" maxlength="128" style="display:none; margin-top:6px;">
            <p class="muted" style="font-size:12px; margin:4px 0 0;">Pick an existing chain to reorder/toggle (auto-saves), or pick <strong>— New chain…</strong> to create one.</p>
          </div>
          <div class="form-group">
            <label for="fallbackModelSearch">Add Model to Chain</label>
            <div style="display:flex; gap:8px; align-items:flex-start;">
              <div class="dropdown-search-container" style="flex:1;">
                <input id="fallbackModelSearch" type="text" placeholder="Search your served models..." autocomplete="off" oninput="filterFallbackModelDropdown()" onfocus="openFallbackModelDropdown()">
                <div id="fallbackModelDropdown" class="dropdown-search-menu"></div>
              </div>
              <button type="button" onclick="addSelectedFallbackCandidate()" style="white-space:nowrap;">+ Add</button>
            </div>
            <p class="muted" style="font-size:12px; margin:4px 0 0;">Shows checked models from <a href="/config/providers">Providers &amp; Models</a> (plus local Ollama). <code>✓</code> marks models already in this chain.</p>
          </div>
        </div>

        <div id="fallbackSubscriptionQuotaBar" class="muted" style="margin-top:10px; padding:8px 12px; border:1px solid var(--border); border-radius:6px; font-size:12px; display:none;"></div>

        <div style="margin-top:14px;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <label style="margin:0;">Chain Order <span class="muted" style="font-weight:normal; font-size:12px;">(drag handle to reorder · checkbox skips without removing · ✕ removes)</span></label>
            <div class="badge-legend" aria-label="Candidate status legend">
              <span class="candidate-status ready">Ready</span>
              <span class="candidate-status no-key">No Key</span>
              <span class="candidate-status unavailable">Disabled / Unavailable</span>
              <span class="candidate-status" style="background:rgba(79,70,229,0.12);color:var(--primary);" title="Provider configured with a rolling subscription usage window">Sub · Xh</span>
              <span class="candidate-status no_key" style="background:#d97706;color:#fff;" title="Temporarily parked until cooldown expires (click Retry Now to test early)">Cooldown</span>
            </div>
          </div>
          <div id="fallbackCandidateList" class="router-candidate-list">
            <div class="router-candidate-empty">No candidates added yet. Search and add models above.</div>
          </div>
        </div>

        <details id="fallbackRawTextDetails" class="endpoint-help" style="margin-top:14px;">
          <summary>Advanced: Edit chain as plain text &amp; storage details</summary>
          <div class="form-group" style="margin-top:8px;">
            <label for="fallbackModelsText">Raw Chain List (one model per line; append <code>disabled</code> to skip)</label>
            <textarea id="fallbackModelsText" style="min-height:90px;" placeholder="wafer-ai-deepseek-v4-pro&#10;openrouter-chain-of-draft&#10;moonshot-kimi-k2.6 disabled" oninput="applyFallbackTextareaToStore()"></textarea>
          </div>
          <p class="muted" style="font-size:12px; margin:4px 0 0;">Authoritative file: <code>${chainConfig}</code> (watched live). Credentials and discovery caches stay in <code>~/.config/local-router</code>. Direct calls (e.g. <code>zenmux-deepseek-v4-pro</code>) try that model first and cascade into <code>local-router/fallback-models</code> on failure.</p>
        </details>

        <div class="button-row" style="margin-top:14px; align-items:center;">
          <button type="button" onclick="saveFallbackRoute()" title="Save a new chain name or apply manual plain-text edits">Save Chain</button>
          <button type="button" class="button-secondary" onclick="configureVSCodePicker()" title="Push updated chain names into VS Code Copilot Chat picker">Refresh VS Code Picker</button>
          <span class="muted" style="font-size:12px;">Drag and toggle edits auto-save immediately.</span>
        </div>

        <div id="fallbackRouteList" class="fallback-route-list">
          <div class="fallback-route-empty">Loading fallback routes...</div>
        </div>
      </div>

      <div class="card" id="cloudSyncCard">
        <div class="catalog-meta">
          <div>
            <h3>Account Fallback Sync (PQC Multi-Device)</h3>
            <p class="muted">Sync your <code>fallback-models</code> order across paired machines using client-side <code>ML-KEM-768</code> + <code>AES-256-GCM</code> (zero plaintext on server; API keys never leave each machine).</p>
          </div>
          <span class="pill catalog" id="fallbackSyncPill">checking&hellip;</span>
        </div>
        <div id="fallbackSplitBrainWarn" class="routing-info-box" style="display:none; margin-top:10px; border-color:#d97706;"></div>
        <div id="fallbackSyncMeta" class="muted" style="font-size:12px; margin-top:8px;">Loading PQC sync status&hellip;</div>
        <div class="button-row" style="margin-top:12px; align-items:center;">
          <button type="button" onclick="triggerFallbackCloudSync('now')" title="Automatically reconcile local and cloud chains using the newest revision">Sync Now</button>
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;margin:0;">
            <input type="checkbox" id="fallbackAutoSyncToggle" onchange="toggleFallbackAutoSync(this.checked)" style="width:auto;"> Auto-sync
          </label>
          <span id="fallbackSyncMsg" class="muted" style="font-size:12px;"></span>
        </div>
        <details id="fallbackManualSyncDetails" class="endpoint-help" style="margin-top:10px;">
          <summary>Manual sync overrides (force push or pull)</summary>
          <div class="button-row" style="margin-top:8px; align-items:center;">
            <button class="button-secondary" type="button" onclick="triggerFallbackCloudSync('push')" title="Overwrite cloud blob with this machine's current chain">Push Local &rarr; Cloud</button>
            <button class="button-secondary" type="button" onclick="triggerFallbackCloudSync('pull')" title="Replace this machine's chain with the latest cloud revision">Pull Cloud &rarr; Local</button>
          </div>
        </details>
      </div>

      <div class="card" id="portableConfigCard">
        <h3>Export &amp; Import Chain JSON</h3>
        <p class="muted">Carry your fallback chain to another machine as a versioned JSON file. Import shows a diff preview before writing; API keys never travel in the file.</p>
        <div class="button-row">
          <button type="button" onclick="exportFallbackConfigBundle()">Export chain</button>
          <label class="button button-secondary" for="fallbackConfigFile" style="cursor:pointer;margin:0;padding:10px 15px;border-radius:4px;font-size:13px;font-weight:normal;">Import chain…</label>
          <input id="fallbackConfigFile" type="file" accept="application/json,.json" style="display:none;" onchange="previewFallbackConfigFile(this)">
        </div>
        <div id="fallbackImportPreview" style="display:none; margin-top:12px; padding:10px 14px; border:1px solid var(--border); border-radius:4px; background:var(--surface-soft);"></div>
        <div id="fallbackImportActions" class="button-row" style="display:none; margin-top:10px;">
          <button type="button" onclick="applyFallbackConfigBundle()">Apply imported chain</button>
          <button type="button" class="button-secondary" onclick="cancelFallbackConfigImport()">Cancel</button>
        </div>
      </div>

      <script>
        async function loadFallbackSyncStatus() {
          var pill = document.getElementById('fallbackSyncPill');
          var meta = document.getElementById('fallbackSyncMeta');
          var toggle = document.getElementById('fallbackAutoSyncToggle');
          var warn = document.getElementById('fallbackSplitBrainWarn');
          var manualDetails = document.getElementById('fallbackManualSyncDetails');
          try {
            var res = await fetch('/api/account/sync/status');
            var data = await res.json().catch(function() { return {}; });
            var acct = data.custody && data.custody.account ? data.custody.account : {};
            var s = data.syncSettings || {};
            if (toggle) toggle.checked = s.autoSync !== false;
            if (pill) {
              pill.textContent = !acct.paired ? 'unpaired' : (!acct.valid ? (acct.reason || 'lease expired') : (s.lastSyncAction || 'ready'));
            }
            var parts = [];
            if (data.fallbackMeta) {
              parts.push('Local rev ' + data.fallbackMeta.revision + ' · ' + data.fallbackMeta.updatedAt + ' · origin ' + data.fallbackMeta.originDeviceId);
            } else {
              parts.push('Local revision: not yet stamped (save once to stamp)');
            }
            if (acct.entitlements) {
              parts.push('Tier: ' + String(acct.tier || 'free').toUpperCase() + ' (' + acct.entitlements.maxDevices + ' devices · ' + acct.entitlements.maxBlobs + ' blobs · ' + Math.round((acct.entitlements.maxBlobBytes || 0) / 1024) + ' KB/blob)');
            }
            if (s.lastSyncAt) {
              parts.push('Last sync: ' + s.lastSyncAt + ' (' + (s.lastSyncAction || 'ok') + (s.lastSyncError ? ': ' + s.lastSyncError : (s.lastSyncDetail ? ': ' + s.lastSyncDetail : '')) + ')');
            }
            if (meta) meta.textContent = parts.join(' — ');
            if (warn) {
              if (data.splitBrain && data.splitBrain.splitBrain) {
                warn.style.display = 'block';
                if (manualDetails) manualDetails.open = true;
                var authTs = data.splitBrain.authoritativeUpdatedAt ? ' · ' + portableEscape(data.splitBrain.authoritativeUpdatedAt) : '';
                var legTs = data.splitBrain.legacyUpdatedAt ? ' · ' + portableEscape(data.splitBrain.legacyUpdatedAt) : '';
                warn.innerHTML = '<strong>Split-brain config detected:</strong> Push Local / Sync Now uses <code>' + portableEscape(data.splitBrain.authoritativePath) + '</code> (' + data.splitBrain.authoritativeSteps + ' steps' + authTs + '), while <code>' + portableEscape(data.splitBrain.legacyPath) + '</code> has ' + data.splitBrain.legacySteps + ' different steps' + legTs + '.';
              } else {
                warn.style.display = 'none';
              }
            }
          } catch (e) {
            if (meta) meta.textContent = 'Sync status unavailable: ' + (e && e.message ? e.message : e);
          }
        }

        async function triggerFallbackCloudSync(action) {
          var msg = document.getElementById('fallbackSyncMsg');
          if (msg) msg.textContent = 'Syncing (' + action + ')…';
          try {
            var res = await fetch('/api/account/sync/' + action, { method: 'POST' });
            var data = await res.json().catch(function() { return {}; });
            if (!res.ok || data.ok === false) {
              if (msg) msg.textContent = data.error || data.reason || ('HTTP ' + res.status);
            } else {
              if (msg) msg.textContent = (data.action || 'ok') + (data.reason ? ' — ' + data.reason : '');
              if (data.action === 'pulled' && typeof loadFallbackRoutes === 'function') {
                await loadFallbackRoutes({ force: true });
              }
            }
            await loadFallbackSyncStatus();
          } catch (e) {
            if (msg) msg.textContent = 'Error: ' + (e && e.message ? e.message : e);
          }
        }

        async function toggleFallbackAutoSync(enabled) {
          await fetch('/api/account/sync/settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ autoSync: Boolean(enabled) })
          }).catch(function() {});
          await loadFallbackSyncStatus();
        }

        async function loadFallbackSubscriptionQuotaBar() {
          var bar = document.getElementById('fallbackSubscriptionQuotaBar');
          if (!bar) return;
          try {
            var res = await fetch('/api/subscription-usage');
            if (!res.ok) return;
            var data = await res.json();
            if (!data || !data.providers) return;
            var parts = [];
            var cop = data.providers['github-copilot'];
            if (cop && cop.installed) {
              parts.push('<strong>Copilot CLI:</strong> ' + (cop.authenticated ? 'signed in (' + portableEscape(cop.accountLabel || 'active') + ') · <code>github-copilot-auto</code> ready' : 'not signed in'));
            }
            var agy = data.providers.antigravity;
            if (agy && agy.installed) {
              var agyText = '<strong>Antigravity CLI:</strong> ' + (agy.authenticated ? 'signed in (' + portableEscape(agy.accountLabel || 'active') + ')' : 'not signed in');
              if (agy.quota && Array.isArray(agy.quota.groups) && agy.quota.groups.length > 0) {
                var groupBits = agy.quota.groups.map(function(g) {
                  var bucketBits = (g.buckets || []).map(function(b) {
                    var pct = Math.round((Number(b.remainingFraction) || 0) * 100);
                    return portableEscape(b.window) + ' ' + pct + '%';
                  }).join(' / ');
                  return portableEscape(g.name) + ' (' + bucketBits + ')';
                }).join(' · ');
                agyText += ' — ' + groupBits;
              }
              parts.push(agyText);
            }
            if (parts.length > 0) {
              bar.innerHTML = '<strong>Subscription CLI Bridges:</strong> ' + parts.join(' &nbsp;|&nbsp; ') + ' <span class="muted">(designate models above via Add Model to Chain)</span>';
              bar.style.display = 'block';
            }
          } catch (e) { /* non-fatal */ }
        }

        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', loadFallbackSyncStatus);
          document.addEventListener('DOMContentLoaded', loadFallbackSubscriptionQuotaBar);
        } else {
          loadFallbackSyncStatus();
          loadFallbackSubscriptionQuotaBar();
        }

        var pendingFallbackConfigText = '';

        function portableEscape(value) {
          return String(value == null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        }

        function portableMessage(text, kind) {
          if (typeof setMessage === 'function') setMessage(text, kind || 'success');
        }

        function portableList(label, values) {
          if (!values || values.length === 0) return '';
          return '<div style="margin:4px 0;"><strong>' + portableEscape(label) + ':</strong> ' +
            values.map(function(v) { return '<code>' + portableEscape(v) + '</code>'; }).join(', ') + '</div>';
        }

        function downloadFallbackConfigBundle(config, filename) {
          var blob = new Blob([config], { type: 'application/json' });
          var url = URL.createObjectURL(blob);
          var anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = filename;
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
          setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
        }

        async function exportFallbackConfigBundle() {
          try {
            var response = await fetch('/api/config/fallback/export');
            var data = await response.json();
            if (!response.ok || !data.success) throw new Error(data.error || 'Export failed');
            downloadFallbackConfigBundle(data.config, data.filename);
            portableMessage('Fallback chain exported to ' + data.filename, 'success');
          } catch (error) {
            portableMessage('Export failed: ' + (error && error.message ? error.message : String(error)), 'error');
          }
        }

        function cancelFallbackConfigImport() {
          pendingFallbackConfigText = '';
          var preview = document.getElementById('fallbackImportPreview');
          var actions = document.getElementById('fallbackImportActions');
          if (preview) { preview.style.display = 'none'; preview.innerHTML = ''; }
          if (actions) actions.style.display = 'none';
        }

        async function previewFallbackConfigFile(input) {
          var file = input.files && input.files[0];
          input.value = '';
          if (!file) return;
          if (file.size > 1024 * 1024) {
            portableMessage('Config file is too large (limit 1 MiB).', 'error');
            return;
          }
          try {
            var text = await file.text();
            var response = await fetch('/api/config/fallback/import', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ config: text, dryRun: true })
            });
            var data = await response.json();
            if (!response.ok || !data.success) {
              portableMessage('Import rejected: ' + (data.error || 'invalid config'), 'error');
              return;
            }
            pendingFallbackConfigText = text;
            var diff = data.diff || {};
            var html = '<strong>Preview — nothing has been written.</strong>' +
              portableList('Added steps', diff.chainAdded) +
              portableList('Removed steps', diff.chainRemoved) +
              portableList('Added routes', diff.routesAdded) +
              portableList('Removed routes', diff.routesRemoved) +
              (diff.orderChanged ? '<div><strong>Step order changed.</strong></div>' : '') +
              '<div class="muted" style="margin-top:6px;">Save the current chain first if you may want to roll back.</div>';
            var preview = document.getElementById('fallbackImportPreview');
            var actions = document.getElementById('fallbackImportActions');
            if (preview) { preview.innerHTML = html; preview.style.display = 'block'; }
            if (actions) actions.style.display = 'flex';
          } catch (error) {
            portableMessage('Import preview failed: ' + (error && error.message ? error.message : String(error)), 'error');
          }
        }

        async function applyFallbackConfigBundle() {
          if (!pendingFallbackConfigText) return;
          try {
            var response = await fetch('/api/config/fallback/import', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ config: pendingFallbackConfigText, dryRun: false })
            });
            var data = await response.json();
            if (!response.ok || !data.success) {
              portableMessage('Import failed: ' + (data.error || 'unknown error'), 'error');
              return;
            }
            portableMessage('Fallback chain imported. Reloading…', 'success');
            setTimeout(function() { window.location.reload(); }, 600);
          } catch (error) {
            portableMessage('Import failed: ' + (error && error.message ? error.message : String(error)), 'error');
          }
        }
      </script>
`;
  return renderLayout('Fallback Routes', body, params);
}

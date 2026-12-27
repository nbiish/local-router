import { renderLayout } from './layout';

export function renderAccountPage(params: {
  defaultFallbackModelsText: string;
}): string {
  const body = `
      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Account &amp; Tied Machines</h2>
            <p class="muted">
              Open-source Local Router always serves on <code>http://localhost:11434</code> with zero sign-up required.
              Sign in with Google, Apple, or Microsoft on <code>local-router.com</code> to bind this machine via PQC
              (<code>ML-KEM-768</code> + <code>ML-DSA-65</code> + <code>SHA3-256</code>), manage your tied machines across
              Free / Pro / Business limits, and unlock managed <code>https://inference.local-router.com/v1</code> routing.
            </p>
          </div>
          <span class="pill catalog" id="acctTierPill">checking&hellip;</span>
        </div>
        <div class="button-row" style="margin-top:10px;gap:6px;flex-wrap:wrap;" aria-label="Account page sections">
          <a class="button-secondary" href="#acctTeamsCard" style="text-decoration:none;padding:5px 10px;border-radius:999px;font-size:12px;">Teams &amp; Sub-Keys</a>
          <a class="button-secondary" href="#acctHostedInferenceGuide" style="text-decoration:none;padding:5px 10px;border-radius:999px;font-size:12px;">Inference API Key</a>
          <a class="button-secondary" href="#acctPqcCustodyCard" style="text-decoration:none;padding:5px 10px;border-radius:999px;font-size:12px;">PQC Custody</a>
          <a class="button-secondary" href="#acctBridgeCard" style="text-decoration:none;padding:5px 10px;border-radius:999px;font-size:12px;">Bridge &amp; Tunnel</a>
          <a class="button-secondary" href="#acctMachinesCard" style="text-decoration:none;padding:5px 10px;border-radius:999px;font-size:12px;">Tied Machines</a>
        </div>
        <div id="acctSummaryBox" class="routing-info-box" style="margin-top:12px;">
          <div id="acctSummaryLine" style="font-weight:600;">Loading local account &amp; PQC status&hellip;</div>
          <div id="acctHashLine" class="muted" style="font-size:12px;margin-top:6px;"></div>
          <div id="acctLeaseLine" class="muted" style="font-size:12px;margin-top:4px;"></div>
        </div>
        <div id="acctPacketPet" class="routing-info-box" style="margin-top:12px;">
          <div style="font-weight:600;">Prestige Companion &mdash; Packet</div>
          <div style="display:flex;align-items:center;gap:12px;margin-top:8px;flex-wrap:wrap;">
            <svg id="acctPetSvg" width="56" height="56" viewBox="0 0 56 56" role="img" aria-label="Local Router packet companion" style="flex:0 0 auto;">
              <rect width="56" height="56" rx="10" fill="#0b0f1a"></rect>
              <circle cx="28" cy="28" r="18" fill="none" stroke="#7ee2b8" stroke-width="1.5" opacity="0.8"></circle>
              <path d="M28 10v36M10 28h36" stroke="#7ee2b8" stroke-width="1" opacity="0.3"></path>
              <rect x="20" y="20" width="16" height="16" rx="4" fill="#131824" stroke="#7ee2b8"></rect>
              <circle cx="24" cy="26" r="1.5" fill="#7ee2b8"></circle>
              <circle cx="32" cy="26" r="1.5" fill="#7ee2b8"></circle>
            </svg>
            <div>
              <div id="acctPetStatus" class="muted" style="font-size:12px;">Cosmetic only. Your companion reflects this machine&rsquo;s local uptime story.</div>
              <div id="acctPetStage" class="muted" style="font-size:12px;margin-top:4px;">Waiting for local status&hellip;</div>
            </div>
          </div>
          <div class="muted" style="font-size:12px;margin-top:8px;">Free forever on localhost. Recognized the longer you run. Nothing here unlocks or restricts a function.</div>
        </div>

        <div id="acctHostedInferenceGuide" class="routing-info-box" style="margin-top:12px;">
          <div style="font-weight:600;">Account Inference API Key (<code>lrk_...</code>) &amp; Hosted Routing</div>
          <div id="acctServingLine" class="muted" style="font-size:12px;margin-top:4px;">Checking which machine serves your account&hellip;</div>
          <div id="acctInfKeyStatus" class="muted" style="font-size:12px;margin-top:4px;">Pair this machine to generate or rotate your account <code>lrk_</code> API key here or on <a href="https://local-router.com/dashboard" target="_blank" rel="noopener">local-router.com/dashboard</a>.</div>
          <div class="muted" style="font-size:12px;margin-top:6px;line-height:1.5;">
            Configure Warp, Cursor, Cline, or any OpenAI-compatible tool with <code>Base URL: https://inference.local-router.com/v1</code>, <code>Model: fallback-models</code> (or any ID from <code>GET /v1/models</code>), and your <code>lrk_</code> API key.
            Traffic routes strictly to your account&rsquo;s <strong>★ Primary</strong> machine. Generating or rotating here automatically refreshes this machine&rsquo;s signed ML-DSA-65 lease.
          </div>
          <div class="button-row" style="margin-top:10px;align-items:center;">
            <button type="button" id="acctGenInfKeyBtn" onclick="generateAccountApiKey()" style="display:none;">Generate API Key (lrk_)</button>
            <button class="button-secondary" type="button" id="acctRevokeInfKeyBtn" onclick="revokeAccountApiKey()" style="display:none;">Revoke Key</button>
            <span id="acctInfKeyMsg" class="muted" style="font-size:12px;"></span>
          </div>
          <div id="acctInfKeyResult" style="display:none;margin-top:10px;">
            <div style="font-size:12px;font-weight:600;color:#7ee2b8;">New account API key (shown once — save it now):</div>
            <pre id="acctInfKeyVal" style="margin:6px 0;padding:8px 10px;border-radius:6px;background:var(--log-bg);color:var(--log-text);font-size:12px;overflow-x:auto;user-select:all;"></pre>
            <div class="button-row" style="align-items:center;">
              <button type="button" id="acctCopyInfKeyBtn" onclick="copyAccountApiKey()">Copy API Key</button>
              <button class="button-secondary" type="button" onclick="hideAccountApiKey()">I saved it</button>
              <span id="acctCopyInfKeyMsg" class="muted" style="font-size:12px;"></span>
            </div>
          </div>
        </div>
        <div class="button-row" style="margin-top:14px;align-items:center;">
          <a class="button-secondary" id="acctWebDashboardLink" href="https://local-router.com/dashboard" target="_blank" rel="noopener" style="text-decoration:none;padding:9px 14px;border-radius:4px;font-size:14px;">Open local-router.com Dashboard</a>
          <a class="button-secondary" id="acctUpgradeLink" href="https://local-router.com/pricing" target="_blank" rel="noopener" style="text-decoration:none;padding:9px 14px;border-radius:4px;font-size:14px;">View Plans / Upgrade Tier</a>
          <button class="button-secondary" id="acctRefreshLeaseBtn" type="button" onclick="refreshAccountLease()" style="display:none;">Refresh Tier &amp; Lease</button>
          <button class="button-secondary" id="acctRelinkBtn" type="button" onclick="showRelinkForm()" style="display:none;">Re-link This Machine</button>
          <button class="button-secondary" id="acctUnpairBtn" type="button" onclick="unpairThisMachine()" style="display:none;">Unpair This Machine</button>
          <span id="acctActionMsg" class="muted" style="font-size:12px;"></span>
        </div>
      </div>

      <div class="card" id="acctTeamsCard">
        <div class="catalog-meta">
          <div>
            <h2>Teams / Organizations &amp; Scoped Sub-Keys (<code>lrk_tm_</code> &rarr; <code>lrk_sk_</code>)</h2>
            <p class="muted">
              <strong>Pro &amp; Business least-privilege keys:</strong> Create a team or organization pseudo-persona with its own parent key (<code>lrk_tm_...</code>), then mint individual employee-, machine-, or agent-specific sub-keys (<code>lrk_sk_...</code>) underneath it. Every sub-key verifies offline against your ML-DSA-65 signed lease and ties back to the parent team in <a href="/config/trajectories">Trajectories &amp; Team Overview</a>.
            </p>
          </div>
          <button class="button-secondary" type="button" onclick="loadAccountTeams()">Refresh Teams</button>
        </div>
        <div id="acctTeamsQuota" class="muted" style="font-size:12px;margin-top:8px;">Loading team &amp; sub-key quotas&hellip;</div>
        <div id="acctCreateTeamRow" style="display:none;margin-top:10px;grid-template-columns:2fr 2fr auto;gap:8px;align-items:center;">
          <input id="acctNewTeamName" type="text" maxlength="64" placeholder="Team / Org name (e.g. Acme Engineering or Personal Agents)">
          <input id="acctNewTeamDesc" type="text" maxlength="200" placeholder="Optional description">
          <button type="button" id="acctCreateTeamBtn" onclick="createLocalAccountTeam()">Create Team</button>
        </div>
        <div id="acctTeamReveal" style="display:none;margin-top:10px;">
          <div id="acctTeamRevealTitle" style="font-size:12px;font-weight:600;color:#7ee2b8;"></div>
          <pre id="acctTeamRevealVal" style="margin:6px 0;padding:8px 10px;border-radius:6px;background:var(--log-bg);color:var(--log-text);font-size:12px;overflow-x:auto;user-select:all;"></pre>
          <div class="button-row" style="align-items:center;">
            <button type="button" onclick="copyAcctTeamReveal()">Copy Key</button>
            <button class="button-secondary" type="button" onclick="copyAcctTeamOnboardingKit()">Copy Setup Kit</button>
            <button class="button-secondary" type="button" onclick="hideAcctTeamReveal()">I saved it</button>
            <span id="acctTeamCopyMsg" class="muted" style="font-size:12px;"></span>
          </div>
          <details style="margin-top:8px;" open>
            <summary style="cursor:pointer;font-size:12px;font-weight:600;">Ready-to-share Employee / Agent Setup Kit</summary>
            <pre id="acctTeamOnboardingVal" style="margin:6px 0;padding:8px 10px;border-radius:6px;background:var(--log-bg);color:var(--log-text);font-size:11px;overflow-x:auto;user-select:all;"></pre>
          </details>
        </div>
        <div id="acctTeamsMsg" class="muted" style="font-size:12px;margin-top:8px;"></div>
        <div id="acctTeamsList" style="margin-top:10px;"></div>
      </div>

      <div class="card" id="acctPqcCustodyCard">
        <div class="catalog-meta">
          <div>
            <h2>Built-In PQC Secrets &amp; Device Custody</h2>
            <p class="muted">
              Every Local Router installation ships its own self-contained post-quantum identity (<code>ML-KEM-768</code> + <code>ML-DSA-65</code> + <code>AES-256-GCM</code> + <code>SHA3-256</code>).
              Your API keys stay encrypted locally on this machine; shared <code>fallback-models</code> order syncs across paired machines with zero plaintext on our servers.
            </p>
          </div>
          <span class="pill catalog" id="acctPqcCustodyPill">checking&hellip;</span>
        </div>
        <div id="acctPqcCustodyMeta" class="muted" style="font-size:12px;margin-top:10px;line-height:1.5;">Loading device PQC custody &amp; key-store status&hellip;</div>
        <div class="button-row" style="margin-top:12px;align-items:center;">
          <a class="button-secondary" href="/config/fallback#cloudSyncCard" style="text-decoration:none;padding:9px 14px;border-radius:4px;font-size:14px;">Manage Fallback Sync</a>
          <button class="button-secondary" type="button" onclick="loadPqcCustodySummary()">Refresh Custody</button>
        </div>
      </div>

      <div class="card" id="acctConnectionsCard">
        <div class="catalog-meta">
          <div>
            <h2>Per-Machine Bridge &amp; Tunnel</h2>
            <p class="muted">
              Local apps always connect to <code>http://localhost:11434/v1</code> (zero sign-up). Prefer the account <code>lrk_</code> API key above for <code>https://inference.local-router.com/v1</code> so traffic follows your ★ Primary machine; the key below is this machine&rsquo;s local fallback bridge key.
            </p>
          </div>
          <span class="pill catalog" id="acctBridgePill">checking&hellip;</span>
        </div>
        <div id="acctBridgeMeta" class="muted" style="font-size:12px;margin-top:10px;">Loading local PQC bridge &amp; Cloudflared status&hellip;</div>
        <div class="button-row" style="margin-top:12px;align-items:center;">
          <button type="button" id="acctCopyKeyBtn" onclick="acctCopyBridgeKey()">Copy Bridge Key</button>
          <button class="button-secondary" type="button" id="acctCopyTeamBtn" onclick="acctCopyTeamConfig()">Copy Team / Harness Config</button>
          <button class="button-secondary" type="button" id="acctRotateKeyBtn" onclick="acctRotateBridgeKey()">Rotate Machine Key</button>
          <button class="button-secondary" type="button" id="acctStartBridgeBtn" onclick="acctStartBridge()">Start Bridge</button>
          <button class="button-secondary" type="button" id="acctStopBridgeBtn" onclick="acctStopBridge()" style="display:none;">Stop Bridge</button>
          <span id="acctBridgeFeedback" class="muted" style="font-size:12px;"></span>
        </div>
      </div>

      <div class="card" id="acctPairCard">
        <div class="catalog-meta">
          <div>
            <h2 id="acctPairHeading">Sign In &amp; Pair This Machine</h2>
            <p class="muted" id="acctPairHelp">
              1. Sign in at <a href="https://local-router.com/login?next=/dashboard" target="_blank" rel="noopener">local-router.com/login</a> (Google, Apple, or Microsoft) and click <strong>Generate pairing code</strong>.<br>
              2. Paste the single-use <code>lrp_...</code> code below and optionally give this machine a friendly name. Deleting a machine frees its tier slot so you can re-link it anytime.
            </p>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(220px, 1fr));gap:12px;margin-top:12px;">
          <div class="form-group" style="margin-bottom:0;">
            <label for="acctPairCodeInput">Single-use Pairing Code</label>
            <input id="acctPairCodeInput" type="password" placeholder="lrp_..." autocomplete="off">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label for="acctMachineLabelInput">Machine Name (optional)</label>
            <input id="acctMachineLabelInput" type="text" maxlength="80" placeholder="e.g. Mac Studio, Windows Rig">
          </div>
        </div>
        <div class="button-row" style="margin-top:12px;align-items:center;">
          <button type="button" id="acctPairSubmitBtn" onclick="pairThisMachine()">Pair This Machine</button>
          <span id="acctPairFeedback" class="muted" style="font-size:12px;"></span>
        </div>
      </div>

      <div class="card" id="acctMachinesCard">
        <div class="catalog-meta">
          <div>
            <h2>Tied Machines &amp; Tier Quota</h2>
            <p class="muted" id="acctQuotaSubtitle">
              Pair this machine above to view, rename, and delete all machines tied to your account within your Free, Pro, or Business tier limits.
            </p>
          </div>
          <button class="button-secondary" id="acctReloadMachinesBtn" type="button" onclick="loadTiedMachines()">Refresh Machines</button>
        </div>
        <div id="acctMachinesMsg" class="muted" style="font-size:12px;margin-top:8px;"></div>
        <div style="overflow-x:auto;margin-top:12px;">
          <table id="acctMachinesTable" style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead>
              <tr style="border-bottom:1px solid var(--border);text-align:left;">
                <th style="padding:8px;">Machine</th>
                <th style="padding:8px;">Platform</th>
                <th style="padding:8px;">PQC / Machine Hash</th>
                <th style="padding:8px;">Lease Expires</th>
                <th style="padding:8px;">Actions</th>
              </tr>
            </thead>
            <tbody id="acctMachinesBody">
              <tr><td colspan="5" class="muted" style="padding:10px 8px;">Not paired yet. Localhost (<code>http://localhost:11434</code>) works without signing in.</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <script>
        (function initAccountProfilePage() {
          let currentStatus = null;

          function clearEl(el) {
            while (el && el.firstChild) el.removeChild(el.firstChild);
          }

          function showRelinkCard(noticeText) {
            const pairCard = document.getElementById('acctPairCard');
            const heading = document.getElementById('acctPairHeading');
            const fb = document.getElementById('acctPairFeedback');
            if (heading) heading.textContent = 'Re-link This Machine to Your Profile';
            if (pairCard) pairCard.style.display = 'block';
            if (noticeText && fb) fb.textContent = noticeText;
          }

          window.showRelinkForm = function showRelinkForm() {
            showRelinkCard('Generate a fresh lrp_... code on local-router.com/dashboard and paste it below to re-tie this machine.');
          };

          async function loadBridgeConnectionCard() {
            const pill = document.getElementById('acctBridgePill');
            const meta = document.getElementById('acctBridgeMeta');
            const startBtn = document.getElementById('acctStartBridgeBtn');
            const stopBtn = document.getElementById('acctStopBridgeBtn');
            try {
              const res = await fetch('/api/bridge/status');
              if (!res.ok) throw new Error('HTTP ' + res.status);
              const b = await res.json();
              if (pill) pill.textContent = b.running ? ('Bridge Running (' + b.mode + ')') : ('Localhost Ready · ' + b.bridgeKeySource);
              if (meta) {
                const autoNote = b.autoStart && b.mode === 'named-token' ? ' · auto-resumes on launch' : '';
                const cfText = b.running
                  ? ('Cloudflared: running (' + b.mode + (b.publicUrl ? ' → ' + b.publicUrl : '') + autoNote + ')')
                  : (b.cloudflaredInstalled ? 'Cloudflared: ready (stopped)' : 'Cloudflared: not installed (' + b.installHint + ')');
                meta.textContent = 'Localhost: http://localhost:11434/v1 · Key: ' + (b.bridgeKeyFingerprint || 'n/a') + ' (' + b.bridgeKeySource + ') · ' + cfText;
              }
              if (startBtn) startBtn.style.display = b.managedByRouter ? 'none' : 'inline-block';
              if (stopBtn) stopBtn.style.display = b.managedByRouter ? 'inline-block' : 'none';
            } catch (err) {
              if (pill) pill.textContent = 'Unavailable';
              if (meta) meta.textContent = 'Could not load bridge status.';
            }
          }

          window.acctCopyBridgeKey = async function acctCopyBridgeKey() {
            const fb = document.getElementById('acctBridgeFeedback');
            try {
              const res = await fetch('/api/bridge-key/reveal', { method: 'POST' });
              const data = await res.json();
              if (!res.ok || !data.accessKey) throw new Error(data.error || 'Failed to read bridge key');
              if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(data.accessKey);
                if (fb) fb.textContent = 'Copied bridge key (' + data.fingerprint + ').';
              } else {
                if (fb) fb.textContent = 'Use CLI: localrouter bridge-key --copy';
              }
            } catch (err) {
              const errMsg = err && err.message ? err.message : String(err);
              if (fb) fb.textContent = 'Error: ' + errMsg;
              if (/revoked|not_found|403|401/i.test(errMsg)) {
                showRelinkCard('This machine was revoked or removed remotely — paste a fresh pairing code below to re-tie it.');
              }
            }
          };

          window.acctCopyTeamConfig = async function acctCopyTeamConfig() {
            const fb = document.getElementById('acctBridgeFeedback');
            try {
              const res = await fetch('/api/bridge-key/reveal', { method: 'POST' });
              const rev = await res.json();
              if (!res.ok || !rev.accessKey) throw new Error(rev.error || 'Failed to read bridge key');
              const endpoint = (currentStatus && currentStatus.inferenceEndpoint) || 'https://inference.local-router.com/v1';
              const snippet = ['Base URL: ' + endpoint, 'Model: fallback-models', 'API Key: ' + rev.accessKey].join('\\n');
              if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(snippet);
                if (fb) fb.textContent = 'Copied endpoint + key config (' + rev.fingerprint + ').';
              } else {
                if (fb) fb.textContent = 'Clipboard unavailable — use /config/agents or CLI.';
              }
            } catch (err) {
              const errMsg = err && err.message ? err.message : String(err);
              if (fb) fb.textContent = 'Error: ' + errMsg;
              if (/revoked|not_found|403|401/i.test(errMsg)) {
                showRelinkCard('This machine was revoked or removed remotely — paste a fresh pairing code below to re-tie it.');
              }
            }
          };

          window.acctRotateBridgeKey = async function acctRotateBridgeKey() {
            const fb = document.getElementById('acctBridgeFeedback');
            if (fb) fb.textContent = 'Rotating machine PQC key…';
            try {
              const res = await fetch('/api/bridge-key/rotate', { method: 'POST' });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Rotation failed');
              if (fb) fb.textContent = 'Rotated to epoch ' + data.epoch + ' (' + data.machineFingerprint + ').';
              await loadBridgeConnectionCard();
            } catch (err) {
              const errMsg = err && err.message ? err.message : String(err);
              if (fb) fb.textContent = 'Error: ' + errMsg;
              if (/revoked|not_found|403|401/i.test(errMsg)) {
                showRelinkCard('This machine was revoked or removed remotely — paste a fresh pairing code below to re-tie it.');
              }
            }
          };

          window.acctStartBridge = async function acctStartBridge() {
            const fb = document.getElementById('acctBridgeFeedback');
            if (fb) fb.textContent = 'Starting Cloudflared bridge…';
            try {
              const res = await fetch('/api/bridge/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Bridge start failed');
              if (fb) fb.textContent = 'Bridge running (' + data.mode + (data.publicUrl ? ' · ' + data.publicUrl : '') + (data.autoStart ? ' · auto-resumes on launch' : '') + ').';
              await Promise.allSettled([loadBridgeConnectionCard(), loadTiedMachines()]);
            } catch (err) {
              const errMsg = err && err.message ? err.message : String(err);
              if (fb) fb.textContent = 'Error: ' + errMsg;
              if (/revoked|not_found|403|401/i.test(errMsg)) {
                showRelinkCard('This machine was revoked or removed remotely — paste a fresh pairing code below to re-tie it.');
              }
            }
          };

          window.acctStopBridge = async function acctStopBridge() {
            const fb = document.getElementById('acctBridgeFeedback');
            try {
              const res = await fetch('/api/bridge/stop', { method: 'POST' });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Bridge stop failed');
              if (fb) fb.textContent = data.stopped ? 'Bridge stopped.' : 'No managed bridge was running.';
              await Promise.allSettled([loadBridgeConnectionCard(), loadTiedMachines()]);
            } catch (err) {
              const errMsg = err && err.message ? err.message : String(err);
              if (fb) fb.textContent = 'Error: ' + errMsg;
              if (/revoked|not_found|403|401/i.test(errMsg)) {
                showRelinkCard('This machine was revoked or removed remotely — paste a fresh pairing code below to re-tie it.');
              }
            }
          };

          async function loadAccountStatus() {
            const pill = document.getElementById('acctTierPill');
            const summary = document.getElementById('acctSummaryLine');
            const hashLine = document.getElementById('acctHashLine');
            const leaseLine = document.getElementById('acctLeaseLine');
            const refreshBtn = document.getElementById('acctRefreshLeaseBtn');
            const relinkBtn = document.getElementById('acctRelinkBtn');
            const unpairBtn = document.getElementById('acctUnpairBtn');
            const pairCard = document.getElementById('acctPairCard');
            const pairHeading = document.getElementById('acctPairHeading');
            const dashLink = document.getElementById('acctWebDashboardLink');
            const upLink = document.getElementById('acctUpgradeLink');

            loadBridgeConnectionCard();
            try {
              const res = await fetch('/api/account/status');
              if (!res.ok) throw new Error('HTTP ' + res.status);
              const s = await res.json();
              currentStatus = s;

              const base = (s.controlPlaneUrl || 'https://local-router.com').replace(/\\/+$/, '');
              if (dashLink) dashLink.href = base + '/dashboard';
              if (upLink) upLink.href = base + '/pricing';

              const hwShort = s.machineIdHash ? s.machineIdHash.slice(0, 14) + '…' : 'n/a';
              const appShort = s.appMachineHash ? s.appMachineHash.slice(0, 19) + '…' : 'n/a';

              if (!s.paired) {
                if (pill) pill.textContent = 'Local OSS (Unpaired)';
                if (summary) summary.textContent = 'Not paired to local-router.com — serving locally on http://localhost:11434 (open-source).';
                if (hashLine) hashLine.textContent = 'This machine: ' + (s.deviceId || 'local') + ' · Machine Hash: ' + hwShort + ' · App Hash: ' + appShort;
                if (leaseLine) leaseLine.textContent = 'Sign in on local-router.com to tie up to 3 machines on the Free tier, or upgrade to Pro (10) / Business (50) for managed HTTPS endpoints.';
                if (refreshBtn) refreshBtn.style.display = 'none';
                if (relinkBtn) relinkBtn.style.display = 'none';
                if (unpairBtn) unpairBtn.style.display = 'none';
                const genInfBtn = document.getElementById('acctGenInfKeyBtn');
                const revInfBtn = document.getElementById('acctRevokeInfKeyBtn');
                if (genInfBtn) genInfBtn.style.display = 'none';
                if (revInfBtn) revInfBtn.style.display = 'none';
                if (pairHeading) pairHeading.textContent = 'Sign In & Pair This Machine';
                if (pairCard) pairCard.style.display = 'block';
                renderUnpairedTable();
                return;
              }

              const tierLabel = String(s.tier || 'free').toUpperCase();
              if (pill) pill.textContent = tierLabel + (s.valid ? ' · Verified PQC' : ' · ' + (s.reason || 'Invalid'));

              const petStage = document.getElementById('acctPetStage');
              if (petStage) {
                const issued = s.lease && s.lease.issuedAt ? Date.parse(String(s.lease.issuedAt)) : NaN;
                const days = Number.isFinite(issued) ? Math.max(0, Math.floor((Date.now() - issued) / 86400000)) : 0;
                const stage = days >= 365 ? 'Year-one router' : days >= 30 ? 'Monthly route' : days >= 7 ? 'One-week route' : 'First light';
                petStage.textContent = s.paired ? (stage + ' · ' + days + ' day(s) with this PQC lease') : 'Local OSS · no pairing required';
              }
              if (summary) {
                const prov = s.provider ? (String(s.provider).charAt(0).toUpperCase() + String(s.provider).slice(1)) : 'OAuth';
                summary.textContent = (s.email || 'Signed-in account') + ' (' + prov + ') · Plan: ' + tierLabel + (s.entitlements && s.entitlements.maxDevices ? ' · Limit: ' + s.entitlements.maxDevices + ' machines' : '');
              }
              if (upLink && tierLabel === 'BUSINESS') upLink.textContent = 'View Plans';
              const bindShort = s.pqcBindingHash ? s.pqcBindingHash.slice(0, 21) + '…' : 'n/a';
              if (hashLine) {
                hashLine.textContent = 'Device: ' + (s.deviceId || 'n/a') + ' · PQC Binding: ' + bindShort + ' · Machine: ' + hwShort + ' · App: ' + appShort;
              }
              if (leaseLine) {
                const exp = s.leaseExpiresAt ? String(s.leaseExpiresAt).slice(0, 19).replace('T', ' ') + 'Z' : 'n/a';
                const ep = s.inferenceEndpoint ? (' · Managed HTTPS: ' + s.inferenceEndpoint) : ' · Managed HTTPS: Pro/Business tier';
                leaseLine.textContent = 'ML-DSA-65 Lease expires: ' + exp + ' · Signer: ' + (s.signingKeyFingerprint || 'n/a') + ep;
              }
              if (refreshBtn) refreshBtn.style.display = 'inline-block';
              if (relinkBtn) relinkBtn.style.display = 'inline-block';
              if (unpairBtn) unpairBtn.style.display = 'inline-block';
              if (pairCard) pairCard.style.display = s.valid ? 'none' : 'block';
              if (!s.valid) showRelinkCard('Local lease is ' + (s.reason || 'invalid') + ' — paste a new pairing code to re-link this machine.');

              await Promise.allSettled([
                loadTiedMachines(),
                loadAccountInferenceKey(),
                loadAccountTeams()
              ]);
            } catch (err) {
              if (pill) pill.textContent = 'Unavailable';
              if (summary) summary.textContent = 'Could not load local account status: ' + (err && err.message ? err.message : String(err));
            }
          }

          let acctInfKeyConfigured = false;

          async function loadAccountInferenceKey() {
            const statusEl = document.getElementById('acctInfKeyStatus');
            const genBtn = document.getElementById('acctGenInfKeyBtn');
            const revBtn = document.getElementById('acctRevokeInfKeyBtn');
            if (!currentStatus || !currentStatus.paired) {
              if (genBtn) genBtn.style.display = 'none';
              if (revBtn) revBtn.style.display = 'none';
              return;
            }
            if (genBtn) genBtn.style.display = 'inline-block';
            try {
              const res = await fetch('/api/account/inference-key');
              const data = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
              acctInfKeyConfigured = Boolean(data.configured);
              if (genBtn) genBtn.textContent = acctInfKeyConfigured ? 'Rotate API Key (lrk_)' : 'Generate API Key (lrk_)';
              if (revBtn) revBtn.style.display = acctInfKeyConfigured ? 'inline-block' : 'none';
              if (statusEl) {
                if (data.configured) {
                  const created = data.createdAt ? (' · created ' + String(data.createdAt).slice(0, 19).replace('T', ' ') + 'Z') : '';
                  const tierNote = data.remoteBridgeEntitled ? ' · HTTPS routing active' : ' · Free tier (upgrade to Pro/Business for managed HTTPS; localhost stays free)';
                  statusEl.textContent = 'Configured: ' + (data.prefix || 'lrk_…') + created + tierNote;
                } else {
                  statusEl.textContent = data.remoteBridgeEntitled
                    ? 'No account API key yet. Click Generate API Key (lrk_) to mint one for inference.local-router.com.'
                    : 'No account API key yet. You can pre-generate one now; managed HTTPS routing activates on Pro or Business.';
                }
              }
            } catch (err) {
              if (statusEl) statusEl.textContent = 'Could not load account API key status: ' + (err && err.message ? err.message : String(err));
            }
          }

          window.generateAccountApiKey = async function generateAccountApiKey() {
            if (acctInfKeyConfigured && !confirm('Rotate the account lrk_ API key? Any tool using the previous key will stop working immediately.')) return;
            const genBtn = document.getElementById('acctGenInfKeyBtn');
            const msg = document.getElementById('acctInfKeyMsg');
            const resultBox = document.getElementById('acctInfKeyResult');
            const valEl = document.getElementById('acctInfKeyVal');
            if (genBtn) genBtn.disabled = true;
            if (msg) msg.textContent = 'Generating account lrk_ key & refreshing ML-DSA-65 lease…';
            try {
              const res = await fetch('/api/account/inference-key', { method: 'POST' });
              const data = await res.json().catch(() => ({}));
              if (!res.ok || !data.inferenceKey) throw new Error(data.error || ('HTTP ' + res.status));
              if (valEl) valEl.textContent = data.inferenceKey;
              if (resultBox) resultBox.style.display = 'block';
              if (msg) {
                msg.textContent = data.leaseRefreshed
                  ? '✓ Generated and synced into this machine’s ML-DSA-65 lease.'
                  : ('Generated, but lease refresh failed: ' + (data.leaseRefreshError || 'click Refresh Tier & Lease'));
              }
              await loadAccountInferenceKey();
            } catch (err) {
              if (msg) msg.textContent = 'Error: ' + (err && err.message ? err.message : String(err));
            } finally {
              if (genBtn) genBtn.disabled = false;
            }
          };

          window.revokeAccountApiKey = async function revokeAccountApiKey() {
            if (!confirm('Revoke the account lrk_ API key? All tools using it will stop working immediately.')) return;
            const msg = document.getElementById('acctInfKeyMsg');
            const resultBox = document.getElementById('acctInfKeyResult');
            const valEl = document.getElementById('acctInfKeyVal');
            if (msg) msg.textContent = 'Revoking account lrk_ key…';
            try {
              const res = await fetch('/api/account/inference-key', { method: 'DELETE' });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
              if (valEl) valEl.textContent = '';
              if (resultBox) resultBox.style.display = 'none';
              if (msg) msg.textContent = data.leaseRefreshed ? '✓ Revoked and synced locally.' : 'Revoked remotely (click Refresh Tier & Lease to sync).';
              await loadAccountInferenceKey();
            } catch (err) {
              if (msg) msg.textContent = 'Error: ' + (err && err.message ? err.message : String(err));
            }
          };

          window.copyAccountApiKey = async function copyAccountApiKey() {
            const val = (document.getElementById('acctInfKeyVal') || {}).textContent || '';
            const msg = document.getElementById('acctCopyInfKeyMsg');
            if (!val) return;
            try {
              if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(val);
                if (msg) msg.textContent = 'Copied!';
              } else {
                if (msg) msg.textContent = 'Select and copy the key manually.';
              }
            } catch {
              if (msg) msg.textContent = 'Select and copy the key manually.';
            }
          };

          window.hideAccountApiKey = function hideAccountApiKey() {
            const valEl = document.getElementById('acctInfKeyVal');
            const resultBox = document.getElementById('acctInfKeyResult');
            const msg = document.getElementById('acctCopyInfKeyMsg');
            if (valEl) valEl.textContent = '';
            if (resultBox) resultBox.style.display = 'none';
            if (msg) msg.textContent = '';
          };

          window.setPrimaryMachine = async function setPrimaryMachine(deviceId) {
            const msg = document.getElementById('acctMachinesMsg');
            if (msg) msg.textContent = 'Setting ' + deviceId + ' as ★ Primary…';
            try {
              const res = await fetch('/api/account/primary', {
                method: 'PUT',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ deviceId })
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
              if (msg) msg.textContent = '★ ' + deviceId + ' is now your primary serving machine.';
              await loadTiedMachines();
            } catch (err) {
              if (msg) msg.textContent = 'Error: ' + (err && err.message ? err.message : String(err));
            }
          };

          function renderUnpairedTable() {
            const tbody = document.getElementById('acctMachinesBody');
            const sub = document.getElementById('acctQuotaSubtitle');
            if (sub) sub.textContent = 'Pair this machine above to view, rename, and delete all machines tied to your account within your Free, Pro, or Business tier limits.';
            if (!tbody) return;
            clearEl(tbody);
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 5;
            td.className = 'muted';
            td.style.padding = '10px 8px';
            td.textContent = 'Not paired yet. Localhost (http://localhost:11434) works without signing in.';
            tr.appendChild(td);
            tbody.appendChild(tr);
          }

          window.loadTiedMachines = async function loadTiedMachines() {
            const tbody = document.getElementById('acctMachinesBody');
            const sub = document.getElementById('acctQuotaSubtitle');
            const msg = document.getElementById('acctMachinesMsg');
            if (!currentStatus || !currentStatus.paired) {
              renderUnpairedTable();
              return;
            }
            if (msg) msg.textContent = 'Loading tied machines from ' + (currentStatus.controlPlaneUrl || 'local-router.com') + '…';
            try {
              const res = await fetch('/api/account/devices');
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
              const usage = data.usage || { deviceCount: 0, maxDevices: 3 };
              const tier = (data.quotas && data.quotas.tier) || currentStatus.tier || 'free';
              if (sub) sub.textContent = 'Active tied machines: ' + usage.deviceCount + ' / ' + usage.maxDevices + ' (' + String(tier).toUpperCase() + ' tier limit)';
              if (msg) msg.textContent = '';

              const list = Array.isArray(data.devices) ? data.devices : [];
              const primaryId = typeof data.primaryDeviceId === 'string' ? data.primaryDeviceId : null;
              const serving = list.find((item) => item.deviceId === primaryId) || list.find((item) => item.isPrimary);
              const servingLine = document.getElementById('acctServingLine');
              if (servingLine) {
                if (tier === 'free') {
                  servingLine.textContent = 'Free tier: hosted HTTPS inference is disabled. This machine serves local agents on http://localhost:11434.';
                } else if (serving) {
                  servingLine.textContent = '★ Serving: ' + (serving.label || serving.deviceId) + ' · ' + (serving.tunnelHostname ? 'HTTPS bridge ready' : 'start the bridge on that machine to publish its tunnel');
                } else {
                  servingLine.textContent = 'No primary machine selected yet — choose one on local-router.com/dashboard.';
                }
              }
              const selfStillLinked = Boolean(currentStatus && list.some((item) => item.deviceId === currentStatus.deviceId));
              if (currentStatus && currentStatus.paired && !selfStillLinked) {
                showRelinkCard('This machine (' + currentStatus.deviceId + ') was removed from your profile. Paste a new pairing code below to re-link it.');
              }
              clearEl(tbody);
              if (list.length === 0) {
                const tr = document.createElement('tr');
                const td = document.createElement('td');
                td.colSpan = 5;
                td.className = 'muted';
                td.style.padding = '10px 8px';
                td.textContent = 'No active machines found on this account.';
                tr.appendChild(td);
                tbody.appendChild(tr);
                return;
              }

              for (const d of list) {
                const tr = document.createElement('tr');
                tr.style.borderBottom = '1px solid var(--border)';
                const isSelf = currentStatus && d.deviceId === currentStatus.deviceId;

                const tdName = document.createElement('td');
                tdName.style.padding = '8px';
                const strong = document.createElement('strong');
                strong.textContent = d.label || d.deviceId;
                tdName.appendChild(strong);
                if (isSelf) {
                  const badge = document.createElement('span');
                  badge.className = 'pill catalog';
                  badge.textContent = 'This machine';
                  tdName.appendChild(badge);
                }
                if (d.isPrimary || (primaryId && d.deviceId === primaryId)) {
                  const badge = document.createElement('span');
                  badge.className = 'pill catalog';
                  badge.textContent = '★ Serving';
                  tdName.appendChild(badge);
                }
                const subId = document.createElement('div');
                subId.className = 'muted';
                subId.style.fontSize = '11px';
                subId.textContent = d.deviceId;
                tdName.appendChild(subId);

                const tdPlat = document.createElement('td');
                tdPlat.style.padding = '8px';
                tdPlat.textContent = (d.platform || 'unknown') + ' · ' + (d.clientKind || 'cli');

                const tdHash = document.createElement('td');
                tdHash.style.padding = '8px';
                tdHash.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
                tdHash.style.fontSize = '11px';
                const pqcTxt = d.pqcBindingHash ? String(d.pqcBindingHash).slice(0, 19) + '…' : 'legacy';
                const hwTxt = d.machineIdHash ? (' · hw:' + String(d.machineIdHash).slice(0, 10) + '…') : '';
                tdHash.textContent = pqcTxt + hwTxt;

                const tdExp = document.createElement('td');
                tdExp.style.padding = '8px';
                tdExp.textContent = d.leaseExpiresAt ? String(d.leaseExpiresAt).slice(0, 19).replace('T', ' ') + 'Z' : '—';

                const tdAct = document.createElement('td');
                tdAct.style.padding = '8px';
                tdAct.style.whiteSpace = 'nowrap';

                const renameBtn = document.createElement('button');
                renameBtn.type = 'button';
                renameBtn.className = 'button-secondary';
                renameBtn.style.padding = '4px 10px';
                renameBtn.style.marginRight = '6px';
                renameBtn.textContent = 'Rename';
                renameBtn.onclick = function() {
                  clearEl(tdName);
                  const input = document.createElement('input');
                  input.type = 'text';
                  input.maxLength = 80;
                  input.value = d.label || '';
                  input.placeholder = d.deviceId;
                  input.style.maxWidth = '200px';
                  input.style.display = 'inline-block';
                  input.style.marginRight = '6px';

                  const saveBtn = document.createElement('button');
                  saveBtn.type = 'button';
                  saveBtn.style.padding = '4px 10px';
                  saveBtn.style.marginRight = '4px';
                  saveBtn.textContent = 'Save';
                  saveBtn.onclick = async function() {
                    const r = await fetch('/api/account/devices/' + encodeURIComponent(d.deviceId), {
                      method: 'PATCH',
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify({ label: input.value.trim() || null })
                    });
                    const body = await r.json().catch(() => ({}));
                    if (msg) msg.textContent = r.ok ? ('Renamed ' + d.deviceId + '.') : ('Error: ' + (body.error || r.status));
                    await loadTiedMachines();
                  };

                  const cancelBtn = document.createElement('button');
                  cancelBtn.type = 'button';
                  cancelBtn.className = 'button-secondary';
                  cancelBtn.style.padding = '4px 10px';
                  cancelBtn.textContent = 'Cancel';
                  cancelBtn.onclick = loadTiedMachines;

                  tdName.appendChild(input);
                  tdName.appendChild(saveBtn);
                  tdName.appendChild(cancelBtn);
                  input.focus();
                };

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'button-secondary';
                delBtn.style.padding = '4px 10px';
                delBtn.textContent = 'Delete';
                delBtn.onclick = async function() {
                  if (msg) msg.textContent = 'Deleting ' + d.deviceId + '…';
                  const r = await fetch('/api/account/devices/' + encodeURIComponent(d.deviceId), { method: 'DELETE' });
                  const body = await r.json().catch(() => ({}));
                  if (msg) msg.textContent = r.ok ? ('Deleted ' + d.deviceId + ' and freed quota slot.') : ('Error: ' + (body.error || r.status));
                  await loadAccountStatus();
                };

                const isPrimary = Boolean(d.isPrimary || (primaryId && d.deviceId === primaryId));
                if (!isPrimary) {
                  const primaryBtn = document.createElement('button');
                  primaryBtn.type = 'button';
                  primaryBtn.className = 'button-secondary';
                  primaryBtn.style.padding = '4px 10px';
                  primaryBtn.style.marginRight = '6px';
                  primaryBtn.textContent = 'Set Primary';
                  primaryBtn.onclick = function() { window.setPrimaryMachine(d.deviceId); };
                  tdAct.appendChild(primaryBtn);
                }

                tdAct.appendChild(renameBtn);
                tdAct.appendChild(delBtn);

                tr.appendChild(tdName);
                tr.appendChild(tdPlat);
                tr.appendChild(tdHash);
                tr.appendChild(tdExp);
                tr.appendChild(tdAct);
                tbody.appendChild(tr);
              }
            } catch (err) {
              if (msg) msg.textContent = 'Error loading tied machines: ' + (err && err.message ? err.message : String(err));
            }
          };

          window.pairThisMachine = async function pairThisMachine() {
            const codeInput = document.getElementById('acctPairCodeInput');
            const labelInput = document.getElementById('acctMachineLabelInput');
            const fb = document.getElementById('acctPairFeedback');
            const code = codeInput ? codeInput.value.trim() : '';
            const label = labelInput ? labelInput.value.trim() : '';
            if (!code) { if (fb) fb.textContent = 'Paste a single-use lrp_... pairing code first.'; return; }
            if (fb) fb.textContent = 'Exchanging PQC identity & verifying ML-DSA-65 lease…';
            try {
              const res = await fetch('/api/account/pair', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ pairingCode: code, ...(label ? { label } : {}) })
              });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
              if (codeInput) codeInput.value = '';
              if (labelInput) labelInput.value = '';
              if (fb) fb.textContent = 'Paired successfully (' + (data.tier || 'free').toUpperCase() + ' tier).';
              await loadAccountStatus();
            } catch (err) {
              const errMsg = err && err.message ? err.message : String(err);
              if (fb) fb.textContent = 'Error: ' + errMsg;
              if (/revoked|not_found|403|401/i.test(errMsg)) {
                showRelinkCard('This machine was revoked or removed remotely — paste a fresh pairing code below to re-tie it.');
              }
            }
          };

          window.refreshAccountLease = async function refreshAccountLease() {
            const fb = document.getElementById('acctActionMsg');
            if (fb) fb.textContent = 'Renewing ML-DSA-65 lease & checking plan tier…';
            try {
              const res = await fetch('/api/account/refresh', { method: 'POST' });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
              if (fb) fb.textContent = 'Refreshed: tier=' + (data.tier || 'free') + ', expires ' + (data.leaseExpiresAt || 'n/a');
              await loadAccountStatus();
            } catch (err) {
              const errMsg = err && err.message ? err.message : String(err);
              if (fb) fb.textContent = 'Error: ' + errMsg;
              if (/revoked|not_found|403|401/i.test(errMsg)) {
                showRelinkCard('This machine was revoked or removed remotely — paste a fresh pairing code below to re-tie it.');
              }
            }
          };

          window.unpairThisMachine = async function unpairThisMachine() {
            const fb = document.getElementById('acctActionMsg');
            if (fb) fb.textContent = 'Removing local account lease…';
            try {
              const res = await fetch('/api/account/pair', { method: 'DELETE' });
              if (!res.ok) throw new Error('HTTP ' + res.status);
              if (fb) fb.textContent = 'Unpaired locally. Localhost (http://localhost:11434) continues serving.';
              await loadAccountStatus();
            } catch (err) {
              const errMsg = err && err.message ? err.message : String(err);
              if (fb) fb.textContent = 'Error: ' + errMsg;
              if (/revoked|not_found|403|401/i.test(errMsg)) {
                showRelinkCard('This machine was revoked or removed remotely — paste a fresh pairing code below to re-tie it.');
              }
            }
          };

          async function loadPqcCustodySummary() {
            const pill = document.getElementById('acctPqcCustodyPill');
            const meta = document.getElementById('acctPqcCustodyMeta');
            try {
              const res = await fetch('/api/pqc/custody');
              const data = await res.json().catch(() => ({}));
              const dev = data.device || {};
              const ks = data.localKeyStore || {};
              const ent = (data.account && data.account.entitlements) || null;
              if (pill) pill.textContent = ks.available ? 'PQC Active' : 'Device Identity Ready';
              if (meta) {
                const lines = [
                  'Suites: ' + (data.algorithm || 'ML-KEM-768 + ML-DSA-65 + AES-256-GCM'),
                  'Device ID: ' + (dev.deviceId || 'unknown') + ' · Pub hash: ' + (dev.devicePubHash ? dev.devicePubHash.slice(0, 16) + '…' : 'n/a'),
                  'Local key store: ' + (ks.available ? ((typeof ks.keyCount === 'number' ? ks.keyCount + ' key(s)' : 'connected') + (ks.bundlePath ? ' (' + ks.bundlePath + ')' : '')) : 'no local bundle yet'),
                  ent ? ('Tier sync quota: ' + ent.maxDevices + ' devices · ' + ent.maxBlobs + ' encrypted blobs · ' + Math.round((ent.maxBlobBytes || 0) / 1024) + ' KB/blob') : 'Tier sync quota: pair this machine to unlock account sync'
                ];
                meta.textContent = lines.join(' | ');
              }
            } catch (err) {
              if (meta) meta.textContent = 'PQC custody status unavailable.';
            }
          }
          window.loadPqcCustodySummary = loadPqcCustodySummary;

          function buildAcctOnboardingKit(keyValue, meta) {
            const m = meta || {};
            const who = m.label ? (m.label + (m.roleTag ? ' (' + m.roleTag + ')' : '')) : (m.teamName || 'Team member / agent');
            return [
              '# Local Router — Scoped Setup Kit for ' + who,
              m.teamName ? ('Team:         ' + m.teamName) : null,
              'Endpoint URL: https://inference.local-router.com/v1',
              'Localhost:    http://127.0.0.1:11434/v1 (local multi-agent attribution)',
              'Model:        fallback-models',
              'API Key:      ' + keyValue,
              '',
              '# Quick verification (never commit API keys to git or .env files):',
              'curl -H "Authorization: Bearer ' + keyValue + '" "https://inference.local-router.com/v1/models"'
            ].filter(function(x) { return x !== null; }).join('\\n');
          }

          function revealAcctTeamKey(title, keyValue, meta) {
            const box = document.getElementById('acctTeamReveal');
            const titleEl = document.getElementById('acctTeamRevealTitle');
            const valEl = document.getElementById('acctTeamRevealVal');
            const kitEl = document.getElementById('acctTeamOnboardingVal');
            if (titleEl) titleEl.textContent = title;
            if (valEl) valEl.textContent = keyValue;
            if (kitEl) kitEl.textContent = buildAcctOnboardingKit(keyValue, meta);
            if (box) box.style.display = 'block';
          }

          window.copyAcctTeamReveal = async function copyAcctTeamReveal() {
            const val = (document.getElementById('acctTeamRevealVal') || {}).textContent || '';
            const msg = document.getElementById('acctTeamCopyMsg');
            if (!val) return;
            try {
              if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(val);
                if (msg) msg.textContent = 'Copied key!';
              }
            } catch {
              if (msg) msg.textContent = 'Select and copy manually.';
            }
          };

          window.copyAcctTeamOnboardingKit = async function copyAcctTeamOnboardingKit() {
            const val = (document.getElementById('acctTeamOnboardingVal') || {}).textContent || '';
            const msg = document.getElementById('acctTeamCopyMsg');
            if (!val) return;
            try {
              if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(val);
                if (msg) msg.textContent = 'Copied Employee / Agent Setup Kit!';
              }
            } catch {
              if (msg) msg.textContent = 'Select and copy manually.';
            }
          };

          window.hideAcctTeamReveal = function hideAcctTeamReveal() {
            const valEl = document.getElementById('acctTeamRevealVal');
            const kitEl = document.getElementById('acctTeamOnboardingVal');
            const box = document.getElementById('acctTeamReveal');
            if (valEl) valEl.textContent = '';
            if (kitEl) kitEl.textContent = '';
            if (box) box.style.display = 'none';
          };

          window.loadAccountTeams = async function loadAccountTeams() {
            const listEl = document.getElementById('acctTeamsList');
            const quotaEl = document.getElementById('acctTeamsQuota');
            const formRow = document.getElementById('acctCreateTeamRow');
            const msgEl = document.getElementById('acctTeamsMsg');
            if (!listEl) return;
            if (!currentStatus || !currentStatus.paired) {
              if (formRow) formRow.style.display = 'none';
              if (quotaEl) quotaEl.textContent = 'Pair a Pro or Business account above to create teams and scoped sub-keys.';
              clearEl(listEl);
              return;
            }
            try {
              const res = await fetch('/api/account/teams');
              const data = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
              const entitled = Boolean(data.entitled);
              const q = data.quotas || { maxTeams: 0, maxSubKeysPerTeam: 0 };
              const u = data.usage || { teamCount: 0, totalSubKeys: 0 };
              if (formRow) formRow.style.display = entitled ? 'grid' : 'none';
              if (quotaEl) {
                quotaEl.textContent = entitled
                  ? ('Plan: ' + String(data.tier || '').toUpperCase() + ' · Active teams: ' + u.teamCount + '/' + q.maxTeams + ' · Active sub-keys: ' + u.totalSubKeys + ' (max ' + q.maxSubKeysPerTeam + '/team)')
                  : 'Free tier: upgrade to Pro (3 teams / 15 agent sub-keys each) or Business (25 teams / 100 employee sub-keys each) at local-router.com/pricing.';
              }
              clearEl(listEl);
              const teams = Array.isArray(data.teams) ? data.teams : [];
              if (teams.length === 0) {
                const p = document.createElement('div');
                p.className = 'muted';
                p.style.fontSize = '12px';
                p.textContent = entitled ? 'No teams yet — enter a name above to create your first team pseudo-persona.' : 'Upgrade to Pro or Business to unlock team-scoped sub-keys.';
                listEl.appendChild(p);
                return;
              }
              for (const team of teams) {
                const wrap = document.createElement('div');
                wrap.style.border = '1px solid var(--border)';
                wrap.style.borderRadius = '8px';
                wrap.style.padding = '10px 12px';
                wrap.style.marginBottom = '10px';
                wrap.style.background = 'var(--surface-soft)';

                const head = document.createElement('div');
                head.style.display = 'flex';
                head.style.justifyContent = 'space-between';
                head.style.alignItems = 'center';
                head.style.flexWrap = 'wrap';
                head.style.gap = '8px';
                const title = document.createElement('strong');
                title.textContent = team.name + ' (' + team.slug + ') · Parent: ' + (team.parentKeyPrefix || 'lrk_tm_…');
                const btnWrap = document.createElement('div');
                btnWrap.style.display = 'flex';
                btnWrap.style.gap = '6px';
                btnWrap.style.flexWrap = 'wrap';
                btnWrap.style.alignItems = 'center';

                const tracesLink = document.createElement('a');
                tracesLink.className = 'button-secondary';
                tracesLink.href = '/config/trajectories?team=' + encodeURIComponent(team.slug || team.id);
                tracesLink.style.textDecoration = 'none';
                tracesLink.style.fontSize = '12px';
                tracesLink.style.padding = '5px 9px';
                tracesLink.style.borderRadius = '4px';
                tracesLink.textContent = 'View traces';

                const rotBtn = document.createElement('button');
                rotBtn.type = 'button';
                rotBtn.className = 'button-secondary';
                rotBtn.style.fontSize = '12px';
                rotBtn.textContent = 'Rotate Parent Key';
                rotBtn.onclick = async () => {
                  if (!confirm('Rotate parent key for "' + team.name + '"? Existing sub-keys remain active unless revoked.')) return;
                  const r = await fetch('/api/account/teams/' + encodeURIComponent(team.id), {
                    method: 'PATCH',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ rotateParentKey: true })
                  });
                  const d = await r.json().catch(() => ({}));
                  if (r.ok && d.teamApiKey) {
                    revealAcctTeamKey('Rotated parent key for "' + team.name + '" — shown once:', d.teamApiKey, { teamName: team.name });
                    if (msgEl) msgEl.textContent = 'Rotated parent key for ' + team.name + ' and refreshed ML-DSA-65 lease.';
                    await loadAccountTeams();
                  } else if (msgEl) {
                    msgEl.textContent = 'Error: ' + (d.error || r.status);
                  }
                };

                const revBtn = document.createElement('button');
                revBtn.type = 'button';
                revBtn.className = 'button-secondary';
                revBtn.style.fontSize = '12px';
                revBtn.textContent = 'Revoke Team';
                revBtn.onclick = async () => {
                  if (!confirm('Revoke team "' + team.name + '" and ALL sub-keys underneath it?')) return;
                  const r = await fetch('/api/account/teams/' + encodeURIComponent(team.id), { method: 'DELETE' });
                  const d = await r.json().catch(() => ({}));
                  if (msgEl) msgEl.textContent = r.ok ? ('Revoked ' + team.name + ' and ' + (d.revokedSubKeys || 0) + ' sub-key(s).') : ('Error: ' + (d.error || r.status));
                  await loadAccountTeams();
                };
                btnWrap.appendChild(tracesLink);
                btnWrap.appendChild(rotBtn);
                btnWrap.appendChild(revBtn);
                head.appendChild(title);
                head.appendChild(btnWrap);
                wrap.appendChild(head);

                const subList = Array.isArray(team.subKeys) ? team.subKeys : [];
                if (subList.length > 0) {
                  const tbl = document.createElement('table');
                  tbl.style.width = '100%';
                  tbl.style.borderCollapse = 'collapse';
                  tbl.style.fontSize = '12px';
                  tbl.style.marginTop = '8px';
                  const thead = document.createElement('thead');
                  const htr = document.createElement('tr');
                  htr.style.textAlign = 'left';
                  htr.style.borderBottom = '1px solid var(--border)';
                  for (const h of ['Member / Agent', 'Role', 'Key Prefix', 'Usage', 'Expiry', 'Actions']) {
                    const th = document.createElement('th');
                    th.style.padding = '5px 6px';
                    th.textContent = h;
                    htr.appendChild(th);
                  }
                  thead.appendChild(htr);
                  tbl.appendChild(thead);
                  const tbody = document.createElement('tbody');
                  for (const sk of subList) {
                    const tr = document.createElement('tr');
                    tr.style.borderTop = '1px solid var(--border)';
                    const expLabel = sk.expiresAt ? String(sk.expiresAt).slice(0, 10) : 'none';
                    for (const txt of [sk.label, sk.roleTag, sk.keyPrefix, String(sk.requestCount || 0) + ' reqs', expLabel]) {
                      const td = document.createElement('td');
                      td.style.padding = '5px 6px';
                      td.textContent = txt;
                      tr.appendChild(td);
                    }
                    const actTd = document.createElement('td');
                    actTd.style.padding = '5px 6px';
                    actTd.style.textAlign = 'right';
                    const rotSk = document.createElement('button');
                    rotSk.type = 'button';
                    rotSk.className = 'button-secondary';
                    rotSk.style.fontSize = '11px';
                    rotSk.style.marginRight = '4px';
                    rotSk.textContent = 'Rotate';
                    rotSk.onclick = async () => {
                      if (!confirm('Rotate scoped key for "' + sk.label + '"?')) return;
                      const r = await fetch('/api/account/teams/' + encodeURIComponent(team.id) + '/sub-keys/' + encodeURIComponent(sk.id), {
                        method: 'PATCH',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ rotateKey: true })
                      });
                      const d = await r.json().catch(() => ({}));
                      if (r.ok && d.apiKey) {
                        revealAcctTeamKey('Rotated scoped sub-key for "' + sk.label + '" (' + team.name + ') — shown once:', d.apiKey, { teamName: team.name, label: sk.label, roleTag: sk.roleTag });
                        if (msgEl) msgEl.textContent = 'Rotated "' + sk.label + '" and synced lease.';
                        await loadAccountTeams();
                      } else if (msgEl) {
                        msgEl.textContent = 'Error: ' + (d.error || r.status);
                      }
                    };
                    const delSk = document.createElement('button');
                    delSk.type = 'button';
                    delSk.className = 'button-secondary';
                    delSk.style.fontSize = '11px';
                    delSk.textContent = 'Revoke';
                    delSk.onclick = async () => {
                      if (!confirm('Revoke scoped key "' + sk.label + '"?')) return;
                      const r = await fetch('/api/account/teams/' + encodeURIComponent(team.id) + '/sub-keys/' + encodeURIComponent(sk.id), { method: 'DELETE' });
                      const d = await r.json().catch(() => ({}));
                      if (msgEl) msgEl.textContent = r.ok ? ('Revoked "' + sk.label + '" and synced lease.') : ('Error: ' + (d.error || r.status));
                      await loadAccountTeams();
                    };
                    actTd.appendChild(rotSk);
                    actTd.appendChild(delSk);
                    tr.appendChild(actTd);
                    tbody.appendChild(tr);
                  }
                  tbl.appendChild(tbody);
                  wrap.appendChild(tbl);
                }

                const mintRow = document.createElement('div');
                mintRow.style.display = 'flex';
                mintRow.style.gap = '6px';
                mintRow.style.marginTop = '8px';
                mintRow.style.flexWrap = 'wrap';
                const labelIn = document.createElement('input');
                labelIn.type = 'text';
                labelIn.maxLength = 64;
                labelIn.placeholder = data.tier === 'pro' ? 'Machine or agent label (e.g. claude-code-mac)' : 'Employee or agent label (e.g. Alice Chen, ci-reviewer)';
                labelIn.style.flex = '1';
                labelIn.style.minWidth = '180px';
                const roleSel = document.createElement('select');
                for (const rv of ['employee', 'agent', 'machine', 'service']) {
                  const opt = document.createElement('option');
                  opt.value = rv;
                  opt.textContent = rv;
                  if (data.tier === 'pro' && rv === 'agent') opt.selected = true;
                  roleSel.appendChild(opt);
                }
                const expSel = document.createElement('select');
                for (const pair of [['', 'No expiry'], ['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['365', '1 year']]) {
                  const opt = document.createElement('option');
                  opt.value = pair[0];
                  opt.textContent = pair[1];
                  expSel.appendChild(opt);
                }
                const mintBtn = document.createElement('button');
                mintBtn.type = 'button';
                mintBtn.textContent = 'Mint Sub-Key';
                mintBtn.onclick = async () => {
                  const lbl = labelIn.value.trim();
                  if (lbl.length < 2) { if (msgEl) msgEl.textContent = 'Enter a label (2-64 chars).'; return; }
                  mintBtn.disabled = true;
                  try {
                    const days = Number(expSel.value || 0);
                    const expiresAt = days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : undefined;
                    const r = await fetch('/api/account/teams/' + encodeURIComponent(team.id) + '/sub-keys', {
                      method: 'POST',
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify({ label: lbl, roleTag: roleSel.value, ...(expiresAt ? { expiresAt } : {}) })
                    });
                    const d = await r.json().catch(() => ({}));
                    if (!r.ok) { if (msgEl) msgEl.textContent = 'Error: ' + (d.error || r.status); return; }
                    labelIn.value = '';
                    revealAcctTeamKey('Scoped sub-key for "' + lbl + '" (' + team.name + ') — shown once:', d.apiKey || '', { teamName: team.name, label: lbl, roleTag: roleSel.value });
                    if (msgEl) msgEl.textContent = 'Minted "' + lbl + '" and refreshed ML-DSA-65 lease.';
                    await loadAccountTeams();
                  } finally {
                    mintBtn.disabled = false;
                  }
                };
                mintRow.appendChild(labelIn);
                mintRow.appendChild(roleSel);
                mintRow.appendChild(expSel);
                mintRow.appendChild(mintBtn);
                wrap.appendChild(mintRow);
                listEl.appendChild(wrap);
              }
            } catch (err) {
              if (msgEl) msgEl.textContent = 'Teams unavailable: ' + (err && err.message ? err.message : String(err));
            }
          };

          window.createLocalAccountTeam = async function createLocalAccountTeam() {
            const nameEl = document.getElementById('acctNewTeamName');
            const descEl = document.getElementById('acctNewTeamDesc');
            const msgEl = document.getElementById('acctTeamsMsg');
            const name = nameEl ? nameEl.value.trim() : '';
            const description = descEl ? descEl.value.trim() : '';
            if (name.length < 2) { if (msgEl) msgEl.textContent = 'Enter a team or org name (2-64 chars).'; return; }
            try {
              const r = await fetch('/api/account/teams', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name, ...(description ? { description } : {}) })
              });
              const d = await r.json().catch(() => ({}));
              if (!r.ok) { if (msgEl) msgEl.textContent = 'Error: ' + (d.error || r.status); return; }
              if (nameEl) nameEl.value = '';
              if (descEl) descEl.value = '';
              revealAcctTeamKey('Created team "' + name + '" — parent key (shown once):', d.teamApiKey || '', { teamName: name });
              if (msgEl) msgEl.textContent = 'Created team and refreshed ML-DSA-65 lease.';
              await loadAccountTeams();
            } catch (err) {
              if (msgEl) msgEl.textContent = 'Error: ' + (err && err.message ? err.message : String(err));
            }
          };

          if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', function() { loadAccountStatus(); loadPqcCustodySummary(); });
          } else {
            loadAccountStatus();
            loadPqcCustodySummary();
          }
        })();
      </script>
  `;

  return renderLayout('Account &amp; Machines', body, params);
}

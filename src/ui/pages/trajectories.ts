import { renderLayout } from './layout';

export function renderTrajectoriesPage(params: {
  defaultFallbackModelsText: string;
}): string {
  const body = `
      <div class="card" style="border-left: 4px solid var(--primary);">
        <div class="catalog-meta">
          <div>
            <h2 style="margin:0 0 6px;">Trajectories &amp; Fallback-Chain Health</h2>
            <p class="muted" style="margin:0; line-height:1.5;">
              Every model call is logged as a <strong>full trajectory</strong>: each fallback stage
              attempted, failed, or skipped &mdash; with the reason &mdash; plus the winner, token usage,
              and cost. Use it to detect a provider/model in a chain that <strong>stopped answering</strong>
              or is being <strong>silently skipped</strong>.
            </p>
          </div>
          <div>
            <span class="pill catalog" style="font-size:12px; font-weight:600;">Agent-inspectable</span>
          </div>
        </div>
        <div class="routing-info-box" style="margin-top:14px; background:var(--surface-soft);">
          <p style="margin:0 0 8px; font-weight:600; color:var(--text);">Where the log lives (PQC-encrypted at rest)</p>
          <ul style="margin:0; padding-left:20px; color:var(--muted); line-height:1.6;">
            <li><strong>On disk:</strong> <code>~/.config/local-router/trajectories/trajectories.jsonl</code> &mdash; append-only machine-bound FIPS 203 ML-KEM-768 + AES-256-GCM envelopes (<code>0600</code>); large payloads spill gzip-compressed &amp; encrypted to <code>spill/&lt;sha256&gt;.pqc</code> (zero plaintext prompts/responses on disk).</li>
            <li><strong>API:</strong> <code>GET /api/trajectories</code> (summaries), <code>GET /api/trajectories/health</code> (per-chain analysis), <code>GET /api/trajectories/:id</code> (full record, <code>?part=request|response|thinking|toolCalls|outbound&amp;stage=N</code>), <code>GET /api/trajectories/export</code> (redacted by default; <code>?mode=full&amp;confirm=plaintext</code> opt-in).</li>
            <li><strong>CLI:</strong> run <code>local-router traces</code> (or <code>local-router traces --export</code>) to inspect or export decrypted traces from the local authenticated server.</li>
          </ul>
        </div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <h3 style="margin:0;">Chain health</h3>
          <div class="button-row" style="margin:0;">
            <button type="button" class="button-secondary" onclick="loadTrajectoryHealth()">🔄 Refresh</button>
          </div>
        </div>
        <div id="trajectoryHealth" style="margin-top:10px;">Loading&hellip;</div>
        <p class="muted" style="margin:12px 0 0;">
          Flags: <span class="pill status-pill pending">never_answers</span> attempted repeatedly, never succeeded &middot;
          <span class="pill status-pill pending">always_skipped</span> skipped every time it was considered &middot;
          <span class="pill status-pill pending">recent_error_spike</span> failure rate recently jumped &middot;
          <span class="pill status-pill pending">missing_from_plan</span> configured in the chain but never eligible, excluded, nor executed.
        </p>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <h3 style="margin:0;">Chain recommendations</h3>
          <div class="button-row" style="margin:0;">
            <button type="button" class="button-secondary" onclick="loadChainRecommendations()">Refresh</button>
          </div>
        </div>
        <div id="chainRecommendations" style="margin-top:10px;">Loading&hellip;</div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <h3 style="margin:0;">Team &amp; Member / Agent Overview</h3>
          <div class="button-row" style="margin:0;">
            <button type="button" class="button-secondary" onclick="loadTeamTrajectoryOverview()">🔄 Refresh</button>
          </div>
        </div>
        <div id="trajectoryTeamOverview" style="margin-top:10px;">Loading&hellip;</div>
        <p class="muted" style="margin:12px 0 0;">
          Requests authenticated with a team parent key (<code>lrk_tm_...</code>) or employee/agent sub-key (<code>lrk_sk_...</code>) are cryptographically verified against your ML-DSA-65 lease and rolled up here by team and individual member or agent tooling name. Click any team or member row to filter the trajectories below, or manage keys under <a href="/config/account#acctTeamsCard">Account &rarr; Teams &amp; Sub-Keys</a>.
        </p>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <h3 style="margin:0;">Recent trajectories</h3>
          <div class="button-row" style="margin:0; gap:6px; align-items:center;">
            <select id="trajectoryTeamFilter" onchange="loadTrajectoryList()" style="font-size:12px;">
              <option value="">all teams</option>
            </select>
            <select id="trajectoryMemberFilter" onchange="loadTrajectoryList()" style="font-size:12px;">
              <option value="">all members/agents</option>
            </select>
            <select id="trajectoryRouteFilter" onchange="loadTrajectoryList()" style="font-size:12px;">
              <option value="">all routes</option>
            </select>
            <select id="trajectoryOutcomeFilter" onchange="loadTrajectoryList()" style="font-size:12px;">
              <option value="">all outcomes</option>
              <option value="success">success only</option>
              <option value="failure">failures only</option>
            </select>
            <button type="button" class="button-secondary" onclick="loadTrajectoryList()">🔄 Refresh</button>
            <a class="button button-secondary" href="/api/trajectories/export" style="text-decoration:none;">Export Redacted JSONL</a>
            <button type="button" class="button-secondary" onclick="exportFullTrajectories()">Export Full Plaintext&hellip;</button>
            <button type="button" onclick="clearTrajectories()">Clear log</button>
          </div>
        </div>
        <div id="trajectoryList" style="margin-top:10px;">Loading&hellip;</div>
        <p class="muted" style="margin:12px 0 0;">Click a row to expand its full stage timeline. <code>direct+cascade</code> means the requested direct model failed and the system fallback chain carried the request.</p>
      </div>
  `;
  return renderLayout('Trajectories', body, {
    defaultFallbackModelsText: params.defaultFallbackModelsText
  });
}

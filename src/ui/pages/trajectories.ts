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
              Inspect every routed call, fallback hop, error class, token usage, and team/agent attribution. Spot models that stop answering or get skipped automatically.
            </p>
          </div>
          <span class="pill catalog" style="font-size:12px; font-weight:600;">PQC Encrypted at Rest</span>
        </div>
        <details class="endpoint-help" style="margin:10px 0 0;">
          <summary>Storage, API &amp; CLI reference (zero plaintext on disk)</summary>
          <ul style="margin:6px 0 0 18px; padding:0; color:var(--muted); font-size:12px; line-height:1.6;">
            <li><strong>On disk:</strong> <code>~/.config/local-router/trajectories/trajectories.jsonl</code> — machine-bound FIPS 203 ML-KEM-768 + AES-256-GCM envelopes (<code>0600</code>); large payloads spill compressed &amp; encrypted to <code>spill/&lt;sha256&gt;.pqc</code>.</li>
            <li><strong>API:</strong> <code>GET /api/trajectories</code>, <code>GET /api/trajectories/health</code>, <code>GET /api/trajectories/:id?part=request|response|thinking|toolCalls|outbound&amp;stage=N</code>, <code>GET /api/trajectories/export</code> (redacted by default; <code>?mode=full&amp;confirm=plaintext</code> opt-in).</li>
            <li><strong>CLI:</strong> <code>local-router traces</code> or <code>local-router traces --export</code>.</li>
          </ul>
        </details>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <h3 style="margin:0;">Chain Health</h3>
          <div class="button-row" style="margin:0;">
            <button type="button" class="button-secondary" onclick="loadTrajectoryHealth()">🔄 Refresh</button>
          </div>
        </div>
        <div id="trajectoryHealth" style="margin-top:10px;">Loading&hellip;</div>
        <p class="muted" style="font-size:12px; margin:12px 0 0;">
          Badges: <span class="pill status-pill pending">Unresponsive</span> attempted repeatedly without success &middot;
          <span class="pill status-pill pending">Always Skipped</span> skipped on every attempt &middot;
          <span class="pill status-pill pending">Error Spike</span> sudden failure jump &middot;
          <span class="pill status-pill pending">Not Scheduled</span> in chain but never eligible or run.
        </p>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <h3 style="margin:0;">Chain Recommendations</h3>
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
        <p class="muted" style="font-size:12px; margin:12px 0 0;">
          Calls using a team key (<code>lrk_tm_...</code>) or scoped sub-key (<code>lrk_sk_...</code>) roll up here automatically. Click a row to filter trajectories below, or manage keys under <a href="/config/account#acctTeamsCard">Account &rarr; Teams &amp; Sub-Keys</a>.
        </p>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <h3 style="margin:0;">Recent Trajectories</h3>
          <div class="button-row" style="margin:0; gap:6px; align-items:center;">
            <button type="button" class="button-secondary" onclick="loadTrajectoryList()">🔄 Refresh</button>
            <a class="button button-secondary" href="/api/trajectories/export" style="text-decoration:none;padding:8px 12px;border-radius:4px;font-size:13px;" title="Download traces with prompts and secrets redacted">Export Redacted JSONL</a>
            <button type="button" class="button-secondary" onclick="exportFullTrajectories()" title="Opt-in decrypted export containing full request/response text">Export Plaintext&hellip;</button>
            <button type="button" class="button-danger" onclick="clearTrajectories()" title="Permanently delete local trajectory history">Clear Log</button>
          </div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px; align-items:center;">
          <select id="trajectoryTeamFilter" onchange="loadTrajectoryList()" style="width:auto; font-size:12px;" aria-label="Filter by team">
            <option value="">All teams</option>
          </select>
          <select id="trajectoryMemberFilter" onchange="loadTrajectoryList()" style="width:auto; font-size:12px;" aria-label="Filter by member or agent">
            <option value="">All members / agents</option>
          </select>
          <select id="trajectoryRouteFilter" onchange="loadTrajectoryList()" style="width:auto; font-size:12px;" aria-label="Filter by route">
            <option value="">All routes</option>
          </select>
          <select id="trajectoryOutcomeFilter" onchange="loadTrajectoryList()" style="width:auto; font-size:12px;" aria-label="Filter by outcome">
            <option value="">All outcomes</option>
            <option value="success">Success only</option>
            <option value="failure">Failures only</option>
          </select>
        </div>
        <div id="trajectoryList" style="margin-top:10px;">Loading&hellip;</div>
        <p class="muted" style="font-size:12px; margin:12px 0 0;">Click any row to expand its stage-by-stage timeline. <code>direct+cascade</code> means the requested direct model failed and the system fallback chain completed the request.</p>
      </div>
  `;
  return renderLayout('Trajectories', body, {
    defaultFallbackModelsText: params.defaultFallbackModelsText
  });
}

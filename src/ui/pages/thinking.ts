import { renderLayout } from './layout';

export function renderThinkingPage(params: {
  defaultFallbackModelsText: string;
}): string {
  const body = `
      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>System Prompt</h2>
            <p class="muted">Prepend a custom system prompt to every LLM request. Default: Chain of Draft (concise step-by-step reasoning).</p>
          </div>
          <div class="muted" id="systemPromptStatus">Loading...</div>
        </div>
        <div style="margin-top:12px;">
          <label style="display:inline-flex;align-items:center;gap:8px;font-weight:bold;cursor:pointer;">
            <input type="checkbox" id="systemPromptToggle" onchange="toggleSystemPrompt()" style="width:auto;"> Enable custom system prompt
          </label>
        </div>
        <div id="systemPromptFields" style="margin-top:12px; display:none;">
          <div class="form-group">
            <label for="systemPromptText">Prompt text</label>
            <textarea id="systemPromptText" rows="6" placeholder="Enter your system prompt..."></textarea>
          </div>
          <div class="button-row">
            <button onclick="saveSystemPrompt()">Save Prompt</button>
            <button class="button-secondary" onclick="resetSystemPromptToDefault()">Reset to Default (CoD)</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Thinking / Reasoning Level</h2>
            <p class="muted">Optional proxy override. When disabled, each IDE/CLI/script keeps its own reasoning settings unchanged.</p>
          </div>
          <div class="muted" id="thinkingLevelStatus">Loading...</div>
        </div>
        <div style="margin-top:12px;">
          <label style="display:inline-flex;align-items:center;gap:8px;font-weight:bold;cursor:pointer;">
            <input type="checkbox" id="thinkingProxyToggle" onchange="toggleThinkingProxy()" style="width:auto;"> Enable Local Router thinking overrides
          </label>
        </div>
        <div id="thinkingConfigFields" style="margin-top:12px; display:none;">
          <div class="form-group">
            <label for="thinkingLevelSelect">Global Thinking Level</label>
            <select id="thinkingLevelSelect" onchange="saveThinkingLevel()">
              <option value="none">none — disable reasoning (VS Code safe)</option>
              <option value="minimal">minimal — lightest reasoning budget</option>
              <option value="low">low — brief reasoning</option>
              <option value="medium">medium — balanced reasoning</option>
              <option value="high">high — extended reasoning</option>
              <option value="xhigh">xhigh — maximum (degrades to high where unsupported)</option>
            </select>
            <p class="muted" style="font-size:12px;margin-top:8px;">Providers receive only the control shape they support: boolean surfaces (Kimi, GLM, Qwen, Step, MiniMax) receive on/off; effort surfaces receive the level. Changes save automatically.</p>
          </div>
          <div class="form-group" id="providerThinkingLevels" style="margin-top:14px;">
            <label>Per-Provider Overrides</label>
            <p class="muted" style="font-size:12px;">Override the global level for individual providers; cleared overrides inherit the global level.</p>
            <div id="providerThinkingGrid" style="display:grid;grid-template-columns:repeat(auto-fit, minmax(220px, 1fr));gap:10px;margin-top:8px;"></div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="catalog-meta">
          <div>
            <h2>Wafer AI Zero Data Retention (ZDR)</h2>
            <p class="muted">Send the <code>Wafer-ZDR: required</code> header on eligible Wafer AI models (<code>GLM-5.1</code>, <code>Kimi-K2.6</code>, and <code>deepseek-v4-pro</code>).</p>
          </div>
          <div class="muted" id="waferZdrStatus">Loading...</div>
        </div>
        <div style="margin-top:12px;">
          <label style="display:inline-flex;align-items:center;gap:8px;font-weight:bold;cursor:pointer;">
            <input type="checkbox" id="waferZdrToggle" onchange="toggleWaferZdr()" style="width:auto;"> Require ZDR on eligible Wafer AI models
          </label>
        </div>
      </div>
`;
  return renderLayout('Prompt & Thinking Level', body, params);
}

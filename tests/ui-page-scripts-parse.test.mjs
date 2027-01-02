import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

// Regression for the 2026-09-04 "every config-page button is dead" class:
// a `'\n'` escape written inside the server-side TS template literal emits a
// REAL newline inside a quoted JS string in the served page, which is a
// SyntaxError — killing the ENTIRE inline script block (logout, chain edits,
// imports, everything silently stopped working). Every rendered page's
// <script> blocks must parse as JavaScript.

const pages = [
  { name: 'providers', load: () => import('../build/ui/pages/providers.js'), render: (m) => m.renderProvidersPage({ defaultFallbackModelsText: 'modal-proxy-a' }) },
  { name: 'fallback', load: () => import('../build/ui/pages/fallback.js'), render: (m) => m.renderFallbackPage({ defaultFallbackModelsText: 'modal-proxy-a' }) },
  { name: 'thinking', load: () => import('../build/ui/pages/thinking.js'), render: (m) => m.renderThinkingPage({ defaultFallbackModelsText: 'modal-proxy-a' }) },
  { name: 'agents', load: () => import('../build/ui/pages/agents.js'), render: (m) => m.renderAgentsPage({ defaultFallbackModelsText: 'modal-proxy-a' }) },
  { name: 'account', load: () => import('../build/ui/pages/account.js'), render: (m) => m.renderAccountPage({ defaultFallbackModelsText: 'modal-proxy-a' }) },
  { name: 'efficiency', load: () => import('../build/ui/pages/efficiency.js'), render: (m) => m.renderEfficiencyPage({ defaultFallbackModelsText: 'modal-proxy-a' }) },
  { name: 'trajectories', load: () => import('../build/ui/pages/trajectories.js'), render: (m) => m.renderTrajectoriesPage({ defaultFallbackModelsText: 'modal-proxy-a' }) },
];

for (const page of pages) {
  test(`rendered ${page.name} page contains only parseable <script> blocks`, async () => {
    const mod = await page.load();
    const html = page.render(mod);
    const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    let match;
    let count = 0;
    while ((match = scriptRegex.exec(html)) !== null) {
      count++;
      assert.doesNotThrow(() => {
        new vm.Script(match[1]);
      }, `${page.name} page script #${count} must parse as valid JavaScript (template-literal escaping bug class)`);
    }
    assert.ok(count >= 2, `${page.name} page should contain at least 2 script blocks`);
  });
}

test('rendered account page includes desktop shell external link interceptor for dashboard/pricing links', async () => {
  const mod = await import('../build/ui/pages/account.js');
  const html = mod.renderAccountPage({ defaultFallbackModelsText: 'modal-proxy-a' });
  assert.ok(html.includes('id="acctWebDashboardLink"'), 'account page must include dashboard button');
  assert.ok(html.includes('id="acctUpgradeLink"'), 'account page must include upgrade button');
  assert.ok(html.includes('function openExternalUrlInDesktopShell'), 'layout must route external links through desktop navigation handler');
  assert.ok(html.includes("document.addEventListener('click'"), 'layout must intercept target=_blank clicks inside Tauri');

  const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  const scripts = [...html.matchAll(scriptRegex)].map((m) => m[1]);
  const layoutScript = scripts.find((s) => s.includes('function openExternalUrlInDesktopShell'));
  assert.ok(layoutScript, 'layout script block must exist');

  // Execute the external-link interceptor snippet in a sandboxed VM for both Tauri and plain browser contexts
  const start = layoutScript.indexOf('function isDesktopShell()');
  const end = layoutScript.indexOf("safeInit('hydrateAppUpdateStatus'", start);
  assert.ok(start >= 0 && end > start, 'external link handler block must exist before hydrateAppUpdateStatus');
  const snippet = layoutScript.slice(start, end);

  const assigned = [];
  let clickHandler = null;
  const runCase = (isTauri, href) => {
    assigned.length = 0;
    clickHandler = null;
    const ctx = vm.createContext({
      window: {
        location: { href: 'http://127.0.0.1:11434/config/account', origin: 'http://127.0.0.1:11434', assign: (u) => assigned.push(u) },
        ...(isTauri ? { __TAURI_INTERNALS__: { invoke: async () => ({}) } } : {})
      },
      document: {
        addEventListener: (type, fn) => { if (type === 'click') clickHandler = fn; }
      },
      URL
    });
    new vm.Script(snippet).runInContext(ctx);
    assert.equal(typeof clickHandler, 'function', 'click listener must register');
    let prevented = false;
    clickHandler({
      target: { closest: () => ({ getAttribute: () => href }) },
      preventDefault: () => { prevented = true; }
    });
    return { prevented, assigned: [...assigned] };
  };

  assert.deepEqual(runCase(true, 'https://local-router.com/dashboard'), { prevented: true, assigned: ['https://local-router.com/dashboard'] });
  assert.deepEqual(runCase(true, 'https://local-router.com/pricing'), { prevented: true, assigned: ['https://local-router.com/pricing'] });
  assert.deepEqual(runCase(true, '/config/providers'), { prevented: false, assigned: [] });
  assert.deepEqual(runCase(true, 'javascript:alert(1)'), { prevented: false, assigned: [] });
  assert.deepEqual(runCase(false, 'https://local-router.com/dashboard'), { prevented: false, assigned: [] });
});

test('rendered account page omits removed prestige companion and all section jump-links resolve', async () => {
  const mod = await import('../build/ui/pages/account.js');
  const html = mod.renderAccountPage({ defaultFallbackModelsText: 'modal-proxy-a' });
  assert.doesNotMatch(html, /acctPacketPet|acctPetSvg|acctPetStatus|acctPetStage|Prestige Companion/i);

  const hashHrefMatches = [...html.matchAll(/href="#([A-Za-z0-9_-]+)"/g)].map((m) => m[1]);
  assert.ok(hashHrefMatches.length >= 4, 'account page should expose section jump-links');
  for (const targetId of hashHrefMatches) {
    assert.ok(
      html.includes(`id="${targetId}"`),
      `account page anchor href="#${targetId}" must resolve to an existing element id`
    );
  }
});

test('GUI clarity overhaul preserves single-home controls and removes duplicated widgets', async () => {
  const providersMod = await import('../build/ui/pages/providers.js');
  const agentsMod = await import('../build/ui/pages/agents.js');
  const accountMod = await import('../build/ui/pages/account.js');
  const trajectoriesMod = await import('../build/ui/pages/trajectories.js');

  const providersHtml = providersMod.renderProvidersPage({ defaultFallbackModelsText: 'modal-proxy-a' });
  assert.doesNotMatch(providersHtml, /class="theme-panel"/, 'duplicate top theme slider removed from providers page');
  assert.match(providersHtml, /id="manualModelManagerDetails"/, 'manual model manager collapsed into disclosure');
  assert.match(providersHtml, /class="nav-group-label"/, 'sidebar nav grouped cleanly');
  assert.doesNotMatch(providersHtml, /window\.scrollTo\(\{\s*top:\s*0/, 'setMessage uses fixed toast instead of jumping scroll');

  const agentsHtml = agentsMod.renderAgentsPage({ defaultFallbackModelsText: 'modal-proxy-a' });
  assert.doesNotMatch(agentsHtml, /id="bridgeTunnelTokenInput"/, 'duplicate bridge card removed from agents page');
  assert.match(agentsHtml, /href="\/config\/account#acctConnectionsCard"/, 'agents page links to canonical bridge controls on account');
  assert.match(agentsHtml, /all 4 managed agent harnesses/i, 'agents page reflects all 4 managed harnesses');

  const accountHtml = accountMod.renderAccountPage({ defaultFallbackModelsText: 'modal-proxy-a' });
  assert.match(accountHtml, /Which key should I use\?/, 'account page includes concise key guide');
  assert.match(accountHtml, /id="acctTunnelTokenInput"/, 'account page owns canonical tunnel token control');
  assert.match(accountHtml, /id="acctCryptoDetails"/, 'account page collapses raw cryptographic hashes');

  const trajHtml = trajectoriesMod.renderTrajectoriesPage({ defaultFallbackModelsText: 'modal-proxy-a' });
  assert.match(trajHtml, /class="button-danger"/, 'Clear Log uses danger styling rather than primary CTA');
  assert.match(trajHtml, /Unresponsive/, 'health badges use plain-English labels');
});

test('rendered fallback page executes renderFallbackRoutes and renderFallbackCandidateList cleanly with subscription and cooldown badges', async () => {
  const mod = await import('../build/ui/pages/fallback.js');
  const html = mod.renderFallbackPage({ defaultFallbackModelsText: 'zai-glm-5.4' });
  const scripts = [];
  const lower = html.toLowerCase();
  let cursor = 0;
  while (cursor < html.length) {
    const openIdx = lower.indexOf('<script', cursor);
    if (openIdx === -1) break;
    const tagEnd = html.indexOf('>', openIdx);
    if (tagEnd === -1) break;
    const closeIdx = lower.indexOf('</script', tagEnd + 1);
    if (closeIdx === -1) break;
    scripts.push(html.slice(tagEnd + 1, closeIdx));
    cursor = closeIdx + 8;
  }
  assert.ok(scripts.length > 0);

  const elements = {
    fallbackCount: { innerText: '' },
    fallbackRouteList: { innerHTML: '', querySelectorAll: () => [] },
    fallbackCandidateList: { innerHTML: '', querySelectorAll: () => [] },
    fallbackModelsText: { value: '' }
  };
  const ctx = vm.createContext({
    window: { location: { pathname: '/config/fallback', search: '' }, scrollTo() {} },
    document: {
      readyState: 'loading',
      documentElement: { style: { setProperty() {} }, dataset: {} },
      getElementById: (id) => elements[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) }),
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    console,
    Date,
    Number,
    Math,
    Map,
    Set,
    URLSearchParams
  });

  for (const script of scripts) {
    vm.runInContext(script, ctx);
  }
  const futureIso = new Date(Date.now() + 90 * 60 * 1000).toISOString();
  vm.runInContext(`
    fallbackRoutes = [{
      id: 'local-router/fallback-models',
      routeId: 'fallback-models',
      models: ['zai-glm-5.4', 'antigravity-gemini-4-neon-medium'],
      disabledModels: [],
      chainDetails: [
        {
          id: 'zai-glm-5.4',
          provider: 'zai',
          serving: true,
          quarantined: false,
          subscriptionLimit: { enabled: true, windowHours: 5 },
          status: 'ready'
        },
        {
          id: 'antigravity-gemini-4-neon-medium',
          provider: 'antigravity',
          serving: false,
          quarantined: true,
          quarantineUntil: ${JSON.stringify(futureIso)},
          quarantineReason: 'subscription limit (5h window) exhausted',
          subscriptionLimit: { enabled: true, windowHours: 5 },
          status: 'ready'
        }
      ]
    }];
    activeFallbackRouteId = 'local-router/fallback-models';
    fallbackCandidateStore = [
      { model: 'zai-glm-5.4', enabled: true },
      { model: 'antigravity-gemini-4-neon-medium', enabled: true }
    ];
    renderFallbackRoutes();
    renderFallbackCandidateList();
  `, ctx);

  assert.match(elements.fallbackRouteList.innerHTML, /Sub · 5h/, 'route summary must render subscription badge');
  assert.match(elements.fallbackRouteList.innerHTML, /Cooldown · 1h 30m|Cooldown · 1h 29m/, 'route summary must render cooldown countdown');
  assert.match(elements.fallbackCandidateList.innerHTML, /zai-glm-5\.4/, 'candidate list must render active steps');
  assert.match(elements.fallbackCandidateList.innerHTML, /Sub · 5h/, 'candidate list must render subscription badge');
  assert.match(elements.fallbackCandidateList.innerHTML, /Cooldown · /, 'candidate list must render cooldown countdown');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { renderLayout } from '../build/ui/pages/layout.js';

const html = renderLayout('Test', '<p>body</p>', { defaultFallbackModelsText: '' });

function extractHeadScript(doc) {
  const headMatch = doc.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>[\s\S]*?<\/head>/);
  assert.ok(headMatch, 'expected inline head script in rendered layout');
  return headMatch[1];
}

function extractUpdaterScript(doc) {
  const start = doc.indexOf('// -- Check for updates');
  assert.ok(start >= 0, 'expected updater section in rendered layout');
  const end = doc.indexOf("safeInit('hydrateAppUpdateStatus'", start);
  assert.ok(end > start, 'expected hydrateAppUpdateStatus init after updater section');
  return doc.slice(start, end);
}

function createThemeTestEnv({ prefersDark = false, initialStorage = {} } = {}) {
  const store = new Map(Object.entries(initialStorage));
  const styleProps = new Map();
  const elements = {
    colorSchemeScale: { value: '0' },
    colorSchemeValue: { innerText: '' },
    themeSelect: { value: 'light' }
  };
  const mediaListeners = [];
  const mediaQuery = {
    matches: prefersDark,
    addEventListener(event, fn) {
      if (event === 'change') mediaListeners.push(fn);
    }
  };
  const documentElement = {
    style: {
      colorScheme: 'light',
      setProperty(name, value) {
        styleProps.set(name, value);
      }
    },
    dataset: {}
  };
  const sandbox = {
    localStorage: {
      getItem(k) { return store.has(k) ? store.get(k) : null; },
      setItem(k, v) { store.set(k, String(v)); },
      removeItem(k) { store.delete(k); }
    },
    document: {
      documentElement,
      getElementById(id) { return elements[id] || null; }
    },
    window: {
      matchMedia() { return mediaQuery; }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(extractHeadScript(html), sandbox);
  return {
    sandbox,
    store,
    styleProps,
    elements,
    documentElement,
    triggerSystemThemeChange(nextDark) {
      mediaQuery.matches = nextDark;
      for (const fn of mediaListeners) fn({ matches: nextDark });
    }
  };
}

test('main app exposes a check-for-updates control', () => {
  assert.match(html, /id="appUpdateStatus"/);
  assert.match(html, /function checkForAppUpdates/);
  assert.match(html, /function hydrateAppUpdateStatus/);
  assert.match(html, /hydrateAppUpdateStatus\(\)/);
  assert.match(html, /Check for updates/);
});

test('main app never exposes the git-pull apply endpoint', () => {
  assert.equal(html.includes('/api/apply-update'), false);
  assert.equal(html.includes("invoke('install_update')") || html.includes('invoke("install_update")'), true);
});

test('sidebar updater stacks text above wrapped action buttons without nowrap overflow', () => {
  assert.equal(html.includes('style="white-space:nowrap;">\' + text + buttons'), false);
  assert.match(html, /\.app-update-actions\s*\{[\s\S]*flex-wrap:\s*wrap/);

  const statusEl = { innerHTML: '', textContent: '' };
  const messages = [];
  const sandbox = {
    escapeHtml(value) {
      return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },
    document: {
      getElementById(id) { return id === 'appUpdateStatus' ? statusEl : null; }
    },
    window: {
      __TAURI_INTERNALS__: {
        async invoke(cmd) {
          if (cmd === 'update_status') {
            return { current_version: '1.2.4', label: '⬆ Install v1.2.5 Update', update_available: true, available_version: '1.2.5' };
          }
          if (cmd === 'check_updates') {
            return { current_version: '1.2.4', label: '✓ Up to date (v1.2.4)', update_available: false, available_version: null };
          }
          return null;
        }
      }
    },
    setMessage(msg, type) { messages.push({ msg, type }); },
    setTimeout,
    setInterval,
    clearInterval
  };
  vm.createContext(sandbox);
  vm.runInContext(extractUpdaterScript(html), sandbox);

  sandbox.renderAppUpdateStatus(
    { current_version: '1.2.4', label: '⬆ Install v1.2.5 Update', update_available: true, available_version: '1.2.5<script>' },
    true
  );
  assert.match(statusEl.innerHTML, /class="app-update-text available">Update v1\.2\.5&lt;script&gt; available<\/div>/);
  assert.match(statusEl.innerHTML, /<div class="app-update-actions">[\s\S]*onclick="installAppUpdate\(\)">Install<\/button>[\s\S]*onclick="checkForAppUpdates\(\)">Check for updates<\/button><\/div>/);

  sandbox.renderAppUpdateStatus(
    { current_version: '1.2.4', label: 'Update failed — Check for Updates', update_available: false, available_version: null },
    true
  );
  assert.match(statusEl.innerHTML, /class="app-update-text error">Update failed — try again<\/div>/);
  assert.equal(statusEl.innerHTML.includes('installAppUpdate'), false);
});

test('sidebar theme dropdown switches light, dark, and system modes and stays synced with slider', () => {
  const env = createThemeTestEnv({ prefersDark: false });

  // Switch to Dark via dropdown
  env.sandbox.setTheme('dark');
  assert.equal(env.documentElement.dataset.themeScale, '100');
  assert.equal(env.documentElement.dataset.themeMode, 'dark');
  assert.equal(env.documentElement.style.colorScheme, 'dark');
  assert.equal(env.elements.colorSchemeScale.value, '100');
  assert.equal(env.elements.themeSelect.value, 'dark');
  assert.equal(env.store.get('local-router-config-color-scheme-scale'), '100');

  // Switch to Light via dropdown
  env.sandbox.setTheme('light');
  assert.equal(env.documentElement.dataset.themeScale, '0');
  assert.equal(env.documentElement.dataset.themeMode, 'light');
  assert.equal(env.documentElement.style.colorScheme, 'light');
  assert.equal(env.elements.colorSchemeScale.value, '0');
  assert.equal(env.elements.themeSelect.value, 'light');
  assert.equal(env.store.get('local-router-config-color-scheme-scale'), '0');

  // Switch to System mode and follow OS preference changes
  env.sandbox.setTheme('system');
  assert.equal(env.store.get('local-router-config-theme-mode'), 'system');
  assert.equal(env.elements.themeSelect.value, 'system');
  assert.equal(env.documentElement.dataset.themeScale, '0');

  env.triggerSystemThemeChange(true);
  assert.equal(env.documentElement.dataset.themeScale, '100');
  assert.equal(env.documentElement.style.colorScheme, 'dark');
  assert.equal(env.elements.colorSchemeScale.value, '100');
  assert.equal(env.elements.themeSelect.value, 'system');

  // Dragging slider clears system mode and syncs dropdown
  env.sandbox.setThemeScale('100');
  assert.equal(env.store.has('local-router-config-theme-mode'), false);
  assert.equal(env.elements.themeSelect.value, 'dark');

  env.sandbox.setThemeScale('25');
  assert.equal(env.elements.themeSelect.value, 'light');

  // Invalid mode is ignored
  env.sandbox.setTheme('invalid-mode');
  assert.equal(env.documentElement.dataset.themeScale, '25');
  assert.equal(env.elements.themeSelect.value, 'light');

  // Reloading with persisted dark scale syncs #themeSelect to dark (not default light)
  const reloaded = createThemeTestEnv({
    prefersDark: false,
    initialStorage: { 'local-router-config-color-scheme-scale': '100' }
  });
  assert.equal(reloaded.documentElement.dataset.themeScale, '100');
  assert.equal(reloaded.elements.themeSelect.value, 'dark');
  assert.equal(reloaded.elements.colorSchemeScale.value, '100');
});

test('tray and app are registered against the same signed updater commands', () => {
  const updater = readFileSync('src-tauri/src/updater.rs', 'utf8');
  const lib = readFileSync('src-tauri/src/lib.rs', 'utf8');
  const tray = readFileSync('src-tauri/src/tray.rs', 'utf8');
  const tauriConf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
  assert.match(updater, /#\[tauri::command\]/);
  assert.match(updater, /pub async fn check_updates/);
  assert.match(updater, /pub fn update_status/);
  assert.match(updater, /pub fn install_update/);
  assert.match(lib, /updater::check_updates/);
  assert.match(lib, /updater::update_status/);
  assert.match(lib, /updater::install_update/);
  assert.match(lib, /restart_daemon/);
  assert.match(tray, /"updates"/);
  assert.match(tray, /Check for Updates/);
  assert.equal(
    tauriConf?.bundle?.resources?.['resources/server/local-router-server.cjs'],
    'server/local-router-server.cjs',
    'desktop installer must bundle the self-contained router server for cross-architecture parity'
  );
});

test('update banner is pinned above scrolling main-content and surfaces both updates and daemon mismatches', async () => {
  // Structural CSS & DOM checks: #appUpdateBanner sits strictly before <main class="main-content">
  // inside .main-column so scrolling content can never overlap or clip the Install button.
  assert.match(html, /body\s*\{[\s\S]*max-width:\s*none;/);
  assert.match(html, /\.sidebar\s*\{[\s\S]*z-index:\s*30;/);
  assert.match(html, /\.sidebar-footer\s*\{[\s\S]*flex-shrink:\s*0;[\s\S]*overflow:\s*visible;/);
  assert.match(html, /\.main-column\s*\{[\s\S]*display:\s*flex;[\s\S]*flex-direction:\s*column;[\s\S]*overflow:\s*hidden;/);
  assert.match(html, /\.main-content\s*\{[\s\S]*min-height:\s*0;[\s\S]*overflow-y:\s*auto;/);

  const colIdx = html.indexOf('<div class="main-column">');
  const bannerIdx = html.indexOf('id="appUpdateBanner"');
  const mainIdx = html.indexOf('<main class="main-content">');
  assert.ok(colIdx > 0 && bannerIdx > colIdx && mainIdx > bannerIdx, 'banner must precede scrolling main-content inside main-column');

  const statusEl = { innerHTML: '', textContent: '' };
  const bannerEl = { innerHTML: '', className: '', style: { display: 'none' } };
  let mockHealth = { ok: true, app: 'local-router', appVersion: '1.2.10' };
  const invoked = [];

  const sandbox = {
    escapeHtml(value) {
      return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },
    document: {
      getElementById(id) {
        if (id === 'appUpdateStatus') return statusEl;
        if (id === 'appUpdateBanner') return bannerEl;
        return null;
      }
    },
    window: {
      __TAURI_INTERNALS__: {
        async invoke(cmd) {
          invoked.push(cmd);
          return null;
        }
      },
      location: { reload() {} }
    },
    async fetch(url) {
      if (url === '/api/health') {
        return { ok: true, async json() { return mockHealth; } };
      }
      return { ok: false, async json() { return {}; } };
    },
    setMessage() {},
    setTimeout,
    setInterval,
    clearInterval
  };
  vm.createContext(sandbox);
  vm.runInContext(extractUpdaterScript(html), sandbox);

  // 1. Signed update available shows un-obscurable top banner with Install button.
  sandbox.renderAppUpdateStatus(
    { current_version: '1.2.11', label: '⬆ Install v1.2.12 Update', update_available: true, available_version: '1.2.12' },
    true
  );
  assert.equal(bannerEl.style.display, 'flex');
  assert.match(bannerEl.innerHTML, /Install v1\.2\.12 &amp; Restart/);
  assert.match(bannerEl.innerHTML, /onclick="installAppUpdate\(\)"/);

  // Dismiss hides top banner for this version while sidebar control remains clickable.
  sandbox.dismissAppUpdateBanner();
  assert.equal(bannerEl.style.display, 'none');
  assert.match(statusEl.innerHTML, /onclick="installAppUpdate\(\)"/);

  // 2. Daemon version mismatch shows warning banner with Restart Server button.
  await sandbox.checkDaemonVersionParity('1.2.12');
  assert.equal(bannerEl.style.display, 'flex');
  assert.match(bannerEl.className, /mismatch/);
  assert.match(bannerEl.innerHTML, /Restart Server/);
  assert.match(bannerEl.innerHTML, /1\.2\.10/);

  await sandbox.restartDesktopDaemonFromBanner();
  assert.deepEqual(invoked, ['restart_daemon']);

  // Matching version clears mismatch banner.
  mockHealth = { ok: true, app: 'local-router', appVersion: '1.2.12' };
  await sandbox.checkDaemonVersionParity('1.2.12');
  assert.equal(bannerEl.style.display, 'none');
});

test('bundled desktop server boots identically and serves /api/health version + Account Fallback Sync UI', async () => {
  const { execFileSync, spawn } = await import('node:child_process');
  const { mkdtempSync, rmSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const net = await import('node:net');

  const tmpBundleDir = mkdtempSync(path.join(tmpdir(), 'lr-desktop-bundle-'));
  const tmpConfigDir = mkdtempSync(path.join(tmpdir(), 'lr-desktop-cfg-'));
  let child = null;

  try {
    execFileSync(process.execPath, ['scripts/bundle-desktop-server.mjs', '--out', tmpBundleDir], {
      cwd: process.cwd(),
      stdio: 'pipe'
    });
    const bundlePath = path.join(tmpBundleDir, 'local-router-server.cjs');
    assert.equal(existsSync(bundlePath), true, 'expected bundled desktop server file');

    // Reserve an ephemeral loopback port.
    const port = await new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        srv.close(() => resolve(addr.port));
      });
      srv.on('error', reject);
    });

    const pkgVersion = JSON.parse(readFileSync('package.json', 'utf8')).version;
    child = spawn(process.execPath, [bundlePath], {
      cwd: tmpBundleDir,
      env: {
        ...process.env,
        PORT: String(port),
        LOCAL_ROUTER_CONFIG_DIR: tmpConfigDir,
        LOCAL_ROUTER_FORCE_SERVE: 'true',
        LOCAL_ROUTER_CLOUD_SYNC: 'false',
        LOCAL_ROUTER_SKIP_STARTUP_PROBE: '1'
      },
      stdio: 'ignore'
    });

    // Wait up to 8s for /api/health to respond.
    let health = null;
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (res.ok) {
          health = await res.json();
          break;
        }
      } catch { /* booting */ }
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(health, 'bundled desktop server did not come online in time');
    assert.equal(health.app, 'local-router');
    assert.equal(health.appVersion, pkgVersion);

    const fallbackRes = await fetch(`http://127.0.0.1:${port}/config/fallback`);
    assert.equal(fallbackRes.status, 200);
    const fallbackHtml = await fallbackRes.text();
    assert.match(fallbackHtml, /id="cloudSyncCard"/);
    assert.match(fallbackHtml, /Account Fallback Sync \(PQC Multi-Device\)/);
    assert.match(fallbackHtml, /id="appUpdateBanner"/);
  } finally {
    if (child && !child.killed) {
      child.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 250));
      if (!child.killed) child.kill('SIGKILL');
    }
    rmSync(tmpBundleDir, { recursive: true, force: true });
    rmSync(tmpConfigDir, { recursive: true, force: true });
  }
});

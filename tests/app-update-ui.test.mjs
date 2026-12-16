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
  assert.match(updater, /#\[tauri::command\]/);
  assert.match(updater, /pub async fn check_updates/);
  assert.match(updater, /pub fn update_status/);
  assert.match(updater, /pub fn install_update/);
  assert.match(lib, /updater::check_updates/);
  assert.match(lib, /updater::update_status/);
  assert.match(lib, /updater::install_update/);
  assert.match(tray, /"updates"/);
  assert.match(tray, /Check for Updates/);
});

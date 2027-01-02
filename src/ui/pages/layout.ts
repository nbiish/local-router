export function escapeHtml(str: string | number | boolean | null | undefined): string {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderLayout(
  title: string,
  bodyHtml: string,
  params: {
    defaultFallbackModelsText: string;
  }
): string {
  function jsString(s: string): string {
    return JSON.stringify(s).replace(/[\u2028\u2029]/g, c => c === '\u2028' ? '\\u2028' : '\\u2029');
  }
  const defaultFallbackModelsTextJs = jsString(params.defaultFallbackModelsText);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${title} | Local Router</title>
  <style>


        :root {
          color-scheme: light;
          --app-bg: rgb(244, 247, 251);
          --surface: rgb(255, 255, 255);
          --surface-soft: rgb(249, 251, 254);
          --surface-raised: rgb(255, 255, 255);
          --text: rgb(28, 36, 48);
          --muted: rgb(91, 101, 116);
          --border: rgb(214, 224, 236);
          --border-strong: rgb(196, 209, 225);
          --primary: rgb(0, 103, 179);
          --primary-hover: rgb(0, 79, 140);
          --primary-text: rgb(255, 255, 255);
          --primary-soft: rgb(231, 242, 255);
          --secondary-bg: rgb(244, 247, 250);
          --secondary-hover: rgb(232, 238, 246);
          --success-bg: rgb(231, 248, 238);
          --success-text: rgb(31, 122, 61);
          --warning-bg: rgb(255, 243, 221);
          --warning-text: rgb(138, 91, 0);
          --danger-text: rgb(180, 35, 24);
          --log-bg: rgb(15, 23, 42);
          --log-text: rgb(209, 213, 219);
          --shadow: rgba(15, 23, 42, 0.12);
          --focus-ring: rgba(0, 122, 204, 0.18);
        }
        * { box-sizing: border-box; }
        body {
          font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          max-width: 960px;
          margin: 40px auto;
          padding: 20px;
          background: var(--app-bg);
          color: var(--text);
          transition: background-color 160ms ease, color 160ms ease;
        }
        .card {
          background: var(--surface);
          color: var(--text);
          padding: 20px;
          border: 1px solid var(--border);
          border-radius: 8px;
          box-shadow: 0 8px 24px var(--shadow);
          margin-bottom: 20px;
          transition: background-color 160ms ease, border-color 160ms ease, box-shadow 160ms ease;
        }
        h2, h3, h4, h5 { color: var(--text); }
        .form-group { margin-bottom: 15px; }
        label { display: block; margin-bottom: 5px; font-weight: bold; }
        input, textarea, select {
          width: 100%;
          padding: 8px;
          color: var(--text);
          background: var(--surface-raised);
          border: 1px solid var(--border-strong);
          border-radius: 4px;
        }
        input:focus, textarea:focus, select:focus {
          outline: none;
          border-color: var(--primary);
          box-shadow: 0 0 0 3px var(--focus-ring);
        }
        input:disabled { color: var(--muted); background: var(--surface-soft); }
        textarea { min-height: 140px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace; font-size: 13px; }
        button {
          background: var(--primary);
          color: var(--primary-text);
          border: 1px solid transparent;
          padding: 10px 15px;
          border-radius: 4px;
          cursor: pointer;
        }
        button:hover { background: var(--primary-hover); }
        a { color: var(--primary); }
        #message { margin-top: 15px; font-weight: bold; color: var(--success-text); }
        .muted { color: var(--muted); font-size: 14px; }
        .catalog { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 12px; margin-top: 16px; }
        .provider-group { border: 1px solid var(--border); border-radius: 8px; padding: 14px; background: var(--surface-soft); }
        .provider-group h3 { margin: 0 0 8px; font-size: 16px; }
        .model-list { list-style: none; padding: 0; margin: 0; }
        .provider-group .model-list { max-height: 360px; overflow-y: auto; padding-right: 4px; }
        .model-list li { padding: 6px 0; border-top: 1px solid var(--border); font-size: 14px; word-break: break-word; }
        .model-list li:first-child { border-top: 0; }
        .curation-provider-search { width: 100%; margin: 0 0 8px; box-sizing: border-box; }
        .catalog-search-bar { display: flex; align-items: center; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
        .catalog-search-bar input[type="search"] { flex: 1; min-width: 220px; }
        .catalog-search-bar button { padding: 8px 14px; font-size: 13px; white-space: nowrap; }
        .catalog-meta { display: flex; justify-content: space-between; gap: 12px; align-items: center; }
        .provider-picker { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; align-items: end; margin-top: 16px; }
        .provider-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; margin-top: 16px; }
        .provider-card { border: 1px solid var(--border); border-radius: 8px; padding: 14px; background: var(--surface-raised); }
        .provider-card.active { border-color: var(--primary); box-shadow: 0 0 0 2px var(--focus-ring); }
        .provider-card h4 { margin: 0 0 8px; font-size: 15px; }
        .provider-card .row { margin-top: 10px; }
        .custom-provider-panel { border: 1px dashed var(--border-strong); border-radius: 8px; padding: 14px; margin: 12px 0; background: var(--surface-soft); }
        .endpoint-help { margin: 12px 0; font-size: 13px; }
        .endpoint-help summary { cursor: pointer; font-weight: 600; }
        .endpoint-help table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
        .endpoint-help th, .endpoint-help td { border: 1px solid var(--border); padding: 6px 8px; text-align: left; }
        .pill.custom { background: var(--warning-bg); color: var(--warning-text); }
        .pill.catalog { background: var(--primary-soft); color: var(--primary); }
        #providerKeySection.hidden { display: none; }
        .pill { display: inline-block; padding: 3px 8px; border-radius: 999px; background: var(--primary-soft); color: var(--primary); font-size: 12px; margin-left: 8px; }
        .status-pill { margin: 8px 0 0; margin-left: 0; }
        .status-pill.configured { background: var(--success-bg); color: var(--success-text); }
        .status-pill.pending { background: var(--warning-bg); color: var(--warning-text); }
        .candidate-status { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 700; margin-left: 6px; }
        .candidate-status.ready { background: var(--success-bg); color: var(--success-text); }
        .candidate-status.no-key { background: var(--warning-bg); color: var(--warning-text); }
        .candidate-status.unavailable { background: var(--secondary-bg); color: var(--muted); }
        .variant-pill { display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 700; margin-left: 6px; vertical-align: middle; letter-spacing: 0.02em; white-space: nowrap; }
        .variant-pill.tee { background: var(--primary-soft); color: var(--primary); }
        .variant-pill.free { background: var(--success-bg); color: var(--success-text); }
        .variant-pill.batch { background: var(--warning-bg); color: var(--warning-text); }
        .variant-pill.other { background: var(--secondary-bg); color: var(--muted); }
        .model-row-actions { display: inline-flex; gap: 8px; align-items: center; margin-left: auto; flex-shrink: 0; }
        .routing-info-box {
          margin-top: 14px;
          padding: 12px 14px;
          border: 1px solid var(--border);
          border-radius: 8px;
          background: var(--surface-soft);
          font-size: 13px;
          line-height: 1.55;
        }
        .routing-info-box h4 { margin: 0 0 8px; font-size: 14px; }
        .routing-info-box ul { margin: 8px 0 0 18px; padding: 0; }
        .routing-info-box li { margin: 4px 0; }
        .row-actions { display: flex; gap: 10px; }
        .button-row { display: flex; gap: 10px; flex-wrap: wrap; }
        .button-secondary { background: var(--secondary-bg); color: var(--text); border: 1px solid var(--border-strong); }
        .button-secondary:hover { background: var(--secondary-hover); }
        .button-danger { background: transparent; color: var(--danger-text); border: 1px solid var(--danger-text); }
        .button-danger:hover { background: var(--danger-text); color: #ffffff; }
        .nav-group-label {
          font-size: 10px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          color: var(--muted);
          padding: 10px 14px 3px;
        }
        .nav-group-label:first-child { padding-top: 2px; }
        .badge-legend { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
        .key-guide-table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .key-guide-table td { padding: 5px 8px 5px 0; border-top: 1px solid var(--border); vertical-align: top; }
        .key-guide-table tr:first-child td { border-top: 0; }
        #message {
          position: fixed;
          right: 24px;
          bottom: 20px;
          z-index: 200;
          max-width: 440px;
          margin: 0;
          padding: 12px 16px;
          border-radius: 8px;
          font-size: 13px;
          font-weight: 600;
          background: var(--surface-raised);
          border: 1px solid var(--border-strong);
          border-left: 4px solid var(--success-text);
          color: var(--success-text);
          box-shadow: 0 10px 28px var(--shadow);
          cursor: pointer;
        }
        #message.error { color: var(--danger-text); border-left-color: var(--danger-text); }
        #message.success { color: var(--success-text); border-left-color: var(--success-text); }
        .theme-panel {
          display: grid;
          grid-template-columns: minmax(180px, 0.45fr) 1fr;
          gap: 18px;
          align-items: center;
          margin-bottom: 18px;
          padding: 14px;
          border: 1px solid var(--border);
          border-radius: 8px;
          background: var(--surface-soft);
        }
        .theme-title { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; }
        .theme-value { color: var(--muted); font-size: 13px; font-weight: 700; }
        .theme-slider { display: grid; gap: 7px; }
        .theme-slider input[type="range"] { padding: 0; border: 0; accent-color: var(--primary); background: transparent; }
        .theme-scale-labels { display: flex; justify-content: space-between; color: var(--muted); font-size: 12px; }        .model-flag-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 8px; margin-top: 10px; }
        .flag-toggle { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: var(--text); }
        .flag-toggle input { width: auto; margin: 0; }
        .provider-group.active { border-color: var(--primary); box-shadow: 0 0 0 1px var(--primary-soft); }
        .provider-model-list { margin-top: 14px; border: 1px solid var(--border); border-radius: 8px; overflow-x: hidden; overflow-y: auto; max-height: 360px; }
        .provider-model-item { padding: 10px 12px; border-top: 1px solid var(--border); background: var(--surface-raised); }
        .provider-model-item:first-child { border-top: 0; }
        .provider-model-item h5 { margin: 0 0 4px; font-size: 14px; }
        .provider-model-item .meta { font-size: 12px; color: var(--muted); margin: 3px 0; }
        .provider-model-item .tags { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
        .provider-model-item .tag { font-size: 11px; color: var(--primary); background: var(--primary-soft); border-radius: 999px; padding: 2px 7px; }
        .provider-model-item .actions { margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap; }
        .provider-model-empty { padding: 10px 12px; font-size: 13px; color: var(--muted); background: var(--surface-soft); }
        .fallback-route-list { margin-top: 14px; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
        .fallback-route-item { padding: 10px 12px; border-top: 1px solid var(--border); background: var(--surface-raised); }
        .fallback-route-item:first-child { border-top: 0; }
        .fallback-route-item h4 { margin: 0 0 4px; font-size: 14px; }
        .fallback-route-item .meta { font-size: 12px; color: var(--muted); margin: 3px 0; word-break: break-word; }
        .fallback-route-item .actions { margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap; }
        .fallback-route-empty { padding: 10px 12px; font-size: 13px; color: var(--muted); background: var(--surface-soft); }
        .dropdown-search-container { position: relative; }
        .dropdown-search-menu { position: absolute; top: 100%; left: 0; right: 0; max-height: 240px; overflow-y: auto; background: var(--surface-raised); border: 1px solid var(--border-strong); border-radius: 4px; z-index: 100; box-shadow: 0 4px 12px var(--shadow); display: none; }
        .dropdown-search-item { padding: 8px 10px; cursor: pointer; font-size: 13px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; gap: 8px; }
        .dropdown-search-item:last-child { border-bottom: 0; }
        .dropdown-search-item:hover, .dropdown-search-item.selected { background: var(--primary-soft); }
        .dropdown-search-item .provider-badge { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--secondary-bg); color: var(--muted); white-space: nowrap; }
        .dropdown-search-item .in-chain-badge { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--success-bg); color: var(--success-text); white-space: nowrap; }
        .model-config-summary { font-size: 10px; margin-left: 6px; white-space: nowrap; }
        .router-candidate-list { margin-top: 8px; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
        .router-candidate-item { padding: 10px 12px; border-top: 1px solid var(--border); background: var(--surface-raised); display: flex; align-items: center; gap: 10px; }
        .router-candidate-item:first-child { border-top: 0; }
        .router-candidate-item.dragging { opacity: 0.5; background: var(--primary-soft); }
        .router-candidate-item.router-candidate-disabled { opacity: 0.5; background: var(--surface-soft); }
        .router-candidate-item.router-candidate-disabled .candidate-model { text-decoration: line-through; color: var(--muted); }
        .router-candidate-item .candidate-toggle { width: 18px; height: 18px; cursor: pointer; margin: 0; flex-shrink: 0; }
        .router-candidate-item .drag-handle { cursor: grab; color: var(--muted); font-size: 18px; user-select: none; padding: 0 4px; }
        .router-candidate-item .drag-handle:active { cursor: grabbing; }
        .router-candidate-item .candidate-info { flex: 1; min-width: 0; }
        .router-candidate-item .candidate-model { font-size: 14px; font-weight: 600; word-break: break-word; }
        .router-candidate-item .provider-badge { display: inline-block; font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--primary-soft); color: var(--primary); margin-left: 6px; vertical-align: middle; }
        .router-candidate-item .remove-btn { background: none; border: none; color: var(--danger-text); cursor: pointer; font-size: 18px; padding: 2px 6px; border-radius: 4px; }
        .router-candidate-item .remove-btn:hover { background: var(--secondary-hover); }
        .router-candidate-empty { padding: 10px 12px; font-size: 13px; color: var(--muted); background: var(--surface-soft); }
        @media (max-width: 720px) {
          body { margin: 0 auto; padding: 12px; }
          .theme-panel, .provider-picker { grid-template-columns: 1fr; }
          .catalog-meta { align-items: flex-start; flex-direction: column; }
          .button-row { flex-wrap: wrap; gap: 8px; }
          .card { padding: 14px; margin-bottom: 14px; }
          #acctMachinesTable thead { display: none; }
          #acctMachinesTable, #acctMachinesTable tbody, #acctMachinesTable tr, #acctMachinesTable td { display: block; width: 100%; }
          #acctMachinesTable tr { border: 1px solid var(--border); border-radius: 8px; margin-bottom: 10px; padding: 8px; background: var(--surface-soft); }
          #acctMachinesTable td { border: 0; padding: 4px 6px !important; }
          #acctMachinesTable td::before { display: block; font-size: 10px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
          #acctMachinesTable td:nth-child(1)::before { content: 'Machine'; }
          #acctMachinesTable td:nth-child(2)::before { content: 'Platform'; }
          #acctMachinesTable td:nth-child(3)::before { content: 'PQC / Machine Hash'; }
          #acctMachinesTable td:nth-child(4)::before { content: 'Lease Expires'; }
          #acctMachinesTable td:nth-child(5)::before { content: 'Actions'; }
        }
      
        body {
          margin: 0;
          padding: 0;
          max-width: none;
          width: 100%;
          height: 100vh;
          overflow: hidden;
          background: var(--app-bg);
          color: var(--text);
          font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }
        .layout-container {
          display: flex;
          height: 100vh;
          width: 100%;
          overflow: hidden;
        }
        .sidebar {
          width: 240px;
          min-width: 240px;
          height: 100%;
          background: var(--surface);
          border-right: 1px solid var(--border);
          display: flex;
          flex-direction: column;
          flex-shrink: 0;
          position: relative;
          z-index: 30;
          overflow: hidden;
        }
        .sidebar-header {
          padding: 20px;
          border-bottom: 1px solid var(--border);
          flex-shrink: 0;
        }
        .sidebar-header h2 {
          margin: 0 0 4px;
          font-size: 18px;
        }
        .sidebar-nav {
          padding: 15px 10px;
          flex: 1 1 auto;
          min-height: 0;
          display: flex;
          flex-direction: column;
          gap: 6px;
          overflow-y: auto;
        }
        .nav-link {
          display: block;
          padding: 10px 14px;
          border-radius: 6px;
          color: var(--text);
          text-decoration: none;
          font-size: 14px;
          font-weight: 500;
          transition: background-color 120ms ease;
        }
        .nav-link:hover {
          background: var(--secondary-hover);
        }
        .nav-link.active {
          background: var(--primary);
          color: var(--primary-text);
        }
        .sidebar-footer {
          padding: 14px 16px;
          border-top: 1px solid var(--border);
          display: flex;
          flex-direction: column;
          gap: 10px;
          flex-shrink: 0;
          min-width: 0;
          position: relative;
          z-index: 31;
          overflow: visible;
        }
        .sidebar-support-link {
          display: inline-flex;
          align-items: center;
          width: fit-content;
          font-size: 1em;
          line-height: 1;
          text-decoration: none;
        }
        .app-update-status {
          display: flex;
          flex-direction: column;
          gap: 6px;
          font-size: 12px;
          min-width: 0;
        }
        .app-update-status:empty {
          display: none;
        }
        .app-update-text {
          color: var(--muted);
          font-size: 12px;
          line-height: 1.35;
          overflow-wrap: anywhere;
        }
        .app-update-text.available {
          color: var(--text);
          font-weight: 600;
        }
        .app-update-text.error {
          color: var(--danger-text);
          font-weight: 600;
        }
        .app-update-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          align-items: center;
        }
        .app-update-btn {
          padding: 5px 10px;
          font-size: 12px;
          line-height: 1.2;
          font-weight: 600;
          border-radius: 4px;
          white-space: nowrap;
        }
        .app-update-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .theme-panel-compact {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
          font-size: 13px;
        }
        .theme-panel-compact label {
          margin-bottom: 0;
        }
        .theme-panel-compact select {
          width: auto;
          min-width: 92px;
          padding: 4px 8px;
          font-size: 12px;
        }
        .main-column {
          flex: 1 1 auto;
          min-width: 0;
          height: 100%;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          position: relative;
          z-index: 1;
        }
        .app-update-banner {
          flex-shrink: 0;
          position: relative;
          z-index: 40;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          flex-wrap: wrap;
          padding: 10px 24px;
          background: var(--primary-soft);
          color: var(--text);
          border-bottom: 1px solid var(--border-strong);
          font-size: 13px;
          font-weight: 600;
        }
        .app-update-banner.mismatch {
          background: var(--warning-bg);
          color: var(--warning-text);
        }
        .app-update-banner-actions {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
        }
        .main-content {
          flex: 1 1 auto;
          min-height: 0;
          min-width: 0;
          padding: 30px 40px;
          overflow-y: auto;
        }

  </style>
  <script>

        const THEME_STORAGE_KEY = 'local-router-config-color-scheme-scale';
        const LEGACY_THEME_STORAGE_KEY = 'fvs-code-config-color-scheme-scale';
        const THEME_MODE_STORAGE_KEY = 'local-router-config-theme-mode';
        let themeSystemMediaBound = false;

        function readThemeStorage(key) {
          try {
            return localStorage.getItem(key);
          } catch {
            return null;
          }
        }

        function writeThemeStorage(key, value) {
          try {
            localStorage.setItem(key, value);
          } catch {}
        }

        function removeThemeStorage(key) {
          try {
            localStorage.removeItem(key);
          } catch {}
        }

        function systemThemeScale() {
          if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
            return window.matchMedia('(prefers-color-scheme: dark)').matches ? 100 : 0;
          }
          return 0;
        }
        const THEME_PRESETS = [
          {
            name: 'Light',
            bg: [244, 247, 251],
            surface: [255, 255, 255],
            surfaceSoft: [249, 251, 254],
            surfaceRaised: [255, 255, 255],
            text: [28, 36, 48],
            muted: [91, 101, 116],
            border: [214, 224, 236],
            borderStrong: [196, 209, 225],
            primary: [0, 103, 179],
            primaryHover: [0, 79, 140],
            primaryText: [255, 255, 255],
            primarySoft: [231, 242, 255],
            secondaryBg: [244, 247, 250],
            secondaryHover: [232, 238, 246],
            successBg: [231, 248, 238],
            successText: [31, 122, 61],
            warningBg: [255, 243, 221],
            warningText: [138, 91, 0],
            dangerText: [180, 35, 24],
            logBg: [15, 23, 42],
            logText: [209, 213, 219],
            shadow: [15, 23, 42, 0.12],
            focusRing: [0, 122, 204, 0.18]
          },
          {
            name: 'Balanced',
            bg: [226, 232, 240],
            surface: [245, 248, 252],
            surfaceSoft: [235, 240, 247],
            surfaceRaised: [250, 252, 255],
            text: [30, 41, 59],
            muted: [82, 96, 117],
            border: [187, 199, 216],
            borderStrong: [161, 176, 198],
            primary: [9, 88, 154],
            primaryHover: [7, 70, 125],
            primaryText: [255, 255, 255],
            primarySoft: [219, 237, 255],
            secondaryBg: [232, 238, 246],
            secondaryHover: [220, 229, 240],
            successBg: [218, 244, 229],
            successText: [25, 106, 54],
            warningBg: [255, 238, 207],
            warningText: [128, 78, 0],
            dangerText: [166, 35, 31],
            logBg: [18, 27, 44],
            logText: [218, 224, 234],
            shadow: [15, 23, 42, 0.16],
            focusRing: [15, 112, 191, 0.22]
          },
          {
            name: 'Dark',
            bg: [15, 20, 29],
            surface: [24, 31, 43],
            surfaceSoft: [29, 38, 52],
            surfaceRaised: [32, 42, 57],
            text: [238, 242, 247],
            muted: [177, 187, 201],
            border: [61, 74, 94],
            borderStrong: [82, 98, 122],
            primary: [98, 178, 255],
            primaryHover: [133, 197, 255],
            primaryText: [8, 19, 33],
            primarySoft: [25, 63, 102],
            secondaryBg: [38, 49, 66],
            secondaryHover: [49, 63, 83],
            successBg: [20, 66, 44],
            successText: [124, 222, 162],
            warningBg: [92, 62, 18],
            warningText: [255, 206, 124],
            dangerText: [255, 137, 127],
            logBg: [8, 12, 20],
            logText: [225, 232, 242],
            shadow: [0, 0, 0, 0.32],
            focusRing: [98, 178, 255, 0.26]
          }
        ];

        function clampThemeScale(rawValue) {
          const value = Number.parseInt(String(rawValue), 10);
          if (!Number.isFinite(value)) return 0;
          return Math.max(0, Math.min(100, value));
        }

        function mixNumber(start, end, amount) {
          return Math.round(start + (end - start) * amount);
        }

        function mixColor(start, end, amount) {
          return start.map((channel, index) => {
            const next = end[index];
            return index === 3
              ? Number((channel + (next - channel) * amount).toFixed(3))
              : mixNumber(channel, next, amount);
          });
        }

        function themeAtScale(scale) {
          const clamped = clampThemeScale(scale);
          const lowerIndex = clamped <= 50 ? 0 : 1;
          const upperIndex = clamped <= 50 ? 1 : 2;
          const amount = clamped <= 50 ? clamped / 50 : (clamped - 50) / 50;
          const lower = THEME_PRESETS[lowerIndex];
          const upper = THEME_PRESETS[upperIndex];
          const theme = { name: clamped < 34 ? 'Light' : clamped < 67 ? 'Balanced' : 'Dark' };

          for (const key of Object.keys(lower)) {
            if (key === 'name') continue;
            theme[key] = mixColor(lower[key], upper[key], amount);
          }
          return theme;
        }

        function cssColor(channels) {
          if (channels.length === 4) return 'rgba(' + channels.join(', ') + ')';
          return 'rgb(' + channels.join(', ') + ')';
        }

        function setThemeVariable(name, channels) {
          document.documentElement.style.setProperty(name, cssColor(channels));
        }

        function applyThemeScale(scale, persist, modeOverride) {
          const clamped = clampThemeScale(scale);
          const theme = themeAtScale(clamped);
          const mapping = {
            '--app-bg': theme.bg,
            '--surface': theme.surface,
            '--surface-soft': theme.surfaceSoft,
            '--surface-raised': theme.surfaceRaised,
            '--text': theme.text,
            '--muted': theme.muted,
            '--border': theme.border,
            '--border-strong': theme.borderStrong,
            '--primary': theme.primary,
            '--primary-hover': theme.primaryHover,
            '--primary-text': theme.primaryText,
            '--primary-soft': theme.primarySoft,
            '--secondary-bg': theme.secondaryBg,
            '--secondary-hover': theme.secondaryHover,
            '--success-bg': theme.successBg,
            '--success-text': theme.successText,
            '--warning-bg': theme.warningBg,
            '--warning-text': theme.warningText,
            '--danger-text': theme.dangerText,
            '--log-bg': theme.logBg,
            '--log-text': theme.logText,
            '--shadow': theme.shadow,
            '--focus-ring': theme.focusRing
          };

          for (const [name, channels] of Object.entries(mapping)) {
            setThemeVariable(name, channels);
          }

          const activeMode = modeOverride === 'system'
            ? 'system'
            : (clamped >= 67 ? 'dark' : 'light');

          document.documentElement.style.colorScheme = clamped >= 67 ? 'dark' : 'light';
          document.documentElement.dataset.themeScale = String(clamped);
          document.documentElement.dataset.themeMode = activeMode;

          const input = document.getElementById('colorSchemeScale');
          const value = document.getElementById('colorSchemeValue');
          const select = document.getElementById('themeSelect');
          if (input) input.value = String(clamped);
          if (value) value.innerText = theme.name + ' - ' + clamped + '%';
          if (select) select.value = activeMode;

          if (persist) {
            writeThemeStorage(THEME_STORAGE_KEY, String(clamped));
          }
        }

        function setThemeScale(value) {
          removeThemeStorage(THEME_MODE_STORAGE_KEY);
          applyThemeScale(value, true);
        }

        function setTheme(mode) {
          const normalized = String(mode || '').trim().toLowerCase();
          if (normalized === 'system') {
            writeThemeStorage(THEME_MODE_STORAGE_KEY, 'system');
            applyThemeScale(systemThemeScale(), false, 'system');
            return;
          }
          if (normalized !== 'light' && normalized !== 'dark') return;
          removeThemeStorage(THEME_MODE_STORAGE_KEY);
          applyThemeScale(normalized === 'dark' ? 100 : 0, true, normalized);
        }

        function bindSystemThemeListener() {
          if (themeSystemMediaBound || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
            return;
          }
          themeSystemMediaBound = true;
          const mq = window.matchMedia('(prefers-color-scheme: dark)');
          const onChange = (event) => {
            if (readThemeStorage(THEME_MODE_STORAGE_KEY) === 'system') {
              const isDark = event && typeof event.matches === 'boolean' ? event.matches : mq.matches;
              applyThemeScale(isDark ? 100 : 0, false, 'system');
            }
          };
          if (typeof mq.addEventListener === 'function') {
            mq.addEventListener('change', onChange);
          } else if (typeof mq.addListener === 'function') {
            mq.addListener(onChange);
          }
        }

        function initializeThemeScale() {
          bindSystemThemeListener();
          if (readThemeStorage(THEME_MODE_STORAGE_KEY) === 'system') {
            applyThemeScale(systemThemeScale(), false, 'system');
            return;
          }
          const stored = readThemeStorage(THEME_STORAGE_KEY) || readThemeStorage(LEGACY_THEME_STORAGE_KEY);
          applyThemeScale(stored === null ? 0 : stored, false);
        }

        initializeThemeScale();
      
  </script>
</head>
<body>
  <div class="layout-container">
    <aside class="sidebar">
      <div class="sidebar-header">
        <h2>Local Router</h2>
        <div class="muted" id="ollamaVersionBadge" style="font-size:12px;">Local Gateway &middot; :11434</div>
      </div>
      <nav class="sidebar-nav">
        <div class="nav-group-label">Routing</div>
        <a href="/config/providers" class="nav-link">Providers &amp; Models</a>
        <a href="/config/fallback" class="nav-link">Fallback Routes</a>
        <a href="/config/trajectories" class="nav-link">Trajectories</a>
        <div class="nav-group-label">Integrations</div>
        <a href="/config/agents" class="nav-link">Agents</a>
        <a href="/config/thinking" class="nav-link">Prompt &amp; Thinking</a>
        <a href="/config/account" class="nav-link">Account &amp; Machines</a>
        <div class="nav-group-label">Guides</div>
        <a href="/config/efficiency" class="nav-link">Token Efficiency</a>
      </nav>
      <div class="sidebar-footer">
        <a href="https://local-router.com/donate?utm_source=app&utm_medium=inapp-heart&utm_campaign=gtm-2026-11&utm_content=sidebar"
           title="Support Local Router"
           class="sidebar-support-link" style="font-size:12px;gap:5px;">♥ Support</a>
        <div id="appUpdateStatus" class="app-update-status"></div>
        <div class="theme-panel-compact">
          <label for="themeSelect">Theme</label>
          <select id="themeSelect" onchange="setTheme(this.value)">
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="system">System</option>
          </select>
        </div>
      </div>
    </aside>
    <div class="main-column">
      <div id="appUpdateBanner" class="app-update-banner" style="display:none;" role="status" aria-live="polite"></div>
      <main class="main-content">
        <div id="message" style="display:none;" role="status" aria-live="polite" title="Click to dismiss" onclick="this.style.display='none'"></div>
        ${bodyHtml}
      </main>
    </div>
    <script>
    // Server-side parameters
    const params = {
      defaultFallbackModelsText: ${defaultFallbackModelsTextJs}
    };





      </script>
      <script>
        let providerConfigs = [];
        let fallbackRoutes = [];
        let activeModelEditId = '';
        let activeFallbackRouteId = '';
        const DEFAULT_FALLBACK_MODELS_TEXT = ${JSON.stringify(params.defaultFallbackModelsText)};
        let fallbackCandidateStore = [];
        let allModelsCache = [];
        let catalogInfoById = {};
        let modelAvailabilityCache = {};
        const ADD_CUSTOM_PROVIDER_VALUE = '__add_custom__';

        function escapeHtml(value) {
          return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
        }
        let messageHideTimer = null;
        function setMessage(text, type) {
          const messageEl = document.getElementById('message');
          if (!messageEl) return;
          messageEl.classList.remove('error', 'success');
          messageEl.classList.add(type === 'error' ? 'error' : 'success');
          messageEl.innerText = text;
          messageEl.style.display = 'block';
          if (messageHideTimer) {
            clearTimeout(messageHideTimer);
            messageHideTimer = null;
          }
          if (type !== 'error' && typeof setTimeout === 'function') {
            messageHideTimer = setTimeout(function() {
              messageEl.style.display = 'none';
            }, 5500);
          }
        }

        function suggestCustomKeyEnvFromSlug(slug) {
          const normalized = String(slug || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
          return (normalized || 'CUSTOM') + '_API_KEY';
        }

        function toggleCustomProviderPanel(show, mode, provider) {
          const panel = document.getElementById('customProviderPanel');
          const keySection = document.getElementById('providerKeySection');
          const titleEl = document.getElementById('customProviderPanelTitle');
          const slugEl = document.getElementById('customProviderSlug');
          const editModeEl = document.getElementById('customProviderEditMode');
          if (!panel || !keySection) return;

          if (show) {
            panel.style.display = 'block';
            keySection.classList.add('hidden');
            const isEdit = mode === 'edit' && provider;
            if (titleEl) titleEl.innerText = isEdit ? 'Edit custom provider' : 'Add custom provider';
            if (editModeEl) editModeEl.value = isEdit ? provider.name : '';
            if (slugEl) {
              slugEl.value = isEdit ? provider.name : '';
              slugEl.disabled = Boolean(isEdit);
            }
            const displayEl = document.getElementById('customProviderDisplayName');
            const keyEnvEl = document.getElementById('customProviderKeyEnv');
            const endpointEl = document.getElementById('customProviderEndpoint');
            const toolEl = document.getElementById('customProviderDefaultTool');
            if (isEdit) {
              if (displayEl) displayEl.value = provider.displayName || provider.name;
              if (keyEnvEl) keyEnvEl.value = provider.keyEnvVar || '';
              if (endpointEl) endpointEl.value = provider.endpoint || '';
              if (toolEl) toolEl.value = provider.defaultTool || 'OpenAI Compatible';
            } else {
              if (displayEl) displayEl.value = '';
              if (keyEnvEl) keyEnvEl.value = '';
              if (endpointEl) endpointEl.value = '';
              if (toolEl) toolEl.value = 'OpenAI Compatible';
            }
            return;
          }

          panel.style.display = 'none';
          keySection.classList.remove('hidden');
          if (slugEl) slugEl.disabled = false;
          if (editModeEl) editModeEl.value = '';
        }

        function cancelCustomProviderPanel() {
          const selectEl = document.getElementById('providerSelect');
          toggleCustomProviderPanel(false);
          if (selectEl && providerConfigs.length > 0) {
            selectEl.value = providerConfigs[0].name;
            selectEl.dispatchEvent(new Event('change'));
          }
        }

        async function saveCustomProvider() {
          const editName = (document.getElementById('customProviderEditMode') || {}).value || '';
          const slug = (document.getElementById('customProviderSlug') || {}).value.trim().toLowerCase();
          const displayName = (document.getElementById('customProviderDisplayName') || {}).value.trim();
          const keyEnvVar = (document.getElementById('customProviderKeyEnv') || {}).value.trim();
          const endpoint = (document.getElementById('customProviderEndpoint') || {}).value.trim();
          const defaultTool = (document.getElementById('customProviderDefaultTool') || {}).value.trim() || 'OpenAI Compatible';

          if (!slug || !endpoint) {
            setMessage('Provider id and upstream base URL are required.', 'error');
            return;
          }

          const payload = {
            name: slug,
            displayName: displayName || slug,
            keyEnvVar: keyEnvVar || suggestCustomKeyEnvFromSlug(slug),
            endpoint,
            defaultTool
          };

          const path = editName ? '/api/providers/' + encodeURIComponent(editName) : '/api/providers';
          const method = editName ? 'PUT' : 'POST';
          const res = await fetch(path, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(body?.error || 'Failed to save custom provider.', 'error');
            return;
          }

          setMessage(editName ? 'Custom provider updated.' : 'Custom provider created.', 'success');
          toggleCustomProviderPanel(false);
          await loadProviderConfigs();
          selectProvider(slug);
        }

        async function deleteCustomProvider(providerName) {
          if (!providerName) return;
          if (!window.confirm('Delete custom provider "' + providerName + '"? Models and optional key will be removed.')) {
            return;
          }

          const res = await fetch('/api/providers/' + encodeURIComponent(providerName) + '?unsetKey=true', {
            method: 'DELETE'
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(body?.error || 'Failed to delete custom provider.', 'error');
            return;
          }

          setMessage('Removed custom provider: ' + providerName, 'success');
          await loadProviderConfigs();
          await loadCatalog();
        }

        function openCustomProviderEditor(providerName) {
          const provider = providerConfigs.find((entry) => entry.name === providerName);
          if (!provider || !provider.isCustom) return;
          const selectEl = document.getElementById('providerSelect');
          if (selectEl) selectEl.value = ADD_CUSTOM_PROVIDER_VALUE;
          toggleCustomProviderPanel(true, 'edit', provider);
        }

        function renderProviderSelection() {
          const selectEl = document.getElementById('providerSelect');
          const envVarEl = document.getElementById('providerEnvVar');
          const providerCountEl = document.getElementById('providerCount');
          const existingSelection = selectEl.value;

          if (!Array.isArray(providerConfigs) || providerConfigs.length === 0) {
            selectEl.innerHTML = '<option value="' + ADD_CUSTOM_PROVIDER_VALUE + '">Add custom provider…</option>';
            envVarEl.value = '';
            if (providerCountEl) providerCountEl.innerText = '0/0 configured';
            renderProviderModelList(null);
            toggleCustomProviderPanel(true, 'create', null);
            return;
          }

          providerConfigs = [...providerConfigs].sort((a, b) =>
            String((a && a.name) || '').localeCompare(String((b && b.name) || ''), 'en', { sensitivity: 'base' })
          );

          const optionHtml = providerConfigs.map((provider) => {
            const label = provider.isCustom && provider.displayName
              ? provider.displayName + ' (' + provider.name + ')'
              : provider.name;
            return '<option value="' + escapeHtml(provider.name) + '">' + escapeHtml(label) + '</option>';
          }).join('') + '<option value="' + ADD_CUSTOM_PROVIDER_VALUE + '">Add custom provider…</option>';

          selectEl.innerHTML = optionHtml;
          if (existingSelection === ADD_CUSTOM_PROVIDER_VALUE) {
            selectEl.value = ADD_CUSTOM_PROVIDER_VALUE;
          } else if (providerConfigs.some((provider) => provider.name === existingSelection)) {
            selectEl.value = existingSelection;
          }

          const setSelectedProvider = () => {
            if (selectEl.value === ADD_CUSTOM_PROVIDER_VALUE) {
              envVarEl.value = '';
              toggleCustomProviderPanel(true, 'create', null);
              renderProviderModelList(null);
              highlightSelectedProvider('');
              return;
            }

            toggleCustomProviderPanel(false);
            const selected = providerConfigs.find((provider) => provider.name === selectEl.value) || providerConfigs[0];
            if (!selected) return;
            envVarEl.value = selected.keyEnvVar;
            clearProviderModelForm();
            renderProviderModelList(selected);
            highlightSelectedProvider(selected.name);
          };

          selectEl.onchange = setSelectedProvider;
          setSelectedProvider();

          const configuredCount = providerConfigs.filter((provider) => provider.configured).length;
          if (providerCountEl) providerCountEl.innerText = configuredCount + '/' + providerConfigs.length + ' configured';

          // The per-provider key cards live inline in the catalog group
          // headers now (one section per provider — no grid/catalog double
          // scroll). Refresh group headers if the catalog already rendered.
          if (Array.isArray(curationCatalogData) && curationCatalogData.length > 0) {
            renderCurationCatalog();
          }
        }

        function selectProvider(providerName) {
          const selectEl = document.getElementById('providerSelect');
          selectEl.value = providerName;
          selectEl.dispatchEvent(new Event('change'));
          highlightSelectedProvider(providerName);
        }

        function highlightSelectedProvider(providerName) {
          document.querySelectorAll('.provider-group').forEach((group) => {
            group.classList.toggle('active', group.getAttribute('data-provider') === providerName);
          });
        }

        function selectedProviderConfig() {
          const providerName = document.getElementById('providerSelect').value;
          return providerConfigs.find((provider) => provider.name === providerName) || null;
        }

        function clearProviderModelForm() {
          activeModelEditId = '';
          document.getElementById('modelUpstream').value = '';
          document.getElementById('modelPresented').value = '';
          document.getElementById('modelContextLength').value = '64000';
          document.getElementById('modelOutputTokens').value = '4096';
          document.getElementById('modelSupportsTools').checked = true;
          document.getElementById('modelSupportsImages').checked = false;
          document.getElementById('modelSupportsCache').checked = false;
          document.getElementById('modelSupportsReasoning').checked = false;
        }

        function renderProviderModelList(provider) {
          const listEl = document.getElementById('providerModelList');
          const models = Array.isArray(provider?.models) ? provider.models : [];
          if (!provider) {
            listEl.innerHTML = '<div class="provider-model-empty">Select a provider to manage models.</div>';
            return;
          }
          if (models.length === 0) {
            listEl.innerHTML = '<div class="provider-model-empty">No models configured for this provider.</div>';
            return;
          }

          listEl.innerHTML = models.map((model) => {
            const tags = [];
            if (provider.name === 'cline' || provider.name === 'kilo') {
              if (model.id.endsWith('-free')) tags.push('free');
              else if (model.id.endsWith('-paid')) tags.push('paid');
            }
            if (model.supportsTools) tags.push('tools');
            if (model.supportsImages) tags.push('vision');
            if (model.supportsCache) tags.push('cache');
            if (model.supportsReasoning) tags.push('reasoning');
            const renderedTags = tags.length > 0
              ? tags.map((tag) => '<span class="tag">' + escapeHtml(tag) + '</span>').join('')
              : '<span class="tag">completion</span>';
            const friendlyLabel = model.display && model.display !== model.id
              ? '<div class="meta">Label: ' + escapeHtml(model.display) + '</div>'
              : '';

            return '<div class="provider-model-item" data-model-id="' + escapeHtml(model.id) + '">' +
              '<h5>' + escapeHtml(model.id) + '</h5>' +
              friendlyLabel +
              '<div class="meta">Upstream: ' + escapeHtml(model.model) + '</div>' +
              '<div class="meta">Context: ' + escapeHtml(model.contextLength) + ' | Output: ' + escapeHtml(model.outputTokens) + '</div>' +
              '<div class="meta">Source: ' + escapeHtml(provider.modelSource || provider.source || 'baseline') + '</div>' +
              '<div class="tags">' + renderedTags + '</div>' +
              '<div class="actions">' +
                '<button class="button-secondary" data-edit-model="' + escapeHtml(model.id) + '">Edit</button>' +
                '<button class="button-secondary" data-delete-model="' + escapeHtml(model.id) + '">Delete</button>' +
              '</div>' +
            '</div>';
          }).join('');

          listEl.querySelectorAll('button[data-edit-model]').forEach((button) => {
            button.addEventListener('click', () => {
              const modelId = button.getAttribute('data-edit-model') || '';
              const selectedModel = models.find((entry) => entry.id === modelId);
              if (!selectedModel) return;
              activeModelEditId = selectedModel.id;
              document.getElementById('modelUpstream').value = selectedModel.model || '';
              document.getElementById('modelPresented').value = selectedModel.id || '';
              document.getElementById('modelContextLength').value = String(selectedModel.contextLength || 64000);
              document.getElementById('modelOutputTokens').value = String(selectedModel.outputTokens || 4096);
              document.getElementById('modelSupportsTools').checked = Boolean(selectedModel.supportsTools);
              document.getElementById('modelSupportsImages').checked = Boolean(selectedModel.supportsImages);
              document.getElementById('modelSupportsCache').checked = Boolean(selectedModel.supportsCache);
              document.getElementById('modelSupportsReasoning').checked = Boolean(selectedModel.supportsReasoning);
              const detailsEl = document.getElementById('manualModelManagerDetails');
              if (detailsEl) {
                detailsEl.open = true;
                if (typeof detailsEl.scrollIntoView === 'function') {
                  detailsEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }
              }
            });
          });

          listEl.querySelectorAll('button[data-delete-model]').forEach((button) => {
            button.addEventListener('click', () => {
              deleteProviderModel(button.getAttribute('data-delete-model') || '');
            });
          });
        }

        async function saveProviderModel() {
          const provider = document.getElementById('providerSelect').value;
          const model = document.getElementById('modelUpstream').value.trim();
          const presentedName = document.getElementById('modelPresented').value.trim();
          const contextLengthRaw = Number.parseInt(document.getElementById('modelContextLength').value, 10);
          const outputTokensRaw = Number.parseInt(document.getElementById('modelOutputTokens').value, 10);

          if (!provider || !model) {
            setMessage('Select a provider and enter an upstream model ID.', 'error');
            return;
          }
          if (!Number.isInteger(contextLengthRaw) || contextLengthRaw <= 0) {
            setMessage('Context length must be a positive integer.', 'error');
            return;
          }
          if (!Number.isInteger(outputTokensRaw) || outputTokensRaw <= 0) {
            setMessage('Max output tokens must be a positive integer.', 'error');
            return;
          }

          const payload = {
            model,
            id: presentedName || undefined,
            contextLength: contextLengthRaw,
            outputTokens: outputTokensRaw,
            supportsTools: document.getElementById('modelSupportsTools').checked,
            supportsImages: document.getElementById('modelSupportsImages').checked,
            supportsCache: document.getElementById('modelSupportsCache').checked,
            supportsReasoning: document.getElementById('modelSupportsReasoning').checked
          };

          const res = await fetch('/api/provider-models/' + encodeURIComponent(provider) + '/models', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const responsePayload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(responsePayload?.error || 'Failed to save provider model.', 'error');
            return;
          }

          const action = activeModelEditId ? 'updated' : 'added';
          setMessage('Provider model ' + action + ' in-memory successfully.', 'success');
          clearProviderModelForm();
          await loadProviderConfigs();
          await loadCatalog();
        }

        async function deleteProviderModel(modelId) {
          const provider = document.getElementById('providerSelect').value;
          if (!provider || !modelId) return;

          const res = await fetch('/api/provider-models/' + encodeURIComponent(provider) + '/models/' + encodeURIComponent(modelId), {
            method: 'DELETE'
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to delete provider model.', 'error');
            return;
          }

          setMessage('Removed provider model: ' + modelId, 'success');
          if (activeModelEditId === modelId) {
            clearProviderModelForm();
          }
          await loadProviderConfigs();
          await loadCatalog();
        }

        var NEW_FALLBACK_CHAIN_VALUE = '__new__';

        function currentFallbackEditTarget() {
          var sel = document.getElementById('fallbackRouteSelect');
          var raw = sel && sel.value ? sel.value : '';
          if (raw && raw !== NEW_FALLBACK_CHAIN_VALUE) return { mode: 'existing', id: raw };
          var nameEl = document.getElementById('fallbackRouteNewName');
          var name = nameEl ? nameEl.value.trim() : '';
          return { mode: 'new', id: name };
        }

        function hydrateFallbackForm(route) {
          var disabled = new Set(route && Array.isArray(route.disabledModels) ? route.disabledModels : []);
          fallbackCandidateStore = (route && Array.isArray(route.models) ? route.models : []).map(function(modelId) {
            return { model: modelId, enabled: !disabled.has(modelId) };
          });
          renderFallbackCandidateList();
          syncFallbackCandidatesToTextarea();
        }

        function selectFallbackRouteToEdit(value) {
          var nameEl = document.getElementById('fallbackRouteNewName');
          if (value === NEW_FALLBACK_CHAIN_VALUE) {
            activeFallbackRouteId = NEW_FALLBACK_CHAIN_VALUE;
            if (nameEl) {
              nameEl.style.display = '';
              nameEl.value = '';
            }
            fallbackCandidateStore = [];
            renderFallbackCandidateList();
            syncFallbackCandidatesToTextarea();
            return;
          }
          if (nameEl) nameEl.style.display = 'none';
          if (!value) return;
          activeFallbackRouteId = value;
          var route = (Array.isArray(fallbackRoutes) ? fallbackRoutes : []).find(function(entry) { return entry.id === value; });
          if (route) hydrateFallbackForm(route);
        }

        function populateFallbackRouteSelect() {
          var sel = document.getElementById('fallbackRouteSelect');
          if (!sel) return;
          var routes = Array.isArray(fallbackRoutes) ? fallbackRoutes : [];
          var preferred = ['local-router/fallback-models', 'local-router/free', 'local-router/performance', 'local-router/multimodal'];
          var orderedIds = preferred.filter(function(id) {
            return routes.some(function(r) { return r.id === id; });
          });
          routes.forEach(function(r) {
            if (orderedIds.indexOf(r.id) === -1) orderedIds.push(r.id);
          });
          sel.innerHTML = orderedIds.map(function(id) {
            return '<option value="' + escapeHtml(id) + '">' + escapeHtml(id) + '</option>';
          }).join('') + '<option value="' + NEW_FALLBACK_CHAIN_VALUE + '">— New chain…</option>';
          var wanted = (activeFallbackRouteId && (orderedIds.indexOf(activeFallbackRouteId) !== -1 || activeFallbackRouteId === NEW_FALLBACK_CHAIN_VALUE))
            ? activeFallbackRouteId
            : (orderedIds[0] || NEW_FALLBACK_CHAIN_VALUE);
          sel.value = wanted;
          if (wanted !== NEW_FALLBACK_CHAIN_VALUE) {
            selectFallbackRouteToEdit(wanted);
          }
        }

        function clearFallbackRouteForm() {
          var sel = document.getElementById('fallbackRouteSelect');
          if (sel) sel.value = NEW_FALLBACK_CHAIN_VALUE;
          selectFallbackRouteToEdit(NEW_FALLBACK_CHAIN_VALUE);
        }

        function availabilityBadgeHtml(modelId) {
          var entry = modelAvailabilityCache[modelId];
          if (!entry) return '';
          var label = entry.status === 'ready' ? 'Ready' : entry.status === 'no_key' ? 'No key' : 'Unavailable';
          return '<span class="candidate-status ' + escapeHtml(entry.status) + '">' + escapeHtml(label) + '</span>';
        }

        async function refreshModelAvailability(modelIds) {
          var ids = Array.from(new Set((modelIds || []).filter(Boolean)));
          if (!ids.length) return;
          try {
            var res = await fetch('/api/routing/availability?models=' + encodeURIComponent(ids.join(',')));
            var payload = await res.json().catch(function() { return {}; });
            var rows = Array.isArray(payload?.data) ? payload.data : [];
            rows.forEach(function(entry) {
              if (entry && entry.model) modelAvailabilityCache[entry.model] = entry;
            });
          } catch {
            // Best-effort UI enrichment only.
          }
        }

        function formatCooldownCountdown(isoUntil) {
          if (!isoUntil) return '';
          var ms = Date.parse(isoUntil) - Date.now();
          if (!Number.isFinite(ms) || ms <= 0) return 'ready now';
          var totalMin = Math.ceil(ms / 60000);
          if (totalMin < 1) return '<1m';
          var h = Math.floor(totalMin / 60);
          var m = totalMin % 60;
          if (h > 0 && m > 0) return h + 'h ' + m + 'm';
          if (h > 0) return h + 'h';
          return m + 'm';
        }

        function subscriptionBadgeForDetail(detail) {
          if (!detail || !detail.subscriptionLimit || !detail.subscriptionLimit.enabled) return '';
          var hrs = detail.subscriptionLimit.windowHours;
          var label = 'Sub · ' + hrs + 'h';
          return '<span class="candidate-status" style="background:rgba(79,70,229,0.12);color:var(--primary);margin-left:4px;" title="Subscription-limited provider (usage window: ' + escapeHtml(hrs) + 'h)">' + escapeHtml(label) + '</span>';
        }

        function cooldownBadgeForDetail(detail) {
          if (!detail || !detail.quarantined) return '';
          var countdown = formatCooldownCountdown(detail.quarantineUntil);
          var label = countdown ? ('Cooldown · ' + countdown) : 'Cooldown';
          var title = 'Parked until ' + (detail.quarantineUntil || 'unknown')
            + (detail.quarantineReason ? ' — ' + detail.quarantineReason : '');
          return '<span class="candidate-status no_key" style="background:#d97706;color:#fff;margin-left:4px;" title="' + escapeHtml(title) + '">' + escapeHtml(label) + '</span>';
        }

        function renderFallbackRoutes() {
          const countEl = document.getElementById('fallbackCount');
          const listEl = document.getElementById('fallbackRouteList');
          if (!countEl || !listEl) return; // only the Fallback Routes page hosts the editor
          const routes = Array.isArray(fallbackRoutes) ? fallbackRoutes : [];
          countEl.innerText = routes.length + ' fallback route' + (routes.length === 1 ? '' : 's');

          if (routes.length === 0) {
            listEl.innerHTML = '<div class="fallback-route-empty">No fallback routes configured yet.</div>';
            return;
          }

          listEl.innerHTML = routes.map((route) => {
            const models = Array.isArray(route.models) ? route.models : [];
            const disabled = new Set(Array.isArray(route.disabledModels) ? route.disabledModels : []);
            const detailByModel = {};
            (Array.isArray(route.chainDetails) ? route.chainDetails : []).forEach(function(detail) {
              if (detail && detail.id) detailByModel[detail.id] = detail;
            });
            const chainHtml = models.map((modelId) => {
              const isEnabled = !disabled.has(modelId);
              var badge = availabilityBadgeHtml(modelId);
              if (!isEnabled) {
                badge = '<span class="candidate-status disabled" style="background:#ea4335;color:white;opacity:0.6;">Disabled</span>';
              }
              var style = !isEnabled ? ' style="text-decoration: line-through; opacity: 0.6;"' : '';
              var detail = detailByModel[modelId];
              if (detail && detail.serving) {
                badge += '<span class="candidate-status ready" style="background:#16a34a;color:#fff;margin-left:4px;">Serving</span>';
              } else if (detail && detail.quarantined) {
                badge += cooldownBadgeForDetail(detail);
              }
              if (detail && detail.subscriptionLimit && detail.subscriptionLimit.enabled) {
                badge += subscriptionBadgeForDetail(detail);
              }
              var tip = modelId;
              if (detail) {
                var tipParts = [];
                if (detail.serving) tipParts.push('currently serving');
                if (detail.quarantined) tipParts.push('quarantined' + (detail.quarantineReason ? ' (' + detail.quarantineReason + ')' : '') + (detail.quarantineUntil ? ' until ' + detail.quarantineUntil : ''));
                if (detail.subscriptionLimit && detail.subscriptionLimit.enabled) tipParts.push('subscription limit: ' + detail.subscriptionLimit.windowHours + 'h window');
                if (detail.provider) tipParts.push('provider: ' + detail.provider);
                if (typeof detail.contextLength === 'number') tipParts.push('context: ' + detail.contextLength);
                if (typeof detail.outputTokens === 'number') tipParts.push('max output: ' + detail.outputTokens);
                if (detail.supportsTools !== null && detail.supportsTools !== undefined) tipParts.push('tools: ' + (detail.supportsTools ? 'yes' : 'no'));
                if (detail.supportsVision !== null && detail.supportsVision !== undefined) tipParts.push('vision: ' + (detail.supportsVision ? 'yes' : 'no'));
                if (detail.status) tipParts.push('status: ' + detail.status);
                if (detail.known === false) tipParts.push('not in catalog');
                if (tipParts.length) tip = modelId + ' — ' + tipParts.join(' · ');
              }
              var spec = modelConfigSummaryHtml(modelId);
              return '<span' + style + ' title="' + escapeHtml(tip) + '">' + escapeHtml(modelId) + '</span>' + badge + spec;
            }).join(' → ');
            const readyCount = models.filter(function(modelId) { return detailByModel[modelId] && detailByModel[modelId].status === 'ready'; }).length;
            const serving = route.servingModel;
            const servingMeta = serving
              ? '<div class="meta"><strong>Currently serving:</strong> <code>' + escapeHtml(serving.id) + '</code>' +
                ' · ' + escapeHtml(Math.round((serving.context_length || 0) / 1000) + 'k ctx') +
                ' · ' + escapeHtml(Math.round((serving.max_output_tokens || 0) / 1000) + 'k out') +
                (serving.source ? ' <span class="muted">(' + escapeHtml(serving.source.replace(/_/g, ' ')) + ')</span>' : '') +
                '</div>'
              : '';
            const readinessMeta = '<div class="meta">' + readyCount + ' of ' + models.length + ' chain models ready (provider key configured)</div>';
            return '<div class="fallback-route-item" data-fallback-route="' + escapeHtml(route.id) + '">' +
              '<h4>' + escapeHtml(route.id) + '</h4>' +
              servingMeta +
              '<div class="meta">Chain: ' + chainHtml + '</div>' +
              readinessMeta +
              '<div class="meta">Displayed as: ' + escapeHtml(route.display || ('fallback:' + models.join(' -> '))) + '</div>' +
              '<div class="actions">' +
                '<button class="button-secondary" data-delete-fallback="' + escapeHtml(route.id) + '">Delete</button>' +
              '</div>' +
            '</div>';
          }).join('');

          listEl.querySelectorAll('button[data-delete-fallback]').forEach((button) => {
            button.addEventListener('click', () => {
              deleteFallbackRoute(button.getAttribute('data-delete-fallback') || '');
            });
          });
        }

        // Monotonic edit & request sequence guards (prevents rapid drags/toggles
        // from letting an older /api/fallback-models response revert a newer order).
        var fallbackEditGen = 0;
        var fallbackLoadSeq = 0;
        var fallbackSaveInFlight = false;
        var fallbackSaveQueued = false;

        async function loadFallbackRoutes(opts) {
          var forceApply = Boolean(opts && opts.force);
          var reqSeq = ++fallbackLoadSeq;
          var genAtStart = fallbackEditGen;
          const res = await fetch('/api/fallback-models');
          const payload = await res.json().catch(() => ({}));
          if (reqSeq !== fallbackLoadSeq) return;
          if (!forceApply && (fallbackSaveInFlight || fallbackSaveQueued || genAtStart !== fallbackEditGen)) return;
          fallbackRoutes = Array.isArray(payload?.data) ? payload.data : [];
          mergeChainDetailsIntoInfo(fallbackRoutes);
          const modelIds = fallbackRoutes.flatMap((route) => Array.isArray(route.models) ? route.models : []);
          await refreshModelAvailability(modelIds);
          if (reqSeq !== fallbackLoadSeq) return;
          if (!forceApply && (fallbackSaveInFlight || fallbackSaveQueued || genAtStart !== fallbackEditGen)) return;
          renderFallbackRoutes();
          if (!activeFallbackRouteId && fallbackRoutes.some((r) => r.id === 'local-router/fallback-models')) {
            activeFallbackRouteId = 'local-router/fallback-models';
          }
          populateFallbackRouteSelect();
        }

        async function saveFallbackRoute() {
          if (fallbackTextareaDebounceTimer) {
            clearTimeout(fallbackTextareaDebounceTimer);
            fallbackTextareaDebounceTimer = null;
          }
          const textareaEl = document.getElementById('fallbackModelsText');
          if (textareaEl) {
            fallbackCandidateStore = parseFallbackTextareaToStore(textareaEl.value || '');
            renderFallbackCandidateList();
          }
          fallbackEditGen += 1;
          const target = currentFallbackEditTarget();
          const id = target.id;
          syncFallbackCandidatesToTextarea();
          const modelsText = (document.getElementById('fallbackModelsText')?.value || '').trim();

          if (!id) {
            setMessage(target.mode === 'new'
              ? 'Enter a name for the new chain and at least two model entries.'
              : 'Select a fallback route to edit.', 'error');
            return;
          }
          if (target.mode === 'new' && (!modelsText || parseFallbackTextareaToStore(modelsText).length < 2)) {
            setMessage('Enter a name for the new chain and at least two model entries.', 'error');
            return;
          }

          const res = await fetch('/api/fallback-models', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, modelsText, allowShort: target.mode === 'existing', origin: 'ui', force: true })
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to save fallback route.', 'error');
            return;
          }

          setMessage('Fallback route saved persistently.', 'success');
          activeFallbackRouteId = (payload && payload.model && payload.model.id) || ('local-router/' + (id.indexOf('local-router/') === 0 ? id.substring('local-router/'.length) : id));
          await loadFallbackRoutes({ force: true });
          await loadCatalog();
          if (typeof loadFallbackSyncStatus === 'function') {
            await loadFallbackSyncStatus();
          }
        }

        async function autoSaveFallbackRoute() {
          fallbackEditGen += 1;
          syncFallbackCandidatesToTextarea();
          const target = currentFallbackEditTarget();
          const id = target.mode === 'existing' ? target.id : '';
          if (!id) return;
          if (fallbackSaveInFlight) {
            fallbackSaveQueued = true;
            return;
          }
          fallbackSaveInFlight = true;
          try {
            do {
              fallbackSaveQueued = false;
              const curTarget = currentFallbackEditTarget();
              const curId = curTarget.mode === 'existing' ? curTarget.id : '';
              if (!curId) break;
              syncFallbackCandidatesToTextarea();
              const modelsText = (document.getElementById('fallbackModelsText')?.value || '').trim();
              const genSent = fallbackEditGen;
              const res = await fetch('/api/fallback-models', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: curId, modelsText, allowShort: true, origin: 'ui', force: true })
              });
              if (!res.ok) {
                const payload = await res.json().catch(() => ({}));
                setMessage('Chain auto-save failed: ' + (payload?.error || ('HTTP ' + res.status)), 'error');
              } else if (!fallbackSaveQueued && genSent === fallbackEditGen) {
                await loadFallbackRoutes({ force: true });
                if (typeof loadFallbackSyncStatus === 'function') {
                  loadFallbackSyncStatus();
                }
              }
            } while (fallbackSaveQueued);
          } catch (e) {
            setMessage('Chain auto-save failed: ' + (e?.message || e), 'error');
          } finally {
            fallbackSaveInFlight = false;
          }
        }

        async function deleteFallbackRoute(routeId) {
          if (!routeId) return;

          const res = await fetch('/api/fallback-models', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: routeId })
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to delete fallback route.', 'error');
            return;
          }

          setMessage('Removed fallback route: ' + routeId, 'success');
          if (activeFallbackRouteId === routeId) {
            clearFallbackRouteForm();
          }
          await loadFallbackRoutes();
          await loadCatalog();
        }

        // ── Visual Builder Dropdown ──
        // Source (2026-08-25 operator preference): ONLY toggled-on models —
        // the curated serving selection (plus always-served local ollama
        // models; when the master curation switch is off everything counts).
        // Spec info still maps over the full catalog so chain-member chips
        // stay rich; the selectable list itself stays short and actionable.
        // Refreshed at every open (openFallbackModelDropdown) so the list is
        // never stale against the Providers & Models toggles.
        async function buildModelDropdown() {
          try {
            const res = await fetch('/api/model-curation');
            const payload = await res.json();
            const groups = Array.isArray(payload?.data) ? payload.data : [];
            const curationOn = Boolean(payload?.curationEnabled);
            const selected = new Set(Array.isArray(payload?.selectedKeys) ? payload.selectedKeys : []);
            const ids = [];
            const infoMap = {};
            for (const group of groups) {
              for (const model of (group && Array.isArray(group.models) ? group.models : [])) {
                if (!model || !model.id) continue;
                infoMap[model.id] = {
                  provider: group.provider || model.provider || '',
                  contextLength: typeof model.contextLength === 'number' ? model.contextLength : null,
                  outputTokens: typeof model.outputTokens === 'number' ? model.outputTokens : null,
                  supportsTools: typeof model.supportsTools === 'boolean' ? model.supportsTools : null,
                  supportsVision: typeof model.supportsImages === 'boolean' ? model.supportsImages : null
                };
                const isOllamaLocal = (group.provider || model.provider) === 'ollama';
                const isToggledOn = !curationOn || isOllamaLocal || selected.has(catalogRowKey(group.provider, model.model));
                if (isToggledOn) ids.push(model.id);
              }
            }
            if (ids.length === 0 && !curationOn) throw new Error('empty catalog');
            catalogInfoById = infoMap;
            allModelsCache = ids.sort();
          } catch (e) {
            // Legacy/edge fallback: the served-tags subset.
            try {
              const tagsRes = await fetch('/api/tags');
              const data = await tagsRes.json();
              allModelsCache = (data.models || []).map(function(m) { return m.name; }).sort();
            } catch (e2) {
              allModelsCache = [];
            }
          }
        }

        // Merge per-member configs reported by /api/fallback-models
        // (chainDetails) into the shared info map so chain views render specs
        // even before (or without) a catalog refresh.
        function mergeChainDetailsIntoInfo(routes) {
          (Array.isArray(routes) ? routes : []).forEach(function(route) {
            (Array.isArray(route?.chainDetails) ? route.chainDetails : []).forEach(function(detail) {
              if (!detail || !detail.id) return;
              const existing = catalogInfoById[detail.id] || {};
              catalogInfoById[detail.id] = {
                provider: existing.provider || detail.provider || '',
                contextLength: existing.contextLength ?? detail.contextLength ?? null,
                outputTokens: existing.outputTokens ?? detail.outputTokens ?? null,
                supportsTools: existing.supportsTools ?? detail.supportsTools ?? null,
                supportsVision: existing.supportsVision ?? detail.supportsVision ?? null,
                status: detail.status || existing.status || null
              };
            });
          });
        }

        function modelConfigSummaryHtml(modelId) {
          const info = catalogInfoById[modelId];
          if (!info) return '';
          const parts = [];
          if (typeof info.contextLength === 'number' && info.contextLength > 0) {
            parts.push(Math.round(info.contextLength / 1000) + 'k ctx');
          }
          if (typeof info.outputTokens === 'number' && info.outputTokens > 0) {
            parts.push(Math.round(info.outputTokens / 1000) + 'k out');
          }
          if (info.supportsTools === true) parts.push('tools');
          if (info.supportsVision === true) parts.push('vision');
          if (parts.length === 0) return '';
          return '<span class="model-config-summary muted" title="' + escapeHtml(parts.join(' · ')) + '">' + escapeHtml(parts.join(' · ')) + '</span>';
        }

        async function hydrateOllamaVersionBadge() {
          const el = document.getElementById('ollamaVersionBadge');
          if (!el) return;
          try {
            const [healthRes, verRes] = await Promise.all([
              fetch('/api/health').catch(() => null),
              fetch('/api/version').catch(() => null)
            ]);
            const health = healthRes && healthRes.ok ? await healthRes.json().catch(() => ({})) : {};
            const ver = verRes && verRes.ok ? await verRes.json().catch(() => ({})) : {};
            const appVer = health && typeof health.appVersion === 'string' && health.appVersion ? health.appVersion : '';
            const ollamaVer = ver && typeof ver.version === 'string' && ver.version ? ver.version : '';
            if (appVer) {
              el.textContent = 'v' + appVer + ' · :11434';
            } else if (ollamaVer) {
              el.textContent = 'Ollama API v' + ollamaVer;
            }
            if (ollamaVer) {
              el.title = 'Local Router' + (appVer ? ' v' + appVer : '') + ' · Ollama API v' + ollamaVer + ' mirrored from backend (/api/version; env OLLAMA_VERSION overrides).';
            }
          } catch (e) {
            // Static badge stays as-is when the probe fails.
          }
        }

        // ── Drag and Drop (Fallback Routes page candidate list) ──
        var dragSourceIndex = -1;

        function candidateDragStart(e) {
          var itemEl = e.target.closest('[data-candidate-index]');
          if (!itemEl) return;
          dragSourceIndex = parseInt(itemEl.getAttribute('data-candidate-index'), 10);
          itemEl.classList.add('dragging');
          e.dataTransfer.effectAllowed = 'move';
          // WebKit and Firefox only begin an HTML5 drag when dataTransfer carries
          // payload; without this the reorder drag never starts in some webviews.
          try { e.dataTransfer.setData('text/plain', String(dragSourceIndex)); } catch (err) { /* older engines */ }
        }

        function candidateDragOver(e) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        }

        async function candidateDrop(e) {
          e.preventDefault();
          var targetEl = e.target.closest('[data-candidate-index]');
          if (!targetEl || dragSourceIndex < 0) return;
          var targetIndex = parseInt(targetEl.getAttribute('data-candidate-index'), 10);
          if (targetIndex === dragSourceIndex) return;
          fallbackEditGen += 1;
          var moved = fallbackCandidateStore.splice(dragSourceIndex, 1)[0];
          fallbackCandidateStore.splice(targetIndex, 0, moved);
          dragSourceIndex = -1;
          renderFallbackCandidateList();
          syncFallbackCandidatesToTextarea();
          var target = currentFallbackEditTarget();
          var orderedIds = fallbackCandidateStore.map(function(c) { return c.model; }).filter(Boolean);
          if (target.mode === 'existing' && target.id && orderedIds.length > 0 && !fallbackSaveInFlight) {
            var routeSlug = target.id.indexOf('local-router/') === 0 ? target.id.substring('local-router/'.length) : target.id;
            try {
              var res = await fetch('/api/fallback-chain/reorder', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ routeId: routeSlug, orderedIds: orderedIds })
              });
              if (res.ok) {
                setMessage('Fallback order saved.', 'success');
                if (typeof loadFallbackSyncStatus === 'function') {
                  loadFallbackSyncStatus();
                }
                return;
              }
            } catch (err) { /* fall through to queued full save */ }
          }
          autoSaveFallbackRoute();
        }

        function candidateDragEnd(e) {
          var items = document.querySelectorAll('.router-candidate-item.dragging');
          items.forEach(function(el) { el.classList.remove('dragging'); });
          dragSourceIndex = -1;
        }

        function parseFallbackTextareaToStore(text) {
          if (!text) return [];
          return text.split(/\\r?\\n|;/).map(function(line) {
            var trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) return null;
            var directiveMatch = trimmed.match(/^(.*?)\s+(!enabled|disabled)$/i);
            var modelName;
            var enabled = true;
            if (directiveMatch) {
              modelName = directiveMatch[1].trim();
              enabled = false;
            } else {
              modelName = trimmed;
            }
            return { model: modelName, enabled: enabled };
          }).filter(function(entry) { return entry && entry.model; });
        }

        var fallbackTextareaDebounceTimer = null;
        function applyFallbackTextareaToStore() {
          var text = document.getElementById('fallbackModelsText').value;
          fallbackCandidateStore = parseFallbackTextareaToStore(text);
          renderFallbackCandidateList();
          if (fallbackTextareaDebounceTimer) clearTimeout(fallbackTextareaDebounceTimer);
          fallbackTextareaDebounceTimer = setTimeout(function() {
            autoSaveFallbackRoute();
          }, 400);
        }

        function addFallbackCandidate(model) {
          var trimmed = String(model || '').trim();
          if (!trimmed) return;
          if (fallbackCandidateStore.some(function(c) { return c.model === trimmed; })) return;
          fallbackCandidateStore.push({ model: trimmed, enabled: true });
          renderFallbackCandidateList();
          syncFallbackCandidatesToTextarea();
          autoSaveFallbackRoute();
        }

        function removeFallbackCandidate(index) {
          if (index < 0 || index >= fallbackCandidateStore.length) return;
          fallbackCandidateStore.splice(index, 1);
          renderFallbackCandidateList();
          syncFallbackCandidatesToTextarea();
          autoSaveFallbackRoute();
        }

        function toggleFallbackCandidate(index, enabled) {
          if (index < 0 || index >= fallbackCandidateStore.length) return;
          fallbackCandidateStore[index].enabled = Boolean(enabled);
          renderFallbackCandidateList();
          syncFallbackCandidatesToTextarea();
          autoSaveFallbackRoute();
        }

        var fallbackCooldownTickerId = null;
        function ensureFallbackCooldownTicker() {
          if (fallbackCooldownTickerId) return;
          if (!document.getElementById('fallbackCandidateList')) return;
          fallbackCooldownTickerId = setInterval(function() {
            if (typeof document !== 'undefined' && document.hidden) return;
            if (!document.getElementById('fallbackCandidateList')) {
              clearInterval(fallbackCooldownTickerId);
              fallbackCooldownTickerId = null;
              return;
            }
            var hasParked = Array.isArray(fallbackRoutes) && fallbackRoutes.some(function(r) {
              return r && Array.isArray(r.chainDetails) && r.chainDetails.some(function(d) { return d && d.quarantined; });
            });
            if (hasParked) {
              renderFallbackCandidateList();
              renderFallbackRoutes();
            }
          }, 30000);
        }

        function renderFallbackCandidateList() {
          var listEl = document.getElementById('fallbackCandidateList');
          if (!listEl) return;
          if (fallbackCandidateStore.length === 0) {
            listEl.innerHTML = '<div class="router-candidate-empty">No candidates added yet. Search and add models above.</div>';
            return;
          }
          var activeRoute = Array.isArray(fallbackRoutes) && activeFallbackRouteId
            ? fallbackRoutes.find(function(r) { return r && (r.id === activeFallbackRouteId || r.routeId === activeFallbackRouteId || r.id === 'local-router/' + activeFallbackRouteId); })
            : null;
          var activeDetailByModel = {};
          if (activeRoute && Array.isArray(activeRoute.chainDetails)) {
            activeRoute.chainDetails.forEach(function(d) {
              if (d && d.id) activeDetailByModel[d.id] = d;
            });
          }
          var rawActiveId = activeRoute ? String(activeRoute.routeId || activeRoute.id || '') : String(activeFallbackRouteId || 'fallback-models');
          var activeRouteSlug = rawActiveId.indexOf('local-router/') === 0 ? rawActiveId.slice('local-router/'.length) : rawActiveId;
          listEl.innerHTML = fallbackCandidateStore.map(function(c, i) {
            var modelParts = c.model.split('-');
            var provider = modelParts.length > 1 ? modelParts.slice(0, modelParts.length > 2 ? modelParts.length - 2 : 1).join('-') : '';
            var badge = provider ? '<span class="provider-badge">' + escapeHtml(provider) + '</span>' : '';
            var statusBadge = availabilityBadgeHtml(c.model);
            var detail = activeDetailByModel[c.model];
            var subBadge = subscriptionBadgeForDetail(detail);
            var cdBadge = cooldownBadgeForDetail(detail);
            var retryBtn = (detail && detail.quarantined)
              ? '<button type="button" class="button-secondary" data-retry-cooldown-model="' + escapeHtml(c.model) + '" data-retry-cooldown-route="' + escapeHtml(activeRouteSlug) + '" style="padding:2px 7px;font-size:11px;margin-left:4px;" title="Lift cooldown and try this model on the next request">Retry Now</button>'
              : '';
            var specBadge = modelConfigSummaryHtml(c.model);
            var isEnabled = c.enabled !== false;
            var disabledClass = !isEnabled ? ' router-candidate-disabled' : '';
            return '<div class="router-candidate-item' + disabledClass + '" draggable="true" data-candidate-index="' + i + '" ondragstart="candidateDragStart(event)" ondragover="candidateDragOver(event)" ondrop="candidateDrop(event)" ondragend="candidateDragEnd(event)">' +
              '<span class="drag-handle" title="Drag to reorder">☰</span>' +
              '<input type="checkbox" class="candidate-toggle" ' + (isEnabled ? 'checked' : '') + ' onchange="toggleFallbackCandidate(' + i + ', this.checked)" title="' + (isEnabled ? 'Enabled — will be tried' : 'Disabled — skipped at execution') + '">' +
              '<div class="candidate-info">' +
                '<span class="candidate-model">' + escapeHtml(c.model) + '</span>' + badge + statusBadge + subBadge + cdBadge + retryBtn + specBadge +
              '</div>' +
              '<button class="remove-btn" title="Remove" onclick="removeFallbackCandidate(' + i + ')">✕</button>' +
            '</div>';
          }).join('');
          if (!listEl.__lrRetryDelegated && typeof listEl.addEventListener === 'function') {
            listEl.__lrRetryDelegated = true;
            listEl.addEventListener('click', function(ev) {
              var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-retry-cooldown-model]') : null;
              if (!btn) return;
              ev.preventDefault();
              ev.stopPropagation();
              runHealthMemberAction(
                btn.getAttribute('data-retry-cooldown-route') || 'fallback-models',
                btn.getAttribute('data-retry-cooldown-model') || '',
                'retry_now',
                btn
              );
            });
          }
          ensureFallbackCooldownTicker();
          liveUpdateFallbackRouteItem();
        }

        function syncFallbackCandidatesToTextarea() {
          var textarea = document.getElementById('fallbackModelsText');
          if (!textarea) return;
          textarea.value = fallbackCandidateStore.map(function(c) {
            return c.enabled === false ? (c.model + ' disabled') : c.model;
          }).join('\\n');
        }

        function filterFallbackModelDropdown() {
          var searchEl = document.getElementById('fallbackModelSearch');
          var dd = document.getElementById('fallbackModelDropdown');
          if (!searchEl || !dd) return;
          var search = (searchEl.value || '').toLowerCase();
          var filtered = allModelsCache;
          if (search) {
            filtered = allModelsCache.filter(function(m) { return m.toLowerCase().indexOf(search) !== -1; });
          }
          if (filtered.length === 0) {
            dd.innerHTML = allModelsCache.length === 0
              ? '<div class="dropdown-search-item muted">No toggled-on models yet — check models on the Providers &amp; Models page first.</div>'
              : '<div class="dropdown-search-item muted">No models match "' + escapeHtml(search) + '"</div>';
          } else {
            dd.innerHTML = filtered.slice(0, 50).map(function(m) {
              var parts = m.split('-');
              var provider = parts.length > 1 ? parts.slice(0, parts.length > 2 ? parts.length - 2 : 1).join('-') : '';
              var badge = provider ? '<span class="provider-badge">' + escapeHtml(provider) + '</span>' : '';
              var inChain = fallbackCandidateStore.some(function(c) { return c.model === m; });
              var chainMark = inChain ? '<span class="in-chain-badge" title="Already in this chain">✓ in chain</span>' : '';
              var spec = modelConfigSummaryHtml(m);
              return '<div class="dropdown-search-item" data-model="' + escapeHtml(m) + '" onmousedown="addFallbackCandidateFromDropdown(&apos;' + escapeHtml(m).replace(/'/g, '&apos;') + '&apos;)">' +
                '<span>' + escapeHtml(m) + '</span>' + badge + spec + chainMark +
              '</div>';
            }).join('');
          }
          dd.style.display = 'block';
        }

        function openFallbackModelDropdown() {
          // Always fresh (2026-08-25): re-read the toggled-on set from the
          // server at every open so Providers & Models changes are visible
          // immediately without a page reload.
          buildModelDropdown().then(function() {
            filterFallbackModelDropdown();
          });
        }

        function closeFallbackModelDropdown() {
          var dd = document.getElementById('fallbackModelDropdown');
          if (dd) dd.style.display = 'none';
        }

        function addFallbackCandidateFromDropdown(model) {
          addFallbackCandidate(model);
          var searchEl = document.getElementById('fallbackModelSearch');
          if (searchEl) searchEl.value = '';
          closeFallbackModelDropdown();
        }

        // Close the chain-model dropdown on outside click / Escape (it stayed
        // open after selection and clicks elsewhere before the 2026-08-24 fix).
        document.addEventListener('mousedown', function(e) {
          var dd = document.getElementById('fallbackModelDropdown');
          if (!dd || dd.style.display === 'none') return;
          var container = dd.closest('.dropdown-search-container');
          if (container && !container.contains(e.target)) closeFallbackModelDropdown();
        });
        document.addEventListener('keydown', function(e) {
          if (e.key === 'Escape') closeFallbackModelDropdown();
        });

        function addSelectedFallbackCandidate() {
          var searchEl = document.getElementById('fallbackModelSearch');
          var model = (searchEl && searchEl.value || '').trim();
          if (!model) return;
          addFallbackCandidate(model);
          if (searchEl) {
            searchEl.value = '';
            searchEl.focus();
          }
          closeFallbackModelDropdown();
        }

        function liveUpdateFallbackRouteItem() {
          if (!activeFallbackRouteId) return;
          var routeItemEl = document.querySelector('.fallback-route-item[data-fallback-route="' + activeFallbackRouteId + '"]');
          if (!routeItemEl) return;
          var candidates = fallbackCandidateStore || [];
          var models = candidates.map(function(c) { return c.model; }).filter(Boolean);
          var chainHtml = candidates.map(function(c) {
            var modelId = c.model;
            var isEnabled = c.enabled !== false;
            var badge = availabilityBadgeHtml(modelId);
            if (!isEnabled) {
              badge = '<span class="candidate-status disabled" style="background:#ea4335;color:white;opacity:0.6;">Disabled</span>';
            }
            var style = !isEnabled ? ' style="text-decoration: line-through; opacity: 0.6;"' : '';
            return '<span' + style + '>' + escapeHtml(modelId) + '</span>' + badge;
          }).join(' → ');
          var metaDivs = routeItemEl.querySelectorAll('.meta');
          metaDivs.forEach(function(div) {
            if (div.textContent.startsWith('Chain:')) {
              div.innerHTML = 'Chain: ' + chainHtml;
            } else if (div.textContent.startsWith('Displayed as:')) {
              var displayString = activeFallbackRouteId + ': ' + models.join(' -> ');
              div.innerHTML = 'Displayed as: ' + escapeHtml(displayString);
            }
          });
        }
        let systemPromptDefault = '';
        let thinkingConfig = { global: 'none', default: 'none', providers: [] };
        async function loadSystemPrompt() {
          try {
            const res = await fetch('/api/system-prompt');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            const toggleEl = document.getElementById('systemPromptToggle');
            const fieldsEl = document.getElementById('systemPromptFields');
            const textEl = document.getElementById('systemPromptText');
            const statusEl = document.getElementById('systemPromptStatus');
            systemPromptDefault = data.defaultPrompt || '';
            if (toggleEl) toggleEl.checked = Boolean(data.enabled);
            if (textEl) textEl.value = data.prompt || '';
            if (fieldsEl) fieldsEl.style.display = data.enabled ? 'block' : 'none';
            if (statusEl) statusEl.textContent = data.enabled ? 'Active — injecting into all requests' : 'Disabled';
          } catch (err) {
            console.error('loadSystemPrompt failed:', err);
            const statusEl = document.getElementById('systemPromptStatus');
            if (statusEl) statusEl.textContent = 'Failed to load';
          }
        }
        async function loadThinkingConfig() {
          try {
            const res = await fetch('/api/thinking-level');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            thinkingConfig = await res.json();
            const toggleEl = document.getElementById('thinkingProxyToggle');
            const fieldsEl = document.getElementById('thinkingConfigFields');
            const levelSelect = document.getElementById('thinkingLevelSelect');
            if (toggleEl) toggleEl.checked = Boolean(thinkingConfig.enabled);
            if (fieldsEl) fieldsEl.style.display = thinkingConfig.enabled ? 'block' : 'none';
            if (levelSelect) levelSelect.value = thinkingConfig.global || 'none';
            updateThinkingStatusText();
            renderProviderThinkingGrid();
          } catch (err) {
            console.error('loadThinkingConfig failed:', err);
            const thinkingStatusEl = document.getElementById('thinkingLevelStatus');
            if (thinkingStatusEl) thinkingStatusEl.textContent = 'Failed to load';
          }
        }
        function updateThinkingStatusText() {
          const thinkingStatusEl = document.getElementById('thinkingLevelStatus');
          if (!thinkingStatusEl) return;
          if (!thinkingConfig.enabled) {
            thinkingStatusEl.textContent = 'Passthrough — client controls thinking';
            return;
          }
          thinkingStatusEl.textContent = 'Proxy active — global: ' + (thinkingConfig.global || 'none');
        }
        async function toggleThinkingProxy() {
          const toggleEl = document.getElementById('thinkingProxyToggle');
          const fieldsEl = document.getElementById('thinkingConfigFields');
          const enabled = Boolean(toggleEl?.checked);
          if (fieldsEl) fieldsEl.style.display = enabled ? 'block' : 'none';
          const res = await fetch('/api/thinking-level', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled })
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to update thinking proxy.', 'error');
            if (toggleEl) toggleEl.checked = !enabled;
            return;
          }
          thinkingConfig = payload;
          updateThinkingStatusText();
          setMessage('Thinking proxy ' + (payload.enabled ? 'enabled' : 'disabled (client passthrough)') + '.', 'success');
        }
        function renderProviderThinkingGrid() {
          const grid = document.getElementById('providerThinkingGrid');
          if (!grid) return;
          const providers = Array.isArray(thinkingConfig.providers) ? thinkingConfig.providers : [];
          if (providers.length === 0) {
            grid.innerHTML = '<div class="muted">No providers configured yet.</div>';
            return;
          }
          grid.innerHTML = providers.map(function(p) {
            const level = p.level || 'none';
            const isGlobal = level === (thinkingConfig.global || 'none');
            return '<div style="display:flex;align-items:center;gap:8px;">' +
              '<span style="font-size:13px;font-weight:600;flex:1;">' + escapeHtml(p.name) + '</span>' +
              '<select data-thinking-provider="' + escapeHtml(p.name) + '" onchange="saveProviderThinkingLevel(this)" style="width:auto;min-width:120px;">' +
                '<option value=""' + (isGlobal ? ' selected' : '') + '>Global (' + escapeHtml(thinkingConfig.global || 'none') + ')</option>' +
                '<option value="none"' + (level === 'none' && !isGlobal ? ' selected' : '') + '>none</option>' +
                '<option value="minimal"' + (level === 'minimal' && !isGlobal ? ' selected' : '') + '>minimal</option>' +
                '<option value="low"' + (level === 'low' && !isGlobal ? ' selected' : '') + '>low</option>' +
                '<option value="medium"' + (level === 'medium' && !isGlobal ? ' selected' : '') + '>medium</option>' +
                '<option value="high"' + (level === 'high' && !isGlobal ? ' selected' : '') + '>high</option>' +
                '<option value="xhigh"' + (level === 'xhigh' && !isGlobal ? ' selected' : '') + '>xhigh</option>' +
              '</select>' +
            '</div>';
          }).join('');
        }
        async function saveThinkingLevel() {
          const levelSelect = document.getElementById('thinkingLevelSelect');
          const level = levelSelect ? levelSelect.value : 'none';
          const res = await fetch('/api/thinking-level', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ global: level })
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to save thinking level.', 'error');
            return;
          }
          thinkingConfig = payload;
          renderProviderThinkingGrid();
          updateThinkingStatusText();
          setMessage('Global thinking level set to: ' + level, 'success');
        }
        async function saveProviderThinkingLevel(selectEl) {
          const provider = selectEl.getAttribute('data-thinking-provider');
          const level = selectEl.value;
          if (!level) {
            // Clear override
            const res = await fetch('/api/thinking-level/' + encodeURIComponent(provider), { method: 'DELETE' });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok) {
              setMessage(payload?.error || 'Failed to clear thinking override.', 'error');
              return;
            }
            thinkingConfig = payload;
            renderProviderThinkingGrid();
            setMessage('Cleared thinking override for ' + escapeHtml(provider), 'success');
            return;
          }
          const res = await fetch('/api/thinking-level', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ provider, level })
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to save thinking level.', 'error');
            return;
          }
          thinkingConfig = payload;
          renderProviderThinkingGrid();
          setMessage('Thinking level for ' + escapeHtml(provider) + ' set to: ' + level, 'success');
        }
        let waferZdrEnabled = true;
        async function loadWaferZdrConfig() {
          try {
            const res = await fetch('/api/wafer-config');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            waferZdrEnabled = Boolean(data.zdrEnabled);
            const toggleEl = document.getElementById('waferZdrToggle');
            const statusEl = document.getElementById('waferZdrStatus');
            if (toggleEl) toggleEl.checked = waferZdrEnabled;
            if (statusEl) statusEl.textContent = waferZdrEnabled ? 'ZDR active (GLM-5.1, Kimi-K2.6, DeepSeek-V4-Pro)' : 'ZDR disabled';
          } catch (err) {
            console.error('loadWaferZdrConfig failed:', err);
            const statusEl = document.getElementById('waferZdrStatus');
            if (statusEl) statusEl.textContent = 'Failed to load';
          }
        }
        async function toggleWaferZdr() {
          const toggleEl = document.getElementById('waferZdrToggle');
          const enabled = Boolean(toggleEl?.checked);
          const res = await fetch('/api/wafer-config', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ zdrEnabled: enabled })
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to update ZDR config.', 'error');
            if (toggleEl) toggleEl.checked = !enabled;
            return;
          }
          waferZdrEnabled = payload.zdrEnabled;
          const statusEl = document.getElementById('waferZdrStatus');
          if (statusEl) statusEl.textContent = waferZdrEnabled ? 'ZDR active (GLM-5.1, Kimi-K2.6, DeepSeek-V4-Pro)' : 'ZDR disabled';
          setMessage('Wafer ZDR enhancement ' + (waferZdrEnabled ? 'enabled' : 'disabled') + '.', 'success');
        }

        let agentProxyConfig = null;

        function setHarnessBadge(id, text, tone) {
          const el = document.getElementById(id);
          if (!el) return;
          el.textContent = text;
          el.style.color = tone === 'good' ? 'var(--success-text)' : tone === 'bad' ? 'var(--danger-text)' : 'var(--muted)';
        }

        function fillAgentModelSelect(selectEl, currentVal, availableModels, fallbackRoutes) {
          if (!selectEl) return;
          let optionsHtml = '<option value="passthrough">(Pass through — original upstream model)</option>';
          optionsHtml += '<optgroup label="Fallback Chains">';
          optionsHtml += '<option value="local-router/fallback-models">local-router/fallback-models (System Fallback Chain)</option>';
          fallbackRoutes.forEach(function(r) {
            if (r && r.id && r.id !== 'local-router/fallback-models') {
              optionsHtml += '<option value="' + escapeHtml(r.id) + '">' + escapeHtml(r.id) + '</option>';
            }
          });
          optionsHtml += '</optgroup>';
          optionsHtml += '<optgroup label="Checked / Active Models">';
          availableModels.forEach(function(m) {
            const val = m.id || m.model;
            const display = m.id + (m.provider ? ' (' + m.provider + ')' : '');
            optionsHtml += '<option value="' + escapeHtml(val) + '">' + escapeHtml(display) + '</option>';
          });
          optionsHtml += '</optgroup>';
          selectEl.innerHTML = optionsHtml;
          selectEl.value = currentVal;
        }

        function renderUnmanagedBanner(elId, title, warnings, harness, buttonLabel) {
          const warnEl = document.getElementById(elId);
          if (!warnEl) return;
          warnEl.textContent = '';
          if (Array.isArray(warnings) && warnings.length > 0) {
            warnEl.style.display = 'flex';
            warnEl.style.alignItems = 'center';
            warnEl.style.justifyContent = 'space-between';
            warnEl.style.gap = '10px';
            warnEl.style.flexWrap = 'wrap';
            const msgDiv = document.createElement('div');
            msgDiv.style.flex = '1';
            msgDiv.style.minWidth = '220px';
            const strong = document.createElement('strong');
            strong.textContent = String(title) + ': ';
            msgDiv.appendChild(strong);
            msgDiv.appendChild(document.createTextNode(warnings.map(function(w) { return String(w); }).join(' ')));
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'button-secondary';
            btn.style.padding = '4px 10px';
            btn.style.fontSize = '12px';
            btn.style.whiteSpace = 'nowrap';
            btn.textContent = String(buttonLabel);
            btn.addEventListener('click', function() {
              cleanHarnessNative(harness, false);
            });
            warnEl.appendChild(msgDiv);
            warnEl.appendChild(btn);
          } else {
            warnEl.style.display = 'none';
          }
        }

        function renderClaudeHarness(s) {
          const cli = s.cli || {};
          const env = s.env || {};
          const interception = s.interception || {};
          const config = s.config || {};
          const mode = interception.routingMode === 'settings' ? 'settings' : 'shim';
          const quickEl = document.getElementById('claudeQuickShimToggle');
          if (quickEl) quickEl.checked = Boolean(interception.enabled);
          setHarnessBadge('claudeCliState', cli.found ? 'found' : 'not installed', cli.found ? 'good' : 'bad');
          const cliEl = document.getElementById('claudeCliState');
          if (cliEl) cliEl.title = cli.path || 'Not on PATH';
          setHarnessBadge(
            'claudeInterceptState',
            interception.enabled ? (mode === 'settings' ? 'global settings + 5 slots' : 'shim + 5 slots') : 'off (native passthrough)',
            interception.enabled ? 'good' : 'plain'
          );
          const envText = interception.enabled
            ? (env.applied ? 'shimmed' : 'stale')
            : (env.applied ? 'clean (native)' : 'stale loopback env');
          setHarnessBadge('claudeEnvState', envText, env.applied ? 'good' : 'bad');
          const envEl = document.getElementById('claudeEnvState');
          if (envEl && env.envScriptPath) envEl.title = env.envScriptPath;
          const settingsState = config.settingsState || 'missing';
          let cfgText = 'clean (native)';
          let cfgTone = 'good';
          if (interception.enabled && mode === 'settings') {
            cfgText = settingsState === 'present' ? 'settings.json wired' : settingsState;
            cfgTone = settingsState === 'present' ? 'good' : 'bad';
          } else if (settingsState === 'present' || settingsState === 'stale') {
            cfgText = 'loopback override';
            cfgTone = 'bad';
          }
          setHarnessBadge('claudeConfigState', cfgText, cfgTone);
          const cfgEl = document.getElementById('claudeConfigState');
          if (cfgEl && config.settingsPath) cfgEl.title = config.settingsPath;
          const unmanaged = config.unmanagedOverride || {};
          const showWarn = (!interception.enabled || mode === 'shim') && Array.isArray(unmanaged.warnings) && unmanaged.warnings.length > 0;
          renderUnmanagedBanner(
            'claudeUnmanagedWarning',
            'Note for native Claude subscription',
            showWarn ? unmanaged.warnings : [],
            'claude',
            'Clean settings.json'
          );
        }

        function renderCodexHarness(s) {
          const cli = s.cli || {};
          const env = s.env || {};
          const interception = s.interception || {};
          const config = s.config || {};
          const mode = interception.routingMode === 'global' ? 'global' : 'profile';
          const quickEl = document.getElementById('codexQuickShimToggle');
          if (quickEl) quickEl.checked = Boolean(interception.enabled);
          setHarnessBadge('codexCliState', cli.found ? 'found' : 'not installed', cli.found ? 'good' : 'bad');
          const cliEl = document.getElementById('codexCliState');
          if (cliEl) cliEl.title = cli.path || 'Not on PATH';
          setHarnessBadge(
            'codexInterceptState',
            interception.enabled ? (mode + ' → ' + (interception.model || 'local-router/fallback-models')) : 'off (native passthrough)',
            interception.enabled ? 'good' : 'plain'
          );
          const envText = interception.enabled
            ? (env.applied ? 'shimmed' : 'stale')
            : (env.applied ? 'clean (native)' : 'stale loopback env');
          setHarnessBadge('codexEnvState', envText, env.applied ? 'good' : 'bad');
          const envEl = document.getElementById('codexEnvState');
          if (envEl && env.envScriptPath) envEl.title = env.envScriptPath;
          let text = interception.enabled ? 'missing' : 'clean (native)';
          let tone = interception.enabled ? 'bad' : 'good';
          if (config.providerBlock === 'conflict') {
            text = 'provider conflict';
            tone = 'bad';
          } else if (config.providerBlock === 'present' && config.profile === 'present') {
            text = mode === 'global' ? 'global + profile' : 'provider + profile';
            tone = interception.enabled ? 'good' : 'plain';
          } else if (config.providerBlock === 'present') {
            text = 'profile ' + (config.profile || 'missing');
            tone = 'bad';
          } else if (config.profile === 'present') {
            text = 'provider missing';
            tone = 'bad';
          }
          const unmanaged = config.unmanagedOverride || {};
          const warnings = Array.isArray(unmanaged.warnings) ? unmanaged.warnings : [];
          if (!interception.enabled && warnings.length > 0 && tone === 'good') {
            text = 'unmanaged override';
            tone = 'bad';
          }
          setHarnessBadge('codexConfigState', text, tone);
          const cfgEl = document.getElementById('codexConfigState');
          if (cfgEl) cfgEl.title = config.configPath || '';
          // Surface warnings whenever Codex is OFF, or when Codex is in profile
          // mode while top-level config.toml still pins ollama/local-router
          // (which blocks Orca Codex OAuth).
          const showWarn = (!interception.enabled || mode === 'profile') && warnings.length > 0;
          renderUnmanagedBanner(
            'codexUnmanagedWarning',
            'Note for native Codex subscription',
            showWarn ? warnings : [],
            'codex',
            'Clean for Native Codex'
          );
        }

        function renderHermesHarness(s) {
          const cli = s.cli || {};
          const interception = s.interception || {};
          const config = s.config || {};
          const quickEl = document.getElementById('hermesQuickShimToggle');
          if (quickEl) quickEl.checked = Boolean(interception.enabled);
          setHarnessBadge('hermesCliState', cli.found ? 'found' : 'not installed', cli.found ? 'good' : 'bad');
          const cliEl = document.getElementById('hermesCliState');
          if (cliEl) cliEl.title = cli.path || 'Not on PATH';
          setHarnessBadge(
            'hermesInterceptState',
            interception.enabled ? ((interception.setDefaultModel ? 'default ' : 'provider ') + (interception.model || 'local-router/fallback-models')) : 'off (native)',
            interception.enabled ? 'good' : 'plain'
          );
          const ctxProfiles = Array.isArray(config.profiles) ? config.profiles.filter(function(p) { return p && p.isContextProfile; }) : [];
          const wiredProfiles = ctxProfiles.filter(function(p) { return p.providerPresent; }).length;
          let text = config.providerPresent ? 'provider wired' : (interception.enabled ? 'missing' : 'clean (native)');
          if (ctxProfiles.length > 0 && (interception.enabled || wiredProfiles > 0)) {
            text += ' (' + wiredProfiles + '/' + ctxProfiles.length + ' ctx)';
          }
          const unmanaged = config.unmanagedOverride || {};
          const warnings = Array.isArray(unmanaged.warnings) ? unmanaged.warnings : [];
          let tone = interception.enabled ? (config.providerPresent ? 'good' : 'bad') : (config.providerPresent ? 'plain' : 'good');
          if (!interception.enabled && warnings.length > 0) {
            text = 'dangling local-router';
            tone = 'bad';
          }
          setHarnessBadge('hermesConfigState', text, tone);
          const cfgEl = document.getElementById('hermesConfigState');
          if (cfgEl) cfgEl.title = config.configPath || '';
          renderUnmanagedBanner(
            'hermesUnmanagedWarning',
            'Note for native Hermes config',
            !interception.enabled ? warnings : [],
            'hermes',
            'Clean Hermes Config'
          );
        }

        function renderPiHarness(s) {
          const cli = s.cli || {};
          const interception = s.interception || {};
          const config = s.config || {};
          const quickEl = document.getElementById('piQuickShimToggle');
          if (quickEl) quickEl.checked = Boolean(interception.enabled);
          setHarnessBadge('piCliState', cli.found ? 'found' : 'not installed', cli.found ? 'good' : 'bad');
          const cliEl = document.getElementById('piCliState');
          if (cliEl) cliEl.title = cli.path || 'Not on PATH';
          setHarnessBadge(
            'piInterceptState',
            interception.enabled ? ((interception.setDefaultModel ? 'default ' : 'model ') + (interception.model || 'local-router/fallback-models')) : 'off (native)',
            interception.enabled ? 'good' : 'plain'
          );
          const state = config.providerState || 'missing';
          const unmanaged = config.unmanagedOverride || {};
          const warnings = Array.isArray(unmanaged.warnings) ? unmanaged.warnings : [];
          let text = state === 'present' ? 'models.json wired' : (interception.enabled ? state : 'clean (native)');
          let tone = interception.enabled ? (state === 'present' ? 'good' : 'bad') : (state === 'present' ? 'plain' : 'good');
          if (!interception.enabled && warnings.length > 0) {
            text = 'settings override';
            tone = 'bad';
          }
          setHarnessBadge('piConfigState', text, tone);
          const cfgEl = document.getElementById('piConfigState');
          if (cfgEl) cfgEl.title = config.modelsPath || '';
          renderUnmanagedBanner(
            'piUnmanagedWarning',
            'Note for native pi config',
            !interception.enabled ? warnings : [],
            'pi',
            'Clean pi Settings'
          );
        }

        async function cleanHarnessNative(harness, disableAll) {
          try {
            const res = await fetch('/api/agents-proxy/clean-native', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ harness: harness || 'all', disable: Boolean(disableAll) })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data && data.error ? data.error : 'Native cleanup failed');
            agentProxyConfig = data.config || agentProxyConfig;
            await loadAgentProxyConfig();
            await loadAgentHarnessStatus();
            const warnings = Array.isArray(data.warnings) ? data.warnings.filter(Boolean) : [];
            if (warnings.length > 0) {
              setMessage(warnings.join(' '), 'error');
            } else {
              setMessage(
                disableAll
                  ? 'All CLI shims disabled and native configs restored.'
                  : ('Cleaned Local Router overrides for ' + escapeHtml(String(harness || 'all')) + '.'),
                'success'
              );
            }
          } catch (err) {
            setMessage(err.message || String(err), 'error');
          }
        }

        function disableAllHarnessShims() {
          cleanHarnessNative('all', true);
        }

        function quickToggleHarnessShim(harness, enabled) {
          if (harness === 'claude') {
            const el = document.getElementById('claudeProxyToggle');
            if (el) el.checked = Boolean(enabled);
            toggleClaudeProxy();
          } else if (harness === 'codex') {
            const el = document.getElementById('codexProxyToggle');
            if (el) el.checked = Boolean(enabled);
            toggleCodexProxy();
          } else if (harness === 'hermes') {
            const el = document.getElementById('hermesProxyToggle');
            if (el) el.checked = Boolean(enabled);
            toggleHermesProxy();
          } else if (harness === 'pi') {
            const el = document.getElementById('piProxyToggle');
            if (el) el.checked = Boolean(enabled);
            togglePiProxy();
          }
        }

        async function loadAgentHarnessStatus() {
          const stamp = document.getElementById('harnessStatusStamp');
          if (!stamp) return;
          try {
            const res = await fetch('/api/agents-proxy/status');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const payload = await res.json();
            const status = payload.status || {};
            renderClaudeHarness(status.claude || {});
            renderCodexHarness(status.codex || {});
            renderHermesHarness(status.hermes || {});
            renderPiHarness(status.pi || {});
            if (stamp) stamp.textContent = 'Checked ' + new Date(status.generatedAt || Date.now()).toLocaleTimeString();
            const envEl = document.getElementById('envSyncStatus');
            const claudeEnv = (status.claude && status.claude.env) || {};
            const codexEnv = (status.codex && status.codex.env) || {};
            const bothApplied = Boolean(claudeEnv.applied && codexEnv.applied);
            if (envEl) {
              envEl.textContent = bothApplied
                ? 'Synchronized with harness toggles (env.sh & User env)'
                : 'Out of sync with harness toggles — press Re-sync Environment';
              envEl.style.color = bothApplied ? 'var(--success-text)' : 'var(--danger-text)';
            }
          } catch (err) {
            if (stamp) stamp.textContent = 'Status unavailable';
            console.error('loadAgentHarnessStatus failed:', err);
          }
        }

        async function verifyHarness(harness) {
          const btn = document.getElementById(harness + 'ProbeBtn') || document.getElementById(harness + 'TestBtn');
          const stateEl = document.getElementById(harness + 'ProbeState');
          const originalText = btn ? btn.textContent : '';
          if (btn) {
            btn.disabled = true;
            btn.textContent = 'Probing...';
          }
          if (stateEl) {
            stateEl.innerHTML = '<span class="muted">Probing through the fallback chain...</span>';
          }
          try {
            const res = await fetch('/api/agents-proxy/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ harness: harness })
            });
            const payload = await res.json();
            if (!res.ok) throw new Error(payload && payload.error ? payload.error : 'Verification failed');
            const result = payload.result || {};
            if (stateEl) {
              const color = result.ok ? 'var(--success-text)' : 'var(--danger-text)';
              let html = '<span style="color:' + color + ';">' + escapeHtml(result.detail || (result.ok ? 'OK' : 'Failed')) + '</span>';
              if (result.error) {
                html += ' <span class="muted">' + escapeHtml(result.error) + '</span>';
              }
              stateEl.innerHTML = html;
            }
            setMessage(result.ok ? 'Harness verification passed.' : 'Harness verification failed.', result.ok ? 'success' : 'error');
            loadAgentHarnessStatus();
          } catch (err) {
            if (stateEl) {
              stateEl.innerHTML = '<span style="color:var(--danger-text);">' + escapeHtml(err.message || String(err)) + '</span>';
            }
            setMessage(err.message || String(err), 'error');
          } finally {
            if (btn) {
              btn.disabled = false;
              btn.textContent = originalText;
            }
          }
        }

        async function saveCodexAgentConfig() {
          const toggleEl = document.getElementById('codexProxyToggle');
          const modelEl = document.getElementById('codexModelSelect');
          const modeEl = document.getElementById('codexRoutingModeSelect');
          const enabled = Boolean(toggleEl && toggleEl.checked);
          const routingMode = (modeEl && modeEl.value === 'global') ? 'global' : 'profile';
          try {
            const res = await fetch('/api/agents-proxy', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                codex: {
                  enabled: enabled,
                  model: (modelEl && modelEl.value) || 'local-router/fallback-models',
                  routingMode: routingMode
                }
              })
            });
            const resData = await res.json();
            if (!res.ok) throw new Error(resData && resData.error ? resData.error : 'Failed to save Codex configuration');
            agentProxyConfig = resData.config;
            const warnings = Array.isArray(resData.warnings) ? resData.warnings.filter(Boolean) : [];
            loadAgentHarnessStatus();
            if (warnings.length > 0) {
              setMessage(warnings.join(' '), 'error');
              return false;
            }
            setMessage(enabled ? ('Codex shimming enabled (' + routingMode + ' mode).') : 'Codex shimming disabled — native config restored.', 'success');
            loadAgentProxyConfig();
            return true;
          } catch (err) {
            setMessage(err.message || String(err), 'error');
            return false;
          }
        }

        async function toggleCodexProxy() {
          const toggleEl = document.getElementById('codexProxyToggle');
          const fieldsEl = document.getElementById('codexConfigFields');
          const enabled = Boolean(toggleEl && toggleEl.checked);
          if (fieldsEl) fieldsEl.style.display = enabled ? 'block' : 'none';
          const ok = await saveCodexAgentConfig();
          if (!ok && toggleEl) {
            toggleEl.checked = !enabled;
            if (fieldsEl) fieldsEl.style.display = !enabled ? 'block' : 'none';
          }
        }

        function resetCodexAgentConfigToDefault() {
          const select = document.getElementById('codexModelSelect');
          if (select) select.value = 'local-router/fallback-models';
          saveCodexAgentConfig();
        }

        async function saveHermesAgentConfig() {
          const toggleEl = document.getElementById('hermesProxyToggle');
          const modelEl = document.getElementById('hermesModelSelect');
          const syncEl = document.getElementById('hermesSyncProfilesToggle');
          const defaultEl = document.getElementById('hermesSetDefaultToggle');
          const enabled = Boolean(toggleEl && toggleEl.checked);
          const syncProfiles = syncEl ? Boolean(syncEl.checked) : true;
          const setDefaultModel = defaultEl ? Boolean(defaultEl.checked) : false;
          try {
            const res = await fetch('/api/agents-proxy', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                hermes: {
                  enabled: enabled,
                  model: (modelEl && modelEl.value) || 'local-router/fallback-models',
                  syncProfiles: syncProfiles,
                  setDefaultModel: setDefaultModel
                }
              })
            });
            const resData = await res.json();
            if (!res.ok) throw new Error(resData && resData.error ? resData.error : 'Failed to save Hermes configuration');
            agentProxyConfig = resData.config;
            const warnings = Array.isArray(resData.warnings) ? resData.warnings.filter(Boolean) : [];
            loadAgentHarnessStatus();
            if (warnings.length > 0) {
              setMessage(warnings.join(' '), 'error');
              return false;
            }
            setMessage(enabled ? 'Hermes configuration saved.' : 'Hermes Local Router wiring disabled — native config restored.', 'success');
            loadAgentProxyConfig();
            return true;
          } catch (err) {
            setMessage(err.message || String(err), 'error');
            return false;
          }
        }

        async function toggleHermesProxy() {
          const toggleEl = document.getElementById('hermesProxyToggle');
          const fieldsEl = document.getElementById('hermesConfigFields');
          const enabled = Boolean(toggleEl && toggleEl.checked);
          if (fieldsEl) fieldsEl.style.display = enabled ? 'block' : 'none';
          const ok = await saveHermesAgentConfig();
          if (!ok && toggleEl) {
            toggleEl.checked = !enabled;
            if (fieldsEl) fieldsEl.style.display = !enabled ? 'block' : 'none';
          }
        }

        function resetHermesAgentConfigToDefault() {
          const select = document.getElementById('hermesModelSelect');
          if (select) select.value = 'local-router/fallback-models';
          saveHermesAgentConfig();
        }

        async function savePiAgentConfig() {
          const toggleEl = document.getElementById('piProxyToggle');
          const modelEl = document.getElementById('piModelSelect');
          const defaultEl = document.getElementById('piSetDefaultToggle');
          const enabled = Boolean(toggleEl && toggleEl.checked);
          const setDefaultModel = defaultEl ? Boolean(defaultEl.checked) : false;
          try {
            const res = await fetch('/api/agents-proxy', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                pi: {
                  enabled: enabled,
                  model: (modelEl && modelEl.value) || 'local-router/fallback-models',
                  setDefaultModel: setDefaultModel
                }
              })
            });
            const resData = await res.json();
            if (!res.ok) throw new Error(resData && resData.error ? resData.error : 'Failed to save pi configuration');
            agentProxyConfig = resData.config;
            const warnings = Array.isArray(resData.warnings) ? resData.warnings.filter(Boolean) : [];
            loadAgentHarnessStatus();
            if (warnings.length > 0) {
              setMessage(warnings.join(' '), 'error');
              return false;
            }
            setMessage(enabled ? 'pi configuration saved.' : 'pi Local Router wiring disabled — native settings restored.', 'success');
            loadAgentProxyConfig();
            return true;
          } catch (err) {
            setMessage(err.message || String(err), 'error');
            return false;
          }
        }

        async function togglePiProxy() {
          const toggleEl = document.getElementById('piProxyToggle');
          const fieldsEl = document.getElementById('piConfigFields');
          const enabled = Boolean(toggleEl && toggleEl.checked);
          if (fieldsEl) fieldsEl.style.display = enabled ? 'block' : 'none';
          const ok = await savePiAgentConfig();
          if (!ok && toggleEl) {
            toggleEl.checked = !enabled;
            if (fieldsEl) fieldsEl.style.display = !enabled ? 'block' : 'none';
          }
        }

        function resetPiAgentConfigToDefault() {
          const select = document.getElementById('piModelSelect');
          if (select) select.value = 'local-router/fallback-models';
          savePiAgentConfig();
        }

        function updateActiveNavLinks() {
          const currentPath = window.location.pathname;
          document.querySelectorAll('.sidebar-nav .nav-link').forEach(function(link) {
            const href = link.getAttribute('href');
            if (href === currentPath || (currentPath === '/config' && href === '/config/providers')) {
              link.classList.add('active');
            } else {
              link.classList.remove('active');
            }
          });
        }

        async function loadAgentProxyConfig() {
          try {
            const res = await fetch('/api/agents-proxy');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            agentProxyConfig = data.config || {};
            const availableModels = Array.isArray(data.availableModels) ? data.availableModels : [];
            const fallbackRoutes = Array.isArray(data.fallbackRoutes) ? data.fallbackRoutes : [];

            const toggleEl = document.getElementById('claudeProxyToggle');
            const fieldsEl = document.getElementById('claudeConfigFields');
            const statusEl = document.getElementById('claudeProxyStatus');

            const isEnabled = Boolean(agentProxyConfig && agentProxyConfig.claudeCode && agentProxyConfig.claudeCode.enabled);
            const claudeMode = (agentProxyConfig && agentProxyConfig.claudeCode && agentProxyConfig.claudeCode.routingMode === 'settings') ? 'settings' : 'shim';
            if (toggleEl) toggleEl.checked = isEnabled;
            if (fieldsEl) fieldsEl.style.display = isEnabled ? 'block' : 'none';
            const claudeModeEl = document.getElementById('claudeRoutingModeSelect');
            if (claudeModeEl) claudeModeEl.value = claudeMode;

            const slots = [
              { id: 'claudeModelDefault', key: 'default' },
              { id: 'claudeModelOpus1m', key: 'opus1m' },
              { id: 'claudeModelSonnet', key: 'sonnet' },
              { id: 'claudeModelSonnet5_1m', key: 'sonnet5_1m' },
              { id: 'claudeModelHaiku', key: 'haiku' }
            ];

            slots.forEach(function(slot) {
              const sel = document.getElementById(slot.id);
              const currentVal = (agentProxyConfig && agentProxyConfig.claudeCode && agentProxyConfig.claudeCode.models && agentProxyConfig.claudeCode.models[slot.key]) || 'local-router/fallback-models';
              fillAgentModelSelect(sel, currentVal, availableModels, fallbackRoutes);
            });

            if (statusEl) {
              statusEl.textContent = isEnabled
                ? ('Proxy Active (' + (claudeMode === 'settings' ? 'settings.json + shim' : 'shim + env.sh') + ') — remapping 5 slots')
                : 'Disabled (native passthrough)';
            }

            const codex = (agentProxyConfig && agentProxyConfig.codex) || {};
            const codexEnabled = Boolean(codex.enabled);
            const codexMode = codex.routingMode === 'global' ? 'global' : 'profile';
            const codexToggle = document.getElementById('codexProxyToggle');
            const codexFields = document.getElementById('codexConfigFields');
            const codexStatus = document.getElementById('codexProxyStatus');
            const codexModeEl = document.getElementById('codexRoutingModeSelect');
            if (codexToggle) codexToggle.checked = codexEnabled;
            if (codexFields) codexFields.style.display = codexEnabled ? 'block' : 'none';
            if (codexModeEl) codexModeEl.value = codexMode;
            if (codexStatus) {
              codexStatus.textContent = codexEnabled
                ? ((codexMode === 'global' ? 'Global config.toml' : 'Profile & shim') + ' — ' + (codex.model || 'local-router/fallback-models'))
                : 'Disabled (native Codex subscription)';
            }
            fillAgentModelSelect(
              document.getElementById('codexModelSelect'),
              codex.model || 'local-router/fallback-models',
              availableModels,
              fallbackRoutes
            );

            const hermes = (agentProxyConfig && agentProxyConfig.hermes) || {};
            const hermesEnabled = Boolean(hermes.enabled);
            const hermesToggle = document.getElementById('hermesProxyToggle');
            const hermesFields = document.getElementById('hermesConfigFields');
            const hermesStatus = document.getElementById('hermesProxyStatus');
            const hermesSync = document.getElementById('hermesSyncProfilesToggle');
            const hermesDefault = document.getElementById('hermesSetDefaultToggle');
            if (hermesToggle) hermesToggle.checked = hermesEnabled;
            if (hermesFields) hermesFields.style.display = hermesEnabled ? 'block' : 'none';
            if (hermesSync) hermesSync.checked = hermes.syncProfiles !== false;
            if (hermesDefault) hermesDefault.checked = Boolean(hermes.setDefaultModel);
            if (hermesStatus) {
              hermesStatus.textContent = hermesEnabled
                ? ((hermes.setDefaultModel ? 'Default + provider active — ' : 'Provider active — ') + (hermes.model || 'local-router/fallback-models'))
                : 'Disabled';
            }
            fillAgentModelSelect(
              document.getElementById('hermesModelSelect'),
              hermes.model || 'local-router/fallback-models',
              availableModels,
              fallbackRoutes
            );

            const piCfg = (agentProxyConfig && agentProxyConfig.pi) || {};
            const piEnabled = Boolean(piCfg.enabled);
            const piToggle = document.getElementById('piProxyToggle');
            const piFields = document.getElementById('piConfigFields');
            const piStatus = document.getElementById('piProxyStatus');
            const piDefault = document.getElementById('piSetDefaultToggle');
            if (piToggle) piToggle.checked = piEnabled;
            if (piFields) piFields.style.display = piEnabled ? 'block' : 'none';
            if (piDefault) piDefault.checked = Boolean(piCfg.setDefaultModel);
            if (piStatus) {
              piStatus.textContent = piEnabled
                ? ((piCfg.setDefaultModel ? 'Default + provider active — ' : 'Provider active — ') + (piCfg.model || 'local-router/fallback-models'))
                : 'Disabled';
            }
            fillAgentModelSelect(
              document.getElementById('piModelSelect'),
              piCfg.model || 'local-router/fallback-models',
              availableModels,
              fallbackRoutes
            );
          } catch (err) {
            console.error('loadAgentProxyConfig failed:', err);
            const statusEl = document.getElementById('claudeProxyStatus');
            if (statusEl) statusEl.textContent = 'Failed to load';
          }
        }

        async function toggleClaudeProxy() {
          const toggleEl = document.getElementById('claudeProxyToggle');
          const fieldsEl = document.getElementById('claudeConfigFields');
          const statusEl = document.getElementById('claudeProxyStatus');
          const enabled = Boolean(toggleEl && toggleEl.checked);
          if (fieldsEl) fieldsEl.style.display = enabled ? 'block' : 'none';

          try {
            const modeEl = document.getElementById('claudeRoutingModeSelect');
            const routingMode = (modeEl && modeEl.value === 'settings') ? 'settings' : 'shim';
            const defEl = document.getElementById('claudeModelDefault');
            const opusEl = document.getElementById('claudeModelOpus1m');
            const sonnetEl = document.getElementById('claudeModelSonnet');
            const sonnet5El = document.getElementById('claudeModelSonnet5_1m');
            const haikuEl = document.getElementById('claudeModelHaiku');

            const payload = {
              claudeCode: {
                enabled: enabled,
                routingMode: routingMode,
                models: {
                  default: (defEl && defEl.value) || 'local-router/fallback-models',
                  opus1m: (opusEl && opusEl.value) || 'local-router/fallback-models',
                  sonnet: (sonnetEl && sonnetEl.value) || 'local-router/fallback-models',
                  sonnet5_1m: (sonnet5El && sonnet5El.value) || 'local-router/fallback-models',
                  haiku: (haikuEl && haikuEl.value) || 'local-router/fallback-models'
                }
              }
            };
            const res = await fetch('/api/agents-proxy', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
            const resData = await res.json();
            if (!res.ok) throw new Error(resData && resData.error ? resData.error : 'Failed to update Claude Code proxy');
            agentProxyConfig = resData.config;
            if (statusEl) {
              statusEl.textContent = enabled
                ? ('Proxy Active (' + (routingMode === 'settings' ? 'settings.json + shim' : 'shim + env.sh') + ') — remapping 5 slots')
                : 'Disabled (native passthrough)';
            }
            loadAgentHarnessStatus();
            setMessage('Claude Code proxy ' + (enabled ? ('enabled (' + routingMode + ').') : 'disabled — native config restored.'), 'success');
          } catch (err) {
            setMessage(err.message || String(err), 'error');
            if (toggleEl) toggleEl.checked = !enabled;
          }
        }

        async function saveClaudeAgentConfig() {
          try {
            const toggleEl = document.getElementById('claudeProxyToggle');
            const enabled = Boolean(toggleEl && toggleEl.checked);
            const modeEl = document.getElementById('claudeRoutingModeSelect');
            const routingMode = (modeEl && modeEl.value === 'settings') ? 'settings' : 'shim';
            const defEl = document.getElementById('claudeModelDefault');
            const opusEl = document.getElementById('claudeModelOpus1m');
            const sonnetEl = document.getElementById('claudeModelSonnet');
            const sonnet5El = document.getElementById('claudeModelSonnet5_1m');
            const haikuEl = document.getElementById('claudeModelHaiku');

            const payload = {
              claudeCode: {
                enabled: enabled,
                routingMode: routingMode,
                models: {
                  default: (defEl && defEl.value) || 'local-router/fallback-models',
                  opus1m: (opusEl && opusEl.value) || 'local-router/fallback-models',
                  sonnet: (sonnetEl && sonnetEl.value) || 'local-router/fallback-models',
                  sonnet5_1m: (sonnet5El && sonnet5El.value) || 'local-router/fallback-models',
                  haiku: (haikuEl && haikuEl.value) || 'local-router/fallback-models'
                }
              }
            };
            const res = await fetch('/api/agents-proxy', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
            const resData = await res.json();
            if (!res.ok) throw new Error(resData && resData.error ? resData.error : 'Failed to save configuration');
            agentProxyConfig = resData.config;
            loadAgentHarnessStatus();
            setMessage('Saved Claude Code agent model mappings.', 'success');
          } catch (err) {
            setMessage(err.message || String(err), 'error');
          }
        }

        function resetClaudeAgentConfigToDefault() {
          const slots = ['claudeModelDefault', 'claudeModelOpus1m', 'claudeModelSonnet', 'claudeModelSonnet5_1m', 'claudeModelHaiku'];
          slots.forEach(function(id) {
            const el = document.getElementById(id);
            if (el) el.value = 'local-router/fallback-models';
          });
          saveClaudeAgentConfig();
        }

        async function syncAgentEnv() {
          try {
            const res = await fetch('/api/agents-proxy/sync-env', { method: 'POST' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Sync failed');
            setMessage('System environment variables synchronized successfully.', 'success');
            const statusEl = document.getElementById('envSyncStatus');
            if (statusEl) statusEl.textContent = 'Synced (' + (data.syncedAt || 'now') + ')';
            loadAgentHarnessStatus();
          } catch (err) {
            setMessage('Environment sync failed: ' + (err.message || String(err)), 'error');
          }
        }

        async function toggleSystemPrompt() {
          const toggleEl = document.getElementById('systemPromptToggle');
          const fieldsEl = document.getElementById('systemPromptFields');
          const enabled = Boolean(toggleEl?.checked);
          if (fieldsEl) fieldsEl.style.display = enabled ? 'block' : 'none';
          const res = await fetch('/api/system-prompt', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled })
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to update system prompt.', 'error');
            return;
          }
          const statusEl = document.getElementById('systemPromptStatus');
          if (statusEl) statusEl.textContent = payload.enabled ? 'Active — injecting into all requests' : 'Disabled';
          setMessage('System prompt ' + (payload.enabled ? 'enabled' : 'disabled') + '.', 'success');
        }
        async function saveSystemPrompt() {
          const textEl = document.getElementById('systemPromptText');
          const prompt = textEl ? textEl.value : '';
          const res = await fetch('/api/system-prompt', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt })
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to save system prompt.', 'error');
            return;
          }
          if (textEl) textEl.value = payload.prompt;
          setMessage('System prompt saved.', 'success');
        }
        async function resetSystemPromptToDefault() {
          const textEl = document.getElementById('systemPromptText');
          if (textEl) textEl.value = systemPromptDefault || '';
          const res = await fetch('/api/system-prompt', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt: systemPromptDefault })
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to reset system prompt.', 'error');
            return;
          }
          setMessage('System prompt reset to Chain of Draft default.', 'success');
        }

        async function syncPqcBundleKeys(force = false) {
          try {
            const res = await fetch('/api/pqc-resync', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ force: Boolean(force) })
            });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok) {
              if (force) setMessage(payload?.error || 'PQC bundle sync failed (see server log).', 'error');
              return null;
            }
            if (force && payload?.resynced) {
              const count = Array.isArray(payload.loaded) ? payload.loaded.length : 0;
              setMessage('PQC bundle synced: ' + count + ' provider key(s) loaded' +
                (count > 0 ? ' (' + payload.loaded.join(', ') + ')' : '') + '.', 'success');
              await loadProviderConfigs();
            } else if (force) {
              setMessage('PQC bundle sync skipped (' + (payload?.reason || 'cooldown') + ').', 'success');
            }
            return payload;
          } catch (error) {
            if (force) setMessage('PQC bundle sync failed: ' + (error && error.message ? error.message : error), 'error');
            return null;
          }
        }

        async function loadPqcVaultStatus() {
          const el = document.getElementById('pqcVaultStatus');
          if (!el) return;
          try {
            const res = await fetch('/api/pqc/status');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            const count = Array.isArray(data.loadedProviders) ? data.loadedProviders.length : 0;
            const alg = data.algorithm || 'ML-KEM-768 + AES-256-GCM + SHA3-256';
            const storePath = data.builtinEngine?.bundlePath || data.selectedStore || '~/.config/pqc-secrets/secrets.bundle.json';
            const interop = data.externalCli?.available ? ' · external pqc-secrets CLI interop active' : ' · standalone built-in engine (no external CLI required)';
            const errNote = data.lastError ? ' · Warning: ' + data.lastError : '';
            el.textContent = '🔒 Built-in PQC Vault (' + alg + '): ' + count + ' provider key(s) loaded · ' + storePath + interop + errNote;
          } catch {
            el.textContent = '🔒 Built-in PQC Vault (ML-KEM-768 + AES-256-GCM) active — zero plaintext API keys on disk.';
          }
        }

        async function loadProviderConfigs() {
          if (!document.getElementById('providerSelect')) return;
          try {
            loadPqcVaultStatus();
            // Fire-and-rerender, never block the page: a cold uv cache can
            // hold the first bundle sync for up to a minute.
            syncPqcBundleKeys(false).then((payload) => {
              if (payload && payload.resynced && Array.isArray(payload.loaded) && payload.loaded.length > 0) {
                loadProviderConfigs();
              }
            });
            const res = await fetch('/api/provider-configs');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const payload = await res.json();
            providerConfigs = Array.isArray(payload?.data) ? payload.data : [];
            renderProviderSelection();
          } catch (err) {
            console.error('loadProviderConfigs failed:', err);
            const selectEl = document.getElementById('providerSelect');
            if (selectEl) {
              selectEl.innerHTML = '<option value="">Error loading providers — check console</option>';
            }
            renderProviderSelection();
          }
        }

        async function saveKeys() {
          const provider = document.getElementById('providerSelect').value;
          const keyInputEl = document.getElementById('providerKey');
          const apiKey = keyInputEl.value;

          if (provider === ADD_CUSTOM_PROVIDER_VALUE) {
            setMessage('Create the custom provider first, then save its API key.', 'error');
            return;
          }

          if (!provider || !apiKey) {
            setMessage('Select a provider and enter an API key before saving.', 'error');
            return;
          }

          const res = await fetch('/api/keys', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ provider, apiKey })
          });

          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
             setMessage(payload?.error || 'Failed to save provider key.', 'error');
             return;
          }

          keyInputEl.value = '';
          const discovered = payload?.discovered;
          const persistSuffix = payload?.persisted
            ? ' Encrypted at rest via built-in PQC vault (ML-KEM-768 + AES-256-GCM).'
            : (payload?.warning ? ' Warning: ' + payload.warning : '');
          if (discovered && discovered.count > 0) {
            const sourceLabels = { live: 'live upstream', registry: 'curated registry', catalog: 'static catalog' };
            setMessage('Provider key saved.' + persistSuffix + ' Discovered ' + discovered.count + ' model(s) from ' +
              (sourceLabels[discovered.source] || discovered.source) +
              ' — all toggled off by default' +
              (discovered.deselectedCount > 0 ? ' (previous selection of ' + discovered.deselectedCount + ' backed up)' : '') +
              '. Check the few you want to serve below.', 'success');
          } else {
            setMessage('Provider key saved.' + persistSuffix, payload?.persisted === false ? 'error' : 'success');
          }
          await loadProviderConfigs();
          await loadCatalog();
          if (discovered && discovered.count > 0) {
            scrollToProviderGroup(provider);
          }
          await loadFallbackRoutes();
        }

        async function resetProviderKey(providerName) {
          if (!providerName) return;

          const res = await fetch('/api/keys/' + encodeURIComponent(providerName), {
            method: 'DELETE'
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to reset provider key.', 'error');
            return;
          }

          document.getElementById('providerKey').value = '';
          setMessage('Cleared in-memory key for ' + providerName + '.', 'success');
          await loadProviderConfigs();
          await loadCatalog();
          await loadFallbackRoutes();
        }

        function saveProviderKey() {
          saveKeys();
        }

        async function resetSelectedProviderModels() {
          const provider = document.getElementById('providerSelect').value;
          if (!provider) return;

          const res = await fetch('/api/provider-models/' + encodeURIComponent(provider), {
            method: 'DELETE'
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to reset provider models.', 'error');
            return;
          }

          const selected = selectedProviderConfig();
          const resetLabel = selected?.isCustom ? 'custom provider model list cleared' : 'registry baseline';
          setMessage('Provider models reset to ' + resetLabel + '.', 'success');
          clearProviderModelForm();
          await loadProviderConfigs();
          await loadCatalog();
        }

        async function configureVSCodePicker() {
          const res = await fetch('/api/vscode/configure', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            setMessage(payload?.error || 'Failed to refresh VS Code model picker.', 'error');
            return;
          }

          setMessage('VS Code model picker refreshed. Reload the VS Code window if the dropdown is already open.', 'success');
        }

        // ── Per-provider model refresh (group header button) ──
        // One section per provider now: the catalog group list IS the
        // toggle/search surface; fetching live models refreshes that group's
        // cache section off-by-default, then the normal serving toggles
        // (auto-saved) apply — no second list, no second save button.
        async function refreshSingleProviderModels(provider) {
          if (!provider) return false;
          const sourceLabels = { live: 'live upstream', registry: 'curated registry', catalog: 'static catalog' };
          setMessage('Fetching live models for ' + provider + '…', 'success');
          try {
            const res = await fetch('/api/provider-models/' + encodeURIComponent(provider) + '/refresh', { method: 'POST' });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(payload?.error || 'Refresh failed');
            let note = provider + ': fetched ' + payload.count + ' model(s) — source: ' + (sourceLabels[payload.source] || payload.source) + '. All toggled off by default';
            if (payload.deselectedCount > 0) {
              note += ' (previous selection of ' + payload.deselectedCount + ' backed up)';
            }
            note += ' — check the few you want served (auto-saves).';
            if (payload.note) note += ' (' + payload.note + ')';
            await loadCatalog();
            scrollToProviderGroup(provider);
            setMessage(note, 'success');
            return true;
          } catch (err) {
            setMessage('Fetch failed for ' + provider + ': ' + (err && err.message ? err.message : err), 'error');
            return false;
          }
        }

        function scrollToProviderGroup(provider) {
          const group = document.querySelector('.provider-group[data-provider="' + CSS.escape(provider) + '"]');
          if (!group) return;
          // Just-fetched data — show that provider's rows from the top.
          const list = group.querySelector('ul.model-list');
          if (list) list.scrollTop = 0;
          group.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }

        // "+ Fallback" stages a model into the system fallback chain in
        // place (the same POST the Fallback Routes page uses) — no
        // navigation, so the catalog keeps its scroll position and every
        // search box. Chain editing (reorder, extra chains) stays on the
        // Fallback Routes page.
        const STAGE_FALLBACK_ROUTE = 'fallback-models';

        async function stageModelForFallback(modelId, btn) {
          if (!modelId) return;
          try {
            const res = await fetch('/api/fallback-chain/toggle', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ modelId: modelId, enabled: true, routeId: STAGE_FALLBACK_ROUTE })
            });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok || !payload.success) throw new Error((payload && payload.error) || ('HTTP ' + res.status));
            if (btn) {
              btn.style.minWidth = btn.offsetWidth + 'px'; // label swap must not reflow the row
              btn.textContent = payload.persisted ? '✓ Staged' : '✓ In chain';
              btn.title = modelId + ' is in local-router/' + STAGE_FALLBACK_ROUTE
                + ' — reorder or build chains on the Fallback Routes page';
            }
          } catch (err) {
            setMessage('Failed to stage ' + modelId + ' into local-router/' + STAGE_FALLBACK_ROUTE + ': ' + (err && err.message ? err.message : err), 'error');
          }
        }

        // On the Fallback Routes page: absorb a model from a ?add= deep link
        // (the catalog's "+ Fallback" stages in place now; links and
        // bookmarks keep working). The system chain always
        // exists (empty by default), so a plain ?add= param persists immediately
        // via the same toggle API the old per-row checkbox used — no ≥2
        // gate, works from the very first model.
        async function stageModelFromQuery() {
          const selectEl = document.getElementById('fallbackRouteSelect');
          if (!selectEl) return;
          const params = new URLSearchParams(window.location.search);
          const addModel = String(params.get('add') || '').trim();
          if (!addModel) return;

          // Race fix (2026-08-25): page initializers fire concurrently
          // (safeInit is fire-and-forget), so the route list below would read
          // an empty fallbackRoutes[] while the first loadFallbackRoutes() is
          // still in flight — the model then detoured into the throwaway
          // new-chain editor and was wiped by the late hydration. Load
          // (idempotent GET) before touching any route state; retry transient
          // fetch failures once so navigation-time server restarts still land.
          try {
            await loadFallbackRoutes();
          } catch (loadErr) {
            await new Promise(function(resolve) { setTimeout(resolve, 600); });
            try {
              await loadFallbackRoutes();
            } catch (retryErr) {
              setMessage('Could not load fallback chains yet — refresh the page to add ' + addModel + '.', 'error');
              window.history.replaceState({}, '', '/config/fallback');
              return;
            }
          }

          const rawChain = String(params.get('chain') || '').trim();
          const chainId = rawChain
            ? (rawChain.indexOf('local-router/') === 0 ? rawChain.substring('local-router/'.length) : rawChain)
            : 'fallback-models';
          const routes = Array.isArray(fallbackRoutes) ? fallbackRoutes : [];
          const ROUTE_PREFIX = 'local-router/';
          const routeOf = function(r) {
            const raw = String((r && (r.routeId || r.id)) || '');
            return raw.indexOf(ROUTE_PREFIX) === 0 ? raw.substring(ROUTE_PREFIX.length) : raw;
          };
          const targetRoute = routes.find(function(r) { return routeOf(r) === chainId; });

          if (targetRoute) {
            try {
              const res = await fetch('/api/fallback-chain/toggle', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ modelId: addModel, enabled: true, routeId: chainId })
              });
              const payload = await res.json().catch(() => ({}));
              if (!res.ok || !payload.success) throw new Error((payload && payload.error) || ('HTTP ' + res.status));
              await loadFallbackRoutes();
              selectEl.value = 'local-router/' + chainId;
              selectFallbackRouteToEdit(selectEl.value);
              setMessage('Added ' + addModel + ' to local-router/' + chainId + ' (saved). Reorder or disable steps below.', 'success');
            } catch (err) {
              setMessage('Failed to add ' + addModel + ' to local-router/' + chainId + ': ' + (err && err.message ? err.message : err), 'error');
            }
            window.history.replaceState({}, '', '/config/fallback');
            return;
          }

          // Chain not found → open the new-chain editor with the model
          // staged; non-system chains keep their existing 404 semantics.
          selectFallbackRouteToEdit(NEW_FALLBACK_CHAIN_VALUE);
          addFallbackCandidate(addModel);
          setMessage('Chain "local-router/' + chainId + '" does not exist — staged ' + addModel + ' in a new chain instead. Name it and add a second model to save.', 'error');
          const listEl = document.getElementById('fallbackCandidateList');
          if (listEl) listEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          window.history.replaceState({}, '', '/config/fallback');
        }

        let curationCatalogData = [];
        let curationSelectedKeys = new Set();
        let curationArchivedKeys = new Set();
        let curationEnabled = false;

        function catalogRowKey(provider, model) {
          return provider + '::' + model;
        }

        function totalCurationModelCount() {
          return curationCatalogData.reduce((total, group) => total + ((group && group.models) ? group.models.length : 0), 0);
        }

        function setCurationControlsVisible(visible) {
          const controlsEl = document.getElementById('curationControls');
          if (controlsEl) controlsEl.style.display = visible ? 'block' : 'none';
        }

        async function loadCurationCatalog() {
          const catalogEl = document.getElementById('catalog');
          const countEl = document.getElementById('catalogCount');
          try {
            const [servedRes, curationRes] = await Promise.all([
              fetch('/v1/models'),
              fetch('/api/model-curation')
            ]);
            const servedPayload = await servedRes.json().catch(() => ({}));
            const servedData = Array.isArray(servedPayload?.data) ? servedPayload.data : [];
            const payload = await curationRes.json();

            curationCatalogData = Array.isArray(payload?.data) ? payload.data : [];
            curationEnabled = Boolean(payload?.curationEnabled);
            curationSelectedKeys = new Set(Array.isArray(payload?.selectedKeys) ? payload.selectedKeys : []);
            curationArchivedKeys = new Set(Array.isArray(payload?.archivedKeys) ? payload.archivedKeys : []);

            // Off-by-default (2026-08-22): an empty selection is valid — it
            // serves only ollama + composites until the operator checks the
            // models they want. Never silently re-select everything.

            const toggleEl = document.getElementById('curationToggle');
            if (toggleEl) toggleEl.checked = curationEnabled;

            const epSummaryEl = document.getElementById('discoveredEndpointsSummary');
            if (epSummaryEl) {
              const eps = Array.isArray(payload?.discoveredEndpoints) ? payload.discoveredEndpoints : [];
              if (eps.length === 0) {
                epSummaryEl.textContent = 'Discovered upstream endpoints: none cached yet (click Refresh All Provider Models).';
              } else {
                const items = eps.map(function(ep) {
                  return ep.path + ' (' + ep.count + (ep.proxySupported ? ', proxied' : ', discovery') + ')';
                });
                epSummaryEl.textContent = 'Discovered upstream endpoints (' + eps.length + '): ' + items.join(' · ');
              }
            }

            countEl.innerText = servedData.length + ' models served'
              + (curationEnabled
                ? ' (curated: ' + curationSelectedKeys.size + ' of ' + totalCurationModelCount() + ' ported)'
                : ' from ' + curationCatalogData.length + ' endpoint providers');
            renderCurationCatalog();
          } catch (error) {
            countEl.innerText = 'Unable to load curation catalog';
            catalogEl.innerHTML = '<div class="muted">The endpoint model curation catalog could not be loaded.</div>';
          }
        }

        // Per-provider key status merged into the catalog group headers (the
        // logical join of "Provider Key Configs" with "Available Providers &
        // Models"): pill + env var + a shortcut that opens this provider in
        // the key form above.
        // One section per provider: key status + key actions + live fetch +
        // custom-provider management all live here in the catalog group
        // header (the old separate "Provider Key Configs" grid is gone).
        function providerKeyStatusHtml(providerName) {
          if (!Array.isArray(providerConfigs) || providerConfigs.length === 0) {
            return ' <button type="button" class="button-secondary" data-fetch-provider="' + escapeHtml(providerName) + '" style="padding: 1px 8px; font-size: 11px;" title="Fetch live /models for this provider (merged into this group, toggled off)">🔄 Fetch live</button>';
          }
          const cfg = providerConfigs.find(function(p) { return p && p.name === providerName; });
          if (!cfg) return '';
          let pill;
          if (cfg.configuredSource === 'oauth') {
            pill = '<span class="pill status-pill configured">OAuth signed in</span>';
          } else if (cfg.configuredSource === 'cli') {
            pill = '<span class="pill status-pill configured">CLI signed in</span>';
          } else if (cfg.configuredSource === 'default') {
            pill = '<span class="pill status-pill configured">Local backend</span>';
          } else if (cfg.configured) {
            pill = '<span class="pill status-pill configured">Key configured</span>';
          } else if (cfg.isOAuth) {
            pill = '<span class="pill status-pill pending">Not signed in</span>';
          } else {
            pill = '<span class="pill status-pill pending">No key</span>';
          }
          const envVar = cfg.keyEnvVar ? ' <span class="muted">' + escapeHtml(cfg.keyEnvVar) + '</span>' : '';
          const oauthAction = cfg.isOAuth
            ? ' <button type="button" class="button-secondary" data-open-oauth="' + escapeHtml(cfg.name) + '" style="padding: 1px 8px; font-size: 11px;" title="Jump to OAuth / CLI login controls for this subscription provider">OAuth / CLI</button>'
            : '';
          const customActions = cfg.isCustom
            ? ' <button type="button" class="button-secondary" data-edit-custom="' + escapeHtml(cfg.name) + '" style="padding: 1px 8px; font-size: 11px;">Edit</button>'
            + ' <button type="button" class="button-secondary" data-delete-custom="' + escapeHtml(cfg.name) + '" style="padding: 1px 8px; font-size: 11px;">Delete</button>'
            : '';
          return '<span class="provider-key-status" style="font-size: 12px;">' + pill + envVar
            + oauthAction
            + ' <button type="button" class="button-secondary" data-configure-provider="' + escapeHtml(cfg.name) + '" style="padding: 1px 8px; font-size: 11px;">' + (cfg.configured ? 'Update key' : 'Configure key') + '</button>'
            + ' <button type="button" class="button-secondary" data-fetch-provider="' + escapeHtml(cfg.name) + '" style="padding: 1px 8px; font-size: 11px;" title="Fetch live /models for this provider (merged into this group, toggled off)">🔄 Fetch live</button>'
            + ' <button type="button" class="button-secondary" data-reset-provider="' + escapeHtml(cfg.name) + '" style="padding: 1px 8px; font-size: 11px;" title="Clear the in-memory key for this provider">Reset key</button>'
            + customActions
            + '</span>';
        }

        function providerSubscriptionNoteHtml(providerName) {
          if (!Array.isArray(providerConfigs)) return '';
          const cfg = providerConfigs.find(function(p) { return p && p.name === providerName; });
          const noteHtml = (cfg && cfg.subscriptionNote)
            ? '<div class="muted" data-provider-note="' + escapeHtml(providerName) + '" style="font-size: 12px; margin: 2px 0 6px;">' + escapeHtml(cfg.subscriptionNote) + '</div>'
            : '';
          const sub = cfg && cfg.subscriptionLimit;
          if (!sub || sub.usageClass === 'local') return noteHtml;
          const checked = sub.enabled ? ' checked' : '';
          const disabledInput = sub.enabled ? '' : ' disabled';
          const hoursVal = (typeof sub.windowHours === 'number' && Number.isFinite(sub.windowHours)) ? sub.windowHours : 5;
          const statusText = sub.enabled
            ? ('Sub · ' + hoursVal + 'h window')
            : 'No subscription window';
          return noteHtml
            + '<div class="provider-sub-limit-bar" data-sub-limit-bar="' + escapeHtml(providerName) + '" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;margin:2px 0 8px;padding:5px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface);">'
            + '<label style="display:inline-flex;align-items:center;gap:5px;margin:0;font-weight:500;cursor:pointer;" title="Track this provider as subscription-limited so failover parks it for the configured window when quota runs out and retries once ready">'
            + '<input type="checkbox" style="width:auto;" data-sub-limit-toggle="' + escapeHtml(providerName) + '"' + checked + '>'
            + '<span>Subscription limit</span>'
            + '</label>'
            + '<span class="muted" style="font-size:12px;">Usage resets every</span>'
            + '<input type="number" min="0.25" max="720" step="0.5" value="' + escapeHtml(hoursVal) + '"' + disabledInput
            + ' data-sub-limit-hours="' + escapeHtml(providerName) + '" aria-label="Subscription reset window in hours for ' + escapeHtml(providerName) + '"'
            + ' style="width:68px;padding:2px 6px;font-size:12px;">'
            + '<span class="muted" style="font-size:12px;">hours</span>'
            + '<span class="muted" data-sub-limit-status="' + escapeHtml(providerName) + '" style="font-size:11px;margin-left:auto;">' + escapeHtml(statusText) + '</span>'
            + '</div>';
        }

        function findElementByDataAttr(root, attrName, expectedValue) {
          var scope = root || document;
          if (!scope || typeof scope.querySelectorAll !== 'function') return null;
          var nodes = scope.querySelectorAll('[' + attrName + ']');
          for (var i = 0; i < nodes.length; i += 1) {
            if (nodes[i].getAttribute(attrName) === expectedValue) return nodes[i];
          }
          return null;
        }

        async function saveProviderSubscriptionLimit(providerName, enabled, rawHours) {
          var statusEl = findElementByDataAttr(document, 'data-sub-limit-status', providerName);
          var toggleInput = findElementByDataAttr(document, 'data-sub-limit-toggle', providerName);
          var hoursInput = findElementByDataAttr(document, 'data-sub-limit-hours', providerName);
          var cfg = Array.isArray(providerConfigs)
            ? providerConfigs.find(function(p) { return p && p.name === providerName; })
            : null;
          var prevSub = (cfg && cfg.subscriptionLimit) ? cfg.subscriptionLimit : { enabled: false, windowHours: 5 };
          var hours = Number(rawHours);
          if (!Number.isFinite(hours) || hours < 0.25 || hours > 720) {
            if (statusEl) statusEl.innerText = 'Error: enter 0.25–720 hours';
            if (hoursInput) hoursInput.value = String(prevSub.windowHours || 5);
            if (toggleInput) toggleInput.checked = Boolean(prevSub.enabled);
            if (hoursInput) hoursInput.disabled = !prevSub.enabled;
            return;
          }
          if (hoursInput) hoursInput.disabled = !enabled;
          if (statusEl) statusEl.innerText = 'Saving…';
          try {
            var res = await fetch('/api/provider-subscription-limits/' + encodeURIComponent(providerName), {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ enabled: Boolean(enabled), windowHours: hours })
            });
            var data = await res.json().catch(function() { return {}; });
            if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
            if (cfg && data.subscriptionLimit) cfg.subscriptionLimit = data.subscriptionLimit;
            var eff = data.subscriptionLimit || { enabled: Boolean(enabled), windowHours: hours };
            if (toggleInput) toggleInput.checked = Boolean(eff.enabled);
            if (hoursInput) {
              hoursInput.value = String(eff.windowHours);
              hoursInput.disabled = !eff.enabled;
            }
            if (statusEl) {
              statusEl.innerText = eff.enabled
                ? ('Saved · Sub ' + eff.windowHours + 'h window')
                : ('Saved · Off' + (data.clearedParks > 0 ? ' (cleared ' + data.clearedParks + ' cooldown)' : ''));
            }
            if (typeof loadFallbackRoutes === 'function' && document.getElementById('fallbackCandidateList')) {
              loadFallbackRoutes();
            }
          } catch (err) {
            // Roll back optimistic UI changes on failure so display matches persisted state.
            if (toggleInput) toggleInput.checked = Boolean(prevSub.enabled);
            if (hoursInput) {
              hoursInput.value = String(prevSub.windowHours || 5);
              hoursInput.disabled = !prevSub.enabled;
            }
            if (statusEl) statusEl.innerText = 'Error: ' + String((err && err.message) || err);
          }
        }

        function scrollToOAuthSection() {
          const oauthEl = document.getElementById('oauthProviderList');
          if (oauthEl && typeof oauthEl.scrollIntoView === 'function') {
            oauthEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }

        function openProviderKeyConfig(providerName) {
          if (!providerName) return;
          selectProvider(providerName);
          const keyInput = document.getElementById('providerKey');
          if (keyInput) {
            keyInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
            keyInput.focus();
          }
        }

        // Catalog DOM is rebuilt only when the data changes (load / refresh).
        // Toggles, bulk edits, and search filter the live DOM in place, so
        // scroll position, focus, caret, and every search box keep their
        // state — the scroll-anchor dance that compensated for the old
        // re-render-on-every-action behavior went away with it.
        function providerDisplayNameFor(providerName) {
          if (!providerName || !Array.isArray(providerConfigs)) return '';
          const cfg = providerConfigs.find(function(p) { return p && p.name === providerName; });
          return (cfg && cfg.displayName) ? cfg.displayName : '';
        }

        function rowSearchText(model, providerName) {
          return [
            providerName,
            providerDisplayNameFor(providerName),
            model.id,
            model.display,
            model.model,
            model.upstreamName,
            model.variant,
            model.batchEndpoint,
            model.variant === 'confidential-tee' ? 'confidential enclave tee encrypted zero retention' : '',
            model.variant === 'batch' ? 'batch api async batches endpoint' : ''
          ]
            .map(function(part) { return String(part || '').toLowerCase(); })
            .join('\\n');
        }

        function parseSearchTokens(raw) {
          const trimmed = String(raw || '').trim().toLowerCase();
          if (!trimmed) return [];
          return trimmed.split(/\\s+/).filter(Boolean);
        }

        function matchesSearchTokens(hay, tokens) {
          if (!tokens || tokens.length === 0) return true;
          for (let i = 0; i < tokens.length; i++) {
            if (hay.indexOf(tokens[i]) === -1) return false;
          }
          return true;
        }

        // Per-group counts + the status line, read back from the live
        // sections (data-shown) and the selection set.
        function refreshCurationMeta() {
          let shownTotal = 0;
          for (let p = 0; p < curationCatalogData.length; p++) {
            const group = curationCatalogData[p];
            const models = Array.isArray(group.models) ? group.models : [];
            const section = document.querySelector('section[data-g="' + p + '"]');
            const meta = document.querySelector('[data-curation-count="' + p + '"]');
            if (!section || !meta) continue;
            const shown = section.hasAttribute('data-shown') ? Number(section.getAttribute('data-shown')) : models.length;
            shownTotal += shown;
            let served = 0;
            for (const model of models) {
              if (curationSelectedKeys.has(catalogRowKey(group.provider, model.model))) served++;
            }
            meta.innerText = '(' + shown + (shown !== models.length ? ' / ' + models.length : '') + ' · ' + served + ' served)';
          }
          const statusEl = document.getElementById('curationStatus');
          if (statusEl) {
            statusEl.innerText = curationSelectedKeys.size + ' of ' + totalCurationModelCount() + ' models selected for serving'
              + (curationEnabled ? '' : ' (curation off — all ported models served)')
              + (shownTotal > 0 ? ' — ' + shownTotal + ' shown' : '');
          }
        }

        // Visibility + per-group counts, computed from the live rows. Global
        // search prunes whole groups across all providers; a provider-local
        // search keeps its section and its search box rendered so the user
        // can recover from a typo.
        function applyCatalogFilters() {
          const catalogEl = document.getElementById('catalog');
          const searchEl = document.getElementById('catalogSearch');
          const rawQuery = String((searchEl && searchEl.value) || '').trim();
          const clearBtn = document.getElementById('catalogSearchClearBtn');
          if (clearBtn) {
            clearBtn.style.display = rawQuery ? 'inline-block' : 'none';
          }
          if (!catalogEl) {
            return { shown: 0, matchingProviders: 0, query: rawQuery };
          }
          const globalTokens = parseSearchTokens(rawQuery);
          const searchActive = globalTokens.length > 0;
          let shown = 0;
          let matchingProviders = 0;
          let providerSearchActive = false;
          for (let p = 0; p < curationCatalogData.length; p++) {
            const section = catalogEl.querySelector('section[data-g="' + p + '"]');
            if (!section) continue;
            const searchInput = section.querySelector('input[data-curation-provider]');
            const providerTokens = parseSearchTokens((searchInput && searchInput.value) || '');
            const providerSearch = providerTokens.length > 0;
            if (providerSearch) providerSearchActive = true;
            let groupShown = 0;
            const rows = section.querySelectorAll('li[data-search]');
            for (const row of rows) {
              const hay = row.getAttribute('data-search') || '';
              const visible = matchesSearchTokens(hay, globalTokens)
                && matchesSearchTokens(hay, providerTokens);
              row.style.display = visible ? 'flex' : 'none';
              if (visible) groupShown++;
            }
            const group = curationCatalogData[p];
            const providerHay = String((group && group.provider) || '').toLowerCase() + ' ' + String(providerDisplayNameFor(group && group.provider) || '').toLowerCase();
            const isEmptyGroup = rows.length === 0;
            const emptyGroupMatchesGlobal = isEmptyGroup && searchActive && matchesSearchTokens(providerHay, globalTokens);
            const sectionVisible = groupShown > 0
              || (isEmptyGroup && !searchActive)
              || emptyGroupMatchesGlobal
              || Boolean(providerSearch && !searchActive);
            section.style.display = sectionVisible ? 'block' : 'none';
            section.setAttribute('data-shown', String(groupShown));
            const emptyEl = section.querySelector('[data-provider-empty]');
            if (emptyEl) {
              if (isEmptyGroup && !providerSearch) {
                emptyEl.innerText = 'No models cached yet — click 🔄 Fetch live to review current available models from this provider endpoint.';
              } else {
                emptyEl.innerText = 'No models match this provider search.';
              }
              emptyEl.style.display = (sectionVisible && groupShown === 0) ? 'flex' : 'none';
            }
            if (groupShown > 0) matchingProviders++;
            shown += groupShown;
          }
          const archivedSection = catalogEl.querySelector('section[data-archived-section]');
          if (archivedSection) {
            let archivedShown = 0;
            archivedSection.querySelectorAll('li[data-search]').forEach(function(row) {
              const hay = row.getAttribute('data-search') || '';
              const visible = matchesSearchTokens(hay, globalTokens);
              row.style.display = visible ? 'flex' : 'none';
              if (visible) archivedShown++;
            });
            archivedSection.style.display = (!searchActive || archivedShown > 0) ? 'block' : 'none';
          }
          const emptyCatalogEl = catalogEl.querySelector('[data-catalog-empty]');
          if (emptyCatalogEl) {
            emptyCatalogEl.style.display = (shown === 0 && (searchActive || providerSearchActive)) ? 'block' : 'none';
          }
          refreshCurationMeta();
          return { shown: shown, matchingProviders: matchingProviders, query: rawQuery };
        }

        let catalogSearchRefreshing = false;

        // Search toggling re-cuts the result set — start every provider list
        // back at its top so the first match is in view. Selection toggles
        // never take this path, so picking models never moves the lists.
        function onCatalogSearchInput() {
          const result = applyCatalogFilters();
          const catalogEl = document.getElementById('catalog');
          if (catalogEl) {
            catalogEl.querySelectorAll('ul.model-list').forEach(function(list) {
              list.scrollTop = 0;
            });
          }
          const searchStatusEl = document.getElementById('catalogSearchStatus');
          if (searchStatusEl && !catalogSearchRefreshing) {
            if (result && result.query) {
              searchStatusEl.innerText = 'Showing ' + result.shown + ' matching model' + (result.shown === 1 ? '' : 's')
                + ' across ' + result.matchingProviders + ' provider' + (result.matchingProviders === 1 ? '' : 's')
                + ' for "' + result.query + '". Click Search to refresh live models from all connected providers.';
            } else {
              searchStatusEl.innerText = '';
            }
          }
        }

        function clearCatalogSearch() {
          const searchEl = document.getElementById('catalogSearch');
          if (searchEl) {
            searchEl.value = '';
            searchEl.focus();
          }
          const searchStatusEl = document.getElementById('catalogSearchStatus');
          if (searchStatusEl && !catalogSearchRefreshing) {
            searchStatusEl.innerText = '';
          }
          onCatalogSearchInput();
        }

        async function searchAllProviderModels() {
          if (catalogSearchRefreshing) return;
          catalogSearchRefreshing = true;
          const searchBtn = document.getElementById('catalogSearchBtn');
          const searchStatusEl = document.getElementById('catalogSearchStatus');
          if (searchBtn) {
            searchBtn.disabled = true;
            searchBtn.setAttribute('aria-busy', 'true');
            searchBtn.innerText = '⏳ Refreshing…';
          }
          if (searchStatusEl) {
            searchStatusEl.innerText = 'Refreshing live models across all connected providers…';
          }
          try {
            const res = await fetch('/api/refresh-endpoint-models', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ connectedOnly: true })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              throw new Error((data && data.error) || ('HTTP ' + res.status));
            }
            await loadCatalog();
            if (typeof buildModelDropdown === 'function') {
              await buildModelDropdown();
            }
            const result = applyCatalogFilters() || { shown: 0, matchingProviders: 0, query: '' };
            const catalogEl = document.getElementById('catalog');
            if (catalogEl) {
              catalogEl.querySelectorAll('ul.model-list').forEach(function(list) {
                list.scrollTop = 0;
              });
            }
            const refreshedCount = Array.isArray(data.refreshedProviders) ? data.refreshedProviders.length : 0;
            const liveCount = Array.isArray(data.liveProviders) ? data.liveProviders.length : 0;
            const failedCount = Array.isArray(data.failedProviders) ? data.failedProviders.length : 0;
            let refreshClause = 'refreshed ' + refreshedCount + ' connected provider' + (refreshedCount === 1 ? '' : 's');
            if (liveCount > 0) {
              refreshClause += ' (' + liveCount + ' live)';
            }
            if (failedCount > 0) {
              refreshClause += '; ' + failedCount + ' fell back to cached models';
            }
            const summaryText = result.query
              ? 'Found ' + result.shown + ' model' + (result.shown === 1 ? '' : 's')
                + ' across ' + result.matchingProviders + ' provider' + (result.matchingProviders === 1 ? '' : 's')
                + ' for "' + result.query + '" — ' + refreshClause + '.'
              : 'Showing all ' + result.shown + ' model' + (result.shown === 1 ? '' : 's')
                + ' across ' + result.matchingProviders + ' provider' + (result.matchingProviders === 1 ? '' : 's')
                + ' — ' + refreshClause + '.';
            if (searchStatusEl) {
              searchStatusEl.innerText = summaryText;
            }
          } catch (err) {
            const result = applyCatalogFilters() || { shown: 0, matchingProviders: 0, query: '' };
            const errMsg = (err && err.message) ? err.message : String(err);
            if (searchStatusEl) {
              searchStatusEl.innerText = 'Live refresh failed (' + errMsg + ') — showing '
                + result.shown + ' cached match' + (result.shown === 1 ? '' : 'es') + '.';
            }
            setMessage('Search live refresh failed: ' + errMsg, 'error');
          } finally {
            catalogSearchRefreshing = false;
            if (searchBtn) {
              searchBtn.disabled = false;
              searchBtn.removeAttribute('aria-busy');
              searchBtn.innerText = '🔍 Search';
            }
          }
        }

        // Selection-only change: re-sync checkboxes, counts, and status —
        // never rebuilds the list, so the user's place in it survives.
        function syncCurationSelection() {
          const catalogEl = document.getElementById('catalog');
          if (catalogEl) {
            catalogEl.querySelectorAll('input[data-row-key]').forEach(function(input) {
              input.checked = curationSelectedKeys.has(input.getAttribute('data-row-key'));
            });
            catalogEl.querySelectorAll('input[data-archive-key]').forEach(function(input) {
              input.checked = !curationArchivedKeys.has(input.getAttribute('data-archive-key'));
            });
          }
          const toggleEl = document.getElementById('curationToggle');
          if (toggleEl) toggleEl.checked = curationEnabled;
          refreshCurationMeta();
        }

        function modelVariantBadgeHtml(model) {
          const raw = String((model && model.model) || '').trim();
          const variant = (model && model.variant) || '';
          const match = raw.match(/:([a-z0-9_-]+)$/i);
          const tag = match ? match[1].toLowerCase() : '';
          if (variant === 'confidential-tee' || tag === 'tee') {
            return '<span class="variant-pill tee" title="Upstream Trusted Execution Environment (hardware-encrypted confidential enclave, zero retention, separate paid rate — NOT :free)">Confidential Enclave (TEE)</span>';
          }
          if (variant === 'batch' || tag === 'batch') {
            const ep = (model && model.batchEndpoint) ? String(model.batchEndpoint) : '/api/v1/batches';
            return '<span class="variant-pill batch" title="Async Batch API only — endpoint: ' + escapeHtml(ep) + ' (not synchronous /v1/chat/completions)">Batch API only</span>';
          }
          if (variant === 'free' || tag === 'free') {
            return '<span class="variant-pill free" title="Upstream free-tier variant">free</span>';
          }
          if (variant === 'thinking' || tag === 'thinking') {
            return '<span class="variant-pill other" title="Upstream thinking/reasoning variant">thinking</span>';
          }
          if (variant === 'us' || tag === 'us') {
            return '<span class="variant-pill other" title="Upstream US-region variant">US</span>';
          }
          if (variant === 'cloud' || tag === 'cloud' || tag.endsWith('-cloud')) {
            return '<span class="variant-pill other" title="Upstream cloud-hosted variant">' + escapeHtml(tag || 'cloud') + '</span>';
          }
          return '';
        }

        function modelMetaSublineHtml(model) {
          const parts = [];
          const urlMap = (model && model.endpointUrls && typeof model.endpointUrls === 'object') ? model.endpointUrls : null;
          if (model && model.batchEndpoint) {
            parts.push('Endpoint: ' + escapeHtml(model.batchEndpoint) + ' (async Batch API — /v1/batches)');
          } else if (urlMap && Object.keys(urlMap).length > 0) {
            const epKeys = Object.keys(urlMap);
            parts.push('Endpoints (' + epKeys.length + '): ' + escapeHtml(epKeys.join(', ')));
          } else if (model && Array.isArray(model.endpoints) && model.endpoints.length > 0) {
            parts.push('Endpoints: ' + escapeHtml(model.endpoints.join(', ')));
          }
          if (model && model.pricingPer1M) {
            const pIn = typeof model.pricingPer1M.input === 'number' ? '$' + model.pricingPer1M.input : null;
            const pOut = typeof model.pricingPer1M.output === 'number' ? '$' + model.pricingPer1M.output : null;
            if (pIn || pOut) {
              parts.push('Pricing/1M: ' + [pIn ? pIn + ' in' : '', pOut ? pOut + ' out' : ''].filter(Boolean).join(' · '));
            }
          }
          if (parts.length === 0) return '';
          return '<br><span class="muted" style="font-size:11px;">' + parts.join(' · ') + '</span>';
        }

        function renderCurationCatalog() {
          const catalogEl = document.getElementById('catalog');
          if (!catalogEl || !Array.isArray(curationCatalogData)) return;

          // Full rebuild happens only on data changes (load / refresh);
          // hold the previous scroll offsets across the innerHTML swap.
          const prevWindowY = window.scrollY;
          const prevCatalogTop = catalogEl.scrollTop;
          // Per-provider search boxes live inside the rebuilt markup; snapshot
          // their current values first so a data refresh keeps every filter.
          const searchSnapshot = new Map();
          const listScrollSnapshot = new Map();
          catalogEl.querySelectorAll('input[data-curation-provider]').forEach(function(input) {
            searchSnapshot.set(input.getAttribute('data-curation-provider'), input.value);
          });
          // The 360px model list inside each section is its own scroll
          // container — hold those offsets too, keyed by provider.
          catalogEl.querySelectorAll('section[data-provider]').forEach(function(section) {
            const list = section.querySelector('ul.model-list');
            const provider = section.getAttribute('data-provider');
            if (list && provider && list.scrollTop > 0) listScrollSnapshot.set(provider, list.scrollTop);
          });
          let html = '';

          curationCatalogData = [...curationCatalogData].sort(function(a, b) {
            return String((a && a.provider) || '').localeCompare(String((b && b.provider) || ''), 'en', { sensitivity: 'base' });
          });

          for (let p = 0; p < curationCatalogData.length; p++) {
            const group = curationCatalogData[p];
            const models = (group && Array.isArray(group.models)) ? group.models : [];
            html += '<section class="provider-group" data-provider="' + escapeHtml(group.provider) + '" data-g="' + p + '">'
              + '<h3>' + escapeHtml(group.provider) + ' <span class="muted" data-curation-count="' + p + '"></span> ' + providerKeyStatusHtml(group.provider)
              + ' <button type="button" class="button-secondary" data-catalog-select-all="' + escapeHtml(group.provider) + '" style="padding: 1px 8px; font-size: 11px;">Select all</button>'
              + ' <button type="button" class="button-secondary" data-catalog-clear="' + escapeHtml(group.provider) + '" style="padding: 1px 8px; font-size: 11px;">Deselect all</button>'
              + '</h3>'
              + providerSubscriptionNoteHtml(group.provider)
              + '<input type="search" class="curation-provider-search" data-curation-provider="' + escapeHtml(group.provider) + '"'
              + ' placeholder="Search ' + escapeHtml(group.provider) + ' models…"'
              + ' value="' + escapeHtml(searchSnapshot.get(group.provider) || '') + '"'
              + ' oninput="onCatalogSearchInput()">'
              + '<ul class="model-list">'
            for (let m = 0; m < models.length; m++) {
              const model = models[m];
              const key = catalogRowKey(group.provider, model.model);
              // Archived models leave the provider list entirely (2026-11-12)
              // and reappear in the restore section below.
              if (curationArchivedKeys.has(key)) continue;
              const checked = curationSelectedKeys.has(key) ? ' checked' : '';
              html += '<li data-search="' + escapeHtml(rowSearchText(model, group.provider)) + '" style="display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center;">'
                + '<label class="flag-toggle" style="display: flex; gap: 8px; align-items: flex-start; flex: 1 1 200px; min-width: 0;">'
                + '<input type="checkbox" data-row-key="' + escapeHtml(key) + '"' + checked + ' onchange="toggleCatalogRow(this.dataset.rowKey, this.checked)">'
                + '<span style="min-width: 0; overflow-wrap: anywhere;"><strong>' + escapeHtml(model.id) + '</strong>' + modelVariantBadgeHtml(model) + '<br><span class="muted">' + escapeHtml(model.display || model.model || '') + '</span>' + modelMetaSublineHtml(model) + '</span>'
                + '</label>'
                + '<span class="model-row-actions">'
                + '<label class="flag-toggle" style="display: flex; gap: 4px; align-items: center; font-size: 11px; white-space: nowrap;" title="Serve toggle is the left checkbox; this one shows ' + escapeHtml(model.id) + ' in the config lists — uncheck to archive it out of the way">'
                + '<input type="checkbox" data-archive-key="' + escapeHtml(key) + '" checked onchange="toggleArchiveRow(this.dataset.archiveKey, this.checked)">'
                + '<span class="muted">show</span></label>'
                + '<button type="button" class="button-secondary" data-stage-fallback="' + escapeHtml(model.id) + '"'
                + ' title="Stage ' + escapeHtml(model.id) + ' into the fallback-models chain — stays on this page"'
                + ' style="padding: 1px 8px; font-size: 11px; white-space: nowrap;">+ Fallback</button>'
                + '</span>'
                + '</li>';
            }
            // No-match notice rides at the END of the list so real rows keep
            // the first-child border rule and the notice itself shows clean.
            html += '<li class="provider-model-empty" data-provider-empty style="display: none; border-top: 0;">No models match this provider search.</li>'
              + '</ul></section>';
          }

          // Archived models (2026-11-12): hidden from every provider list
          // above, restorable here. Archiving is presentation state — the
          // model stays discovered, chainable and servable; this is the
          // "oops, bring it back" surface.
          const archivedRows = [];
          for (let p = 0; p < curationCatalogData.length; p++) {
            const group = curationCatalogData[p];
            const models = (group && Array.isArray(group.models)) ? group.models : [];
            for (let m = 0; m < models.length; m++) {
              const key = catalogRowKey(group.provider, models[m].model);
              if (curationArchivedKeys.has(key)) archivedRows.push({ group: group, model: models[m], key: key });
            }
          }
          if (archivedRows.length > 0) {
            html += '<section class="provider-group" data-archived-section>'
              + '<h3>Archived models <span class="muted">(' + archivedRows.length + ' — hidden from the lists above; tick "show" to restore)</span></h3>'
              + '<ul class="model-list">';
            for (let a = 0; a < archivedRows.length; a++) {
              const row = archivedRows[a];
              const served = curationSelectedKeys.has(row.key) ? ' checked' : '';
              html += '<li data-search="' + escapeHtml(rowSearchText(row.model, row.group.provider)) + '" style="display: flex; gap: 12px; align-items: center;">'
                + '<label class="flag-toggle" style="display: flex; gap: 8px; align-items: flex-start; flex: 1;">'
                + '<input type="checkbox" data-row-key="' + escapeHtml(row.key) + '"' + served + ' onchange="toggleCatalogRow(this.dataset.rowKey, this.checked)">'
                + '<span><strong>' + escapeHtml(row.model.id) + '</strong><br><span class="muted">' + escapeHtml(row.group.provider + ':' + (row.model.display || row.model.model || '')) + '</span></span>'
                + '</label>'
                + '<label class="flag-toggle" style="display: flex; gap: 4px; align-items: center; font-size: 11px; white-space: nowrap;" title="Restore ' + escapeHtml(row.model.id) + ' to the ' + escapeHtml(row.group.provider) + ' list">'
                + '<input type="checkbox" data-archive-key="' + escapeHtml(row.key) + '" onchange="toggleArchiveRow(this.dataset.archiveKey, this.checked)">'
                + '<span class="muted">show</span></label>'
                + '</li>';
            }
            html += '</ul></section>';
          }

          catalogEl.innerHTML = (html
            ? html + '<div class="muted" data-catalog-empty style="display: none; margin-top: 8px;">No ported endpoint models match your search.</div>'
            : '<div class="muted">No ported endpoint models yet — use 🔄 Refresh All Provider Models to port models from every provider.</div>');

          // Selection + filters re-applied after the swap, then hold the
          // previous scroll offsets.
          syncCurationSelection();
          applyCatalogFilters();
          window.scrollTo(0, prevWindowY);
          if (prevCatalogTop > 0) catalogEl.scrollTop = prevCatalogTop;
          catalogEl.querySelectorAll('section[data-provider]').forEach(function(section) {
            const saved = listScrollSnapshot.get(section.getAttribute('data-provider'));
            const list = section.querySelector('ul.model-list');
            if (list && saved) list.scrollTop = saved;
          });

          catalogEl.querySelectorAll('button[data-open-oauth]').forEach(function(btn) {
            btn.addEventListener('click', function() {
              scrollToOAuthSection();
            });
          });
          catalogEl.querySelectorAll('button[data-configure-provider]').forEach(function(btn) {
            btn.addEventListener('click', function() {
              openProviderKeyConfig(btn.getAttribute('data-configure-provider') || '');
            });
          });
          catalogEl.querySelectorAll('button[data-fetch-provider]').forEach(function(btn) {
            btn.addEventListener('click', function() {
              refreshSingleProviderModels(btn.getAttribute('data-fetch-provider') || '');
            });
          });
          catalogEl.querySelectorAll('button[data-reset-provider]').forEach(function(btn) {
            btn.addEventListener('click', function() {
              resetProviderKey(btn.getAttribute('data-reset-provider') || '');
            });
          });
          catalogEl.querySelectorAll('input[data-sub-limit-toggle]').forEach(function(cb) {
            cb.addEventListener('change', function() {
              var prov = cb.getAttribute('data-sub-limit-toggle') || '';
              var hoursEl = findElementByDataAttr(catalogEl, 'data-sub-limit-hours', prov);
              saveProviderSubscriptionLimit(prov, cb.checked, hoursEl ? hoursEl.value : 5);
            });
          });
          catalogEl.querySelectorAll('input[data-sub-limit-hours]').forEach(function(inp) {
            inp.addEventListener('change', function() {
              var prov = inp.getAttribute('data-sub-limit-hours') || '';
              var cbEl = findElementByDataAttr(catalogEl, 'data-sub-limit-toggle', prov);
              if (cbEl && cbEl.checked) {
                saveProviderSubscriptionLimit(prov, true, inp.value);
              }
            });
          });
          catalogEl.querySelectorAll('button[data-edit-custom]').forEach(function(btn) {
            btn.addEventListener('click', function() {
              openCustomProviderEditor(btn.getAttribute('data-edit-custom') || '');
            });
          });
          catalogEl.querySelectorAll('button[data-delete-custom]').forEach(function(btn) {
            btn.addEventListener('click', function() {
              deleteCustomProvider(btn.getAttribute('data-delete-custom') || '');
            });
          });
          catalogEl.querySelectorAll('button[data-stage-fallback]').forEach(function(btn) {
            btn.addEventListener('click', function() {
              stageModelForFallback(btn.getAttribute('data-stage-fallback') || '', btn);
            });
          });
          catalogEl.querySelectorAll('button[data-catalog-select-all]').forEach(function(btn) {
            btn.addEventListener('click', function() {
              selectAllCatalogProvider(btn.getAttribute('data-catalog-select-all') || '');
            });
          });
          catalogEl.querySelectorAll('button[data-catalog-clear]').forEach(function(btn) {
            btn.addEventListener('click', function() {
              clearCatalogProvider(btn.getAttribute('data-catalog-clear') || '');
            });
          });
        }

        // Serving toggles persist like the fallback chain panel ("changes
        // save immediately"), 600ms debounced — an unsaved browser-side
        // selection silently lost on reload was the 2026-08-24 "checked but
        // nothing shows up in VS Code" report.
        let curationSaveTimer = null;
        let pendingCurationForce = false;

        function scheduleCurationAutoSave(force) {
          if (force) pendingCurationForce = true;
          if (curationSaveTimer) clearTimeout(curationSaveTimer);
          const statusEl = document.getElementById('curationStatus');
          if (statusEl) statusEl.innerText = 'Saving curation selection…';
          curationSaveTimer = setTimeout(function() {
            curationSaveTimer = null;
            const forceFlag = pendingCurationForce;
            pendingCurationForce = false;
            saveCuration({ silent: true, force: forceFlag });
          }, 600);
        }

        function toggleCatalogRow(key, checked) {
          if (!key) return;
          if (checked) {
            curationSelectedKeys.add(key);
          } else {
            curationSelectedKeys.delete(key);
          }
          syncCurationSelection();
          scheduleCurationAutoSave();
        }

        // Archive toggle (2026-11-12): checked = shown in the provider list,
        // unchecked = archived to the restore section. Rows move between the
        // two surfaces, so the list rebuilds; selection state is untouched.
        function toggleArchiveRow(key, checked) {
          if (!key) return;
          if (checked) {
            curationArchivedKeys.delete(key);
          } else {
            curationArchivedKeys.add(key);
          }
          renderCurationCatalog();
          scheduleCurationAutoSave();
        }

        // Per-provider scoping (2026-09-04): Select/Deselect operate within a
        // single provider's section only — global bulk toggles made it far too
        // easy to wipe selections across every provider at once.
        function selectAllCatalogProvider(provider) {
          const group = curationCatalogData.find(function(g) { return g.provider === provider; });
          if (!group) return;
          for (const model of (group.models || [])) {
            curationSelectedKeys.add(catalogRowKey(group.provider, model.model));
          }
          syncCurationSelection();
          scheduleCurationAutoSave();
        }

        function clearCatalogProvider(provider) {
          const prefix = provider + '::';
          const keys = Array.from(curationSelectedKeys);
          for (const key of keys) {
            if (key.startsWith(prefix)) curationSelectedKeys.delete(key);
          }
          syncCurationSelection();
          scheduleCurationAutoSave(true);
        }

        // ── Named curation configs ──
        let curationConfigsCache = [];

        async function loadCurationConfigsList() {
          var selectEl = document.getElementById('curationConfigSelect');
          if (!selectEl) return;
          try {
            var res = await fetch('/api/curation-configs');
            var payload = await res.json().catch(() => ({}));
            curationConfigsCache = Array.isArray(payload?.data) ? payload.data : [];
          } catch (e) {
            curationConfigsCache = [];
          }
          var current = selectEl.value;
          selectEl.innerHTML = curationConfigsCache.length === 0
            ? '<option value="">(no saved configs)</option>'
            : curationConfigsCache.map(function(config) {
                var label = (config.isDefault ? '★ ' : '') + config.name + ' (' + config.count + ')';
                return '<option value="' + escapeHtml(config.name) + '">' + escapeHtml(label) + '</option>';
              }).join('');
          if (current && curationConfigsCache.some(function(c) { return c.name === current; })) {
            selectEl.value = current;
          }
          onCurationConfigSelected();
        }

        function onCurationConfigSelected() {
          var selectEl = document.getElementById('curationConfigSelect');
          var nameEl = document.getElementById('curationConfigName');
          if (!selectEl || !nameEl) return;
          if (selectEl.value) nameEl.value = selectEl.value;
        }

        async function saveCurationConfig() {
          var nameEl = document.getElementById('curationConfigName');
          var name = String((nameEl && nameEl.value) || '').trim();
          if (!name) {
            setMessage('Enter a config name first.', 'error');
            return;
          }
          try {
            var res = await fetch('/api/curation-configs', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: name, selectedKeys: Array.from(curationSelectedKeys) })
            });
            var payload = await res.json().catch(() => ({}));
            if (!res.ok) {
              setMessage(payload?.error || 'Failed to save curation config.', 'error');
              return;
            }
            setMessage('Saved curation config "' + name + '" (' + (payload?.config?.count ?? curationSelectedKeys.size) + ' models).', 'success');
            await loadCurationConfigsList();
            var selectEl = document.getElementById('curationConfigSelect');
            if (selectEl) selectEl.value = name;
          } catch (e) {
            setMessage('Failed to save curation config: ' + String(e && e.message || e), 'error');
          }
        }

        async function loadCurationConfig() {
          var selectEl = document.getElementById('curationConfigSelect');
          var name = String((selectEl && selectEl.value) || '').trim();
          if (!name) {
            setMessage('Pick a saved config to load.', 'error');
            return;
          }
          try {
            var res = await fetch('/api/curation-configs/load', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: name })
            });
            var payload = await res.json().catch(() => ({}));
            if (!res.ok) {
              setMessage(payload?.error || 'Failed to load curation config.', 'error');
              return;
            }
            curationEnabled = true;
            curationSelectedKeys = new Set(Array.isArray(payload?.selectedKeys) ? payload.selectedKeys : []);
            syncCurationSelection();
            await buildModelDropdown();
            setMessage('Loaded curation config "' + name + '" — ' + (payload?.selectedCount ?? curationSelectedKeys.size) + ' models now served.', 'success');
          } catch (e) {
            setMessage('Failed to load curation config: ' + String(e && e.message || e), 'error');
          }
        }

        async function deleteCurationConfig() {
          var selectEl = document.getElementById('curationConfigSelect');
          var name = String((selectEl && selectEl.value) || '').trim();
          if (!name) {
            setMessage('Pick a saved config to delete.', 'error');
            return;
          }
          if (!window.confirm('Delete curation config "' + name + '"?')) return;
          try {
            var res = await fetch('/api/curation-configs', {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: name })
            });
            var payload = await res.json().catch(() => ({}));
            if (!res.ok) {
              setMessage(payload?.error || 'Failed to delete curation config.', 'error');
              return;
            }
            setMessage('Deleted curation config "' + name + '".', 'success');
            await loadCurationConfigsList();
          } catch (e) {
            setMessage('Failed to delete curation config: ' + String(e && e.message || e), 'error');
          }
        }

        async function setDefaultCurationConfig() {
          var selectEl = document.getElementById('curationConfigSelect');
          var name = String((selectEl && selectEl.value) || '').trim();
          if (!name) {
            setMessage('Pick a saved config to mark as default.', 'error');
            return;
          }
          try {
            var res = await fetch('/api/curation-configs/default', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: name })
            });
            var payload = await res.json().catch(() => ({}));
            if (!res.ok) {
              setMessage(payload?.error || 'Failed to set default config.', 'error');
              return;
            }
            setMessage('"' + name + '" is now the default curation config — applied at every server start.', 'success');
            await loadCurationConfigsList();
          } catch (e) {
            setMessage('Failed to set default config: ' + String(e && e.message || e), 'error');
          }
        }

        async function clearDefaultCurationConfig() {
          try {
            var res = await fetch('/api/curation-configs/default', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: null })
            });
            var payload = await res.json().catch(() => ({}));
            if (!res.ok) {
              setMessage(payload?.error || 'Failed to clear default config.', 'error');
              return;
            }
            setMessage('Default curation config cleared.', 'success');
            await loadCurationConfigsList();
          } catch (e) {
            setMessage('Failed to clear default config: ' + String(e && e.message || e), 'error');
          }
        }


        function toggleCuration(checked) {
          curationEnabled = Boolean(checked);
          syncCurationSelection();
          scheduleCurationAutoSave();
        }

        async function saveCuration(options) {
          const silent = Boolean(options && options.silent);
          const force = Boolean(options && options.force);
          try {
            const reqPayload = {
              enabled: curationEnabled,
              selectedKeys: Array.from(curationSelectedKeys),
              archivedKeys: Array.from(curationArchivedKeys)
            };
            if (force) reqPayload.force = true;
            const res = await fetch('/api/model-curation', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(reqPayload)
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              if (res.status === 409 && data && typeof data.removedCount === 'number') {
                const statusEl = document.getElementById('curationStatus');
                if (statusEl) {
                  statusEl.innerHTML = '<span style="color: #f59e0b; font-weight: 500;">⚠️ Merge guard: '
                    + escapeHtml(data.error || ('removing ' + data.removedCount + ' models'))
                    + '</span> <button type="button" class="button-secondary" onclick="saveCuration({ force: true })" style="padding: 1px 8px; font-size: 11px; margin-left: 6px;">Force Save</button>';
                }
                if (!silent) {
                  if (window.confirm((data.error || 'Curation merge guard: large removal detected.') + ' Do you want to force save this selection?')) {
                    return saveCuration({ force: true });
                  }
                }
                setMessage(data?.error || 'Failed to save curation.', 'error');
                return;
              }
              setMessage(data?.error || 'Failed to save curation.', 'error');
              return;
            }
            curationEnabled = Boolean(data.curationEnabled);
            curationSelectedKeys = new Set(Array.isArray(data.selectedKeys) ? data.selectedKeys : curationSelectedKeys);
            syncCurationSelection();
            // Silent auto-save keeps the canonical status line (rewritten by
            // refreshCurationMeta above): a one-off "saved" line hid the
            // curation-off hint and the shown counts on every single toggle.
            if (!silent) {
              setMessage('Model curation saved: ' + data.selectedCount + ' models will be served.', 'success');
              await loadCatalog();
              await buildModelDropdown();
            }
          } catch (e) {
            setMessage('Failed to save curation: ' + e.message, 'error');
          }
        }

        // Fallback chain editing lives exclusively on the Fallback Routes
        // page (2026-08-24 consolidation) — the Providers page only stages
        // models over to it via the per-model "+ Fallback" button. The old
        // chain selector / order-panel JS for this page was removed with it.

        async function loadCatalog() {
          const catalogEl = document.getElementById('catalog');
          if (!catalogEl) return;
          const countEl = document.getElementById('catalogCount');

          const descEl = document.getElementById('catalogDescription');
          if (descEl) {
            descEl.innerHTML = 'Providers are listed alphabetically (A–Z), including Antigravity, Cursor, GitHub Copilot, and OpenAI so you can review live endpoint models even when a tier restricts execution. Check models to serve them across OpenAI &amp; Ollama endpoints (saves automatically), or click <strong>+ Fallback</strong> to stage a model in <a href="/config/fallback">Fallback Routes</a>.';
          }

          setCurationControlsVisible(true);
          await loadCurationCatalog();
        }

        let filterConfigured = true;

        async function loadModelSource() {
          if (!document.getElementById('catalog') && !document.getElementById('filterConfiguredToggle')) return;
          try {
            const res = await fetch('/api/model-source');
            const data = await res.json();
            if (typeof data.filterConfigured === 'boolean') {
              filterConfigured = data.filterConfigured;
            }
            const filterToggle = document.getElementById('filterConfiguredToggle');
            if (filterToggle) filterToggle.checked = filterConfigured;
            await loadCatalog();
          } catch (e) {
            console.error('Failed to load model source setting:', e);
          }
        }

        async function setFilterConfigured(checked) {
          try {
            const res = await fetch('/api/model-source', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ filterConfigured: checked })
            });
            if (res.ok) {
              filterConfigured = checked;
              setMessage('Ollama proxy model filtering ' + (checked ? 'enabled' : 'disabled') + '.', 'success');
            }
          } catch (e) {
            setMessage('Failed to update filtering: ' + e.message, 'error');
          }
        }

        async function setModelSource(source) {
          // Compatibility shim: the Custom/Endpoint mode switch was removed
          // (single toggle catalog). No-op so stale callers don't error.
          setMessage('Model source switching was removed — the toggle catalog is always active.', 'info');
        }

        async function refreshEndpointModels() {
          const refreshBtn = document.getElementById('refreshEndpointsBtn');
          const countEl = document.getElementById('catalogCount');
          if (refreshBtn) {
            refreshBtn.disabled = true;
            refreshBtn.innerText = '⏳ Refreshing...';
          }
          if (countEl) {
            countEl.innerText = 'Refreshing endpoint models...';
          }
          try {
            const res = await fetch('/api/refresh-endpoint-models', { method: 'POST' });
            const data = await res.json();
            if (res.ok) {
              setMessage(
                data.preservedSelection
                  ? 'Refreshed ' + data.count + ' models from provider endpoints (existing curation preserved).'
                  : 'Refreshed ' + data.count + ' models from provider endpoints — all toggled off by default'
                    + (data.deselectedCount > 0 ? ' (' + data.deselectedCount + ' previously-selected keys backed up)' : '')
                    + '.',
                'success'
              );
              await loadCatalog();
              await buildModelDropdown();
            } else {
              setMessage(data.error || 'Failed to refresh endpoint models.', 'error');
            }
          } catch (e) {
            setMessage('Failed to refresh: ' + e.message, 'error');
          } finally {
            if (refreshBtn) {
              refreshBtn.disabled = false;
              refreshBtn.innerText = '🔄 Fetch Live Upstream Models';
            }
          }
        }

        function showUiError(context, err) {
          const msg = '[' + context + '] ' + (err && err.message ? err.message : String(err));
          console.error(msg, err);
          const listEl = document.getElementById('providerModelList');
          if (listEl && context === 'loadProviderConfigs') {
            listEl.innerHTML = '<div class="provider-model-empty" style="color: var(--danger-text);">Error: ' + msg + '</div>';
          }
          const fbListEl = document.getElementById('fallbackRouteList');
          if (fbListEl && context === 'loadFallbackRoutes') {
            fbListEl.innerHTML = '<div class="fallback-route-empty" style="color: var(--danger-text);">Error: ' + msg + '</div>';
          }
        }

        async function safeInit(name, fn) {
          try {
            await fn();
          } catch (err) {
            showUiError(name, err);
          }
        }

        // ── Trajectories page (/config/trajectories) — chain health + stage timelines ──

        function trajectoryOutcomeBadge(outcome) {
          if (outcome === 'answered') return '<span class="pill status-pill configured">answered</span>';
          if (outcome === 'skipped') return '<span class="pill status-pill pending">skipped</span>';
          return '<span class="pill status-pill" style="color:var(--danger-text);">failed</span>';
        }

        function trajectoryDetailHtml(record) {
          const chain = record.chain;
          let html = '';
          // An explicit shed marker (v2). Shown first because it is the fact an
          // agent most easily misreads: the alias did not fail, it chose a
          // concrete member.
          if (record.shedding) {
            html += '<div style="margin-bottom:8px; padding:6px 8px; border-left:3px solid var(--primary); background:var(--surface); font-size:12px;">'
              + '<strong>Chain alias shed</strong> — requested <code>' + escapeHtml(record.shedding.from) + '</code>'
              + ' → answered by <code>' + escapeHtml(record.shedding.to) + '</code>'
              + ' <span class="muted">· ' + escapeHtml(String(record.shedding.attemptsBeforeAnswer)) + ' failed attempt(s) before the winner'
              + (record.shedding.excludedCount ? ' · ' + escapeHtml(String(record.shedding.excludedCount)) + ' member(s) excluded before planning' : '')
              + '</span></div>';
          }
          if (chain) {
            const servingInfo = chain.advertisedServingModel
              ? '<br>advertised serving: <code>' + escapeHtml(chain.advertisedServingModel.id) + '</code>'
                + ' (' + escapeHtml(String(chain.advertisedServingModel.contextLength)) + ' ctx / '
                + escapeHtml(String(chain.advertisedServingModel.maxOutputTokens)) + ' out, '
                + escapeHtml(chain.advertisedServingModel.source) + ')'
              : '';
            const revInfo = chain.fallbackRevision != null ? ' (rev ' + escapeHtml(String(chain.fallbackRevision)) + ')' : '';
            const pqcInfo = chain.pqcBundleLoaded !== undefined
              ? '<br>PQC bundle: ' + (chain.pqcBundleLoaded ? 'loaded' : '<span style="color:var(--danger-text);">not loaded</span>')
                + (chain.pqcError ? ' — ' + escapeHtml(chain.pqcError) : '')
              : '';
            html += '<div style="margin-bottom:8px; font-size:12px;">'
              + '<strong>Chain ' + escapeHtml(chain.routeId) + revInfo + '</strong> — configured: ' + escapeHtml((chain.configuredTargets || []).join(', '))
              + '<br>eligible: ' + escapeHtml((chain.eligibleTargets || []).join(', ') || '—')
              + (chain.degradedTargets && chain.degradedTargets.length ? '<br>degraded (tier-2): ' + escapeHtml(chain.degradedTargets.join(', ')) : '')
              + '<br>excluded: ' + escapeHtml((chain.excludedTargets || []).map(function(e) { return e.model + ' (' + e.reason + ')'; }).join(', ') || '—')
              + '<br>plan stages: ' + escapeHtml(String(chain.planStageCount))
              + servingInfo
              + pqcInfo
              + '</div>';
          }
          html += '<div style="font-size:12px;">' + (record.stages || []).map(function(s) {
            const reason = s.skipReason
              ? ' — ' + escapeHtml(s.skipReason)
              : (s.errorType ? ' — ' + escapeHtml(s.errorType) + (s.errorMessage ? ': ' + escapeHtml(s.errorMessage) : '') : '');
            const timingParts = [];
            if (s.ms != null) timingParts.push(s.ms + 'ms');
            if (s.ttftMs != null) timingParts.push('TTFT ' + s.ttftMs + 'ms');
            if (s.tokensPerSecond != null) timingParts.push(s.tokensPerSecond + ' tok/s');
            if (s.finishReason) timingParts.push('finish:' + s.finishReason);
            if (s.reasoningDialDowngraded) timingParts.push('tier-2 downgrade');
            if (s.reasoningCoerced) timingParts.push('coerced ' + s.reasoningCoerced.from + '→' + s.reasoningCoerced.to);
            const timing = timingParts.length ? ' <span class="muted">(' + escapeHtml(timingParts.join(', ')) + ')</span>' : '';
            const wait = s.waitBeforeRetrySeconds ? ' <span class="muted">waited ' + escapeHtml(String(s.waitBeforeRetrySeconds)) + 's</span>' : '';
            return '<div style="padding:2px 0; border-bottom:1px solid var(--border);">'
              + trajectoryOutcomeBadge(s.outcome)
              + ' <code>' + escapeHtml(s.stage) + '</code> '
              + '<strong>' + escapeHtml(s.targetModel) + '</strong>'
              + (s.provider ? ' <span class="muted">via ' + escapeHtml(s.provider) + (s.actualModel && s.actualModel !== s.targetModel ? '/' + escapeHtml(s.actualModel) : '') + '</span>' : '')
              + reason + timing + wait
              + '</div>';
          }).join('') + '</div>';
          const result = record.result || {};
          html += '<div style="margin-top:8px; font-size:12px;"><strong>Result:</strong> HTTP ' + escapeHtml(String(result.status || 0))
            + (result.answeredBy ? ' — answered by <strong>' + escapeHtml(result.answeredBy.provider + '/' + result.answeredBy.model) + '</strong>' : ' — no answer')
            + (result.errorType ? ' (' + escapeHtml(result.errorType) + ')' : '')
            + ' <span class="muted">· ' + escapeHtml(String(record.durationMs || 0)) + 'ms'
            + (result.ttftMs != null ? ' · TTFT ' + escapeHtml(String(result.ttftMs)) + 'ms' : '')
            + (result.tokensPerSecond != null ? ' · ' + escapeHtml(String(result.tokensPerSecond)) + ' tok/s' : '')
            + (result.finishReason ? ' · finish ' + escapeHtml(String(result.finishReason)) : '')
            + ' · prompt ' + escapeHtml(String(result.usage ? result.usage.promptTokens : 0))
            + ' / completion ' + escapeHtml(String(result.usage ? result.usage.completionTokens : 0))
            + ' / cached ' + escapeHtml(String(result.usage ? result.usage.cachedTokens : 0))
            + ' · $' + escapeHtml(Number(result.cost ? result.cost.total : 0).toFixed(4)) + '</span></div>';
          const receipts = record.receipts || {};
          const receiptNames = Object.keys(receipts);
          if (receiptNames.length > 0) {
            html += '<div style="margin-top:8px; font-size:12px;"><strong>Receipts:</strong> '
              + receiptNames.map(function(name) {
                  const r = receipts[name];
                  return '<code>' + escapeHtml(name) + '</code> ' + escapeHtml(r.sha.slice(0, 15)) + '… (' + escapeHtml(String(r.chars)) + ' chars)';
                }).join(' · ')
              + ' <span class="muted">— full payloads via /api/trajectories/' + escapeHtml(record.id) + '?part=…</span></div>';
          }
          return html;
        }

        async function toggleTrajectoryDetail(id) {
          const detailEl = document.getElementById('traj-detail-' + id);
          if (!detailEl) return;
          if (detailEl.style.display === 'block') {
            detailEl.style.display = 'none';
            return;
          }
          if (detailEl.getAttribute('data-loaded') !== '1') {
            try {
              const res = await fetch('/api/trajectories/' + encodeURIComponent(id));
              if (!res.ok) throw new Error('HTTP ' + res.status);
              const record = await res.json();
              detailEl.innerHTML = trajectoryDetailHtml(record);
              detailEl.setAttribute('data-loaded', '1');
            } catch (error) {
              detailEl.innerHTML = '<div class="muted">Failed to load trajectory detail: ' + escapeHtml(error && error.message ? error.message : String(error)) + '</div>';
            }
          }
          detailEl.style.display = 'block';
        }

        // Delegated row expansion: inline onclick with quoted args dies in this
        // template-literal context (the backslash is consumed), so rows carry
        // data-traj-id and one listener handles all of them.
        document.addEventListener('click', function(event) {
          const target = event.target && typeof event.target.closest === 'function' ? event.target : null;
          const row = target ? target.closest('[data-traj-id]') : null;
          if (row) {
            toggleTrajectoryDetail(row.getAttribute('data-traj-id'));
          }
        });

        async function loadTrajectoryHealth() {
          const el = document.getElementById('trajectoryHealth');
          if (!el) return;
          try {
            const res = await fetch('/api/trajectories/health');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const payload = await res.json();
            const routes = Array.isArray(payload.routes) ? payload.routes : [];
            const filterEl = document.getElementById('trajectoryRouteFilter');
            if (filterEl) {
              const current = filterEl.value;
              filterEl.innerHTML = '<option value="">all routes</option>' + routes.map(function(r) {
                return '<option value="' + escapeHtml(r.routeId) + '"' + (r.routeId === current ? ' selected' : '') + '>' + escapeHtml(r.routeId) + ' (' + r.trajectories + ')</option>';
              }).join('');
            }
            if (routes.length === 0) {
              el.innerHTML = '<div class="muted">No trajectories recorded yet — make a few model calls and refresh.</div>';
              return;
            }
            el.innerHTML = routes.map(function(route) {
              const flagged = (route.models || []).filter(function(m) { return (m.flags || []).length > 0; }).length;
              const chainHealth = (payload.chainHealth || {})[route.routeId] || {};
              const dead = chainHealth.dead || [];
              const degraded = chainHealth.degraded || [];
              const quarantinedByModel = {};
              dead.concat(degraded).forEach(function(q) { quarantinedByModel[q.model] = q; });
              const header = '<div style="display:flex; justify-content:space-between; align-items:center; margin:12px 0 6px;">'
                + '<strong>' + escapeHtml(route.routeId) + '</strong>'
                + '<span class="muted">' + route.trajectories + ' trajectories · ' + Math.round((route.successRate || 0) * 100) + '% ok'
                + (flagged ? ' · <span style="color:var(--danger-text);">' + flagged + ' flagged</span>' : '')
                + (dead.length ? ' · <span style="color:var(--danger-text);">' + dead.length + ' quarantined (dead)</span>' : '')
                + (degraded.length ? ' · <span style="color:var(--warning-text);">' + degraded.length + ' quarantined (degraded)</span>' : '')
                + '</span></div>';
              const rows = (route.models || []).map(function(m) {
                const flagLabels = {
                  never_answers: { label: 'Unresponsive', tip: 'never_answers — attempted repeatedly without succeeding' },
                  always_skipped: { label: 'Always Skipped', tip: 'always_skipped — skipped every time it was considered' },
                  recent_error_spike: { label: 'Error Spike', tip: 'recent_error_spike — failure rate recently jumped' },
                  missing_from_plan: { label: 'Not Scheduled', tip: 'missing_from_plan — configured in chain but never eligible or run' }
                };
                const flags = (m.flags || []).map(function(f) {
                  const meta = flagLabels[f] || { label: f, tip: f };
                  return '<span class="pill status-pill pending" style="margin-left:6px;" title="' + escapeHtml(meta.tip) + '">' + escapeHtml(meta.label) + '</span>';
                }).join('');
                const q = quarantinedByModel[m.model];
                const quarantineBadge = q
                  ? '<span class="pill status-pill" style="margin-left:6px; color:var(--danger-text);" title="cooldown:' + escapeHtml(q.errorType) + ' until ' + escapeHtml(new Date(q.until).toISOString()) + '">quarantined</span>'
                  : '';
                const errorClasses = Object.keys(m.errorClasses || {}).map(function(k) {
                  const color = (k === 'key_rejected' || k === 'out_of_funds')
                    ? 'var(--danger-text)'
                    : (k === 'usage_limit' ? 'var(--warning-text)' : 'var(--muted)');
                  return '<span style="color:' + color + ';">' + escapeHtml(k) + ' ×' + m.errorClasses[k] + '</span>';
                }).join(' · ');
                const reasons = Object.keys(m.skipReasons || {}).map(function(k) { return k + ' ×' + m.skipReasons[k]; })
                  .concat(Object.keys(m.errorTypes || {}).map(function(k) { return k + ' ×' + m.errorTypes[k]; }));
                return '<tr>'
                  + '<td style="padding:6px 10px; font-weight:600;">' + escapeHtml(m.model) + flags + quarantineBadge + '</td>'
                  + '<td style="padding:6px 10px; text-align:right;">' + m.planned + '</td>'
                  + '<td style="padding:6px 10px; text-align:right; color:var(--success-text);">' + m.answered + '</td>'
                  + '<td style="padding:6px 10px; text-align:right; color:var(--danger-text);">' + m.failed + '</td>'
                  + '<td style="padding:6px 10px; text-align:right; color:var(--warning-text);">' + m.skipped + '</td>'
                  + '<td style="padding:6px 10px; font-size:12px;">' + (errorClasses || '<span class="muted">—</span>') + '</td>'
                  + '<td style="padding:6px 10px; font-size:12px; color:var(--muted);">' + escapeHtml(reasons.join(' · ') || '—') + '</td>'
                  + '</tr>';
              }).join('');
              return header + '<div style="overflow-x:auto;"><table style="width:100%; border-collapse:collapse; font-size:13px;">'
                + '<thead><tr style="background:var(--surface-soft); border-bottom:2px solid var(--border);">'
                + '<th style="padding:6px 10px; text-align:left;">Model</th>'
                + '<th style="padding:6px 10px; text-align:right;">Planned</th>'
                + '<th style="padding:6px 10px; text-align:right;">Answered</th>'
                + '<th style="padding:6px 10px; text-align:right;">Failed</th>'
                + '<th style="padding:6px 10px; text-align:right;">Skipped</th>'
                + '<th style="padding:6px 10px; text-align:left;">Error classes</th>'
                + '<th style="padding:6px 10px; text-align:left;">Reasons</th>'
                + '</tr></thead><tbody>' + rows + '</tbody></table></div>';
            }).join('');
          } catch (error) {
            el.innerHTML = '<div class="muted">Failed to load chain health: ' + escapeHtml(error && error.message ? error.message : String(error)) + '</div>';
          }
        }

        async function runHealthMemberAction(chainId, model, action, triggerBtn) {
          if (!model || !action) return;
          var prevText = triggerBtn ? triggerBtn.innerText : '';
          if (triggerBtn) {
            triggerBtn.disabled = true;
            triggerBtn.innerText = '…';
          }
          try {
            var res = await fetch('/api/health/member-action', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ chainId: chainId, model: model, action: action })
            });
            var data = await res.json().catch(function() { return {}; });
            if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
            var msg = action === 'disable'
              ? ('Disabled ' + model + ' in ' + (data.chainId || chainId) + '.')
              : (action === 'clear_streak'
                  ? ('Cleared failure streak for ' + model + '.')
                  : ('Cooldown lifted for ' + model + ' — ready to retry now.'));
            if (typeof setMessage === 'function') setMessage(msg, 'success');
            if (typeof loadChainRecommendations === 'function' && document.getElementById('chainRecommendations')) {
              loadChainRecommendations();
            }
            if (typeof loadTrajectoryHealth === 'function' && document.getElementById('trajectoryHealth')) {
              loadTrajectoryHealth();
            }
            if (typeof loadFallbackRoutes === 'function' && document.getElementById('fallbackCandidateList')) {
              loadFallbackRoutes();
            }
          } catch (err) {
            if (typeof setMessage === 'function') {
              setMessage('Action failed: ' + String((err && err.message) || err), 'error');
            }
          } finally {
            if (triggerBtn) {
              triggerBtn.disabled = false;
              triggerBtn.innerText = prevText;
            }
          }
        }

        // Advisory chain recommendations with 1-click operator actions (Retry Now,
        // Clear Streak, Disable). The router still never edits the chain on its
        // own; every mutation is an explicit operator click.
        async function loadChainRecommendations() {
          const el = document.getElementById('chainRecommendations');
          if (!el) return;
          try {
            const res = await fetch('/api/chain/recommendations');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const payload = await res.json();
            const rows = Array.isArray(payload.recommendations) ? payload.recommendations : [];
            if (rows.length === 0) {
              el.innerHTML = '<div class="muted">No member has failed continuously for '
                + escapeHtml(String(payload.thresholdHours || 24))
                + 'h. Nothing to recommend.</div>';
              return;
            }
            el.innerHTML = '<p class="muted" style="margin:0 0 8px;">Advisory only — the router never edits your chain automatically. Use the 1-click actions below to retry, clear a stale streak, or disable a broken step.</p>'
              + '<div style="overflow-x:auto;"><table style="width:100%; border-collapse:collapse; font-size:13px;">'
              + '<thead><tr style="background:var(--surface-soft); border-bottom:2px solid var(--border);">'
              + '<th style="padding:6px 10px; text-align:left;">Model</th>'
              + '<th style="padding:6px 10px; text-align:left;">Route</th>'
              + '<th style="padding:6px 10px; text-align:right;">Failing</th>'
              + '<th style="padding:6px 10px; text-align:right;">Rate</th>'
              + '<th style="padding:6px 10px; text-align:left;">Advice</th>'
              + '<th style="padding:6px 10px; text-align:left;">Why</th>'
              + '<th style="padding:6px 10px; text-align:left;">Actions</th>'
              + '</tr></thead><tbody>'
              + rows.map(function(r) {
                const action = r.action === 'disable'
                  ? '<span style="color:var(--danger-text); font-weight:600;">disable</span>'
                  : '<span style="color:var(--warning-text);">keep</span>';
                const rate = (r.failureRate == null) ? '—' : (Math.round(r.failureRate * 100) + '%');
                const failingLabel = r.failingHours != null
                  ? (escapeHtml(String(r.failingHours)) + 'h')
                  : (r.consecutiveFailures != null ? (escapeHtml(String(r.consecutiveFailures)) + 'x perm') : '—');
                const canDisable = r.action === 'disable' && r.routeId && r.routeId !== '(direct)';
                const btns = '<div style="display:flex;gap:4px;flex-wrap:wrap;">'
                  + '<button type="button" class="button-secondary" data-member-action="retry_now" data-member-route="' + escapeHtml(r.routeId || '') + '" data-member-model="' + escapeHtml(r.model || '') + '" style="padding:3px 8px;font-size:11px;" title="Lift cooldown and try on the next request">Retry Now</button>'
                  + '<button type="button" class="button-secondary" data-member-action="clear_streak" data-member-route="' + escapeHtml(r.routeId || '') + '" data-member-model="' + escapeHtml(r.model || '') + '" style="padding:3px 8px;font-size:11px;" title="Reset failure streak and dismiss older trajectory advisories">Clear Streak</button>'
                  + (canDisable
                      ? '<button type="button" class="button-danger" data-member-action="disable" data-member-route="' + escapeHtml(r.routeId || '') + '" data-member-model="' + escapeHtml(r.model || '') + '" style="padding:3px 8px;font-size:11px;" title="Disable this step in the fallback chain">Disable</button>'
                      : '')
                  + '</div>';
                return '<tr>'
                  + '<td style="padding:6px 10px; font-weight:600;">' + escapeHtml(r.model) + '</td>'
                  + '<td style="padding:6px 10px; font-size:12px;">' + escapeHtml(r.routeId) + '</td>'
                  + '<td style="padding:6px 10px; text-align:right;">' + failingLabel + '</td>'
                  + '<td style="padding:6px 10px; text-align:right;">' + escapeHtml(rate) + '</td>'
                  + '<td style="padding:6px 10px;">' + action + '</td>'
                  + '<td style="padding:6px 10px; font-size:12px; color:var(--muted);">' + escapeHtml(r.why || '') + '</td>'
                  + '<td style="padding:6px 10px;">' + btns + '</td>'
                  + '</tr>';
              }).join('')
              + '</tbody></table></div>';
            if (!el.__lrMemberActionDelegated && typeof el.addEventListener === 'function') {
              el.__lrMemberActionDelegated = true;
              el.addEventListener('click', function(ev) {
                var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-member-action]') : null;
                if (!btn) return;
                ev.preventDefault();
                runHealthMemberAction(
                  btn.getAttribute('data-member-route') || '',
                  btn.getAttribute('data-member-model') || '',
                  btn.getAttribute('data-member-action') || '',
                  btn
                );
              });
            }
          } catch (error) {
            el.innerHTML = '<div class="muted">Failed to load recommendations: ' + escapeHtml(error && error.message ? error.message : String(error)) + '</div>';
          }
        }

        let trajectoryQueryApplied = false;
        function applyTeamTrajectoryFilter(teamVal, memberVal) {
          const teamSel = document.getElementById('trajectoryTeamFilter');
          const memSel = document.getElementById('trajectoryMemberFilter');
          if (teamSel && teamVal !== undefined) teamSel.value = teamVal;
          if (memSel && memberVal !== undefined) memSel.value = memberVal;
          loadTrajectoryList();
          const listCard = document.getElementById('trajectoryList');
          if (listCard && listCard.scrollIntoView) listCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }

        async function loadTeamTrajectoryOverview() {
          const el = document.getElementById('trajectoryTeamOverview');
          if (!el) return;
          try {
            const res = await fetch('/api/trajectories/teams');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            const teams = Array.isArray(data.teams) ? data.teams : [];

            const teamSel = document.getElementById('trajectoryTeamFilter');
            const memSel = document.getElementById('trajectoryMemberFilter');
            let urlTeam = '';
            let urlMember = '';
            if (!trajectoryQueryApplied) {
              try {
                const qp = new URLSearchParams(window.location.search);
                urlTeam = (qp.get('team') || '').trim();
                urlMember = (qp.get('member') || '').trim();
              } catch {}
              trajectoryQueryApplied = true;
            }
            if (teamSel) {
              const prev = urlTeam || teamSel.value;
              teamSel.innerHTML = '<option value="">all teams</option>'
                + teams.map(function(t) {
                  return '<option value="' + escapeHtml(t.teamSlug || t.teamId) + '">' + escapeHtml(t.teamName) + ' (' + t.requests + ')</option>';
                }).join('');
              if (prev) teamSel.value = prev;
            }
            if (memSel) {
              const prevM = urlMember || memSel.value;
              const seenM = new Set();
              const opts = ['<option value="">all members/agents</option>'];
              for (const t of teams) {
                for (const m of (t.members || [])) {
                  const val = m.subKeyId || m.memberKey;
                  if (seenM.has(val)) continue;
                  seenM.add(val);
                  opts.push('<option value="' + escapeHtml(val) + '">' + escapeHtml(m.label) + ' [' + escapeHtml(t.teamName) + ']</option>');
                }
              }
              memSel.innerHTML = opts.join('');
              if (prevM) memSel.value = prevM;
            }
            if (urlTeam || urlMember) {
              loadTrajectoryList();
            }

            if (teams.length === 0) {
              el.innerHTML = '<div class="muted">No team- or sub-key-attributed trajectories yet. Create a team and mint employee/agent <code>lrk_sk_</code> keys under <a href="/config/account#acctTeamsCard">Account &rarr; Teams &amp; Sub-Keys</a>.</div>';
              return;
            }
            el.innerHTML = teams.map(function(t) {
              const teamVal = t.teamSlug || t.teamId;
              const memberRows = (t.members || []).map(function(m) {
                const memVal = m.subKeyId || m.memberKey;
                const top = (m.topModels || []).map(function(x) { return escapeHtml(x.model) + ' (' + x.count + ')'; }).join(', ') || '—';
                return '<tr style="cursor:pointer;" data-filter-team="' + escapeHtml(teamVal) + '" data-filter-member="' + escapeHtml(memVal) + '" title="Click to filter recent trajectories by this member">'
                  + '<td><strong>' + escapeHtml(m.label) + '</strong> <span class="pill catalog" style="font-size:10px;">' + escapeHtml(m.roleTag) + '</span></td>'
                  + '<td><code>' + escapeHtml(m.keyPrefix || '—') + '</code></td>'
                  + '<td>' + escapeHtml(String(m.requests)) + ' (' + escapeHtml(String(m.successRate)) + '%)</td>'
                  + '<td>' + escapeHtml(Number(m.totalTokens || 0).toLocaleString()) + '</td>'
                  + '<td>$' + escapeHtml(Number(m.costTotal || 0).toFixed(4)) + '</td>'
                  + '<td style="font-size:11px;">' + top + '</td>'
                  + '</tr>';
              }).join('');
              return '<div style="margin-bottom:12px; padding:10px; border:1px solid var(--border); border-radius:8px; background:var(--surface-soft);">'
                + '<div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:6px; align-items:center;">'
                + '<strong>' + escapeHtml(t.teamName) + ' <span class="muted">(' + escapeHtml(t.parentKeyPrefix || t.teamSlug) + ')</span></strong>'
                + '<div style="display:flex; align-items:center; gap:8px;">'
                + '<span class="muted" style="font-size:12px;">' + escapeHtml(String(t.requests)) + ' reqs · ' + escapeHtml(String(t.successRate)) + '% ok · ' + escapeHtml(Number(t.totalTokens || 0).toLocaleString()) + ' tok · $' + escapeHtml(Number(t.costTotal || 0).toFixed(4)) + '</span>'
                + '<button type="button" class="button-secondary" style="font-size:11px; padding:3px 8px;" data-filter-team="' + escapeHtml(teamVal) + '" data-filter-member="">Filter Team</button>'
                + '</div>'
                + '</div>'
                + '<div style="overflow-x:auto;"><table style="width:100%; border-collapse:collapse; font-size:12px;">'
                + '<thead><tr style="text-align:left; border-bottom:1px solid var(--border);"><th>Member / Agent</th><th>Key</th><th>Requests</th><th>Tokens</th><th>Cost</th><th>Top Models</th></tr></thead>'
                + '<tbody>' + memberRows + '</tbody></table></div>'
                + '</div>';
            }).join('');
            el.querySelectorAll('[data-filter-team]').forEach(function(node) {
              node.addEventListener('click', function() {
                applyTeamTrajectoryFilter(node.getAttribute('data-filter-team') || '', node.getAttribute('data-filter-member') || '');
              });
            });
          } catch (error) {
            el.innerHTML = '<div class="muted">Failed to load team overview: ' + escapeHtml(error && error.message ? error.message : String(error)) + '</div>';
          }
        }

        async function loadTrajectoryList() {
          const el = document.getElementById('trajectoryList');
          if (!el) return;
          const routeEl = document.getElementById('trajectoryRouteFilter');
          const outcomeEl = document.getElementById('trajectoryOutcomeFilter');
          const teamEl = document.getElementById('trajectoryTeamFilter');
          const memberEl = document.getElementById('trajectoryMemberFilter');
          const params = new URLSearchParams();
          if (routeEl && routeEl.value) params.set('route', routeEl.value);
          if (outcomeEl && outcomeEl.value) params.set('outcome', outcomeEl.value);
          if (teamEl && teamEl.value) params.set('team', teamEl.value);
          if (memberEl && memberEl.value) params.set('member', memberEl.value);
          params.set('limit', '50');
          try {
            const res = await fetch('/api/trajectories?' + params.toString());
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const payload = await res.json();
            const rows = Array.isArray(payload.trajectories) ? payload.trajectories : [];
            if (rows.length === 0) {
              el.innerHTML = '<div class="muted">No trajectories match.</div>';
              return;
            }
            el.innerHTML = rows.map(function(t) {
              const ok = t.status >= 200 && t.status < 300;
              const winner = t.answeredBy
                ? escapeHtml(t.answeredBy.provider + '/' + t.answeredBy.model)
                : '<span style="color:var(--danger-text);">none (' + escapeHtml(t.errorType || 'error') + ')</span>';
              // Show the shed as alias → concrete so the alias answer is never
              // read as the alias having served the request itself.
              const presented = t.shedTo
                ? escapeHtml(t.presentedModel) + ' <span class="muted">→ shed</span>'
                : escapeHtml(t.presentedModel);
              const stages = t.stageCount + ' stage' + (t.stageCount === 1 ? '' : 's')
                + (t.skippedStages ? ', ' + t.skippedStages + ' skipped' : '')
                + (t.failedStages ? ', ' + t.failedStages + ' failed' : '');
              // 'unknown' from the unknown source is unattributed, not an error;
              // say so instead of implying the caller was named "unknown".
              const clientLabel = t.clientSource === 'unknown' || (!t.clientSource && t.client === 'unknown')
                ? 'client unattributed'
                : escapeHtml(t.client) + (t.clientSource === 'user-agent' ? ' <span class="muted">(ua)</span>' : '');
              const teamBadge = t.attribution && t.attribution.teamName
                ? ' <span class="pill catalog" style="font-size:11px;">' + escapeHtml(t.attribution.teamName) + (t.attribution.subKeyLabel ? ' / ' + escapeHtml(t.attribution.subKeyLabel) : '') + '</span>'
                : '';
              return '<div style="border-bottom:1px solid var(--border); padding:8px 0;">'
                + '<div style="display:flex; justify-content:space-between; gap:10px; cursor:pointer; align-items:center;" data-traj-id="' + escapeHtml(t.id) + '">'
                + '<div style="flex:1; min-width:0;">'
                + '<code style="font-size:11px;">' + escapeHtml(t.timestamp) + '</code> '
                + '<strong>' + presented + '</strong> '
                + '<span class="pill catalog" style="font-size:11px;">' + escapeHtml(t.routeKind) + (t.routeId ? ' · ' + escapeHtml(t.routeId) : '') + '</span>'
                + teamBadge + ' '
                + '<span class="muted" style="font-size:12px;">→ ' + winner + ' · ' + escapeHtml(stages) + ' · ' + escapeHtml(String(t.durationMs)) + 'ms'
                + (t.ttftMs != null ? ' (TTFT ' + escapeHtml(String(t.ttftMs)) + 'ms)' : '')
                + (t.tokensPerSecond != null ? ' · ' + escapeHtml(String(t.tokensPerSecond)) + ' tok/s' : '')
                + (t.finishReason && t.finishReason !== 'stop' ? ' · ' + escapeHtml(String(t.finishReason)) : '')
                + ' · $' + escapeHtml(Number(t.costTotal || 0).toFixed(4)) + ' · ' + clientLabel + '</span>'
                + '</div>'
                + (ok ? '<span class="pill status-pill configured">' + t.status + '</span>' : '<span class="pill status-pill" style="color:var(--danger-text);">' + t.status + '</span>')
                + '</div>'
                + '<div id="traj-detail-' + escapeHtml(t.id) + '" style="display:none; margin-top:8px; padding:10px; background:var(--surface-soft); border-radius:6px;"></div>'
                + '</div>';
            }).join('');
          } catch (error) {
            el.innerHTML = '<div class="muted">Failed to load trajectories: ' + escapeHtml(error && error.message ? error.message : String(error)) + '</div>';
          }
        }

        function exportFullTrajectories() {
          const ok = window.confirm(
            'Export FULL PLAINTEXT trajectories?\\n\\n'
            + 'This decrypts prompt previews, model responses, and tool-call summaries in plaintext. '
            + 'Use "Export Redacted JSONL" instead when sharing bug reports.'
          );
          if (!ok) return;
          window.location.href = '/api/trajectories/export?mode=full&confirm=plaintext';
        }

        async function clearTrajectories() {
          if (!window.confirm('Delete all trajectory records and spilled payloads?')) return;
          try {
            const res = await fetch('/api/trajectories', { method: 'DELETE' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            setMessage('Trajectory log cleared.', 'success');
            loadTrajectoryHealth();
            loadTrajectoryList();
          } catch (error) {
            setMessage('Failed to clear trajectory log: ' + (error && error.message ? error.message : String(error)), 'error');
          }
        }

        initializeThemeScale();
        safeInit('hydrateOllamaVersionBadge', hydrateOllamaVersionBadge);
        if (document.getElementById('providerSelect')) {
          safeInit('loadProviderConfigs', loadProviderConfigs);
        }
        // Routes load first, staging second (2026-08-25 race fix): the query
        // staging handler must never read route state while the first load is
        // airborne — hydrated state is authoritative for the editor.
        if (document.getElementById('fallbackRouteList') || document.getElementById('fallbackRouteSelect') || document.getElementById('fallbackModels')) {
          safeInit('loadFallbackRoutes', loadFallbackRoutes).then(function() {
            // Fallback Routes page only: absorb a model staged from the catalog.
            return safeInit('stageModelFromQuery', stageModelFromQuery);
          });
          try { buildModelDropdown(); } catch (err) { showUiError('buildModelDropdown', err); }
        }
        if (document.getElementById('curationConfigSelect')) {
          safeInit('loadCurationConfigsList', loadCurationConfigsList);
        }
        if (document.getElementById('catalog')) {
          safeInit('loadCatalog', loadCatalog);
          loadModelSource();
        }
        if (document.getElementById('systemPromptToggle')) loadSystemPrompt();
        if (document.getElementById('thinkingProxyToggle')) loadThinkingConfig();
        if (document.getElementById('waferZdrToggle')) loadWaferZdrConfig();
        safeInit('updateActiveNavLinks', updateActiveNavLinks);
        if (document.getElementById('claudeProxyToggle')) {
          safeInit('loadAgentProxyConfig', loadAgentProxyConfig);
        }
        if (document.getElementById('harnessStatusStamp')) {
          safeInit('loadAgentHarnessStatus', loadAgentHarnessStatus);
        }
        if (document.getElementById('trajectoryHealth')) safeInit('loadTrajectoryHealth', loadTrajectoryHealth);
        if (document.getElementById('trajectoryTeamOverview')) safeInit('loadTeamTrajectoryOverview', loadTeamTrajectoryOverview);
        if (document.getElementById('trajectoryList')) safeInit('loadTrajectoryList', loadTrajectoryList);
        if (document.getElementById('chainRecommendations')) safeInit('loadChainRecommendations', loadChainRecommendations);

        function bindOAuthProviderButtons(listEl) {
          listEl.querySelectorAll('button[data-copy-code]').forEach((button) => {
            button.addEventListener('click', () => {
              const code = button.getAttribute('data-copy-code') || '';
              if (code && navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(code).catch(() => {});
              }
              setMessage('Copied ' + code + ' to clipboard.', 'success');
            });
          });
          listEl.querySelectorAll('button[data-oauth-login]').forEach((button) => {
            button.addEventListener('click', async () => {
              const provider = button.getAttribute('data-oauth-login') || '';
              const flow = button.getAttribute('data-oauth-login-flow') || '';
              const origText = button.textContent;
              button.disabled = true;
              button.textContent = 'Connecting...';
              try {
                const fetchInit = flow
                  ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ flow: flow }) }
                  : { method: 'POST' };
                const res = await fetch('/api/oauth/login/' + encodeURIComponent(provider), fetchInit);
                const payload = await res.json();
                if (!res.ok) throw new Error(payload?.error || 'Login failed');

                if (payload.authUrl) {
                  if (openExternalUrlInDesktopShell(payload.authUrl)) {
                    setMessage('Opened login page in your system browser. Complete the flow there.', 'success');
                  } else {
                    const popup = window.open(payload.authUrl, '_blank', 'noopener,noreferrer');
                    if (!popup) {
                      const messageEl = document.getElementById('message');
                      const linkText = 'Click here to open the login page in a new tab';
                      messageEl.innerHTML = 'Popup blocked. <a href="' + escapeHtml(payload.authUrl) + '" target="_blank" rel="noopener noreferrer">' + linkText + '</a>';
                      messageEl.className = 'message info';
                      messageEl.style.display = 'block';
                    } else {
                      setMessage('Opened login page in a new tab. Complete the flow in your browser.', 'success');
                    }
                  }
                }

                if (payload.userCode) {
                  if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(payload.userCode).catch(() => {});
                  }
                  const targetUri = payload.verificationUri || (provider === 'openai' ? 'https://auth.openai.com/codex/device' : 'https://github.com/login/device');
                  if (!openExternalUrlInDesktopShell(targetUri)) {
                    window.open(targetUri, '_blank', 'noopener,noreferrer');
                  }
                  const messageEl = document.getElementById('message');
                  const linkHtml = '<a href="' + escapeHtml(targetUri) + '" target="_blank" rel="noopener noreferrer" style="font-weight:bold;text-decoration:underline;">' + escapeHtml(targetUri) + '</a>';
                  const codeHtml = '<code style="font-size:1.15em;font-weight:bold;padding:2px 6px;background:var(--bg-card);border:1px solid var(--border);border-radius:4px;margin:0 4px;">' + escapeHtml(payload.userCode) + '</code>';
                  messageEl.innerHTML = 'Device code ' + codeHtml + ' copied to clipboard! Enter the code at ' + linkHtml + ' to authorize.';
                  messageEl.className = 'message success';
                  messageEl.style.display = 'block';

                  await loadOAuthProviders();
                } else if (payload.message) {
                  setMessage(payload.message, payload.configured ? 'success' : 'info');
                  if (payload.configured) {
                    await loadOAuthProviders();
                    if (typeof loadProviders === 'function') loadProviders();
                  }
                }

                const poll = setInterval(async () => {
                  const statusRes = await fetch('/api/oauth/status/' + encodeURIComponent(provider));
                  const statusPayload = await statusRes.json();
                  if (statusPayload.configured) {
                    clearInterval(poll);
                    setMessage('Logged in to ' + (statusPayload.displayName || provider) + ' successfully.', 'success');
                    loadOAuthProviders();
                    if (typeof loadProviders === 'function') loadProviders();
                  }
                }, 2000);
                setTimeout(() => clearInterval(poll), 5 * 60_000);
              } catch (err) {
                setMessage(err?.message || 'Login failed.', 'error');
              } finally {
                button.disabled = false;
                button.textContent = origText;
              }
            });
          });
          listEl.querySelectorAll('button[data-oauth-logout]').forEach((button) => {
            button.addEventListener('click', async () => {
              const provider = button.getAttribute('data-oauth-logout') || '';
              const res = await fetch('/api/oauth/credentials/' + encodeURIComponent(provider), { method: 'DELETE' });
              const payload = await res.json().catch(() => ({}));
              if (!res.ok) {
                setMessage(payload?.error || 'Logout failed.', 'error');
                return;
              }
              let message = 'Logged out of ' + provider + '.';
              if (payload?.hostSessionRetained) {
                message += ' Your IDE/CLI is still signed in as ' + (payload.accountLabel || 'that account') + ' — Local Router now ignores that session. Sign out there and log back in (new sessions are detected automatically), or use the Log in button below.';
              }
              setMessage(message, 'success');
              loadOAuthProviders();
            });
          });
        }

        async function loadOAuthProviders() {
          const listEl = document.getElementById('oauthProviderList');
          if (!listEl) return;
          let statuses = [];
          try {
            const res = await fetch('/api/oauth/providers');
            if (res.ok) {
              const data = await res.json();
              if (Array.isArray(data?.providers)) {
                statuses = data.providers;
              }
            }
          } catch {}

          if (!statuses.length) {
            const oauthProviders = ['antigravity', 'cursor', 'github-copilot', 'openai'];
            statuses = (await Promise.all(oauthProviders.map(async (name) => {
              try {
                const res = await fetch('/api/oauth/status/' + encodeURIComponent(name));
                return res.ok ? await res.json() : null;
              } catch {
                return null;
              }
            }))).filter(Boolean);
          }

          statuses = [...statuses].sort((a, b) =>
            String((a && a.provider) || '').localeCompare(String((b && b.provider) || ''), 'en', { sensitivity: 'base' })
          );

          if (statuses.length > 0) {
            listEl.innerHTML = statuses.map((status) => {
              const name = status.provider;
              const configured = status.configured;
              const pending = status.pendingDeviceCode;
              const accountLabel = status.accountLabel || 'not signed in';
              let html = '<section class="provider-card' + (configured ? ' active' : '') + '">' +
                '<h4>' + escapeHtml(status.displayName || name) + '</h4>' +
                '<div class="muted">Account: ' + escapeHtml(accountLabel) + '</div>' +
                '<div class="muted">Auth: ' + escapeHtml(status.authType || '') + '</div>';
              if (pending) {
                const openLabel = name === 'openai' ? 'Open OpenAI ↗' : 'Open GitHub ↗';
                html += '<div class="pill status-pill pending" style="font-size:13px;font-weight:bold;margin:4px 0;">Code: ' + escapeHtml(pending.userCode) + '</div>' +
                  '<div class="muted" style="margin:4px 0 8px;">Enter code at <a href="' + escapeHtml(pending.verificationUri) + '" target="_blank" rel="noopener noreferrer" style="color:var(--link);font-weight:bold;text-decoration:underline;">' + escapeHtml(pending.verificationUri) + '</a></div>' +
                  '<div class="row row-actions" style="gap:6px;">' +
                    '<button type="button" data-copy-code="' + escapeHtml(pending.userCode) + '">📋 Copy Code</button>' +
                    '<a href="' + escapeHtml(pending.verificationUri) + '" target="_blank" rel="noopener noreferrer" class="button button-secondary" style="display:inline-flex;align-items:center;padding:4px 8px;font-size:12px;text-decoration:none;">' + openLabel + '</a>' +
                  '</div>';
              }
              if (configured) {
                html += '<div class="pill status-pill configured">Logged in</div>' +
                  '<div class="row row-actions">' +
                    '<button data-oauth-logout="' + escapeHtml(name) + '">Log out</button>' +
                  '</div>';
              } else {
                const extraBtn = name === 'openai'
                  ? '<button type="button" class="button-secondary" data-oauth-login="openai" data-oauth-login-flow="device">Device code</button>'
                  : '';
                html += '<div class="pill status-pill pending">Not logged in</div>' +
                  '<div class="row row-actions" style="gap:6px;flex-wrap:wrap;">' +
                    '<button data-oauth-login="' + escapeHtml(name) + '">Log in with ' + escapeHtml(status.displayName || name) + '</button>' +
                    extraBtn +
                  '</div>';
              }
              html += '</section>';
              return html;
            }).join('');
          }
          bindOAuthProviderButtons(listEl);
          void loadSubscriptionUsage(false);
        }

        async function loadSubscriptionUsage(forceRefresh) {
          const panel = document.getElementById('cliSubscriptionUsagePanel');
          if (!panel) return;
          if (forceRefresh) {
            panel.textContent = 'Refreshing first-party CLI subscription bridges and quota buckets…';
          }
          try {
            const url = forceRefresh ? '/api/subscription-usage?refresh=1' : '/api/subscription-usage';
            const res = await fetch(url);
            if (!res.ok) {
              panel.textContent = 'Subscription CLI usage status unavailable (HTTP ' + res.status + ').';
              return;
            }
            const data = await res.json();
            const providers = data && data.providers ? data.providers : {};
            const rows = [];

            const agy = providers.antigravity;
            if (agy) {
              const badge = agy.installed && agy.authenticated
                ? '<span class="pill status-pill configured">Ready</span>'
                : (agy.installed ? '<span class="pill status-pill pending">CLI not signed in</span>' : '<span class="pill">CLI not installed</span>');
              let quotaHtml = '';
              if (agy.quota && Array.isArray(agy.quota.groups) && agy.quota.groups.length > 0) {
                quotaHtml = '<div style="margin:4px 0 0 12px;">' + agy.quota.groups.map((g) => {
                  const buckets = (g.buckets || []).map((b) => {
                    const pct = Math.round((Number(b.remainingFraction) || 0) * 100);
                    const reset = b.resetTime ? ' (resets ' + escapeHtml(b.resetTime) + ')' : '';
                    return '<code>' + escapeHtml(b.window) + ': ' + pct + '%</code>' + reset;
                  }).join(' · ');
                  return '<div><strong>' + escapeHtml(g.name) + '</strong>: ' + buckets + '</div>';
                }).join('') + '</div>';
              }
              rows.push(
                '<div style="margin-bottom:6px;">' + badge +
                ' <strong>Antigravity</strong> (<code>agy</code> CLI): ' +
                (agy.authenticated
                  ? escapeHtml(agy.accountLabel || 'authenticated') + (agy.discoveredModelCount ? ' · ' + agy.discoveredModelCount + ' live models discovered' : '')
                  : 'run <code>agy login</code> to enable Antigravity models in fallback chains') +
                quotaHtml +
                '</div>'
              );
            }

            const cur = providers.cursor;
            if (cur) {
              const badge = cur.installed && cur.authenticated
                ? '<span class="pill status-pill configured">Ready</span>'
                : (cur.installed ? '<span class="pill status-pill pending">CLI not signed in</span>' : '<span class="pill">CLI not installed</span>');
              rows.push(
                '<div style="margin-bottom:6px;">' + badge +
                ' <strong>Cursor</strong> (<code>cursor-agent</code> CLI): ' +
                (cur.authenticated ? 'signed in · supports <code>cursor-auto</code> (review AvailableModels in Providers above)' : 'not signed in') +
                '</div>'
              );
            }

            const cop = providers['github-copilot'];
            if (cop) {
              const badge = cop.installed && cop.authenticated
                ? '<span class="pill status-pill configured">Ready</span>'
                : (cop.installed ? '<span class="pill status-pill pending">CLI not signed in</span>' : '<span class="pill">CLI not installed</span>');
              const tierNote = cop.tierRestrictionNote
                ? '<div class="muted" style="margin:2px 0 0 12px;">' + escapeHtml(cop.tierRestrictionNote) + '</div>'
                : '';
              rows.push(
                '<div style="margin-bottom:6px;">' + badge +
                ' <strong>GitHub Copilot</strong> (<code>copilot</code> CLI): ' +
                (cop.authenticated ? escapeHtml(cop.accountLabel || 'authenticated') + ' · defaults <code>github-copilot-auto</code> to balanced mode (<code>--auto-tier ' + escapeHtml(cop.defaultAutoTier || 'balance') + '</code>)' : 'run <code>copilot login</code> to enable auto-model fallback') +
                tierNote +
                '</div>'
              );
            }

            const oai = providers.openai;
            if (oai) {
              const badge = oai.authenticated
                ? '<span class="pill status-pill configured">Ready</span>'
                : '<span class="pill status-pill pending">Not signed in</span>';
              const modeDesc = oai.authMode === 'oauth'
                ? escapeHtml(oai.accountLabel || 'ChatGPT / Codex OAuth') + ' · <code>' + escapeHtml(oai.endpoint || 'https://chatgpt.com/backend-api/codex') + '</code>'
                : (oai.authMode === 'api-key'
                  ? 'API key configured · <code>' + escapeHtml(oai.endpoint || 'https://api.openai.com/v1') + '</code>'
                  : 'sign in with ChatGPT / Codex OAuth below or save <code>OPENAI_API_KEY</code>');
              rows.push(
                '<div>' + badge +
                ' <strong>OpenAI</strong>: ' + modeDesc +
                '</div>'
              );
            }

            panel.innerHTML = rows.length > 0
              ? rows.join('')
              : 'No first-party CLI subscription bridges detected on PATH.';
          } catch (err) {
            panel.textContent = 'Failed to load CLI subscription usage: ' + (err && err.message ? err.message : String(err));
          }
        }

        // -- Check for updates -------------------------------------------------
        // In the desktop shell, the tray and this control share one signed
        // updater state via Tauri commands. Outside it, the legacy git-based
        // probe is labelled as a source checkout check and never installs.

        var lastAppUpdateInfo = null;
        var lastAppUpdateDesktop = false;
        var appUpdateBusyState = null;
        var appUpdateInstallPollTimer = null;
        var appUpdateBannerDismissedVersion = null;
        var daemonVersionMismatch = null;

        function isDesktopShellForUpdates() {
          return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__) &&
            typeof window.__TAURI_INTERNALS__.invoke === 'function';
        }

        function updateCheckButton(disabled, label) {
          return '<button type="button" class="button-secondary app-update-btn"' +
            (disabled ? ' disabled' : '') +
            ' onclick="checkForAppUpdates()">' + escapeHtml(label || 'Check for updates') + '</button>';
        }

        function updateInstallButton(disabled, label) {
          return '<button type="button" class="app-update-btn"' +
            (disabled ? ' disabled' : '') +
            ' onclick="installAppUpdate()">' + escapeHtml(label || 'Install') + '</button>';
        }

        function dismissAppUpdateBanner() {
          if (lastAppUpdateInfo && lastAppUpdateInfo.available_version) {
            appUpdateBannerDismissedVersion = String(lastAppUpdateInfo.available_version);
          } else {
            appUpdateBannerDismissedVersion = '__dismissed__';
          }
          renderAppUpdateBanner();
        }

        async function restartDesktopDaemonFromBanner() {
          if (!isDesktopShellForUpdates()) return;
          if (typeof setMessage === 'function') setMessage('Restarting Local Router server onto the matching desktop version…', 'success');
          try {
            await window.__TAURI_INTERNALS__.invoke('restart_daemon');
            setTimeout(function () {
              if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
                window.location.reload();
              }
            }, 2200);
          } catch (error) {
            if (typeof setMessage === 'function') setMessage('Server restart failed — try Restart Server from the tray menu.', 'error');
          }
        }

        function renderAppUpdateBanner() {
          var banner = document.getElementById('appUpdateBanner');
          if (!banner) return;
          if (daemonVersionMismatch) {
            banner.className = 'app-update-banner mismatch';
            banner.style.display = 'flex';
            banner.innerHTML =
              '<span>Desktop app v' + escapeHtml(daemonVersionMismatch.desktopVersion) +
              ' is connected to an older Local Router server (' + escapeHtml(daemonVersionMismatch.serverVersion) +
              '). Restart the server so every page and feature matches.</span>' +
              '<div class="app-update-banner-actions">' +
              '<button type="button" class="app-update-btn" onclick="restartDesktopDaemonFromBanner()">Restart Server</button>' +
              '</div>';
            return;
          }
          var info = lastAppUpdateInfo;
          var showInstalling = lastAppUpdateDesktop && appUpdateBusyState === 'installing';
          var availVer = info && info.available_version ? String(info.available_version) : '';
          var showAvailable = Boolean(
            lastAppUpdateDesktop &&
            info &&
            info.update_available &&
            appUpdateBannerDismissedVersion !== availVer
          );
          if (!showInstalling && !showAvailable) {
            banner.style.display = 'none';
            banner.innerHTML = '';
            return;
          }
          banner.className = 'app-update-banner';
          banner.style.display = 'flex';
          if (showInstalling) {
            banner.innerHTML =
              '<span>Installing signed update' + (availVer ? ' v' + escapeHtml(availVer) : '') + '…</span>' +
              '<div class="app-update-banner-actions">' +
              updateInstallButton(true, 'Installing…') +
              '</div>';
            return;
          }
          banner.innerHTML =
            '<span>Signed desktop update v' + escapeHtml(availVer) + ' is ready to install.</span>' +
            '<div class="app-update-banner-actions">' +
            updateInstallButton(false, 'Install v' + availVer + ' & Restart') +
            '<button type="button" class="button-secondary app-update-btn" onclick="dismissAppUpdateBanner()">Dismiss</button>' +
            '</div>';
        }

        async function checkDaemonVersionParity(desktopVersion) {
          if (!desktopVersion || typeof fetch !== 'function') return;
          try {
            var res = await fetch('/api/health');
            if (!res.ok) return;
            var health = await res.json();
            var serverVer = health && typeof health.appVersion === 'string' && health.appVersion.trim()
              ? health.appVersion.trim()
              : 'legacy (<1.2.12)';
            if (serverVer !== String(desktopVersion).trim()) {
              daemonVersionMismatch = {
                desktopVersion: String(desktopVersion).trim(),
                serverVersion: serverVer
              };
            } else {
              daemonVersionMismatch = null;
            }
            renderAppUpdateBanner();
          } catch (e) {}
        }

        function renderAppUpdateStatus(info, desktop) {
          var el = document.getElementById('appUpdateStatus');
          if (!el || !info) return;
          lastAppUpdateInfo = info;
          lastAppUpdateDesktop = Boolean(desktop);

          var text = '';
          var textClass = 'app-update-text';
          var buttons = '';

          if (appUpdateBusyState === 'checking') {
            text = 'Checking for updates…';
            buttons = updateCheckButton(true, 'Checking…');
          } else if (appUpdateBusyState === 'installing') {
            var targetVer = info.available_version ? ' v' + escapeHtml(String(info.available_version)) : '';
            text = 'Installing update' + targetVer + '…';
            textClass += ' available';
            buttons = updateInstallButton(true, 'Installing…') + updateCheckButton(true, 'Check for updates');
          } else if (desktop) {
            var labelStr = String(info.label || '');
            if (info.update_available) {
              text = 'Update v' + escapeHtml(String(info.available_version || '')) + ' available';
              textClass += ' available';
              buttons = updateInstallButton(false, 'Install') + updateCheckButton(false, 'Check for updates');
            } else if (/failed/i.test(labelStr)) {
              text = 'Update failed — try again';
              textClass += ' error';
              buttons = updateCheckButton(false, 'Check for updates');
            } else if (/up to date/i.test(labelStr)) {
              text = 'Up to date' + (info.current_version ? ' (v' + escapeHtml(String(info.current_version)) + ')' : '');
              buttons = updateCheckButton(false, 'Check for updates');
            } else {
              text = info.current_version ? 'Version v' + escapeHtml(String(info.current_version)) : 'Desktop app';
              buttons = updateCheckButton(false, 'Check for updates');
            }
          } else {
            text = info.hasUpdate
              ? 'Newer source commit: ' + escapeHtml(String(info.latestCommit || '').slice(0, 7))
              : 'Source up to date';
            if (info.hasUpdate) textClass += ' available';
            buttons = updateCheckButton(false, 'Check for updates');
          }

          el.innerHTML =
            '<div class="' + textClass + '">' + text + '</div>' +
            '<div class="app-update-actions">' + buttons + '</div>';
          renderAppUpdateBanner();
        }

        async function renderSourceUpdateStatus() {
          try {
            var response = await fetch('/api/update-status');
            var data = await response.json();
            renderAppUpdateStatus({
              hasUpdate: Boolean(data.hasUpdate),
              latestCommit: data.latestCommit
            }, false);
          } catch (error) {
            var el = document.getElementById('appUpdateStatus');
            if (el) el.textContent = '';
          }
        }

        async function hydrateAppUpdateStatus() {
          if (!isDesktopShellForUpdates()) {
            await renderSourceUpdateStatus();
            return;
          }
          try {
            var info = await window.__TAURI_INTERNALS__.invoke('update_status');
            renderAppUpdateStatus(info, true);
            if (info && info.current_version) {
              checkDaemonVersionParity(info.current_version);
            }
            if (!info.update_available && String(info.label || '') === 'Check for Updates') {
              setTimeout(async function () {
                if (appUpdateBusyState || !isDesktopShellForUpdates()) return;
                try {
                  var refreshed = await window.__TAURI_INTERNALS__.invoke('update_status');
                  renderAppUpdateStatus(refreshed, true);
                } catch (e) {}
              }, 22000);
            }
          } catch (error) {
            await renderSourceUpdateStatus();
          }
        }

        async function checkForAppUpdates() {
          if (appUpdateBusyState) return;
          var desktop = isDesktopShellForUpdates();
          appUpdateBusyState = 'checking';
          renderAppUpdateStatus(lastAppUpdateInfo || {}, desktop);
          if (desktop) {
            try {
              var info = await window.__TAURI_INTERNALS__.invoke('check_updates');
              appUpdateBusyState = null;
              renderAppUpdateStatus(info, true);
              if (typeof setMessage === 'function') {
                setMessage(info.update_available ? 'A signed update is available.' : 'Already up to date.', 'success');
              }
            } catch (error) {
              appUpdateBusyState = null;
              renderAppUpdateStatus(lastAppUpdateInfo || { label: 'Update failed' }, true);
              if (typeof setMessage === 'function') setMessage('Update check failed.', 'error');
            }
            return;
          }
          try {
            var response = await fetch('/api/check-updates', { method: 'POST' });
            var data = await response.json();
            appUpdateBusyState = null;
            renderAppUpdateStatus(data, false);
            if (typeof setMessage === 'function') {
              setMessage(data.hasUpdate ? 'A newer source commit exists on main.' : 'Source is current.', 'success');
            }
          } catch (error) {
            appUpdateBusyState = null;
            renderAppUpdateStatus(lastAppUpdateInfo || { hasUpdate: false }, false);
            if (typeof setMessage === 'function') setMessage('Update check failed.', 'error');
          }
        }

        function stopInstallOutcomePoll() {
          if (appUpdateInstallPollTimer) {
            clearInterval(appUpdateInstallPollTimer);
            appUpdateInstallPollTimer = null;
          }
        }

        function startInstallOutcomePoll() {
          stopInstallOutcomePoll();
          var attempts = 0;
          appUpdateInstallPollTimer = setInterval(async function () {
            attempts += 1;
            if (!isDesktopShellForUpdates()) {
              stopInstallOutcomePoll();
              return;
            }
            try {
              var info = await window.__TAURI_INTERNALS__.invoke('update_status');
              if (/failed/i.test(String(info && info.label || ''))) {
                stopInstallOutcomePoll();
                appUpdateBusyState = null;
                renderAppUpdateStatus(info, true);
                if (typeof setMessage === 'function') setMessage('Update install failed.', 'error');
                return;
              }
              if (attempts >= 30) {
                stopInstallOutcomePoll();
                appUpdateBusyState = null;
                renderAppUpdateStatus(info, true);
              }
            } catch (error) {
              if (attempts >= 30) {
                stopInstallOutcomePoll();
                appUpdateBusyState = null;
                renderAppUpdateStatus(lastAppUpdateInfo || { label: 'Update failed' }, true);
              }
            }
          }, 2000);
        }

        async function installAppUpdate() {
          if (!isDesktopShellForUpdates() || appUpdateBusyState) return;
          appUpdateBusyState = 'installing';
          renderAppUpdateStatus(lastAppUpdateInfo || {}, true);
          if (typeof setMessage === 'function') setMessage('Installing signed update…', 'success');
          try {
            await window.__TAURI_INTERNALS__.invoke('install_update');
            startInstallOutcomePoll();
          } catch (error) {
            stopInstallOutcomePoll();
            appUpdateBusyState = null;
            renderAppUpdateStatus(lastAppUpdateInfo || { label: 'Update failed' }, true);
            if (typeof setMessage === 'function') setMessage('Update install failed.', 'error');
          }
        }

        function isDesktopShell() {
          return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
        }

        function resolveExternalBrowserUrl(rawHref) {
          if (!rawHref) return null;
          try {
            const parsed = new URL(rawHref, window.location.href);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
            const isSameDashboard =
              (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
              parsed.origin === window.location.origin;
            return isSameDashboard ? null : parsed.href;
          } catch {
            return null;
          }
        }

        function openExternalUrlInDesktopShell(rawHref) {
          if (!isDesktopShell()) return false;
          const safeUrl = resolveExternalBrowserUrl(rawHref);
          if (!safeUrl) return false;
          // Inside Tauri, top-level navigation triggers on_navigation in
          // src-tauri/src/window.rs, which opens the OS browser and keeps this
          // window on the dashboard — works even on desktop builds predating on_new_window.
          window.location.assign(safeUrl);
          return true;
        }

        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('click', (event) => {
            if (!isDesktopShell()) return;
            const target = event.target;
            const anchor = target && typeof target.closest === 'function' ? target.closest('a[href]') : null;
            if (!anchor) return;
            if (openExternalUrlInDesktopShell(anchor.getAttribute('href'))) {
              event.preventDefault();
            }
          }, true);
        }

        safeInit('hydrateAppUpdateStatus', hydrateAppUpdateStatus);

        (async () => { await loadOAuthProviders(); })();

  </script>
</body>
</html>`;
}

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn, spawnSync } = require('child_process');

const APP_NAME = 'Local Router';
const BUNDLE_IDENTIFIER = 'com.nbiish.localrouter';
const DEFAULT_MANIFEST_URL = 'https://local-router.com/updates/latest.json';
const FALLBACK_UPDATER_PUBKEY =
  'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDg4RDUwNEUwQUIzMkMzNQpSV1ExTExNS1RsQ05DT1RNQThnR1FGaWhmL0hQb1E1aWJIdWJIeTdacEFDNFlwcTI5U1dWWk91bAo=';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function loadUpdaterConfig(projectRoot) {
  let manifestUrl = DEFAULT_MANIFEST_URL;
  let pubkey = FALLBACK_UPDATER_PUBKEY;
  try {
    const confPath = path.join(projectRoot, 'src-tauri', 'tauri.conf.json');
    if (fs.existsSync(confPath)) {
      const conf = JSON.parse(fs.readFileSync(confPath, 'utf8'));
      const endpoints = conf?.plugins?.updater?.endpoints;
      if (Array.isArray(endpoints) && typeof endpoints[0] === 'string' && endpoints[0].trim()) {
        manifestUrl = endpoints[0].trim();
      }
      if (typeof conf?.plugins?.updater?.pubkey === 'string' && conf.plugins.updater.pubkey.trim()) {
        pubkey = conf.plugins.updater.pubkey.trim();
      }
    }
  } catch {
    // Fall back to embedded defaults when running outside a source checkout.
  }
  return { manifestUrl, pubkey };
}

function isLoopbackHost(hostname) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';
}

function assertAllowedDownloadUrl(rawUrl, { allowLoopbackHttp = false } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error(`Invalid update URL: ${rawUrl}`);
  }
  if (parsed.protocol === 'https:') {
    return parsed.toString();
  }
  if (allowLoopbackHttp && parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
    return parsed.toString();
  }
  throw new Error(`Refusing non-HTTPS update URL: ${parsed.toString()}`);
}

function parseSemver(version) {
  const cleaned = String(version || '').trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!match) return null;
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    prerelease: match[4] || ''
  };
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (pa.prerelease === pb.prerelease) return 0;
  return pa.prerelease < pb.prerelease ? -1 : 1;
}

function parseMinisignPublicKey(base64Pubkey) {
  if (!base64Pubkey || typeof base64Pubkey !== 'string') {
    throw new Error('Missing minisign public key.');
  }
  const decodedText = Buffer.from(base64Pubkey.trim(), 'base64').toString('utf8');
  const lines = decodedText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const keyLine = lines.find((line) => !line.startsWith('untrusted comment:'));
  if (!keyLine) {
    throw new Error('Malformed minisign public key: missing key line.');
  }
  const keyBytes = Buffer.from(keyLine, 'base64');
  if (keyBytes.length !== 42) {
    throw new Error(`Malformed minisign public key length: expected 42 bytes, got ${keyBytes.length}.`);
  }
  const sigAlg = keyBytes.subarray(0, 2).toString('ascii');
  if (sigAlg !== 'Ed') {
    throw new Error(`Unsupported minisign public key algorithm: ${sigAlg}`);
  }
  const keyId = keyBytes.subarray(2, 10);
  const rawPub = keyBytes.subarray(10, 42);
  const spki = Buffer.concat([ED25519_SPKI_PREFIX, rawPub]);
  const publicKey = crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
  return { sigAlg, keyId, rawPub, publicKey };
}

function parseMinisignSignature(base64Sig) {
  if (!base64Sig || typeof base64Sig !== 'string') {
    throw new Error('Missing minisign signature.');
  }
  const decodedText = Buffer.from(base64Sig.trim(), 'base64').toString('utf8');
  const lines = decodedText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 4) {
    throw new Error(`Malformed minisign signature: expected 4 lines, got ${lines.length}.`);
  }
  if (!lines[0].startsWith('untrusted comment:')) {
    throw new Error('Malformed minisign signature: missing untrusted comment header.');
  }
  if (!lines[2].startsWith('trusted comment:')) {
    throw new Error('Malformed minisign signature: missing trusted comment header.');
  }
  const sigBytes = Buffer.from(lines[1], 'base64');
  if (sigBytes.length !== 74) {
    throw new Error(`Malformed minisign signature payload: expected 74 bytes, got ${sigBytes.length}.`);
  }
  const sigAlg = sigBytes.subarray(0, 2).toString('ascii');
  if (sigAlg !== 'Ed' && sigAlg !== 'ED') {
    throw new Error(`Unsupported minisign signature algorithm: ${sigAlg}`);
  }
  const keyId = sigBytes.subarray(2, 10);
  const signature = sigBytes.subarray(10, 74);
  const trustedComment = lines[2].replace(/^trusted comment:\s*/, '');
  const globalSignature = Buffer.from(lines[3], 'base64');
  if (globalSignature.length !== 64) {
    throw new Error(`Malformed minisign global signature length: expected 64 bytes, got ${globalSignature.length}.`);
  }
  return { sigAlg, keyId, signature, trustedComment, globalSignature };
}

function verifyMinisignSignature(dataBuffer, base64Sig, base64Pubkey) {
  const pub = parseMinisignPublicKey(base64Pubkey);
  const sig = parseMinisignSignature(base64Sig);
  if (!sig.keyId.equals(pub.keyId)) {
    return { ok: false, reason: 'key_id_mismatch' };
  }
  const payload =
    sig.sigAlg === 'ED'
      ? crypto.createHash('blake2b512').update(dataBuffer).digest()
      : dataBuffer;
  const primaryOk = crypto.verify(null, payload, pub.publicKey, sig.signature);
  if (!primaryOk) {
    return { ok: false, reason: 'invalid_signature' };
  }
  const globalPayload = Buffer.concat([sig.signature, Buffer.from(sig.trustedComment, 'utf8')]);
  const globalOk = crypto.verify(null, globalPayload, pub.publicKey, sig.globalSignature);
  if (!globalOk) {
    return { ok: false, reason: 'invalid_global_signature' };
  }
  return { ok: true, trustedComment: sig.trustedComment, sigAlg: sig.sigAlg };
}

function selectManifestPlatform(manifest, platform = process.platform, arch = process.arch) {
  const platforms = manifest && typeof manifest.platforms === 'object' ? manifest.platforms : null;
  if (!platforms) return null;

  let candidates = [];
  if (platform === 'darwin') {
    candidates = arch === 'arm64'
      ? ['darwin-aarch64', 'darwin-aarch64-app', 'darwin-x86_64']
      : ['darwin-x86_64', 'darwin-x86_64-app', 'darwin-aarch64'];
  } else if (platform === 'win32') {
    candidates = ['windows-x86_64-nsis', 'windows-x86_64-msi', 'windows-x86_64'];
  } else if (platform === 'linux') {
    candidates = ['linux-x86_64-appimage', 'linux-x86_64', 'linux-x86_64-deb', 'linux-x86_64-rpm'];
  }

  for (const key of candidates) {
    const entry = platforms[key];
    if (entry && typeof entry.url === 'string' && typeof entry.signature === 'string') {
      return { key, url: entry.url, signature: entry.signature };
    }
  }
  return null;
}

function readPlistString(plistXml, keyName) {
  if (!plistXml) return null;
  const escaped = keyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`<key>${escaped}</key>\\s*<string>([^<]*)</string>`);
  const match = plistXml.match(pattern);
  return match ? match[1].trim() : null;
}

function inspectMacOsAppBundle(appPath) {
  const plistPath = path.join(appPath, 'Contents', 'Info.plist');
  if (!fs.existsSync(plistPath)) return null;
  let xml = '';
  try {
    xml = fs.readFileSync(plistPath, 'utf8');
  } catch {
    return null;
  }
  const bundleId = readPlistString(xml, 'CFBundleIdentifier');
  const version = readPlistString(xml, 'CFBundleShortVersionString') || readPlistString(xml, 'CFBundleVersion');
  return {
    path: appPath,
    bundleId: bundleId || '',
    version: version || null
  };
}

function detectInstalledGuiApps({ platform = process.platform, homeDir = os.homedir(), env = process.env, macCandidates } = {}) {
  const found = [];
  if (platform === 'darwin') {
    const dirs = Array.isArray(macCandidates)
      ? macCandidates
      : [
          path.join('/Applications', `${APP_NAME}.app`),
          path.join(homeDir, 'Applications', `${APP_NAME}.app`)
        ];
    for (const candidate of dirs) {
      const info = inspectMacOsAppBundle(candidate);
      if (info && (!info.bundleId || info.bundleId === BUNDLE_IDENTIFIER)) {
        found.push({
          kind: 'macos-app',
          path: info.path,
          version: info.version,
          bundleId: info.bundleId
        });
      }
    }
    return found;
  }

  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    const programFiles = env.ProgramFiles || 'C:\\Program Files';
    const candidates = [
      path.join(localAppData, APP_NAME, `${APP_NAME}.exe`),
      path.join(localAppData, APP_NAME, 'local-router.exe'),
      path.join(programFiles, APP_NAME, `${APP_NAME}.exe`),
      path.join(programFiles, APP_NAME, 'local-router.exe')
    ];
    let regVersion = null;
    try {
      const regRes = spawnSync(
        'reg',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', APP_NAME],
        { encoding: 'utf8', timeout: 3000 }
      );
      const verMatch = String(regRes.stdout || '').match(/DisplayVersion\s+REG_SZ\s+([^\r\n]+)/i);
      if (verMatch) regVersion = verMatch[1].trim();
    } catch {
      // Ignore registry lookup failure.
    }
    for (const exePath of candidates) {
      if (fs.existsSync(exePath)) {
        found.push({ kind: 'windows-exe', path: exePath, version: regVersion });
        break;
      }
    }
    return found;
  }

  if (platform === 'linux') {
    const appImageCandidates = [
      path.join(homeDir, 'Applications', 'LocalRouter.AppImage'),
      path.join(homeDir, '.local', 'bin', 'LocalRouter.AppImage'),
      path.join(homeDir, '.local', 'bin', 'local-router.AppImage')
    ];
    for (const candidate of appImageCandidates) {
      if (fs.existsSync(candidate)) {
        found.push({ kind: 'linux-appimage', path: candidate, version: null });
      }
    }
    try {
      const dpkg = spawnSync('dpkg-query', ['-W', '-f=${Version}', 'local-router'], { encoding: 'utf8', timeout: 3000 });
      if (dpkg.status === 0 && dpkg.stdout.trim()) {
        found.push({ kind: 'linux-deb', path: 'local-router', version: dpkg.stdout.trim() });
      }
    } catch {
      // dpkg unavailable
    }
    try {
      const rpm = spawnSync('rpm', ['-q', '--qf', '%{VERSION}', 'local-router'], { encoding: 'utf8', timeout: 3000 });
      if (rpm.status === 0 && rpm.stdout.trim()) {
        found.push({ kind: 'linux-rpm', path: 'local-router', version: rpm.stdout.trim() });
      }
    } catch {
      // rpm unavailable
    }
  }

  return found;
}

async function fetchJsonWithTimeout(url, timeoutMs = 15000, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'LocalRouter-CLI-Updater/1.0', Accept: 'application/json' },
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function downloadBufferWithTimeout(url, timeoutMs = 120000, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'LocalRouter-CLI-Updater/1.0' },
      redirect: 'follow',
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} downloading ${url}`);
    }
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  } finally {
    clearTimeout(timer);
  }
}

function isWritableParent(targetPath) {
  const parent = path.dirname(targetPath);
  try {
    fs.accessSync(parent, fs.constants.W_OK);
    if (fs.existsSync(targetPath)) {
      fs.accessSync(targetPath, fs.constants.W_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function findRunningMacOsAppTargets() {
  try {
    const res = spawnSync('pgrep', ['-fl', `${APP_NAME}.app/Contents/MacOS/`], {
      encoding: 'utf8',
      timeout: 3000
    });
    if (res.status !== 0 || !res.stdout) return [];
    const running = new Set();
    for (const line of res.stdout.split(/\r?\n/)) {
      const idx = line.indexOf(`${APP_NAME}.app/Contents/MacOS/`);
      if (idx >= 0) {
        const prefix = line.slice(0, idx + `${APP_NAME}.app`.length);
        const spaceIdx = prefix.indexOf(' ');
        const appPath = spaceIdx >= 0 ? prefix.slice(spaceIdx + 1).trim() : prefix.trim();
        if (appPath) running.add(appPath);
      }
    }
    return Array.from(running);
  } catch {
    return [];
  }
}

function quitRunningMacOsApp(waitMs = 5000) {
  try {
    spawnSync('osascript', ['-e', `tell application "${APP_NAME}" to quit`], {
      stdio: 'ignore',
      timeout: 4000
    });
  } catch {
    // Fallback to SIGTERM below.
  }
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (findRunningMacOsAppTargets().length === 0) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
  if (findRunningMacOsAppTargets().length > 0) {
    try {
      spawnSync('pkill', ['-TERM', '-f', `${APP_NAME}.app/Contents/MacOS/`], {
        stdio: 'ignore',
        timeout: 3000
      });
    } catch {
      // Best-effort termination.
    }
  }
}

function installMacOsArchiveToTargets(archivePath, targets, { quitAndRelaunch = true, log = console.log } = {}) {
  const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-router-gui-update-'));
  const extractDir = path.join(stageRoot, 'extract');
  fs.mkdirSync(extractDir, { recursive: true });

  try {
    execFileSync('tar', ['-xzf', archivePath, '-C', extractDir], { stdio: 'pipe' });
    const extractedApp = path.join(extractDir, `${APP_NAME}.app`);
    const info = inspectMacOsAppBundle(extractedApp);
    if (!info) {
      throw new Error(`Downloaded archive did not contain a valid ${APP_NAME}.app bundle.`);
    }
    if (info.bundleId && info.bundleId !== BUNDLE_IDENTIFIER) {
      throw new Error(`Refusing archive with unexpected bundle identifier: ${info.bundleId}`);
    }

    const runningApps = quitAndRelaunch ? findRunningMacOsAppTargets() : [];
    const hadRunning = runningApps.length > 0;
    if (hadRunning) {
      log(`Stopping running ${APP_NAME}.app before swapping bundle...`);
      quitRunningMacOsApp();
    }

    const updatedPaths = [];
    for (const targetPath of targets) {
      const parentDir = path.dirname(targetPath);
      fs.mkdirSync(parentDir, { recursive: true });
      if (!isWritableParent(targetPath)) {
        throw new Error(`Cannot write to ${targetPath} (permission denied).`);
      }

      const swapStage = path.join(parentDir, `.local-router-swap-${process.pid}-${Date.now()}`);
      const stagedBundle = path.join(swapStage, `${APP_NAME}.app`);
      const backupBundle = path.join(swapStage, 'previous.app');
      fs.mkdirSync(swapStage, { recursive: true });

      let movedOld = false;
      try {
        fs.cpSync(extractedApp, stagedBundle, { recursive: true, verbatimSymlinks: true });
        try {
          execFileSync('xattr', ['-dr', 'com.apple.quarantine', stagedBundle], { stdio: 'ignore' });
        } catch {
          // Quarantine attribute may not be present.
        }
        if (fs.existsSync(targetPath)) {
          fs.renameSync(targetPath, backupBundle);
          movedOld = true;
        }
        fs.renameSync(stagedBundle, targetPath);
        updatedPaths.push(targetPath);
      } catch (err) {
        if (movedOld && fs.existsSync(backupBundle) && !fs.existsSync(targetPath)) {
          try {
            fs.renameSync(backupBundle, targetPath);
          } catch {
            // Rollback best-effort.
          }
        }
        throw err;
      } finally {
        if (fs.existsSync(swapStage)) {
          fs.rmSync(swapStage, { recursive: true, force: true });
        }
      }
    }

    if (hadRunning && updatedPaths.length > 0) {
      const relaunchTarget = updatedPaths.find((p) => runningApps.includes(p)) || updatedPaths[0];
      log(`Relaunching ${relaunchTarget}...`);
      const child = spawn('open', ['-a', relaunchTarget], { detached: true, stdio: 'ignore' });
      child.unref();
    }

    return { updatedPaths, installedVersion: info.version };
  } finally {
    if (fs.existsSync(stageRoot)) {
      fs.rmSync(stageRoot, { recursive: true, force: true });
    }
  }
}

async function checkGuiUpdateStatus({
  projectRoot = path.resolve(__dirname, '..', '..'),
  manifestUrl: explicitManifestUrl,
  platform = process.platform,
  arch = process.arch,
  homeDir = os.homedir(),
  env = process.env,
  fetchImpl = fetch
} = {}) {
  const cfg = loadUpdaterConfig(projectRoot);
  const envOverride = env && env.LOCAL_ROUTER_UPDATE_MANIFEST_URL ? String(env.LOCAL_ROUTER_UPDATE_MANIFEST_URL).trim() : '';
  const rawUrl = explicitManifestUrl || envOverride || cfg.manifestUrl;
  const allowLoopback = Boolean(explicitManifestUrl || envOverride);
  const manifestUrl = assertAllowedDownloadUrl(rawUrl, { allowLoopbackHttp: allowLoopback });

  const installed = detectInstalledGuiApps({ platform, homeDir, env });
  const manifest = await fetchJsonWithTimeout(manifestUrl, 12000, fetchImpl);
  const latestVersion = manifest && manifest.version ? String(manifest.version) : null;
  const asset = selectManifestPlatform(manifest, platform, arch);

  const primary = installed[0] || null;
  const hasUpdate = Boolean(
    latestVersion &&
    primary &&
    (!primary.version || compareSemver(primary.version, latestVersion) < 0)
  );

  return {
    installed,
    installedVersion: primary ? primary.version : null,
    installedPath: primary ? primary.path : null,
    latestVersion,
    hasUpdate,
    asset,
    manifestUrl,
    pubkey: cfg.pubkey
  };
}

async function updateDesktopGui({
  projectRoot = path.resolve(__dirname, '..', '..'),
  manifestUrl: explicitManifestUrl,
  pubkey: explicitPubkey,
  platform = process.platform,
  arch = process.arch,
  homeDir = os.homedir(),
  env = process.env,
  force = false,
  installIfMissing = false,
  quitAndRelaunch = true,
  macCandidates,
  fetchImpl = fetch,
  log = console.log
} = {}) {
  const cfg = loadUpdaterConfig(projectRoot);
  const envOverride = env && env.LOCAL_ROUTER_UPDATE_MANIFEST_URL ? String(env.LOCAL_ROUTER_UPDATE_MANIFEST_URL).trim() : '';
  const rawUrl = explicitManifestUrl || envOverride || cfg.manifestUrl;
  const allowLoopback = Boolean(explicitManifestUrl || envOverride);
  const manifestUrl = assertAllowedDownloadUrl(rawUrl, { allowLoopbackHttp: allowLoopback });
  const pubkey = explicitPubkey || cfg.pubkey;

  const installed = detectInstalledGuiApps({ platform, homeDir, env, macCandidates });
  if (installed.length === 0 && !installIfMissing) {
    return {
      status: 'not-installed',
      updated: false,
      message: 'No installed desktop GUI detected (pass --gui-only to install it).'
    };
  }

  log(`Checking signed desktop GUI manifest (${manifestUrl})...`);
  const manifest = await fetchJsonWithTimeout(manifestUrl, 15000, fetchImpl);
  const latestVersion = manifest && manifest.version ? String(manifest.version) : '';
  if (!latestVersion) {
    throw new Error('Desktop update manifest is missing a version field.');
  }

  const asset = selectManifestPlatform(manifest, platform, arch);
  if (!asset) {
    return {
      status: 'unsupported-platform',
      updated: false,
      latestVersion,
      message: `No signed desktop release asset listed for ${platform}/${arch}.`
    };
  }

  const needsUpdateTargets = installed.filter(
    (entry) => force || !entry.version || compareSemver(entry.version, latestVersion) < 0
  );
  if (installed.length > 0 && needsUpdateTargets.length === 0) {
    return {
      status: 'up-to-date',
      updated: false,
      latestVersion,
      installedVersion: installed[0].version,
      message: `Desktop GUI is already up to date (v${installed[0].version}).`
    };
  }

  const assetUrl = assertAllowedDownloadUrl(asset.url, { allowLoopbackHttp: allowLoopback });
  log(`Downloading signed desktop GUI v${latestVersion} (${asset.key})...`);
  const data = await downloadBufferWithTimeout(assetUrl, 120000, fetchImpl);

  const verification = verifyMinisignSignature(data, asset.signature, pubkey);
  if (!verification.ok) {
    throw new Error(`Desktop GUI signature verification failed (${verification.reason}); aborting install.`);
  }
  log(`✓ Verified minisign signature (${verification.sigAlg}) for v${latestVersion}.`);

  const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-router-gui-dl-'));
  try {
    if (platform === 'darwin') {
      const archivePath = path.join(dlDir, 'LocalRouter.app.tar.gz');
      fs.writeFileSync(archivePath, data);
      const targetPaths =
        needsUpdateTargets.length > 0
          ? needsUpdateTargets.map((item) => item.path)
          : [path.join(homeDir, 'Applications', `${APP_NAME}.app`)];
      const writableTargets = targetPaths.filter((p) => isWritableParent(p));
      if (writableTargets.length === 0) {
        throw new Error(`Desktop GUI install path is not writable: ${targetPaths.join(', ')}`);
      }
      const result = installMacOsArchiveToTargets(archivePath, writableTargets, { quitAndRelaunch, log });
      return {
        status: 'updated',
        updated: true,
        latestVersion,
        installedVersion: result.installedVersion || latestVersion,
        updatedPaths: result.updatedPaths,
        message: `Updated desktop GUI to v${result.installedVersion || latestVersion} (${result.updatedPaths.join(', ')}).`
      };
    }

    if (platform === 'win32') {
      const isMsi = asset.url.toLowerCase().endsWith('.msi');
      const installerPath = path.join(dlDir, isMsi ? `LocalRouter-${latestVersion}.msi` : `LocalRouter-${latestVersion}-setup.exe`);
      fs.writeFileSync(installerPath, data);
      log(`Running signed Windows installer (${path.basename(installerPath)})...`);
      if (isMsi) {
        execFileSync('msiexec', ['/i', installerPath, '/qn', '/norestart'], { stdio: 'inherit' });
      } else {
        execFileSync(installerPath, ['/S'], { stdio: 'inherit' });
      }
      return {
        status: 'updated',
        updated: true,
        latestVersion,
        installedVersion: latestVersion,
        message: `Updated Windows desktop GUI to v${latestVersion}.`
      };
    }

    if (platform === 'linux') {
      const appImageTarget = needsUpdateTargets.find((t) => t.kind === 'linux-appimage');
      if (appImageTarget && asset.url.toLowerCase().includes('appimage')) {
        const staged = `${appImageTarget.path}.tmp-${process.pid}`;
        fs.writeFileSync(staged, data, { mode: 0o755 });
        fs.renameSync(staged, appImageTarget.path);
        return {
          status: 'updated',
          updated: true,
          latestVersion,
          installedVersion: latestVersion,
          updatedPaths: [appImageTarget.path],
          message: `Updated Linux AppImage to v${latestVersion} (${appImageTarget.path}).`
        };
      }
      const ext = asset.url.toLowerCase().endsWith('.rpm') ? '.rpm' : '.deb';
      const keptPath = path.join(os.tmpdir(), `local-router-${latestVersion}${ext}`);
      fs.writeFileSync(keptPath, data);
      const installCmd = ext === '.rpm' ? `sudo rpm -Uvh "${keptPath}"` : `sudo dpkg -i "${keptPath}"`;
      return {
        status: 'manual-package-install',
        updated: false,
        latestVersion,
        packagePath: keptPath,
        message: `Verified signed package saved to ${keptPath}. Install with: ${installCmd}`
      };
    }

    return {
      status: 'unsupported-platform',
      updated: false,
      latestVersion,
      message: `Desktop GUI auto-update is not supported on ${platform}.`
    };
  } finally {
    if (fs.existsSync(dlDir)) {
      fs.rmSync(dlDir, { recursive: true, force: true });
    }
  }
}

module.exports = {
  APP_NAME,
  BUNDLE_IDENTIFIER,
  DEFAULT_MANIFEST_URL,
  FALLBACK_UPDATER_PUBKEY,
  loadUpdaterConfig,
  assertAllowedDownloadUrl,
  parseSemver,
  compareSemver,
  parseMinisignPublicKey,
  parseMinisignSignature,
  verifyMinisignSignature,
  selectManifestPlatform,
  readPlistString,
  inspectMacOsAppBundle,
  detectInstalledGuiApps,
  installMacOsArchiveToTargets,
  checkGuiUpdateStatus,
  updateDesktopGui
};

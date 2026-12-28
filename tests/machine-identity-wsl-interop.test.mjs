import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectWslFromSignals,
  parseWindowsMachineGuid,
  windowsPathToWslMountPath,
  selectAccountIdentityDir,
  hashHardwareMachineId,
  detectRuntimeEnvironmentFromSignals
} from '../build/pqc-entitlement.js';

test('detectWslFromSignals detects interactive WSL and non-interactive SSH/systemd WSL without env vars', () => {
  assert.equal(detectWslFromSignals({ platform: 'linux', env: { WSL_DISTRO_NAME: 'Ubuntu' } }), true);
  assert.equal(detectWslFromSignals({ platform: 'linux', env: { WSL_INTEROP: '/run/WSL/12_interop' } }), true);
  assert.equal(
    detectWslFromSignals({
      platform: 'linux',
      env: {},
      procVersion: 'Linux version 6.18.58.1-microsoft-standard-WSL2 (root@build) #1 SMP'
    }),
    true
  );
  assert.equal(
    detectWslFromSignals({
      platform: 'linux',
      env: {},
      procVersion: 'Linux version 6.8.0-generic (ubuntu)',
      osRelease: '6.8.0-generic'
    }),
    false
  );
  assert.equal(detectWslFromSignals({ platform: 'win32', env: { WSL_DISTRO_NAME: 'Ubuntu' } }), false);
  assert.equal(detectWslFromSignals({ platform: 'darwin', env: {} }), false);
});

test('parseWindowsMachineGuid + hashHardwareMachineId produce identical hashes across PowerShell and WSL', () => {
  const regSample = [
    '',
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography',
    '    MachineGuid    REG_SZ    11223344-5566-7788-99aa-bbccddeeff00',
    ''
  ].join('\r\n');
  const parsed = parseWindowsMachineGuid(regSample);
  assert.equal(parsed, '11223344-5566-7788-99aa-bbccddeeff00');
  assert.equal(
    hashHardwareMachineId(parsed),
    hashHardwareMachineId('11223344-5566-7788-99AA-BBCCDDEEFF00'),
    'Windows PowerShell and WSL host GUID hashing must be case-insensitive and byte-identical'
  );
  assert.match(hashHardwareMachineId(parsed), /^[0-9a-f]{64}$/);
  assert.equal(parseWindowsMachineGuid('ERROR: The system was unable to find the specified registry key'), null);
});

test('windowsPathToWslMountPath converts Windows user profile paths safely and rejects traversal', () => {
  assert.equal(windowsPathToWslMountPath('C:\\Users\\alice'), '/mnt/c/Users/alice');
  assert.equal(windowsPathToWslMountPath('D:\\Profiles\\dev user\\'), '/mnt/d/Profiles/dev user');
  assert.equal(windowsPathToWslMountPath('C:\\Users\\alice\\..\\bob'), null);
  assert.equal(windowsPathToWslMountPath('%USERPROFILE%'), null);
  assert.equal(windowsPathToWslMountPath('/etc/passwd'), null);
});

test('selectAccountIdentityDir shares Windows host identity across WSL and Windows while preserving test/opt-out isolation', () => {
  // 1. WSL with existing Windows host identity/lease -> shares Windows host dir
  assert.deepEqual(
    selectAccountIdentityDir({
      localDir: '/home/dev/.config/local-router',
      isWsl: true,
      windowsHostDir: '/mnt/c/Users/dev/.config/local-router',
      hostHasIdentityOrLease: true,
      localHasLease: true
    }),
    { dir: '/mnt/c/Users/dev/.config/local-router', sharedHostIdentity: true }
  );

  // 2. Fresh WSL before Windows app is installed -> initializes in shared Windows host dir
  assert.deepEqual(
    selectAccountIdentityDir({
      localDir: '/home/dev/.config/local-router',
      isWsl: true,
      windowsHostDir: '/mnt/c/Users/dev/.config/local-router',
      hostHasIdentityOrLease: false,
      localHasLease: false
    }),
    { dir: '/mnt/c/Users/dev/.config/local-router', sharedHostIdentity: true }
  );

  // 3. Existing WSL-only lease with no Windows host lease -> preserves local WSL lease
  assert.deepEqual(
    selectAccountIdentityDir({
      localDir: '/home/dev/.config/local-router',
      isWsl: true,
      windowsHostDir: '/mnt/c/Users/dev/.config/local-router',
      hostHasIdentityOrLease: false,
      localHasLease: true
    }),
    { dir: '/home/dev/.config/local-router', sharedHostIdentity: false }
  );

  // 4. Explicit opt-out, pinned config dir, or overridden HOME stay isolated
  assert.deepEqual(
    selectAccountIdentityDir({
      localDir: '/home/dev/.config/local-router',
      isWsl: true,
      hostInteropDisabled: true,
      windowsHostDir: '/mnt/c/Users/dev/.config/local-router',
      hostHasIdentityOrLease: true
    }),
    { dir: '/home/dev/.config/local-router', sharedHostIdentity: false }
  );
  assert.deepEqual(
    selectAccountIdentityDir({
      localDir: '/home/dev/.config/local-router',
      pinnedConfigDir: '/tmp/test-isolated',
      isWsl: true,
      windowsHostDir: '/mnt/c/Users/dev/.config/local-router',
      hostHasIdentityOrLease: true
    }),
    { dir: '/tmp/test-isolated', sharedHostIdentity: false }
  );
  assert.deepEqual(
    selectAccountIdentityDir({
      localDir: '/tmp/fake-home/.config/local-router',
      homeOverridden: true,
      isWsl: true,
      windowsHostDir: '/mnt/c/Users/dev/.config/local-router',
      hostHasIdentityOrLease: true
    }),
    { dir: '/tmp/fake-home/.config/local-router', sharedHostIdentity: false }
  );
});

test('detectRuntimeEnvironmentFromSignals maps Desktop App, PowerShell, CMD, Git Bash, and WSL to physical hostPlatform windows', () => {
  assert.deepEqual(
    detectRuntimeEnvironmentFromSignals({ platform: 'win32', env: { LOCAL_ROUTER_BUNDLED_VERSION: '1.2.27' } }),
    { hostPlatform: 'windows', runtimeEnvironment: 'windows-desktop', defaultClientKind: 'desktop' }
  );
  assert.deepEqual(
    detectRuntimeEnvironmentFromSignals({ platform: 'win32', env: { PSModulePath: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules' } }),
    { hostPlatform: 'windows', runtimeEnvironment: 'windows-powershell', defaultClientKind: 'cli' }
  );
  assert.deepEqual(
    detectRuntimeEnvironmentFromSignals({ platform: 'win32', env: { MSYSTEM: 'MINGW64' } }),
    { hostPlatform: 'windows', runtimeEnvironment: 'windows-gitbash', defaultClientKind: 'cli' }
  );
  assert.deepEqual(
    detectRuntimeEnvironmentFromSignals({ platform: 'win32', env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe', PROMPT: '$P$G' } }),
    { hostPlatform: 'windows', runtimeEnvironment: 'windows-cmd', defaultClientKind: 'cli' }
  );
  assert.deepEqual(
    detectRuntimeEnvironmentFromSignals({ platform: 'linux', env: {}, isWsl: true }),
    { hostPlatform: 'windows', runtimeEnvironment: 'wsl', defaultClientKind: 'cli' }
  );
  assert.deepEqual(
    detectRuntimeEnvironmentFromSignals({ platform: 'darwin', env: { LOCAL_ROUTER_BUNDLED_VERSION: '1.2.27' } }),
    { hostPlatform: 'macos', runtimeEnvironment: 'macos-desktop', defaultClientKind: 'desktop' }
  );
  assert.deepEqual(
    detectRuntimeEnvironmentFromSignals({ platform: 'linux', env: {}, isWsl: false }),
    { hostPlatform: 'linux', runtimeEnvironment: 'linux-cli', defaultClientKind: 'cli' }
  );
});

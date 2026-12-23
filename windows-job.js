'use strict';
// windows-job.js: whether Windows ends the sessions that are to outlive the app
// together with the program the app was started from.
//
// A program can start another one in a "job" that ends everything in it when the
// program ends. What the app starts is in that job too, and no way of starting it
// leads out. It is asked once, by a PowerShell of its own.

const { spawn: spawnChild } = require('./spawn-off-main');

const TIMEOUT_MS = 30 * 1000;
const EXTENDED_LIMITS = 9;     // JobObjectExtendedLimitInformation
const LIMITS_BYTES = 144;      // its size, and where its LimitFlags are, on 64-bit Windows
const FLAGS_AT = 16;
const KILL_ON_CLOSE = 0x2000;

const SCRIPT = `
$ErrorActionPreference = 'Stop'
$k = Add-Type -PassThru -Namespace Switchboard -Name Job -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();
[DllImport("kernel32.dll")] public static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
[DllImport("kernel32.dll")] public static extern bool QueryInformationJobObject(IntPtr job, int what, byte[] info, int length, IntPtr returned);
'@
$in = $false
if (-not $k::IsProcessInJob($k::GetCurrentProcess(), [IntPtr]::Zero, [ref]$in)) { exit 1 }
if (-not $in) { 'free'; exit }
$info = New-Object byte[] ${LIMITS_BYTES}
if (-not $k::QueryInformationJobObject([IntPtr]::Zero, ${EXTENDED_LIMITS}, $info, $info.Length, [IntPtr]::Zero)) { exit 1 }
if ([BitConverter]::ToUInt32($info, ${FLAGS_AT}) -band ${KILL_ON_CLOSE}) { 'ends' } else { 'free' }
`;

/** Resolves to true, false, or null when that could not be found out. */
function endsWithStarter({ platform = process.platform, spawn = spawnChild, timeoutMs = TIMEOUT_MS } = {}) {
  if (platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    let child;
    // What Node starts is in a job of Node's as well, and that one would be asked. What
    // cmd.exe starts from there is not: it is where a session that goes on is. (Started
    // detached, as that one, a PowerShell prints nothing.)
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
    try {
      child = spawn('cmd.exe', ['/d', '/c', `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${encoded}`],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch { resolve(null); return; }
    let said = '';
    const done = (answer) => { clearTimeout(timer); resolve(answer); };
    const timer = setTimeout(() => { child.kill(); done(null); }, timeoutMs);
    timer.unref?.();
    child.stdout.on('data', (text) => { said += text; });
    child.on('error', () => done(null));
    child.on('close', (code) => done(code === 0 ? { ends: true, free: false }[said.trim()] ?? null : null));
  });
}

module.exports = { endsWithStarter };

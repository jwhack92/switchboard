'use strict';
// process-sampler.js: gets the process list the process view is made of.
//
// Windows has no cheap way to ask for parent pids, start times and CPU times,
// and starting PowerShell costs most of a second of CPU. So one powershell.exe
// is started at the first question, kept, and asked again over stdin (about
// 0.1 s a question). It ends by itself when its stdin closes, so it cannot
// outlive the app, however the app ends.
//
// On macOS and Linux a ps takes a few ms, so there it is one ps per question.
// Linux's ps tells CPU time in whole seconds, too coarse for questions 3 s
// apart, so there it comes from /proc.
//
// When to ask and when to stop is up to process-view.js.

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { parseWindowsSample, parsePsSample, linuxCpuMs } = require('./process-table');

const ANSWER_TIMEOUT_MS = 20000;

// One line in, one list out; parseWindowsSample reads it. No double quotes and
// no line break, so it goes on a command line as it is. All numbers are whole.
const HELPER_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  '[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false',
  '$t=[string][char]9',
  '$n=[string][char]10',
  'while($null -ne ([Console]::In.ReadLine())){'
    + 'try{'
      + '$b=New-Object Text.StringBuilder;'
      + "[void]$b.Append('T'+$t+[DateTime]::UtcNow.ToFileTimeUtc()+$n);"
      + "foreach($p in Get-CimInstance -Query 'SELECT ProcessId,ParentProcessId,CreationDate,WorkingSetSize,KernelModeTime,UserModeTime,Name FROM Win32_Process'){"
        + "$s='';if($p.CreationDate){$s=$p.CreationDate.ToFileTimeUtc()};"
        + '[void]$b.Append((($p.ProcessId,$p.ParentProcessId,$s,$p.WorkingSetSize,$p.KernelModeTime,$p.UserModeTime,$p.Name) -join $t)+$n)'
      + '};'
      + '[Console]::Out.Write($b.ToString())'
    + "}catch{[Console]::Out.Write('E'+$t+($_.Exception.Message -replace '\\s+',' ')+$n)};"
    + "[Console]::Out.Write('END'+$n);[Console]::Out.Flush()"
  + '}',
].join(';');

/**
 * createProcessSampler(options)
 *   sample()         a promise of { atMs, slackMs, rows } (process-table.js); it
 *                    rejects with the reason when there is none. One at a time.
 *   stop()           ends the helper. The next sample() starts a new one.
 *   onHelperEnded    (error) => void: the helper ended by itself between two questions
 */
function createProcessSampler({
  platform = process.platform, env = process.env, now = Date.now,
  spawn = childProcess.spawn, execFile = childProcess.execFile, readFile = fs.promises.readFile,
  setTimer = setTimeout, clearTimer = clearTimeout, onHelperEnded = () => {},
} = {}) {
  let helper = null;  // the running helper
  let question = null; // { resolve, reject, timer } while the helper is asked

  /** Ends the waiting question, if there is one. */
  function settle(how, value) {
    const q = question;
    if (!q) return false;
    question = null;
    clearTimer(q.timer);
    q[how](value);
    return true;
  }

  function endHelper() {
    const child = helper;
    helper = null;
    if (!child) return;
    try { child.stdin.end(); } catch { /* it has ended already */ }
    try { child.kill(); } catch { /* it has ended already */ }
  }

  function startHelper() {
    const root = env.SystemRoot || env.windir || 'C:\\Windows';
    // PowerShell 7 leaves its own module folders in PSModulePath; 5.1 would load from them and fail.
    const helperEnv = Object.fromEntries(Object.entries(env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
    const child = spawn(
      path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', HELPER_SCRIPT],
      { windowsHide: true, cwd: root, env: helperEnv, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let text = '';
    let complaint = '';
    const ended = (err) => {
      if (helper !== child) return; // we ended it, or this was said already
      helper = null;
      if (!settle('reject', err)) onHelperEnded(err);
    };
    child.on('error', ended);
    // Out of handles, Node hands back a child without its pipes.
    if (!child.stdin || !child.stdout || !child.stderr) throw new Error('the helper process could not start');
    helper = child;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (helper !== child) return;
      text += chunk;
      const end = /(?:^|\n)END\r?\n$/.exec(text);
      if (!end) return;
      const answer = text.slice(0, end.index);
      text = '';
      try { settle('resolve', parseWindowsSample(answer)); } catch (err) { settle('reject', err); }
    });
    child.stderr.on('data', (chunk) => { complaint = (complaint + chunk).slice(-300); });
    child.stdin.on('error', () => { /* it is ending; the exit below says so */ });
    child.on('exit', (code) => ended(new Error(`the helper process ended (code ${code})${complaint.trim() ? ': ' + complaint.trim() : ''}`)));
  }

  function askHelper() {
    return new Promise((resolve, reject) => {
      if (!helper) startHelper();
      const timer = setTimer(() => {
        endHelper();
        settle('reject', new Error('the helper process did not answer'));
      }, ANSWER_TIMEOUT_MS);
      question = { resolve, reject, timer };
      helper.stdin.write('\n');
    });
  }

  function runPs() {
    return new Promise((resolve, reject) => {
      execFile('ps', ['-A', '-o', 'pid=,ppid=,etime=,rss=,stat=,time=,comm='],
        { env: { ...env, LC_ALL: 'C' }, timeout: ANSWER_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
        (err, stdout) => {
          if (err) { reject(err); return; }
          try { resolve(parsePsSample(stdout, now())); } catch (e) { reject(e); }
        });
    });
  }

  /** A process whose file cannot be read has ended meanwhile: no CPU time, rather than a coarse one. */
  async function runPsAndProc() {
    const sample = await runPs();
    await Promise.all(sample.rows.map(async (row) => {
      row.cpuMs = await readFile(`/proc/${row.pid}/stat`, 'utf8').then(linuxCpuMs, () => null);
    }));
    return sample;
  }

  function stop() {
    endHelper();
    settle('reject', new Error('stopped'));
  }

  const sample = { win32: askHelper, linux: runPsAndProc }[platform] || runPs;
  return { sample, stop };
}

module.exports = { createProcessSampler, HELPER_SCRIPT, ANSWER_TIMEOUT_MS };

const fs = require('node:fs');

function stripTerminal(output) {
  return output
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '')
    // Ink positions words using absolute columns instead of literal spaces.
    .replace(/\x1b\[[0-?]*[ -/]*([@-~])/g, (_, command) => /[GHf]/.test(command) ? ' ' : '')
    .replace(/\x1b[^[\]].?/g, '');
}

// What Claude shows in place of the page while nobody is signed in.
const SIGN_IN = /select login method|not logged in|run \/login/i;

function selectedTrustOption(output) {
  const matches = [...output.matchAll(/[❯›>]\s*(?:\d+\.\s*)?(Yes|No)\b/gi)];
  return matches.at(-1)?.[1].toLowerCase();
}

// Keep navigation and confirmation in separate writes. Wait for Claude to
// render the selected Yes before pressing Enter, including on older CLIs that
// already select Yes. Never confirm an unknown selection.
function runStatsCommand({ spawn, shell, args, options, timeoutMs = 10000 }) {
  return new Promise((resolve) => {
    let p, timeout, inputTimer;
    let output = '';
    let settled = false;
    let trustPrompt = false;
    let moved = false;
    let confirmed = false;
    const subscriptions = [];

    function finish(error = null, code = undefined) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(inputTimer);
      for (const subscription of subscriptions) subscription?.dispose();
      try { p?.kill(); } catch {}
      resolve(code ? { error, code } : { error });
    }

    function sendAfterRender(key, delay) {
      inputTimer = setTimeout(() => {
        inputTimer = null;
        if (settled) return;
        // Recheck in case another render changed the selection while waiting.
        const selected = selectedTrustOption(stripTerminal(output));
        if (key === '\r' ? selected !== 'yes' : selected !== 'no') return;
        if (key === '\r') confirmed = true;
        else moved = true;
        output = '';
        try { p.write(key); }
        catch { finish('Claude asked whether to trust the home folder, and the answer did not reach it.'); }
      }, delay);
    }

    try {
      p = spawn(shell, args, options);
      timeout = setTimeout(() => finish('Claude took too long to answer (timed out).'), timeoutMs);
      subscriptions.push(p.onData((data) => {
        if (settled) return;
        output = (output + data).slice(-65536);
        const text = stripTerminal(output);
        if (!confirmed) {
          if (/trust[^\r\n]*folder/i.test(text)) trustPrompt = true;
          if (trustPrompt) {
            const selected = selectedTrustOption(text);
            if (!inputTimer) {
              if (selected === 'no' && !moved) sendAfterRender('\x1b[B', 1000);
              else if (selected === 'yes') sendAfterRender('\r', moved ? 100 : 1000);
            }
            return;
          }
        }
        if (/streak/i.test(text)) finish();
        else if (SIGN_IN.test(text)) finish('Claude is not signed in on this computer.', 'signed-out');
      }));
      subscriptions.push(p.onExit(({ exitCode } = {}) => (exitCode === 127 // a shell that found no such program
        ? finish('Claude Code was not found on this computer.', 'no-claude')
        : finish('Claude ended before it had counted them.'))));
    } catch {
      finish('Claude could not be started.');
    }
  });
}

function readStatsCache(cachePath) {
  try {
    const stats = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return null;
    return { stats, mtimeMs: fs.statSync(cachePath).mtimeMs };
  } catch {
    return null;
  }
}

async function refreshStatsCache(cachePath, run, now = () => new Date()) {
  const before = readStatsCache(cachePath);
  let error, code;
  try { ({ error, code } = await run()); }
  catch { error = 'Claude could not be asked for them.'; }
  const after = readStatsCache(cachePath);

  if (!error) {
    if (!after) {
      error = 'Claude left no numbers that can be read.';
    } else {
      // Claude caches completed UTC days; today's activity is computed in its
      // UI. An unchanged cache through yesterday is normal on repeat refreshes.
      const yesterday = new Date(now());
      yesterday.setUTCDate(yesterday.getUTCDate() - 1);
      const lastDate = after.stats.lastComputedDate;
      const current = typeof lastDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(lastDate)
        && lastDate >= yesterday.toISOString().slice(0, 10);
      const advanced = !before || after.mtimeMs > before.mtimeMs
        || (typeof lastDate === 'string' && lastDate > before.stats.lastComputedDate);
      if (!current && !advanced) error = 'Claude counted nothing newer.';
    }
  }

  return { stats: after?.stats || before?.stats || null, statsError: error || null, ...(error && code ? { statsCode: code } : {}) };
}

module.exports = { runStatsCommand, refreshStatsCache };

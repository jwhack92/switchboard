const fs = require('node:fs');
const os = require('node:os');

// Claude Code reads every transcript there is before it writes the cache, and a
// run that is cut short keeps nothing. Measured 2026-12-21 with 37,000
// transcripts (40 GB): 7 to 15 s to the folder-trust question, 53 minutes to the
// new cache. With that new cache a second run was still reading after 170 s.
// So opening the page tries for a minute, which does for a short history, and
// only the button on the page starts a run that may take hours.
const SHORT_RUN_MS = 60 * 1000;
const LONG_RUN_MS = 3 * 60 * 60 * 1000;
const REFRESHED_EVERY_MS = 2000;
// Looked through again before each new piece of output: what is searched for can
// come in pieces, with drawing codes in between.
const TAIL_CHARS = 4096;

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

/** The words last on the screen, for the log; the spinner redraws itself in between. */
function screenWords(output) {
  return stripTerminal(output).replace(/[^\w\s.,:;'"()?/\\-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(-300);
}

// Keep navigation and confirmation in separate writes. Wait for Claude to
// render the selected Yes before pressing Enter, including on older CLIs that
// already select Yes. Never confirm an unknown selection.
//
// isRefreshed: asked every REFRESHED_EVERY_MS; true ends the run, since the
// numbers are then in the cache whatever the screen says.
// onStarted(p, tell): tells when the program is there, and with it its pid (pty-spawn.js).
function runStatsCommand({ spawn, shell, args, options, timeoutMs = SHORT_RUN_MS, isRefreshed = () => false, onStarted = (_p, tell) => tell(true) }) {
  return new Promise((resolve) => {
    let p, timeout, inputTimer, refreshedTimer;
    let output = '';
    let settled = false;
    let trustPrompt = false;
    let moved = false;
    let confirmed = false;
    const subscriptions = [];

    function finish(error = null, { timedOut = false, code } = {}) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(inputTimer);
      clearTimeout(refreshedTimer);
      for (const subscription of subscriptions) subscription?.dispose();
      try { if (p) p.kill(); } catch {}
      resolve(error ? { error, timedOut, screen: screenWords(output), ...(code ? { code } : {}) } : { error });
    }

    function lookForRefresh() {
      refreshedTimer = setTimeout(() => {
        if (isRefreshed()) finish();
        else lookForRefresh();
      }, REFRESHED_EVERY_MS);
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
      timeout = setTimeout(() => finish('Claude took too long to answer (timed out).', { timedOut: true }), timeoutMs);
      lookForRefresh();
      // It reads for a long time beside the sessions, so they go first.
      onStarted(p, (started) => {
        try { if (started && p.pid) os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
      });
      subscriptions.push(p.onData((data) => {
        if (settled) return;
        output = (output + data).slice(-65536);
        // Not all of it: a long run redraws its spinner for an hour.
        const recent = stripTerminal(output.slice(-(data.length + TAIL_CHARS)));
        if (!confirmed) {
          if (/trust[^\r\n]*folder/i.test(recent)) trustPrompt = true;
          if (trustPrompt) {
            const selected = selectedTrustOption(stripTerminal(output));
            if (!inputTimer) {
              if (selected === 'no' && !moved) sendAfterRender('\x1b[B', 1000);
              else if (selected === 'yes') sendAfterRender('\r', moved ? 100 : 1000);
            }
            return;
          }
        }
        if (/streak/i.test(recent)) finish();
        else if (SIGN_IN.test(recent)) finish('Claude is not signed in on this computer.', { code: 'signed-out' });
      }));
      subscriptions.push(p.onExit(({ exitCode } = {}) => (exitCode === 127 // a shell that found no such program
        ? finish('Claude Code was not found on this computer.', { code: 'no-claude' })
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

/** Claude caches completed UTC days; today's activity is computed in its UI. */
function coversYesterday(cache, now) {
  const yesterday = new Date(now());
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const lastDate = cache?.stats.lastComputedDate;
  return typeof lastDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(lastDate)
    && lastDate >= yesterday.toISOString().slice(0, 10);
}

/** A cache with a later last day than the one before the run: written whole, at the end of a run. */
function hasLaterDay(cache, before) {
  const lastDate = cache?.stats.lastComputedDate;
  return typeof lastDate === 'string' && (!before || lastDate > before.stats.lastComputedDate);
}

/** run({ isRefreshed }) is not called when the cache already covers yesterday: a run could add nothing to it. */
async function refreshStatsCache(cachePath, run, now = () => new Date()) {
  const before = readStatsCache(cachePath);
  if (coversYesterday(before, now)) return { stats: before.stats, statsError: null };
  let error, code;
  const isRefreshed = () => {
    const cache = readStatsCache(cachePath);
    return coversYesterday(cache, now) || hasLaterDay(cache, before);
  };
  try { ({ error, code } = await run({ isRefreshed })); }
  catch { error = 'Claude could not be asked for them.'; }
  const after = readStatsCache(cachePath);

  if (!error) {
    if (!after) {
      error = 'Claude left no numbers that can be read.';
    } else {
      const advanced = !before || after.mtimeMs > before.mtimeMs || hasLaterDay(after, before);
      if (!coversYesterday(after, now) && !advanced) error = 'Claude counted nothing newer.';
    }
  }

  return { stats: after?.stats || before?.stats || null, statsError: error || null, ...(error && code ? { statsCode: code } : {}) };
}

module.exports = { runStatsCommand, refreshStatsCache, SHORT_RUN_MS, LONG_RUN_MS };

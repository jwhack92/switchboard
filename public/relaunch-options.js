// --- Starting a session again whose first start failed ---
// Loaded by index.html before app.js; test/relaunch.test.js loads it too.
//
// Its row stays, to be clicked again once the cause is repaired. The click has
// to do what the first start was meant to do: fork, send the first prompt, make
// the worktree. So the pending entry of the session holds what it was started
// with, in this page only: a prompt is in no file and no log. Main decides
// whether there is a conversation by now, and then none of it is done again
// (session-relaunch.js).
(function (root) {
  // Settings that say one thing together.
  const PAIRS = [['dangerouslySkipPermissions', 'permissionMode'], ['worktree', 'worktreeName']];
  // What main writes down as soon as the terminal runs. Written twice, a plan
  // item would name the session twice, and a move to another project be undone.
  const FILED = ['projectId', 'trackId', 'planItem', 'scheduleId', 'scheduleRunId', 'goesOnFrom'];

  /** settings() gives the options the settings alone would have given. */
  function remember(options, settings) {
    return { options: { ...options }, settings: Promise.resolve().then(settings).catch(() => ({})) };
  }

  /** The terminal of the first start ran, if only for a moment. */
  function started(launch) {
    for (const key of FILED) delete launch.options[key];
    // Main would file a fork without a project under the one of its source.
    if (launch.options.forkFrom) launch.options.filed = true;
  }

  /** Chosen in the Resume dialog: from now on that is its choice, and not the one of the first start. settings: a promise of what the settings give. */
  function chose(launch, chosen, settings) {
    if (!launch || !Object.keys(launch.options).length) return;
    Object.assign(launch.options, chosen);
    launch.settings = settings.catch(() => ({}));
  }

  // One form leaves a setting out where the other says it is off.
  const meaning = (key, value) => (key === 'mcpEmulation' ? value !== false : value || '');

  /**
   * The options for the next start.
   *   now      what the settings give today
   *   chosen   what the user has just chosen in the dialog, or null
   * What was chosen for the first start stays. What only came from the settings
   * is taken from them again: they may be what was repaired.
   */
  async function again(launch, now, chosen) {
    if (!launch || !Object.keys(launch.options).length || chosen?.hasTranscript) return chosen || now;
    const first = launch.options;
    if (chosen) return { ...first, ...chosen, relaunch: true };
    const then = await launch.settings;
    const options = {};
    for (const key of new Set([...Object.keys(first), ...Object.keys(now)])) {
      const together = PAIRS.find((pair) => pair.includes(key)) || [key];
      const fromSettings = together.every((k) => meaning(k, first[k]) === meaning(k, then[k]));
      const value = (fromSettings ? now : first)[key];
      if (value !== undefined) options[key] = value;
    }
    return { ...options, relaunch: true };
  }

  const api = { remember, started, chose, again };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RelaunchOptions = api;
})(typeof window !== 'undefined' ? window : globalThis);

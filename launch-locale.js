'use strict';
// launch-locale.js: Git for Windows' own name for the user's locale, without a
// start of the app waiting for it.
//
// The answer of locale.exe is kept in a small file with the path, time and size
// of that locale.exe. A start uses the kept answer; the program itself is asked
// off the main thread once the app is up, for this run's later launches and for
// the next start. With no kept answer pty-env.js names the locale from Intl.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execOffMain } = require('./exec-off-main');

/** Beside switchboard.db (db.js), so an isolated copy of the app keeps its own. */
function localeFile(env = process.env) {
  const dir = env.SWITCHBOARD_DATA_DIR ? path.resolve(env.SWITCHBOARD_DATA_DIR) : path.join(os.homedir(), '.switchboard');
  return path.join(dir, 'launch-locale.json');
}

/** What the kept answer belongs to: another Git, or an updated one, is asked again. Null when locale.exe is not there. */
function stampOf(exe, fsLike) {
  try {
    const { mtimeMs, size } = fsLike.statSync(exe);
    return { exe, mtimeMs, size };
  } catch {
    return null;
  }
}

/** The kept answer for this locale.exe, or null. Never throws. */
function readLocale(exe, { fs: fsLike = fs, file = localeFile() } = {}) {
  const stamp = stampOf(exe, fsLike);
  if (!stamp) return null;
  try {
    const kept = JSON.parse(fsLike.readFileSync(file, 'utf8'));
    const same = kept.exe === stamp.exe && kept.mtimeMs === stamp.mtimeMs && kept.size === stamp.size;
    return same && typeof kept.locale === 'string' && kept.locale ? kept.locale : null;
  } catch {
    return null;
  }
}

/** Asks locale.exe off the main thread and keeps the answer. The promise gives it; it rejects when there is none, and the kept one stays. */
async function refreshLocale(exe, { fs: fsLike = fs, file = localeFile(), exec = execOffMain } = {}) {
  const stamp = stampOf(exe, fsLike);
  if (!stamp) throw new Error('no locale.exe at ' + exe);
  const locale = String(await exec(exe, ['-uU'])).trim();
  if (!locale) throw new Error('locale.exe gave no name');
  if (readLocale(exe, { fs: fsLike, file }) !== locale) {
    const tmp = file + '.' + process.pid + '.tmp';
    fsLike.writeFileSync(tmp, JSON.stringify({ ...stamp, locale }));
    fsLike.renameSync(tmp, file);
  }
  return locale;
}

/**
 * Asks once the start is over, 5 s from now, and hands apply() the facts
 * (windowsEnvFacts) with the answer in them. Nothing to do off Windows, without
 * Git, or when the user set a locale: then the facts name no localeExe.
 */
function renewLocaleAfterStart(facts, { apply, log, refresh = refreshLocale, setTimer = setTimeout }) {
  if (!facts || !facts.localeExe) return;
  setTimer(async () => {
    try {
      const locale = await refresh(facts.localeExe);
      apply({ ...facts, locale });
      log.info(`[launch-env] git locale=${locale} was=${facts.locale || 'not kept'}`);
    } catch (err) {
      log.warn('[launch-env] git locale not renewed: ' + err.message);
    }
  }, 5000);
}

module.exports = { localeFile, readLocale, refreshLocale, renewLocaleAfterStart };

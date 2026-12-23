'use strict';
// pull-checks-read.js: how a pull request stands, asked of the user's own `gh`
// (https://cli.github.com). The app reads no token and makes no request.
//
// gh is told with --jq to print only numbers, times, states and the names of the
// checks: titles, comments and reviews never come into this process. The names are
// the one text from GitHub, so they are cut to letters and a few signs (nameOf):
// one can end up at the prompt of a session, and anybody who can open a pull
// request with a workflow can choose one.
//
// The address comes from a transcript. Only github.com is asked: with
// GH_ENTERPRISE_TOKEN set, gh would send that to whatever host the address names.

const path = require('path');
const { findExecutable } = require('./launch-plan');
const { linkOf } = require('./public/pull-requests');

const FIELDS = 'state,isDraft,headRefOid,headRefName,headRepositoryOwner,reviewDecision,author,statusCheckRollup,comments,reviews';
// No quotation marks in it: it is an argument, and Windows has its own rules for those.
const JQ = '{state,isDraft,reviewDecision,head:.headRefOid,branch:.headRefName,owner:.headRepositoryOwner.login,author:.author.login,'
  + 'checks:[.statusCheckRollup[]?|{name:(.name//.context),flow:.workflowName,status,conclusion,state,at:.startedAt}],'
  + 'comments:[.comments[]?|select(.viewerDidAuthor|not)|.createdAt],'
  + 'reviews:[.reviews[]?|{by:.author.login,state,at:.submittedAt}]}';
const NAME_MAX = 60;
const NAMES_MAX = 5;

/** { url, number, repo } when this is a pull request that can be asked for, or null. */
function askable(url) {
  const link = linkOf(url);
  return link && /^https:\/\/github\.com\//i.test(url) && /^[\w.-]+\/[\w.-]+$/.test(link.repo) ? link : null;
}

const argsFor = ({ number, repo }) => ['pr', 'view', String(number), '--repo', `github.com/${repo}`, '--json', FIELDS, '--jq', JQ];

/** gh by its full path, or null. Never one of the folder the app runs in. */
function findGh({ platform = process.platform, env = process.env, fs = require('fs') } = {}) {
  if (platform === 'win32') {
    const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH');
    return findExecutable('gh', { PATH: env[pathKey], PATHEXT: '.COM;.EXE' }, fs)?.path || null;
  }
  // An app started from the Dock has a short PATH.
  const folders = [...String(env.PATH || '').split(':'), ...(platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : [])];
  for (const folder of folders) {
    if (!path.posix.isAbsolute(folder)) continue;
    const file = path.posix.join(folder, 'gh');
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch { /* not in this one */ }
  }
  return null;
}

/** The name of a check as plain text: one line, no quotes, nothing a prompt would take for a command, a file or markup. */
function nameOf(value) {
  const text = String(value ?? '').slice(0, 500).replace(/[^\p{L}\p{N} ()[\].,:_+#=/-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const letters = [...text];
  return letters.length <= NAME_MAX ? text : letters.slice(0, NAME_MAX - 1).join('').trimEnd() + '…';
}

/** A name of Git or GitHub as it is, or '' when it is none. */
const plainOf = (value) => (typeof value === 'string' && value.length <= 255 && !/[\p{Cc}\s]/u.test(value) ? value : '');

const PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const FAILED = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);

/** When a run began. One that has yet to begin is the newest: gh gives it the year 1. */
const beganAt = ({ at, status }) => {
  const ms = Date.parse(at);
  return ms > 0 ? ms : status && status !== 'COMPLETED' ? Infinity : 0;
};

/** The newest run of each check: one that was started again is there twice. */
function newestOf(checks) {
  const newest = new Map();
  for (const check of checks) {
    const key = JSON.stringify([check.flow, check.name]);
    const had = newest.get(key);
    if (!had || beganAt(check) >= beganAt(had)) newest.set(key, check);
  }
  return [...newest.values()];
}

const wordOf = (check) => check.conclusion || check.state || check.status;
/** Those of gh's list that failed, each as gh has it. */
const failedOf = (list) => newestOf(list).filter((check) => FAILED.has(wordOf(check)));

function checksOf(list) {
  const said = newestOf(list).map((check) => {
    const word = wordOf(check);
    return { name: check.name, as: FAILED.has(word) ? 'failed' : PASSED.has(word) ? 'passed' : 'running' };
  });
  const failed = said.filter((check) => check.as === 'failed').map((check) => nameOf(check.name) || 'without a name');
  return {
    checks: failed.length ? 'failed' : said.some((check) => check.as === 'running') ? 'running' : said.length ? 'passed' : '',
    failed: failed.slice(0, NAMES_MAX), more: Math.max(0, failed.length - NAMES_MAX),
  };
}

/** GitHub gives no decision where no review is required: then the last word of each reviewer counts. */
function changesAsked(decision, reviews) {
  if (decision) return decision === 'CHANGES_REQUESTED';
  const last = new Map();
  for (const { by, state } of reviews) if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(state)) last.set(by, state);
  return [...last.values()].includes('CHANGES_REQUESTED');
}

/**
 * What gh printed, as { state, checks, failed, more, changes, head, branch, owner, said }. Throws when it is something else.
 *   state   'open', 'draft', 'merged' or 'closed'
 *   checks  'failed', 'running', 'passed', or '' without any; failed: their names, more: how many are left out
 *   branch, owner   of the head, as GitHub has them: to compare, not to show (worktree-pulls.js)
 *   said    when others commented or reviewed, in ms
 */
function standOf(text) {
  const answer = JSON.parse(text);
  const list = (value) => (Array.isArray(value) ? value.filter(Boolean) : []);
  const state = { OPEN: answer?.isDraft === true ? 'draft' : 'open', MERGED: 'merged', CLOSED: 'closed' }[answer?.state];
  if (!state) throw new Error('not the state of a pull request');
  const reviews = list(answer.reviews);
  return {
    state, ...checksOf(list(answer.checks)), changes: changesAsked(answer.reviewDecision, reviews),
    head: /^[0-9a-f]{40,64}$/.test(answer.head) ? answer.head : '',
    branch: plainOf(answer.branch), owner: plainOf(answer.owner),
    // An answer to a review comment is a review too, by whoever opened the pull request.
    said: [...list(answer.comments), ...reviews.filter((one) => one.by !== answer.author).map((one) => one.at)]
      .map((at) => Date.parse(at)).filter(Number.isFinite).sort((a, b) => a - b).slice(-200),
  };
}

/** Why gh gave no answer: 'none', 'signedOut', 'many', 'old', 'gone' (this pull request alone), or 'failed'. */
function troubleOf(err, stderr) {
  if (err.code === 'ENOENT') return 'none';
  if (/rate limit|HTTP 429|abuse detection|submitted too quickly/i.test(stderr)) return 'many';
  if (err.code === 4 || /HTTP 401|bad credentials|gh auth login/i.test(stderr)) return 'signedOut';
  if (/unknown json field|unknown flag/i.test(stderr)) return 'old';
  if (/could not resolve to a|HTTP 40[34]|SAML/i.test(stderr)) return 'gone';
  return 'failed';
}

module.exports = { askable, argsFor, failedOf, findGh, nameOf, standOf, troubleOf };

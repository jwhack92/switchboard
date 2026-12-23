'use strict';
// pull-log.js: what the failed checks of a pull request said, asked of the user's own
// gh when somebody opens it, and kept nowhere.
//
// gh names the checks and their jobs, and "gh run view --log-failed" prints the steps
// of one that failed. Only a job of GitHub Actions in the repository of the pull
// request has a log there. Everything in it was written by programs that run what the
// branch says: it is text to show, without escape sequences, and never more.
//
//   read(url) → { checks: [{ name, steps: [{ name, text }], part, why }], more }
//     part: the lines around the failure, for a message to the session

const { askable, failedOf, nameOf } = require('./pull-checks-read');
const { asText } = require('./git-commit');
const { createGh } = require('./gh-run');

const CHECKS_MAX = 5;
const LOG_BYTES = 8 * 1024 * 1024;
const LOG_TIMEOUT_MS = 60_000;
const SHOWN_MAX = 200_000; // characters of one check
const PART_MAX = 3000;   // and of the part for a message
const PART_ROWS = 30;
const LINE_MAX = 500;
const JQ = '[.statusCheckRollup[]?|{name:(.name//.context),flow:.workflowName,status,conclusion,state,at:.startedAt,link:(.detailsUrl//.targetUrl)}]';
const JOB = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/\d+\/job\/(\d+)(?:[/?#]|$)/i;
const STAMP = /^\ufeff?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z ?/;
// How the programs of most languages say that something failed.
const FAILURE = /^##\[error\]|^\s*(?:not ok\b|FAIL(?:ED|URE)?\b|✖|✗|✘|×|E {3})|\b\w*(?:Error|Exception)\b:|\berror(?:\[\w+\])?:|\berror TS\d+|\bpanicked at\b|^Traceback /;

/** The number of the job a check ran as, when it is one of this repository, or ''. */
function jobOf(link, repo) {
  const found = typeof link === 'string' && JOB.exec(link);
  return found && found[1].toLowerCase() === repo.toLowerCase() ? found[2] : '';
}

/** What gh printed, "job, tab, step, tab, time and text", as { step, text } of each line. */
function linesOf(stdout) {
  let step = '';
  return stdout.split('\n').map((line) => {
    const [, named, ...rest] = line.split('\t');
    if (!rest.length) return { step, text: line }; // of the line before it
    step = named;
    return { step, text: rest.join('\t').replace(STAMP, '') };
  });
}

/**
 * At most `most` characters and `rows` lines of these: from a little before the first
 * failure, and up to the last one. What is left out is said.
 */
function around(lines, most, rows = Infinity) {
  if (lines.length <= rows && lines.reduce((sum, line) => sum + line.length + 1, 0) <= most) return lines.join('\n');
  const at = lines.map((line, i) => (FAILURE.test(line) ? i : -1)).filter((i) => i >= 0);
  const last = Math.min(lines.length, (at.at(-1) ?? lines.length - 1) + 4);
  /** How many lines fit, from `from` on (by 1) or before it (by -1), up to `until`. */
  const fit = (from, by, until, room, left) => {
    let n = 0;
    for (let i = from; i !== until && left > 0; i += by, left -= 1, n += 1) {
      room -= lines[by > 0 ? i : i - 1].length + 1;
      if (room < 0) break;
    }
    return n;
  };
  const tail = last - fit(last, -1, 0, most * 0.4, rows * 0.4);
  const start = Math.min(Math.max(0, (at[0] ?? tail) - 5), tail);
  const head = start + fit(start, 1, tail, most * 0.6, Math.ceil(rows * 0.6));
  const gap = (n) => (n > 0 ? [`[${n} ${n === 1 ? 'line' : 'lines'} left out]`] : []);
  return [...gap(start), ...lines.slice(start, head), ...gap(tail - head), ...lines.slice(tail, last), ...gap(lines.length - last)].join('\n');
}

const short = (line) => (line.length > LINE_MAX ? `${line.slice(0, LINE_MAX)}…` : line);
/** Without what turns the direction of a line, or is not seen, and with one sign for the end of a line. */
const plain = (text) => asText(text).replace(/\p{Cf}/gu, '').replace(/[\x85\u2028\u2029]/g, ' ');

/** { steps, part } of the output of gh. checks: how many share the message. */
function readLog(stdout, checks = 1) {
  const groups = [];
  for (const { step, text } of linesOf(stdout)) {
    if (groups.at(-1)?.step !== step) groups.push({ step, lines: [] });
    groups.at(-1).lines.push(text);
  }
  const steps = groups.map(({ step, lines }) => ({ name: nameOf(step), lines: plain(lines.join('\n')).split('\n') })).filter(({ lines }) => lines.some((line) => line.trim()));
  const share = (most) => Math.floor(most / Math.max(1, steps.length));
  return {
    steps: steps.map(({ name, lines }) => ({ name, text: around(lines, share(SHOWN_MAX)) })),
    // The marks of GitHub are for its own page.
    part: steps.map(({ name, lines }) => [name && `Step: ${name}`, around(lines.filter((line) => !/^##\[(?:group|endgroup)\]/.test(line)).map(short), share(PART_MAX / checks), Math.max(6, share(PART_ROWS / checks)))].filter(Boolean).join('\n')).join('\n'),
  };
}

const WHY = {
  elsewhere: 'This check did not run in GitHub Actions, so gh has no log of it. The page of the pull request leads to it.',
  empty: 'GitHub has no log of a failed step for it: it was canceled, or it failed before its first step.',
  old: 'GitHub does not have this log any more.',
  runs: 'GitHub gives the log once the whole run has ended.',
};

function createPullLog({ log, gh = createGh() }) {
  async function logOf(job, repo, checks) {
    try {
      const { stdout, cut } = await gh(['run', 'view', '--repo', `github.com/${repo}`, '--job', job, '--log-failed'], { timeout: LOG_TIMEOUT_MS, maxBytes: LOG_BYTES });
      const read = readLog(stdout, checks);
      if (!read.steps.length) return { steps: [], part: '', why: WHY.empty };
      return { ...read, why: cut ? 'The log is longer than 8 MB. This is from its beginning.' : '' };
    } catch (err) {
      log.info(`[pull-log] no log (${err.kind || err.name})`);
      const said = err.said || '';
      const why = /still in progress|is in progress/i.test(said) ? WHY.runs : /HTTP 410|log not found/i.test(said) ? WHY.old : `The log could not be read. ${err.message}`;
      return { steps: [], part: '', why };
    }
  }

  async function read(url) {
    const link = askable(url);
    if (!link) throw new Error('This is not a pull request on github.com.');
    const { repo } = link;
    const { stdout } = await gh(['pr', 'view', String(link.number), '--repo', `github.com/${repo}`, '--json', 'statusCheckRollup', '--jq', JQ]);
    const failed = failedOf(JSON.parse(stdout));
    const checks = await Promise.all(failed.slice(0, CHECKS_MAX).map(async (check) => {
      const job = jobOf(check.link, repo);
      return { name: nameOf(check.name) || 'without a name', ...(job ? await logOf(job, repo, Math.min(failed.length, CHECKS_MAX)) : { steps: [], part: '', why: WHY.elsewhere }) };
    }));
    return { checks, more: Math.max(0, failed.length - CHECKS_MAX) };
  }

  return { read };
}

module.exports = { createPullLog, readLog, around, jobOf };

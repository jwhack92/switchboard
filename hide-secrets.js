'use strict';
// Text that leaves the app's own window (a notification stays in the system's
// list, and shows on a locked screen) without what looks like a secret.
// It rather hides too much than too little: the session itself shows the rest.

const HIDDEN = '[hidden]';
const LONGEST = 500; // of the text looked at, unless more is asked for; what is shown is mostly far shorter

const NAMES = 'password|passwd|passphrase|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credentials?';
const KNOWN = [
  // -----BEGIN ... KEY-----, with whatever follows
  [/-----BEGIN [\s\S]*/g, HIDDEN],
  // https://name:word@host
  [/(\b[a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/@]+@/gi, `$1${HIDDEN}@`],
  [/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, `$1 ${HIDDEN}`],
  // The usual prefixes: Anthropic, OpenAI and Stripe, GitHub, GitLab, Slack, AWS, Google, npm, and a JWT
  [/\b(?:[sprw]k[-_]|gh[a-z]_|github_pat_|glpat-|xox[a-z]-|xapp-|npm_|whsec_)[\w-]{8,}/g, HIDDEN],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{12,}/g, HIDDEN],
  [/\bAIza[\w-]{20,}/g, HIDDEN],
  [/\beyJ[\w-]{8,}(?:\.[\w-]+)*/g, HIDDEN],
  // PASSWORD=..., "apiKey": "...", --token ..., password is ...
  [new RegExp(`((?:${NAMES})[\\w.-]{0,40}["']?\\s*[:=]\\s*)("[^"]*"?|'[^']*'?|\\S+)`, 'gi'), `$1${HIDDEN}`],
  [new RegExp(`(--?(?:[\\w-]{0,40}-)?(?:${NAMES})\\s+)\\S+`, 'gi'), `$1${HIDDEN}`],
  [new RegExp(`\\b((?:${NAMES})\\s+is\\s+)\\S+`, 'gi'), `$1${HIDDEN}`],
];

/** Digits and letters in turn, as no word or name has them. */
function looksRandom(run) {
  if (/^[0-9a-f]{32,}$/i.test(run)) return true;
  const changes = run.match(/\d(?=\D)|\D(?=\d)/g) || [];
  return changes.length >= 4 && /[a-z]/i.test(run);
}

function hidden(text) {
  let out = text;
  for (const [pattern, instead] of KNOWN) out = out.replace(pattern, instead);
  return out.replace(/[A-Za-z0-9_+=]{20,}/g, (run) => (looksRandom(run) ? HIDDEN : run));
}

const hideSecrets = (text, longest = LONGEST) => hidden(String(text ?? '').slice(0, longest));

/** Whether anything in the whole text looks like one: such a text stays on this computer (settings-carry.js). */
const hasSecret = (text) => hidden(String(text ?? '')) !== String(text ?? '');

module.exports = { hideSecrets, hasSecret };

'use strict';
// own-claude.js: what the parts of the app that run Claude Code for themselves have in common: a question
// to the notes (ask-notes-answer.js) and the text of where a session stands (card-texts.js).
//
//   flagsFor()        the flags of a run without a terminal: no transcript, no settings, no other servers, no commands
//   launcher()        how the program is started here
//   troubleOf()       what the words of an error are about
//   createSpent()     what each answer of one process cost, for own-use.js

const path = require('path');
const { limitOf } = require('./session-limit');
const { weightsFor, weightedTokens, estimateUsd } = require('./token-prices');

const LOGIN = /not logged in|\/login\b|invalid api key|oauth token|authentication[ _](?:error|failed)/i;

/** What a flag with any number of names after it needs, such as --tools, comes behind these. */
const flagsFor = ({ model, effort, rules }) => [
  '-p', '--model', model, '--effort', effort,
  '--input-format', 'stream-json', '--output-format', 'stream-json',
  '--verbose', // the output format above is refused without it
  '--no-session-persistence', '--restricted', '--strict-mcp-config', '--disable-slash-commands',
  '--system-prompt', rules,
];

// For its environment. Without these the CLAUDE.md files of the user could go into every one of these runs.
const WITHOUT_NOTES = { CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };

/** launch(args) → { file, args, verbatim }, or { error }. planClaude(args): on Windows, how one is started that is no program (launch-plan.js). */
const launcher = ({ claudeProgram, planClaude = null }) => (args) => {
  const file = claudeProgram();
  if (path.isAbsolute(file)) return { file, args };
  // A bare name would first be looked for in the folder it is started in.
  const plan = planClaude ? planClaude(args) : { how: 'none' };
  return plan.how === 'none' ? { error: 'Claude Code was not found on this computer.' } : plan;
};

/** One message for its stdin. */
const asInput = (text) => JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n';

/** { isLimit, isLogin }: what the words of an error are about. */
function troubleOf(words, error) {
  const isLimit = !!limitOf({ type: 'assistant', isApiErrorMessage: true, error, timestamp: new Date().toISOString(), message: { content: words } });
  return { isLimit, isLogin: !isLimit && (error === 'authentication_failed' || LOGIN.test(words)) };
}

// Claude Code puts the file behind an "@name" in a prompt into the conversation. In a text it is given it is only text.
const JOINER = '\u2060';
const harmless = (text) => text.replace(/@/g, '@' + JOINER);

const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
const LETTERS = 4; // of a token, about
const NOTHING = { input: 0, cached: 0, written: 0, output: 0 };
const tokensOf = (usage) => ({
  input: count(usage?.input_tokens), cached: count(usage?.cache_read_input_tokens),
  written: count(usage?.cache_creation_input_tokens), output: count(usage?.output_tokens),
});

/**
 * What one process has spent, answer by answer. Its result lines have the tokens of their answer, and what the
 * process has cost since it began: the difference is what this one cost.
 *   heard(event)   every line it says
 *   result(event)  the line that ends an answer → { model, input, cached, written, output, usd }
 *   lost(sent, said)  an answer that was ended before that line: its tokens as far as they were told, else about what
 *                  `sent` characters are, and at least about the `said` ones that came; null when nothing is known of
 *                  what was sent. usd: at list price, null when the model has none here
 */
function createSpent(model) {
  let sofar = 0;
  let open = new Map(); // id of a message → its tokens; the same message comes in several lines
  let streamed = null;  // the id of the one that comes in pieces now
  const told = (id, tokens) => open.set(id, { ...tokens, output: Math.max(tokens.output, open.get(id)?.output || 0) });

  return {
    heard(event) {
      const usage = event?.type === 'assistant' && event.message?.usage;
      if (usage) told(event.message.id || open.size, tokensOf(usage));
      // With the pieces its input is known before the first word, and its output with the last one.
      const piece = event?.type === 'stream_event' && event.event;
      if (piece?.type === 'message_start' && piece.message?.usage) told(streamed = piece.message.id || open.size, tokensOf(piece.message.usage));
      else if (piece?.type === 'message_delta' && piece.usage && open.has(streamed)) told(streamed, { ...open.get(streamed), output: count(piece.usage.output_tokens) });
    },
    result(event) {
      const total = count(event.total_cost_usd);
      const usd = total >= sofar ? total - sofar : total;
      if (total) sofar = total; // one that crashed can say nothing
      open = new Map();
      return { model, ...tokensOf(event.usage), usd };
    },
    lost(sent = 0, said = 0) {
      if (!open.size && sent) open.set('', { ...NOTHING, input: Math.ceil(sent / LETTERS) });
      if (!open.size) return null;
      const sum = { ...NOTHING };
      for (const one of open.values()) for (const name of Object.keys(sum)) sum[name] += one[name];
      sum.output = Math.max(sum.output, Math.ceil(said / LETTERS));
      open = new Map();
      const weights = weightsFor(model);
      const usd = estimateUsd(weightedTokens({ input: sum.input, output: sum.output, cache_read: sum.cached, cache_write_5m: sum.written }, weights), weights);
      sofar += usd || 0;
      return { model, ...sum, usd };
    },
  };
}

module.exports = { flagsFor, WITHOUT_NOTES, launcher, asInput, troubleOf, harmless, JOINER, createSpent };

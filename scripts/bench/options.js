'use strict';

// The options of the bench. Pure.

/** How much data there is, how the run goes, and where things are. */
const DEFAULTS = Object.freeze({
  projects: 25, transcripts: 1200, big: 3, bigMb: 60, subagents: 300, memories: 300, sessions: 8, printing: 4, writing: 4, printEvery: 16,
  runs: 3, workSeconds: 30, idleSeconds: 20,
  app: null, json: null, profile: null, only: null, switches: null,
});

const PATHS = new Set(['app', 'json', 'profile']);
/**
 * --only: the sessions alone, after one start, for a change to the terminals, which wants many runs; typing
 * beside busy sessions, one on screen and all in the grid; what the grid costs beside that (grid-more.js); or what holds the main process up (main-thread.js).
 */
const ONLY = ['sessions', 'grid', 'window', 'main'];
const MAY_BE_ZERO = new Set(['big', 'subagents', 'memories', 'printing', 'writing']);

/** Transcripts the run changes, and those that a search for the rare word finds. */
const CHANGED = 5;
const RARE = 7;

const flagOf = (name) => `--${name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}`;

function parseOptions(argv) {
  const names = new Map(Object.keys(DEFAULTS).map((name) => [flagOf(name), name]));
  const options = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    const name = names.get(flag);
    if (!name) throw new Error(`unknown option ${flag}. There are: ${[...names.keys()].join(' ')}`);
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (PATHS.has(name) || name === 'switches') { options[name] = value; continue; }
    if (name === 'only') {
      if (!ONLY.includes(value)) throw new Error(`${flag} can be: ${ONLY.join(', ')}`);
      options.only = value;
      continue;
    }
    if (!/^\d+$/.test(value)) throw new Error(`${flag} needs a whole number, not "${value}"`);
    options[name] = Number(value);
    if (options[name] < 1 && !MAY_BE_ZERO.has(name)) throw new Error(`${flag} has to be at least 1`);
  }
  if (['grid', 'window'].includes(options.only) && options.printing >= options.sessions) throw new Error(`--only ${options.only} needs a session that does not print: --sessions has to be more than --printing`);
  if (options.printing > options.sessions) throw new Error('--printing can be not more than --sessions');
  if (options.writing > options.sessions) throw new Error('--writing can be not more than --sessions');
  const needed = options.big + options.sessions + CHANGED + RARE;
  if (options.transcripts < needed) throw new Error(`--transcripts has to be at least ${needed} with these options`);
  return options;
}

module.exports = { DEFAULTS, CHANGED, RARE, parseOptions };

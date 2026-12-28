'use strict';
// settings-carry-rules.js: which settings go to another computer (settings-carry.js), what a
// value of each may be, how it is said, and which ones take away a protection. A value in a
// file is untrusted: what has no rule here is never written.
//
// A new global setting (SETTING_DEFAULTS in main.js) goes into SETTINGS, LOOKS or STAYS;
// test/settings-carry.test.js fails for one that is in none.

const { PERMISSION_MODES, fieldsFor } = require('./public/session-config');
const { hasSecret } = require('./hide-secrets');

const VERSION = 1;
const PARTS = [
  { id: 'settings', name: 'Settings' },
  { id: 'looks', name: 'Looks' },
  { id: 'keys', name: 'Keys' },
  { id: 'prompts', name: 'Saved prompts' },
  { id: 'groups', name: 'Groups of folders', paths: true },
  { id: 'stars', name: 'Stars, colors and order of the folders', paths: true },
  { id: 'folders', name: 'Folder settings', paths: true },
  { id: 'schedules', name: 'Scheduled tasks', paths: true },
];
// Said in the dialog of an export, whatever is chosen.
const NEVER = [
  'Passwords, tokens and whatever else looks like one, with the prompt, task or setting it is in',
  'Values of environment variables',
  'Sessions and their transcripts, start sets, and what waits to be sent to a session',
  'Places that belong to this computer: where new folders are looked for, knowledge folders and how they are asked, hidden folders, windows',
  'The editor that files open in, and how the lists show and search the sessions',
  'Handoff limits, projects with their tracks, and which tasks of a folder may run',
];

// Characters nobody sees, or that turn the order of a text round.
const UNSEEN = /[\p{Cc}\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/u;
const isLine = (value, max) => typeof value === 'string' && value.length <= max && !UNSEEN.test(value);

const onOff = (label) => ({ label, ok: (value) => typeof value === 'boolean', say: (value) => (value ? 'On' : 'Off') });
const oneOf = (label, names) => ({ label, ok: (value) => typeof value === 'string' && Object.hasOwn(names, value), say: (value) => names[value] });
const number = (label, min, max, whole = true, unit = '') => ({ label, ok: (value) => typeof value === 'number' && value >= min && value <= max && (!whole || Number.isInteger(value)), say: (value) => `${value}${unit}` });
const line = (label, max, more) => ({ label, ok: (value) => isLine(value, max), say: (value) => value || 'empty', ...more });

// --- What takes away a protection. risk(value, here): a sentence, or null ---

const SKIP = 'skip';
const RANK = { plan: 0, acceptEdits: 2, auto: 2, bypassPermissions: 3, [SKIP]: 3 };
const rank = (mode) => RANK[mode] ?? 1;
const MODE_RISKS = {
  [SKIP]: 'Claude does everything without asking: all permission checks are skipped.',
  bypassPermissions: 'Claude does everything without asking.',
  acceptEdits: 'Claude changes files without asking.',
  auto: 'Claude does routine work without asking.',
};
const modeRisk = (mode, here) => MODE_RISKS[mode] || (rank(mode) > rank(here) ? 'Claude may do more than it may here now.' : null);
const listOf = (dirs) => String(dirs || '').split(',').map((dir) => dir.trim()).filter(Boolean);

/** The permission mode is one choice over two names in the row. */
const permission = {
  label: 'Permission mode', names: ['permissionMode', 'dangerouslySkipPermissions'],
  ok: (value) => value === SKIP || PERMISSION_MODES.some((mode) => mode.value === value),
  say: (value) => (value === SKIP ? 'Skip permissions (--dangerously-skip-permissions)' : PERMISSION_MODES.find((mode) => mode.value === value)?.label || 'Default'),
  from: (row) => (row.dangerouslySkipPermissions === true ? SKIP : row.permissionMode ?? null),
  to: (value) => ({ permissionMode: value === SKIP ? null : value, dangerouslySkipPermissions: value === SKIP }),
  risk: modeRisk,
};
// Those of a session: in the global settings and in those of a folder.
const FOLDER = {
  permissionMode: permission,
  worktree: { ...onOff('Worktree'), risk: (on, here) => (!on && here === true ? 'New sessions work in your own files, not in a worktree apart from them.' : null) },
  worktreeName: line('Worktree name', 200, { ok: (value) => isLine(value, 200) && !value.startsWith('-') }),
  chrome: { ...onOff('Chrome'), risk: (on) => (on ? 'Claude may use the Chrome browser.' : null) },
  addDirs: line('Additional folders', 8000, { risk: (dirs, here) => (listOf(dirs).some((dir) => !listOf(here).includes(dir)) ? 'Claude may work in more folders.' : null) }),
  preLaunchCmd: line('Pre-launch command', 4000, {
    risk: (command) => (command ? 'This command runs before every new session.' : 'The command that stands before claude here goes away.'),
  }),
};
/** One that Electron takes from the system (public/from-anywhere.js). */
const KEY = {
  ok: (value) => value === '' || /^(?:(?:Ctrl|Alt|Option|Shift|Cmd|Super)\+){2,4}[A-Za-z0-9]{1,12}$|^(?:(?:Ctrl|Alt|Option|Shift|Cmd|Super)\+)*F(?:1[3-9]|2[0-4])$/.test(value), say: (value) => value || 'Off',
};
const SETTINGS = {
  ...FOLDER,
  mcpEmulation: onOff('IDE emulation'),
  connectAgain: { ...onOff('Connect again by itself'), risk: (on) => (on ? 'After a restart /mcp reconnect ide is typed into sessions without you.' : null) },
  notifyNeedsYou: onOff('Notify when a session needs you'),
  notifyFinished: onOff('Notify when a session finishes'),
  questionSound: onOff('Sound when a session needs you'),
  taskbarCount: onOff('Count on the taskbar button'),
  planNotice: onOff('Note when a limit will be met early'),
  riseNotice: onOff('Note when a limit rises fast'),
  pullChecks: { ...onOff('State of pull requests'), risk: (on) => (on ? 'GitHub is asked about the pull requests of your sessions, with your own sign-in.' : null) },
  everywhereKey: line('Key that works everywhere', 60, KEY),
  answerKey: line('Key for a small answer window', 60, KEY),
  trayIcon: onOff('Icon in the notification area'),
  cardTexts: { ...onOff('Write where each session stands'), risk: (on) => (on ? 'Claude Haiku reads the last words of your sessions, which uses a little of your usage.' : null) },
  cardTextModel: oneOf('Model that writes where a session stands', { 'claude-haiku-5-5': 'Haiku 5.5', 'claude-sonnet-5-6': 'Sonnet 5.6' }),
  speakReplies: oneOf('Speak replies', { off: 'Off', focused: 'Session on screen' }),
  speakAlerts: onOff('Speak alerts'),
  speechVoice: line('Voice', 200, { say: (value) => value || 'System default' }),
  speechRate: number('Speech speed', 0.5, 3, false),
  speechWindowSec: number('Longest spoken reply', 5, 300, true, ' seconds'),
  restoreOnStartup: oneOf('Reopen last sessions at startup', { ask: 'Ask', auto: 'Automatically', off: 'Off' }),
  askBeforeQuit: { ...onOff('Ask before quitting'), risk: (on) => (on ? null : 'Quitting stops running work without a question.') },
  goOnAfterLimit: { ...onOff('Go on by itself after a usage limit'), risk: (on) => (on ? 'Sessions that a usage limit stopped go on without you.' : null) },
  keepAwake: onOff('Keep the computer awake while a session works'),
  visibleSessionCount: number('Sessions shown for each folder', 1, 100),
  sessionMaxAgeDays: number('Days a session is shown', 1, 365, true, ' days'),
  sidebarStrip: onOff('Open sessions in the closed sidebar'),
  keepCopiesGb: { ...number('Space for copies of sessions', 0.5, 50, false, ' GB'), ok: (gb) => gb === 0 || (typeof gb === 'number' && gb >= 0.5 && gb <= 50), risk: (gb, here) => (gb === 0 ? 'No new copies of sessions are made.' : gb < here ? 'Fewer copies of sessions are kept: the oldest are deleted.' : null) },
  shellProfile: line('Shell', 100, { say: (value) => (value === 'auto' ? 'Auto' : value) }),
};
const LOOKS = {
  look: oneOf('Look', { dark: 'Dark', light: 'Light', system: 'As the system says' }),
  uiScale: number('Text size', 0.5, 3, false),
  readingSize: number('Text size in files and messages', 60, 250, true, '%'),
  // The list of public/terminal-themes.js. The page ignores any other, and a restart shows a third one.
  terminalTheme: oneOf('Terminal theme', {
    switchboard: 'Switchboard', switchboardNeutral: 'Switchboard Neutral', switchboardLight: 'Switchboard Light', ghostty: 'Ghostty', tokyoNight: 'Tokyo Night',
    catppuccinMocha: 'Catppuccin Mocha', dracula: 'Dracula', nord: 'Nord', solarizedDark: 'Solarized Dark',
  }),
  terminalFontSize: number('Terminal font size', 8, 32, true, ' px'),
  terminalLineHeight: number('Terminal line height', 1, 1.6, false),
  terminalFontFamily: line('Terminal font', 500, { say: (value) => value || 'the built-in list' }),
};
// Of this computer. dangerouslySkipPermissions goes with permissionMode. That sessions go on unseen is decided on each,
// and so is updateAtStart: it is about the folder that the app runs from.
const STAYS = ['updateAtStart', 'projectBaseDir', 'sidebarWidth', 'startSetOnStartup', 'keepSessionsRunning', 'dangerouslySkipPermissions'];

/** A value of an object as its rule sees it; undefined when it has none. */
function valueIn(rules, name, row) {
  const own = (one) => (Object.hasOwn(row, one) ? row[one] : undefined);
  const rule = rules[name];
  if (!rule.names) return own(name);
  return rule.names.some((one) => own(one) !== undefined) ? rule.from(Object.fromEntries(rule.names.map((one) => [one, own(one)]))) : undefined;
}

/** What is written for it: { name in the row: value }. */
const written = (rules, name, value) => (rules[name].to ? rules[name].to(value) : { [name]: value });

// NAME=value before a command or after "--env=", "$env:NAME =", "${env:NAME} =". --profile=x is none.
// And those that set one without "=": setx, setenv, "set -x" of fish, Set-Item Env:NAME, SetEnvironmentVariable().
const ENVIRONMENT = /(?:^|[\s;&|("'=])(?:\$(?:env:\w+|\{env:[^}]*\})\s*=|[A-Za-z_]\w*=|(?:setx|setenv|set\s+-\w*x\w*)\s|env:\w+\s)|SetEnvironmentVariable/i;

/** Why a text stays on this computer, or null. command: it can set variables. */
function whyKept(text, { command = false } = {}) {
  if (hasSecret(text)) return 'something in it looks like a password or a token';
  return command && ENVIRONMENT.test(text) ? 'it has the value of an environment variable' : null;
}

/** What the options of a scheduled task allow: sentences. */
function taskRisks(options) {
  const risks = [];
  for (const own of Object.values(options)) {
    risks.push(modeRisk(permission.from(own), null));
    if (own.allowedTools) risks.push(`Tools it may use without asking: ${own.allowedTools}`);
    if (own.preLaunchCmd) risks.push(`This command runs before it: ${own.preLaunchCmd}`);
    if (listOf(own.addDirs).length) risks.push(`It may work in more folders: ${own.addDirs}`);
    if (own.chrome) risks.push('It may use the Chrome browser.');
  }
  return risks.filter(Boolean);
}

/** The options of a scheduled task in words, a line for each that is set. */
function taskOptions(options) {
  return Object.values(options).filter((own) => own && typeof own === 'object').flatMap((own) => {
    const mode = permission.from(own);
    return [
      ...(mode ? [`${permission.label}: ${permission.say(mode)}`] : []),
      ...fieldsFor().filter(({ key }) => !permission.names.includes(key) && own[key] !== undefined && own[key] !== '')
        .map(({ key, label }) => `${label || 'IDE emulation'}: ${typeof own[key] === 'boolean' ? (own[key] ? 'On' : 'Off') : own[key]}`),
    ];
  });
}

module.exports = { VERSION, PARTS, NEVER, UNSEEN, FOLDER, SETTINGS, LOOKS, STAYS, isLine, listOf, valueIn, written, whyKept, taskRisks, taskOptions };

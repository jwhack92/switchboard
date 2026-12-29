// Every setting of the Settings page: its name, its help, its place and its field. The form is
// made from this list (settings-rows.js), the filter of the page finds by it (settings-find.js),
// and so does the quick switcher (switcher-actions.js), while no form is on the page.
//
//   id      the control in the form
//   key     the name of its value in the stored settings; none: it is no value (a button, a list, a file of its own)
//   group   one of GROUPS, by its id
//   more    behind "More" of its group: it is needed once in a long while
//   label   what it is called, also in the docs, in Help and in the dialog of an import (settings-carry-rules.js)
//   help    one line, only where the name does not say it
//   helpMac the same on a Mac, where it is another
//   words   what people would call it and its label and help do not say, with the names it had before
//   only    'global' or 'project': it is in one of the two forms
//   kind    'toggle', 'select', 'number', 'text', 'key', 'button', 'list' or 'info'
//   unit    behind the field. min, max, step, whole: of a number; off: 0 is right too
//   named   what a refusal calls it, where that is not the label
//   wide    the field stands below its words, as wide as the page
//   button  what the button says
//   asks    saving it can need a question (mayWrite in settings-panel.js)
//   source  only in a copy that runs from a source folder and can install a new version at its start
//   late    a line that is known a moment later: it has its room from the start
//
// The order in here is the order on the page: what is changed most comes first.
(function () {
  const GROUPS = [
    { id: 'claude', title: 'New sessions', note: 'For sessions started from now on. One that runs keeps what it has.', was: 'claude folders and shell' },
    { id: 'handoff', title: 'Handoff', note: 'Counts at once, for sessions that run too.', was: 'context handoff' },
    { id: 'look', title: 'Appearance', was: '' },
    { id: 'sessions', title: 'Sessions', was: '' },
    { id: 'list', title: 'List and folders', was: 'sessions folders and shell' },
    { id: 'alerts', title: 'Notifications', was: 'from other programs' },
    { id: 'voice', title: 'Voice', note: 'Nothing is spoken until Voice is on: under More in the View menu.', was: '' },
    { id: 'keys', title: 'Keys', was: 'from other programs' },
    { id: 'help', title: 'Updates and data', was: 'updates and log another computer' },
    { id: 'folder', title: 'This folder', was: '' },
  ];

  const SETTINGS = [
    // --- New sessions ---
    { id: 'sv-perm-mode', key: 'permissionMode', group: 'claude', kind: 'select', label: 'Permission mode', help: 'What Claude may do without asking.', words: 'claude code first permissions ask skip dangerous allow approve accept edits yolo bypass safety' },
    { id: 'sv-worktree', key: 'worktree', group: 'claude', kind: 'toggle', label: 'Worktree', help: 'Each session gets its own copy of the files, with a branch of its own.', words: 'branch checkout git isolate second' },
    { id: 'sv-chrome', key: 'chrome', group: 'claude', kind: 'toggle', label: 'Chrome', help: 'Claude may use the browser. It needs the extension Claude in Chrome.', words: 'web browser internet let installed' },
    { id: 'sv-mcp-emulation', key: 'mcpEmulation', group: 'claude', kind: 'toggle', only: 'global', label: 'IDE emulation', help: 'Files and changes of Claude open beside the terminal, not in your editor.', words: 'editor diff panel mcp vscode cursor side integration show' },
    { id: 'sv-connect-again', key: 'connectAgain', group: 'claude', kind: 'toggle', only: 'global', label: 'Connect again by itself', help: 'Types /mcp reconnect ide when a restart cut IDE emulation. Running ones too.', words: 'reconnect mcp editor diff connection lost automatic' },
    { id: 'sv-worktree-name', key: 'worktreeName', group: 'claude', more: true, kind: 'text', placeholder: 'auto', label: 'Worktree name', help: 'With Worktree on, all go into this one. Empty: each has its own.', words: 'git branch' },
    { id: 'sv-add-dirs', key: 'addDirs', group: 'claude', more: true, kind: 'text', wide: true, placeholder: '/path/to/dir1, /path/to/dir2', label: 'Additional folders', help: 'Claude may work in these too. Separate them with commas.', words: 'directories directory add dir paths extra access more' },
    { id: 'sv-pre-launch', key: 'preLaunchCmd', group: 'claude', more: true, kind: 'text', wide: true, placeholder: 'e.g. aws-vault exec profile --', label: 'Pre-launch command', help: 'Stands before the claude command, for example to set up an environment.', words: 'prelaunch before start wrapper prefix aws put' },
    { id: 'sv-shell-profile', key: 'shellProfile', group: 'claude', more: true, kind: 'select', only: 'global', label: 'Shell', help: 'For terminals, tasks and the pre-launch command.', words: 'profile bash zsh powershell pwsh cmd wsl git command line pre-launch windows' },

    // --- Handoff: another file (ctx-limits.js) ---
    { id: 'sv-ctx-limit', group: 'handoff', kind: 'number', only: 'project', min: 100, max: 950, step: 1, unit: 'thousand tokens', label: 'Handoff limit', named: 'The handoff limit', help: 'Above this a session is asked for a handoff. 100 to 950.', words: 'k context maximum window compact' },
    { id: 'sv-ctx-rearm', group: 'handoff', kind: 'number', only: 'project', min: 25, max: 500, step: 1, unit: 'thousand tokens', label: 'Ask again after', named: '“Ask again after”', help: 'This far past each handoff. 25 to 500.', words: 'k context repeat remind rearm limit' },

    // --- Appearance ---
    { id: 'sv-look', key: 'look', group: 'look', kind: 'select', only: 'global', label: 'Look', words: 'color colors of all windows dark light mode theme colours white black system night day darkmode nightmode' },
    { id: 'sv-ui-scale', key: 'uiScale', group: 'look', kind: 'select', only: 'global', label: 'Text size', help: 'Of everything, the terminals too.', words: 'zoom scale font bigger ui interface fontsize magnify smaller larger' },
    { id: 'sv-terminal-theme', key: 'terminalTheme', group: 'look', kind: 'select', only: 'global', label: 'Terminal theme', help: 'Only Switchboard Neutral follows the look.', words: 'colours dark light scheme background colors color darkmode palette' },
    { id: 'sv-terminal-font-size', key: 'terminalFontSize', group: 'look', kind: 'number', only: 'global', min: 8, max: 32, step: 1, whole: true, unit: 'px', label: 'Terminal font size', help: '8 to 32. Ctrl+mouse wheel over a terminal changes it too.', words: 'text zoom bigger smaller larger fontsize pixels' },
    { id: 'sv-reading-size', key: 'readingSize', group: 'look', more: true, kind: 'number', only: 'global', min: 60, max: 250, step: 10, whole: true, unit: '%', label: 'Text size in files and messages', help: '60 to 250. Ctrl+mouse wheel over a file changes it too.', words: 'zoom font bigger smaller larger editor previews history markdown fontsize percent' },
    { id: 'sv-terminal-font', key: 'terminalFontFamily', group: 'look', more: true, kind: 'text', only: 'global', placeholder: 'built-in', label: 'Terminal font', help: 'One that is installed, or several with commas.', words: 'typeface family ligatures letters monospaced separated built-in' },
    { id: 'sv-terminal-line-height', key: 'terminalLineHeight', group: 'look', more: true, kind: 'number', only: 'global', min: 1, max: 1.6, step: 0.1, unit: '× font', label: 'Terminal line height', help: '1 to 1.6. More puts space between the lines.', words: 'spacing between rows dense tight loose' },

    // --- Sessions ---
    { id: 'sv-keep-running', key: 'keepSessionsRunning', group: 'sessions', kind: 'toggle', only: 'global', label: 'Keep sessions running when Switchboard closes', help: 'Those started from now on. They use your plan meanwhile.', words: 'background survive persist quit exit updated restart crashes detach terminals tasks claude' },
    { id: 'sv-keep-awake', key: 'keepAwake', group: 'sessions', kind: 'toggle', only: 'global', label: 'Keep the computer awake while a session works', help: 'The screen still turns off.', words: 'laptop lid sleep standby suspend battery power energy caffeine' },
    { id: 'sv-go-on-after-limit', key: 'goOnAfterLimit', group: 'sessions', kind: 'toggle', only: 'global', label: 'Go on by itself after a usage limit', help: 'A session the limit stopped gets “continue” when it is over.', words: 'resume plan quota reset automatic night' },
    { id: 'sv-restore-startup', key: 'restoreOnStartup', group: 'sessions', kind: 'select', only: 'global', label: 'Reopen last sessions at startup', words: 'restore restart resume launch start boot reboot previous windows claude open terminals' },
    { id: 'sv-card-texts', key: 'cardTexts', group: 'sessions', kind: 'toggle', only: 'global', label: 'Write where each session stands', help: 'On its card, by Claude Haiku. It uses a little of your plan.', late: 'sv-card-texts-use', words: 'haiku summary description cards now next model cost tokens active' },
    { id: 'sv-card-text-model', key: 'cardTextModel', group: 'sessions', kind: 'select', only: 'global', label: 'Model that writes where a session stands', words: 'haiku sonnet cards summary write where each session stands' },
    { id: 'sv-ask-quit', key: 'askBeforeQuit', group: 'sessions', more: true, kind: 'toggle', only: 'global', label: 'Ask before quitting', help: 'Only when work would stop or text would be lost.', words: 'close exit confirm confirmation warn unsaved loses runs saved' },
    { id: 'sv-start-set', key: 'startSetOnStartup', group: 'sessions', more: true, kind: 'select', only: 'global', label: 'Start a set with the app', help: 'Sets are made under Start sets, beside the +.', words: 'startup launch sessions morning automatic open group autostart boot' },
    { id: 'sv-keep-copies', key: 'keepCopiesGb', group: 'sessions', more: true, kind: 'number', only: 'global', min: 0.5, max: 50, step: 0.5, off: true, asks: true, unit: 'GB', label: 'Space for copies of sessions', help: 'Of pinned ones, and of those with “Keep a copy”. 0.5 to 50, 0 for none.', late: 'sv-keep-text', words: 'backup keep delete old cleanup cleanupPeriodDays transcripts retention disk history expire storage limit' },

    // --- List and folders ---
    { id: 'sv-visible-count', key: 'visibleSessionCount', group: 'list', kind: 'number', only: 'global', min: 1, max: 100, step: 1, whole: true, unit: 'sessions', label: 'Sessions shown for each folder', help: '1 to 100. The rest is behind “show all”.', words: 'max visible maximum number limit list sidebar older' },
    { id: 'sv-max-age', key: 'sessionMaxAgeDays', group: 'list', kind: 'number', only: 'global', min: 1, max: 365, step: 1, whole: true, unit: 'days', label: 'Days a session is shown', help: '1 to 365. Older ones are behind “show all”.', words: 'max age maximum hide list sidebar time' },
    { id: 'sv-sidebar-strip', key: 'sidebarStrip', group: 'list', kind: 'toggle', only: 'global', label: 'Open sessions in the closed sidebar', help: 'A narrow strip with a sign for each, and its state.', words: 'icons collapsed hidden rail list' },
    { id: 'sv-project-base', key: 'projectBaseDir', group: 'list', more: true, kind: 'text', wide: true, only: 'global', placeholder: 'the last one used', label: 'Where to look for new folders', help: '“Add folder…” opens here.', words: 'project directory path default location browse' },
    { id: 'sv-knowledge', group: 'list', more: true, kind: 'list', wide: true, only: 'global', label: 'Knowledge folders', help: 'Folders of .md files for the Notes, read only.', words: 'notes markdown wiki memory obsidian vault documentation' },
    { id: 'sv-ask', group: 'list', more: true, kind: 'list', wide: true, only: 'global', label: 'Ask the knowledge base', help: 'Claude answers from the notes of one folder, and uses your plan.', words: 'question answer notes search model haiku sonnet opus python tool kb wiki' },

    // --- Notifications ---
    { id: 'sv-notifyNeedsYou', key: 'notifyNeedsYou', group: 'alerts', kind: 'toggle', only: 'global', label: 'Notify when a session needs you', help: 'By the system, while you are not looking at the session.', words: 'notifications desktop alerts popup toast waiting question permission silent disturb banner' },
    { id: 'sv-notifyFinished', key: 'notifyFinished', group: 'alerts', kind: 'toggle', only: 'global', label: 'Notify when a session finishes', words: 'notifications desktop alerts popup toast done ready complete silent disturb banner' },
    { id: 'sv-questionSound', key: 'questionSound', group: 'alerts', kind: 'toggle', only: 'global', label: 'Sound when a session needs you', help: 'Not when the voice says it.', words: 'alerts beep chime audio ring waiting question mute silent quiet noise volume bell' },
    { id: 'sv-taskbarCount', key: 'taskbarCount', group: 'alerts', kind: 'toggle', only: 'global', label: 'Count on the taskbar button', help: 'How many sessions need you.', words: 'badge number dock overlay icon' },
    { id: 'sv-notify-example', group: 'alerts', more: true, kind: 'button', button: 'Show an example', helpId: 'sv-notify-answer', only: 'global', label: 'Try a notification', help: 'It works with the notifications off, too.', words: 'test alerts popup toast' },
    { id: 'sv-trayIcon', key: 'trayIcon', group: 'alerts', more: true, kind: 'toggle', only: 'global', label: 'Icon in the notification area', help: 'Beside the clock. Closing the last window still quits.', helpMac: 'In the menu bar. Without a window the app goes on running.', words: 'tray system menu bar background taskbar minimize hide count how many sessions need opens close' },
    { id: 'sv-planNotice', key: 'planNotice', group: 'alerts', more: true, kind: 'toggle', only: 'global', label: 'Note when a limit will be met early', help: 'In the status bar, when your plan will not last at your pace.', words: 'usage quota warning' },
    { id: 'sv-riseNotice', key: 'riseNotice', group: 'alerts', more: true, kind: 'toggle', only: 'global', label: 'Note when a limit rises fast', help: 'In the status bar, with the session that most likely did it.', words: 'usage plan quota jump expensive tokens warning week' },
    { id: 'sv-pullChecks', key: 'pullChecks', group: 'alerts', more: true, kind: 'toggle', only: 'global', label: 'State of pull requests', help: 'Asks GitHub every five minutes, through gh and with your sign-in.', words: 'pr prs checks ci merged review comments failed' },

    // --- Voice ---
    { id: 'sv-speak-replies', key: 'speakReplies', group: 'voice', kind: 'select', only: 'global', label: 'Speak replies', help: 'When the session finishes a turn.', words: 'speech sound audio tts talk read out mute silent quiet aloud' },
    { id: 'sv-speak-alerts', key: 'speakAlerts', group: 'voice', kind: 'toggle', only: 'global', label: 'Speak alerts', help: 'When another session finishes or needs you.', words: 'speech sound audio tts talk notifications mute silent quiet aloud' },
    { id: 'sv-speech-voice', key: 'speechVoice', group: 'voice', more: true, kind: 'select', only: 'global', label: 'Voice', help: 'The voices of this computer.', words: 'speech sound audio tts speaker' },
    { id: 'sv-speech-rate', key: 'speechRate', group: 'voice', more: true, kind: 'number', only: 'global', min: 0.5, max: 3, step: 0.1, unit: '× normal', label: 'Speech speed', help: '0.5 to 3.', words: 'rate faster slower fastest slowest sound audio' },
    { id: 'sv-speech-window', key: 'speechWindowSec', group: 'voice', more: true, kind: 'number', only: 'global', min: 5, max: 300, step: 5, whole: true, unit: 'seconds', label: 'Longest spoken reply', help: '5 to 300. A longer one is read as a summary.', words: 'speech length time limit sound' },

    // --- Keys ---
    { id: 'sv-keys', group: 'keys', kind: 'list', wide: true, only: 'global', label: 'Keys of the app', help: 'Click a row and press the new key.', words: 'keyboard shortcuts hotkeys bindings change remap keybindings hotkey combination' },
    { id: 'sv-keys-btn', group: 'keys', kind: 'button', button: 'Show the list', only: 'global', label: 'All keys', help: 'Also those you cannot set.', words: 'keyboard shortcuts hotkeys keybindings bindings cheat sheet search help' },
    { id: 'sv-everywhereKey', key: 'everywhereKey', group: 'keys', more: true, kind: 'key', only: 'global', label: 'Key that works everywhere', help: 'From any program to the next session that needs you, and back.', words: 'global hotkey shortcut system wide keyboard front quick switcher' },
    { id: 'sv-answerKey', key: 'answerKey', group: 'keys', more: true, kind: 'key', only: 'global', label: 'Key for a small answer window', help: 'Answer what waits for you over any program.', words: 'global hotkey shortcut system wide keyboard reply question popup box' },

    // --- Updates and data ---
    { id: 'sv-check-updates-btn', group: 'help', kind: 'button', button: 'Check for updates', only: 'global', label: 'Version', late: 'sv-program', words: 'updates upgrade release about autoupdate new latest' },
    { id: 'sv-update-at-start', key: 'updateAtStart', group: 'help', source: true, kind: 'toggle', only: 'global', label: 'Install a new version at each start', help: 'With npm start and the icon on the taskbar. A file of yours is never written over.', words: 'updates upgrade release automatic autoupdate git pull merge latest' },
    { id: 'sv-carry-export', group: 'help', kind: 'button', button: 'Export…', helpId: 'sv-carry-export-text', only: 'global', label: 'Export to a file', help: 'Settings, keys, prompts and scheduled tasks, for another computer.', words: 'backup save sync transfer move laptop second copy share groups' },
    { id: 'sv-carry-import', group: 'help', kind: 'button', button: 'Import…', helpId: 'sv-carry-import-text', only: 'global', label: 'Import from a file', help: 'You see what is different first, and tick what you want.', words: 'restore load sync transfer move laptop second copy another computer' },
    { id: 'sv-carry-undo', group: 'help', more: true, kind: 'button', button: 'Undo', helpId: 'sv-carry-undo-text', only: 'global', label: 'Undo the last import', help: 'There is no import to undo.', words: 'revert back restore before' },
    { id: 'sv-data-folder', group: 'help', more: true, kind: 'info', only: 'global', label: 'Data folder', late: 'sv-data-parts', words: 'size disk space large database storage where' },
    { id: 'sv-log-show', group: 'help', more: true, kind: 'button', button: 'Show the file', only: 'global', label: 'Log', late: 'sv-log-size', words: 'logs folder size debug error report crash problem bug fault' },
    { id: 'sv-log-detail', group: 'help', more: true, kind: 'toggle', only: 'global', label: 'Write more detail until the app closes', help: 'Into the log. It names files and folders, not what you type.', words: 'verbose debug trace diagnose' },

    { id: 'sv-remove-btn', group: 'folder', kind: 'button', button: 'Hide folder', only: 'project', label: 'Hide folder', help: 'Takes it out of the list. Nothing is deleted.', words: 'remove project delete archive' },
  ];
  for (const one of SETTINGS) one.place = GROUPS.find(({ id }) => id === one.group).title;

  /** What the filter knows of a setting beside what stands in its row. */
  const wordsFor = (one) => `${one.words} ${GROUPS.find(({ id }) => id === one.group).was}`;
  /** Whether this copy has it. updatesAtStart is set when main has said so (program-notice.js). */
  const isHere = ({ source }) => !source || api.updatesAtStart;
  /** The settings of one of the two forms. */
  const settingsOf = (isProject) => SETTINGS.filter((one) => isHere(one) && (!one.only || one.only === (isProject ? 'project' : 'global')));

  const wordsOf = (text) => String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

  /** Every typed word has to begin a word of the text, or be the plural of one: "fonts". "age" is not in "message". */
  function settingMatches(text, query) {
    const has = wordsOf(text);
    return wordsOf(query).every((word) => has.some((one) => one.startsWith(word) || (one.length > 2 && word === `${one}s`)));
  }

  /** For the quick switcher: by the label. "setting" may stand beside it, but alone finds none. */
  function settingsByLabel(query) {
    const typed = wordsOf(query);
    return SETTINGS.filter((setting) => setting.only !== 'project' && isHere(setting) && settingMatches(`${setting.label} setting settings`, query)
      && typed.some((word) => settingMatches(setting.label, word)));
  }

  const api = { updatesAtStart: false, GROUPS, SETTINGS, settingsOf, wordsFor, settingMatches, settingsByLabel, wordsOf };
  if (typeof window !== 'undefined') window.SettingsList = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();

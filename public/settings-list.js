// The settings by name, for whoever looks for one: the filter of the Settings page
// (settings-find.js) and the quick switcher (switcher-actions.js), which finds them
// while no form is on the page.
//
//   id     the control in the form (settings-panel.js, notify-settings.js, from-anywhere.js)
//   label  the same as in the form; test/settings-find.test.js compares the two
//   group  the title of its group in the form
//   words  what people would call it and its label and description do not say
//   only   'global' or 'project': it is in one of the two forms
//
// A new setting is added here too. The test fails for one that is not.
(function () {
  const SETTINGS = [
    { id: 'sv-perm-mode', group: 'Claude', label: 'Permission mode', words: 'permissions ask skip dangerous allow approve accept edits yolo bypass safety' },
    { id: 'sv-worktree', group: 'Claude', label: 'Worktree', words: 'branch checkout' },
    { id: 'sv-worktree-name', group: 'Claude', label: 'Worktree name', words: '' },
    { id: 'sv-chrome', group: 'Claude', label: 'Chrome', words: 'web' },
    { id: 'sv-mcp-emulation', group: 'Claude', label: 'IDE emulation', words: 'editor diff panel mcp vscode cursor side', only: 'global' },
    { id: 'sv-add-dirs', group: 'Claude', label: 'Additional folders', words: 'directories directory add dir paths extra access' },
    { id: 'sv-pre-launch', group: 'Claude', label: 'Pre-launch command', words: 'prelaunch before start wrapper prefix environment aws' },
    { id: 'sv-ctx-limit', group: 'Context handoff', label: 'Handoff limit (thousand tokens)', words: 'k context maximum window compact', only: 'project' },
    { id: 'sv-ctx-rearm', group: 'Context handoff', label: 'Ask again after (thousand tokens)', words: 'k handoff repeat remind rearm', only: 'project' },
    { id: 'sv-look', group: 'Appearance', label: 'Look', words: 'color colors appearance dark light mode theme colours white black system night day', only: 'global' },
    { id: 'sv-ui-scale', group: 'Appearance', label: 'Text size', words: 'zoom scale font bigger ui interface', only: 'global' },
    { id: 'sv-reading-size', group: 'Appearance', label: 'Text size in files and messages', words: 'zoom font bigger smaller larger editor preview history markdown', only: 'global' },
    { id: 'sv-terminal-theme', group: 'Appearance', label: 'Terminal theme', words: 'colours dark light scheme background', only: 'global' },
    { id: 'sv-terminal-font-size', group: 'Appearance', label: 'Terminal font size', words: 'text zoom bigger smaller larger', only: 'global' },
    { id: 'sv-terminal-font', group: 'Appearance', label: 'Terminal font', words: 'typeface family ligatures letters', only: 'global' },
    { id: 'sv-terminal-line-height', group: 'Appearance', label: 'Terminal line height', words: 'spacing space between rows lines dense tight loose', only: 'global' },
    { id: 'sv-notifyNeedsYou', group: 'Notifications', label: 'Notify when a session needs you', words: 'notifications desktop alerts popup toast waiting question permission', only: 'global' },
    { id: 'sv-notifyFinished', group: 'Notifications', label: 'Notify when a session finishes', words: 'notifications desktop alerts popup toast done ready complete', only: 'global' },
    { id: 'sv-notify-example', group: 'Notifications', label: 'Try a notification', words: 'test example alerts popup toast', only: 'global' },
    { id: 'sv-questionSound', group: 'Notifications', label: 'Sound when a session needs you', words: 'alerts beep chime audio ring waiting question', only: 'global' },
    { id: 'sv-taskbarCount', group: 'Notifications', label: 'Count on the taskbar button', words: 'badge number dock overlay', only: 'global' },
    { id: 'sv-planNotice', group: 'Notifications', label: 'Note when a limit will be met early', words: 'usage plan quota pace warning', only: 'global' },
    { id: 'sv-pullChecks', group: 'Notifications', label: 'State of pull requests', words: 'github gh pr prs checks ci merged review comments failed', only: 'global' },
    { id: 'sv-everywhereKey', group: 'From other programs', label: 'Key that works everywhere', words: 'global hotkey shortcut system wide keyboard front', only: 'global' },
    { id: 'sv-trayIcon', group: 'From other programs', label: 'Icon in the notification area', words: 'tray system menu bar clock background', only: 'global' },
    { id: 'sv-speak-replies', group: 'Voice', label: 'Speak replies', words: 'voice speech sound audio tts talk read out', only: 'global' },
    { id: 'sv-speak-alerts', group: 'Voice', label: 'Speak alerts', words: 'voice speech sound audio tts talk notifications', only: 'global' },
    { id: 'sv-speech-voice', group: 'Voice', label: 'Voice', words: 'speech sound audio tts speaker', only: 'global' },
    { id: 'sv-speech-rate', group: 'Voice', label: 'Speech speed', words: 'rate voice speed faster slower sound audio', only: 'global' },
    { id: 'sv-speech-window', group: 'Voice', label: 'Longest spoken reply (seconds)', words: 'speech length time limit summary sound', only: 'global' },
    { id: 'sv-restore-startup', group: 'Sessions', label: 'Reopen last sessions at startup', words: 'restore restart resume launch start', only: 'global' },
    { id: 'sv-start-set', group: 'Sessions', label: 'Start a set with the app', words: 'startup launch sessions morning automatic open group', only: 'global' },
    { id: 'sv-ask-quit', group: 'Sessions', label: 'Ask before quitting', words: 'close exit confirm confirmation warn', only: 'global' },
    { id: 'sv-keep-awake', group: 'Sessions', label: 'Keep the computer awake while a session works', words: 'laptop lid sleep standby suspend battery power energy caffeine', only: 'global' },
    { id: 'sv-go-on-after-limit', group: 'Sessions', label: 'Go on by itself after a usage limit', words: 'continue resume plan quota reset automatic night', only: 'global' },
    { id: 'sv-visible-count', group: 'Sessions', label: 'Sessions shown for each folder', words: 'max visible maximum number limit list sidebar older', only: 'global' },
    { id: 'sv-max-age', group: 'Sessions', label: 'Days a session is shown', words: 'max age maximum old hide list sidebar time', only: 'global' },
    { id: 'sv-sidebar-strip', group: 'Sessions', label: 'Open sessions in the closed sidebar', words: 'strip icons collapsed hidden narrow rail list', only: 'global' },
    { id: 'sv-keep-copies', group: 'Sessions', label: 'Space for copies of sessions (GB)', words: 'backup keep delete old cleanup cleanupPeriodDays transcripts retention pinned disk', only: 'global' },
    { id: 'sv-project-base', group: 'Folders and shell', label: 'Where to look for new folders', words: 'project add directory path default location browse', only: 'global' },
    { id: 'sv-shell-profile', group: 'Folders and shell', label: 'Shell', words: 'profile terminal bash zsh powershell pwsh cmd wsl', only: 'global' },
    { id: 'sv-keys', group: 'Keys', label: 'Keys of the app', words: 'keyboard shortcuts hotkeys bindings change remap', only: 'global' },
    { id: 'sv-carry-export', group: 'Another computer', label: 'Export to a file', words: 'backup save file sync transfer move laptop second copy share', only: 'global' },
    { id: 'sv-carry-import', group: 'Another computer', label: 'Import from a file', words: 'restore load file sync transfer move laptop second copy', only: 'global' },
    { id: 'sv-carry-undo', group: 'Another computer', label: 'Undo the last import', words: 'revert back restore before', only: 'global' },
    { id: 'sv-keys-btn', group: 'Help and updates', label: 'Keyboard shortcuts', words: 'keys hotkeys bindings', only: 'global' },
    { id: 'sv-check-updates-btn', group: 'Help and updates', label: 'Version', words: 'updates upgrade update release about', only: 'global' },
    { id: 'sv-log-show', group: 'Help and updates', label: 'Log', words: 'logs file folder size debug error report', only: 'global' },
    { id: 'sv-log-detail', group: 'Help and updates', label: 'Write more detail until the app closes', words: 'log verbose debug trace diagnose', only: 'global' },
  ];

  const wordsOf = (text) => String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

  /** Every typed word has to begin a word of the text. "age" is not in "message". */
  function settingMatches(text, query) {
    const has = wordsOf(text);
    return wordsOf(query).every((word) => has.some((one) => one.startsWith(word)));
  }

  /** For the quick switcher: by the label. "setting" may stand beside it, but alone finds none. */
  function settingsByLabel(query) {
    const typed = wordsOf(query);
    return SETTINGS.filter((setting) => setting.only !== 'project' && settingMatches(`${setting.label} setting settings`, query)
      && typed.some((word) => settingMatches(setting.label, word)));
  }

  const api = { SETTINGS, settingMatches, settingsByLabel, wordsOf };
  if (typeof window !== 'undefined') window.SettingsList = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();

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
    { id: 'sv-perm-mode', group: 'Claude', label: 'Permission Mode', words: 'allow approve accept edits yolo bypass safety' },
    { id: 'sv-pre-launch', group: 'Claude', label: 'Pre-launch Command', words: 'prelaunch before start wrapper prefix environment aws' },
    { id: 'sv-add-dirs', group: 'Claude', label: 'Additional Directories', words: 'add dir paths extra access' },
    { id: 'sv-worktree', group: 'Claude', label: 'Worktree', words: 'branch checkout' },
    { id: 'sv-worktree-name', group: 'Claude', label: 'Worktree Name', words: '' },
    { id: 'sv-chrome', group: 'Claude', label: 'Chrome', words: 'web' },
    { id: 'sv-mcp-emulation', group: 'Claude', label: 'IDE Emulation', words: 'mcp vscode cursor side', only: 'global' },
    { id: 'sv-ctx-limit', group: 'Context Handoff', label: 'Handoff Limit (K tokens)', words: 'maximum window compact', only: 'project' },
    { id: 'sv-ctx-rearm', group: 'Context Handoff', label: 'Ask Again After (K tokens)', words: 'repeat remind rearm', only: 'project' },
    { id: 'sv-look', group: 'Appearance', label: 'Look', words: 'dark light mode theme colours white black system night day', only: 'global' },
    { id: 'sv-ui-scale', group: 'Appearance', label: 'Text size', words: 'zoom scale font bigger ui interface', only: 'global' },
    { id: 'sv-reading-size', group: 'Appearance', label: 'Text Size in Files and Messages', words: 'zoom font bigger smaller larger editor preview history markdown', only: 'global' },
    { id: 'sv-terminal-theme', group: 'Appearance', label: 'Terminal Theme', words: 'colours dark light scheme background', only: 'global' },
    { id: 'sv-terminal-font-size', group: 'Appearance', label: 'Terminal Font Size', words: 'text zoom bigger smaller larger', only: 'global' },
    { id: 'sv-terminal-font', group: 'Appearance', label: 'Terminal Font', words: 'typeface family ligatures letters', only: 'global' },
    { id: 'sv-notifyNeedsYou', group: 'Notifications', label: 'Notify When a Session Needs You', words: 'alerts popup toast waiting question permission', only: 'global' },
    { id: 'sv-notifyFinished', group: 'Notifications', label: 'Notify When a Session Finishes', words: 'alerts popup toast done ready complete', only: 'global' },
    { id: 'sv-notify-example', group: 'Notifications', label: 'Try a Notification', words: 'test example alerts popup toast', only: 'global' },
    { id: 'sv-questionSound', group: 'Notifications', label: 'Sound When a Session Needs You', words: 'alerts beep chime audio ring waiting question', only: 'global' },
    { id: 'sv-taskbarCount', group: 'Notifications', label: 'Count on the Taskbar Button', words: 'badge number dock overlay', only: 'global' },
    { id: 'sv-planNotice', group: 'Notifications', label: 'Note When a Limit Will Be Met Early', words: 'usage plan quota pace warning', only: 'global' },
    { id: 'sv-everywhereKey', group: 'From other programs', label: 'Key That Works Everywhere', words: 'global hotkey shortcut system wide keyboard front', only: 'global' },
    { id: 'sv-trayIcon', group: 'From other programs', label: 'Icon in the Notification Area', words: 'tray system menu bar clock background', only: 'global' },
    { id: 'sv-speak-replies', group: 'Voice', label: 'Speak Replies', words: 'speech sound audio tts talk read out', only: 'global' },
    { id: 'sv-speak-alerts', group: 'Voice', label: 'Speak Alerts', words: 'speech sound audio tts talk notifications', only: 'global' },
    { id: 'sv-speech-voice', group: 'Voice', label: 'Voice', words: 'speech sound audio tts speaker', only: 'global' },
    { id: 'sv-speech-rate', group: 'Voice', label: 'Speech Rate', words: 'speed faster slower sound audio', only: 'global' },
    { id: 'sv-speech-window', group: 'Voice', label: 'Longest Spoken Reply (seconds)', words: 'speech length time limit summary sound', only: 'global' },
    { id: 'sv-visible-count', group: 'Sessions', label: 'Max Visible Sessions', words: 'maximum number limit list sidebar older', only: 'global' },
    { id: 'sv-max-age', group: 'Sessions', label: 'Session Max Age (days)', words: 'maximum old hide list sidebar time', only: 'global' },
    { id: 'sv-sidebar-strip', group: 'Sessions', label: 'Open sessions in the closed sidebar', words: 'strip icons collapsed hidden narrow rail list', only: 'global' },
    { id: 'sv-restore-startup', group: 'Sessions', label: 'Reopen last sessions at startup', words: 'restore restart resume launch start', only: 'global' },
    { id: 'sv-ask-quit', group: 'Sessions', label: 'Ask before quitting', words: 'close exit confirm confirmation warn', only: 'global' },
    { id: 'sv-keep-awake', group: 'Sessions', label: 'Keep the computer awake while a session works', words: 'sleep standby suspend battery power energy caffeine', only: 'global' },
    { id: 'sv-keep-copies', group: 'Sessions', label: 'Space for Copies of Sessions (GB)', words: 'backup keep delete old cleanup cleanupPeriodDays transcripts retention pinned disk', only: 'global' },
    { id: 'sv-project-base', group: 'Folders and shell', label: 'New project folder', words: 'directory path default location browse', only: 'global' },
    { id: 'sv-shell-profile', group: 'Folders and shell', label: 'Shell Profile', words: 'bash zsh powershell pwsh cmd wsl', only: 'global' },
    { id: 'sv-keys', group: 'Keys', label: 'Keys of the app', words: 'keyboard shortcuts hotkeys bindings change remap', only: 'global' },
    { id: 'sv-keys-btn', group: 'Help and updates', label: 'Keyboard Shortcuts', words: 'keys hotkeys bindings', only: 'global' },
    { id: 'sv-check-updates-btn', group: 'Help and updates', label: 'Version', words: 'upgrade update release about', only: 'global' },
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

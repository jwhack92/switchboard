// The part of the global settings about what the app says outside its windows:
// the notifications, the sound and the count on the taskbar button. settings-panel.js puts
// it below the voice and saves what read() returns with the rest.

const NOTIFY_FIELDS = [
  { key: 'notifyNeedsYou', label: 'Notify when a session needs you', text: 'A notification of the system when a session asks you something and you are not looking at it.' },
  { key: 'notifyFinished', label: 'Notify when a session finishes', text: 'The same when a session has finished its turn.' },
  { key: 'questionSound', label: 'Sound when a session needs you', text: 'Play a short sound when a session asks you something and you are not looking at it. It is not played when the voice says it.' },
  { key: 'taskbarCount', label: 'Count on the taskbar button', text: 'Show on the app’s icon how many sessions need you.', on: true },
  { key: 'planNotice', label: 'Note when a limit will be met early', text: 'One line in the status bar when, at your pace, a limit of your plan is met more than 45 minutes before it begins anew.', on: true },
  { key: 'riseNotice', label: 'Note when a limit rises fast', text: 'One line in the status bar when the limit of the week rises much faster than usual, with the session that most likely did it. Once an hour at most.', on: true },
  { key: 'pullChecks', label: 'State of pull requests', text: 'Show at a session whether its pull requests on GitHub are open or merged, what their checks say, and new comments. Asked through gh, the program of GitHub, with your own sign-in, every five minutes for the sessions on screen. The two notifications at the top tell of failed checks and of a merge.' },
];
const NOTIFY_REFUSED = 'The system does not allow notifications from Switchboard: allow them in its notification settings.';
const NOTIFY_ANSWERS = {
  shown: 'Shown. If you do not see it, “Do not disturb” may be on.',
  refused: NOTIFY_REFUSED,
  unknown: 'Sent, but the system did not confirm it.',
};

const notifySettings = {
  /** What is stored, or the app's default. valueOf(key) is fieldValue of the panel. */
  values(valueOf) {
    return Object.fromEntries(NOTIFY_FIELDS.map(({ key, on }) => [key, valueOf(key, on === true) === true]));
  },

  html(values) {
    const rows = NOTIFY_FIELDS.map(({ key, label, text }) => `
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label" id="sv-${key}-label">${label}</span>
            <div class="settings-description" id="sv-${key}-text">${text}</div>
          </div>
          <div class="settings-field-control">
            <label class="settings-toggle"><input type="checkbox" id="sv-${key}" aria-labelledby="sv-${key}-label" aria-describedby="sv-${key}-text"${values[key] ? ' checked' : ''}><span class="settings-toggle-slider"></span></label>
          </div>
        </div>`);
    // The example belongs to the two notifications above it, and the ones after it stand alone.
    rows.splice(2, 0, `
        <div class="settings-field">
          <div class="settings-field-info">
            <span class="settings-label">Try a notification</span>
            <div class="settings-description" id="sv-notify-answer" role="status">See what one looks like. It works with the two settings above off.</div>
          </div>
          <div class="settings-field-control">
            <button type="button" class="settings-check-updates-btn" id="sv-notify-example" aria-describedby="sv-notify-answer">Show an example</button>
          </div>
        </div>`);
    return rows.join('\n');
  },

  /** Main is asked once, when the settings open, and at each press of the button. */
  wire(root) {
    globalThis.window?.PullChecks?.inSettings(root.querySelector('#sv-pullChecks-text'));
    const button = root.querySelector('#sv-notify-example');
    const answer = root.querySelector('#sv-notify-answer');
    if (!button || !answer) return;
    const say = (text, refused) => {
      answer.textContent = text;
      answer.classList.toggle('notify-refused', refused);
    };
    // Turned on, it is heard at once.
    root.querySelector('#sv-questionSound')?.addEventListener('change', (e) => { if (e.target.checked) window.questionSound?.play(); });
    window.api.notifyAllowed().then((allowed) => { if (!allowed) say(NOTIFY_REFUSED, true); }, () => {});
    button.addEventListener('click', async () => {
      const result = await window.api.notifyExample().catch(() => 'refused');
      say(NOTIFY_ANSWERS[result] || NOTIFY_ANSWERS.unknown, result === 'refused');
      window.SettingsSay?.show(answer);
    });
  },

  read(root) {
    return Object.fromEntries(NOTIFY_FIELDS.map(({ key }) => [key, root.querySelector(`#sv-${key}`).checked]));
  },
};

if (typeof module !== 'undefined' && module.exports) module.exports = { notifySettings };

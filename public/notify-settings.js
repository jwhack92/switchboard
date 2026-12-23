// The part of the global settings about what the app says outside its windows: what their rows
// answer. The rows are in settings-list.js.
//
// Reads when called: SettingsSay (settings-say.js), PullChecks (pull-checks.js), questionSound.

const NOTIFY_REFUSED = 'The system blocks them: allow Switchboard in its notification settings.';
const NOTIFY_ANSWERS = {
  shown: 'Shown. If you do not see it, “Do not disturb” may be on.',
  refused: NOTIFY_REFUSED,
  unknown: 'Sent, but the system did not confirm it.',
};

const notifySettings = {
  /** Main is asked once, when the settings open, and at each press of the button. */
  wire(root) {
    const say = (control, text, more) => { if (control) globalThis.window?.SettingsSay?.wrong(control, text, more); };
    globalThis.window?.PullChecks?.inSettings(root.querySelector('#sv-pullChecks'));
    const button = root.querySelector('#sv-notify-example');
    const answer = root.querySelector('#sv-notify-answer');
    if (!button || !answer) return;
    // Turned on, it is heard at once.
    root.querySelector('#sv-questionSound')?.addEventListener('change', (e) => { if (e.target.checked) window.questionSound?.play(); });
    // Only where it matters: while both are off nothing is wrong.
    const toggles = ['#sv-notifyNeedsYou', '#sv-notifyFinished'].map((id) => root.querySelector(id));
    const check = () => {
      const on = toggles.find((toggle) => toggle?.checked);
      if (on) window.api.notifyAllowed().then((allowed) => { if (!allowed) say(on, NOTIFY_REFUSED, { isQuiet: true }); }, () => {});
    };
    for (const toggle of toggles) toggle?.addEventListener('change', check);
    check();
    button.addEventListener('click', async () => {
      const result = await window.api.notifyExample().catch(() => 'refused');
      answer.textContent = NOTIFY_ANSWERS[result] || NOTIFY_ANSWERS.unknown;
      answer.classList.toggle('notify-refused', result === 'refused');
    });
  },
};

if (typeof module !== 'undefined' && module.exports) module.exports = { notifySettings };

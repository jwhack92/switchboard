// The entry of the View menu (view-menu.js) that turns the texts on the cards on and off, with what they cost today.
// It stands nowhere else: in the list it would take height from the cards.
//
//   CardTextsSwitch.now()    { label, isOn, hint, title, onRow } for the menu that opens, or null while the settings are not read
//   CardTextsSwitch.turn()   on, or off
//
// Main counts, and says so after each text (own-use.js): the number in an open menu goes on with it.
// The switch is the setting cardTexts, one for all windows.
//
// Looks up when it is called: OwnUse, showStatusNote, clearStatusNote (status-note.js), failureReason (failure-note.js).
(function () {
  'use strict';

  const NOTE_MS = 20000;
  const NAMES = { 'claude-sonnet-5-6': 'Sonnet' };    // main writes with Haiku for any other (MODELS in card-texts.js)
  const { api } = window;

  let isKnown = false;    // until the settings were read nobody knows whether it is on
  let isOn = true;        // as the menu shows it
  let saved = true;       // as main has it
  let name = 'Haiku';
  let use = null;         // the sums of main
  let useDay = '';        // the day on which they were those of today
  let asks = 0;
  let change = null;      // writes the entry of the menu that was opened last anew

  const dayNow = () => new Date().toDateString();

  function words() {
    const sums = useDay === dayNow() ? use : null;    // after midnight "today" is another day
    const usd = Number(sums?.today?.cards?.usd) || 0;
    return {
      label: `Descriptions by ${name}`, isOn,
      hint: usd > 0 ? `${window.OwnUse.usdText(usd)} today` : '',
      title: ['What each card says of its session.', window.OwnUse.cardsLine(sums)].filter(Boolean).join(' '),
    };
  }

  /** The menu may be closed by now: then nothing is written. */
  const show = () => change?.(words());

  // --- What it cost ---

  function took(sums, day) {
    use = sums;
    useDay = day;
    show();
  }

  async function ask() {
    const mine = ++asks;
    const day = dayNow();
    const sums = await Promise.resolve(api?.ownUse?.()).catch(() => null);
    if (mine === asks && sums?.today) took(sums, day);    // else main has said something newer meanwhile
  }

  api?.onOwnUseChanged?.((sums) => { asks += 1; took(sums, dayNow()); });

  // --- The switch ---

  let pending = 0;    // how many clicks main has not answered yet

  function takeSettings(patch) {
    if ('cardTexts' in patch) saved = patch.cardTexts !== false;
    if ('cardTextModel' in patch) name = NAMES[patch.cardTextModel] || 'Haiku';
    if (!pending) isOn = saved;
    isKnown = true;
    show();
  }

  /** Only the last answer counts: until then it is as the user left it. */
  async function turn() {
    const on = isOn = !isOn;
    pending += 1;
    clearStatusNote('card-texts-switch');
    const answer = await Promise.resolve(api.mergeSetting('global', { cardTexts: on })).catch((err) => ({ error: err }));
    pending -= 1;
    if (answer?.ok) saved = on;
    if (!pending) isOn = saved;
    show();
    if (!answer?.ok) showStatusNote({ key: 'card-texts-switch', error: true, ms: NOTE_MS, text: `The descriptions were not turned ${on ? 'on' : 'off'}. ${failureReason(answer?.error)}`.trim() });
  }

  api?.onSettingsChanged?.((patch) => { if (patch) takeSettings(patch); });
  Promise.resolve(api?.getSetting?.('global')).catch(() => null).then((all) => takeSettings(all || {}));
  void ask();

  window.CardTextsSwitch = {
    turn,
    now() {
      if (!isKnown) return null;
      void ask();
      return { ...words(), onRow: (write) => { change = write; } };
    },
  };
})();

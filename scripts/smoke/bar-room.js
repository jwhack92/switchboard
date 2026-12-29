'use strict';

// Part of late-comers.js: the status bar, which stands beside the list, at widths of its own from 380 to 1700 pixels, with everything that can
// come into it. A name is there whole or not at all, nothing lies on something else, and what is gone went
// for want of room, the least important first (public/bar-notices.css, bar-room.js).

/** Lives in the page. Everything is measured in one go for each width: a frame for each would take minutes. */
function room() {
  const $ = (id) => document.getElementById(id);
  const bar = $('status-bar');
  const LONG = 'Another version of Claude Code is on this computer now: 2.1.200. Sessions that start from now on use it, those that run keep the one they have.';
  const LINES = {
    'no line': () => {},
    'a short notice': () => notice('Version 99.0.0 is ready.'),
    'a long notice': () => notice(LONG),
    'a note with Undo': () => showStatusNote({ key: 'room', text: 'Archived \u201cCount the red boats of the whole harbor and write them down\u201d.', action: { label: 'Undo', run() {} } }),
    'a set that starts': () => {
      const box = document.createElement('span');
      box.className = 'start-set-line';
      box.innerHTML = '<span class="start-set-line-text">Starting \u201cThe morning in the harbor\u201d: 2 of 6</span><button>Stop</button>';
      $('status-bar-info').before(box);
    },
  };
  /** The last one goes first. */
  const CAN_WAIT = ['help-btn', 'saved-prompts-btn', 'process-view-btn', 'session-memory', 'keep-awake-btn'];
  const notice = (text) => { $('update-toast-msg').textContent = text; $('update-toast').classList.remove('hidden'); };
  const show = (el, on) => { el.hidden = !on; };
  const clear = () => {
    $('update-toast').classList.add('hidden');
    clearStatusNote('room');
    document.querySelector('.start-set-line')?.remove();
  };
  const stop = document.createElement('button');
  stop.className = 'stop-btn';
  stop.textContent = 'Stop scheduled tasks';
  const voice = document.createElement('button');
  voice.className = 'stop-btn speech-on';
  voice.textContent = 'Voice on';
  const limits = ['5h', 'Week', 'Opus', 'Sonnet'].map((label, i) => ({ kind: 'model', model: label, label, percent: 41 + i * 13 }));
  const box = (el) => { const { left, right, top, bottom } = el.getBoundingClientRect(); return { left, right, top, bottom, width: right - left }; };
  const holder = $('bar-can-wait');

  function set({ line, waits, stops, speaks, awake, low, quotas, reads, mail }) {
    clear();
    LINES[line]();
    $('status-bar-activity').textContent = reads ? 'Preparing the search (1240/5300)\u2026' : '';
    show($('message-all-chip'), mail);
    $('message-all-chip').textContent = '\u2709 2 waiting';
    show($('waiting-count-btn'), waits);
    $('waiting-count-btn').textContent = waits === 1 ? '1 needs you' : `${waits} need you`;
    $('status-bar-stop').replaceChildren(...(stops ? [stop] : []));
    $('status-bar-speech').replaceChildren(...(speaks ? [voice] : []));
    show($('keep-awake-btn'), awake);
    show($('session-memory'), true);
    $('session-memory').textContent = '12.4 GB';
    $('session-memory-low').replaceChildren(...(low ? [document.createTextNode('Low memory'), Object.assign(document.createElement('span'), { className: 'status-low-who', textContent: ': \u201cCount the red boats of the whole harbor\u201d uses the most' })] : []));
    $('status-bar-quota').replaceChildren(...limits.slice(0, quotas).map(buildQuotaBar));
    $('status-bar-quota').style.display = '';
  }

  /** What the clipping of the boxes around it leaves of an element. */
  function seen(el) {
    const of = box(el);
    for (let up = el.parentElement; up !== bar; up = up.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(up);
      const at = box(up);
      if (overflowX !== 'visible') { of.left = Math.max(of.left, at.left - 3); of.right = Math.min(of.right, at.right + 3); }
      if (overflowY !== 'visible') { of.top = Math.max(of.top, at.top - 3); of.bottom = Math.min(of.bottom, at.bottom + 3); }
    }
    return of;
  }

  const widths = {};
  function wrong() {
    const found = [];
    const there = [...bar.querySelectorAll('button, #session-memory, .status-low, .bar-notice-text, .status-note-text, .start-set-line-text')]
      .filter((el) => el.checkVisibility() && (getComputedStyle(el).visibility !== 'hidden' || el.classList.contains('no-room')))
      .map((el) => ({ el, id: el.id || el.textContent, whole: box(el), at: seen(el), text: !el.matches('button, #session-memory') }));
    const parts = there.filter(({ at }) => at.bottom - at.top > 4 && at.right - at.left > 0.5);
    for (const { el, id, whole, at, text } of parts) {
      if (!text && ((widths[id] ? whole.width < widths[id] - 0.5 : el.scrollWidth > el.clientWidth + 1) || at.right - at.left < whole.width - 0.5 || at.bottom - at.top < whole.bottom - whole.top - 0.5)) found.push(`${id} is cut`);
      if (at.left < -0.5 || at.right > box(bar).right + 0.5) found.push(`${id} stands out of the bar`);
    }
    // A button that is there in the page but was cut away altogether, other than those that may go.
    for (const one of there) if (!parts.includes(one) && !one.text && !CAN_WAIT.includes(one.id)) found.push(`${one.id} is not to be seen`);
    parts.sort((a, b) => a.at.left - b.at.left);
    // A narrow bar has two lines.
    parts.forEach((one, i) => {
      const under = parts.slice(0, i).find(({ at }) => one.at.left < at.right - 0.5 && one.at.top < at.bottom - 3.5 && at.top < one.at.bottom - 3.5);
      if (under) found.push(`${one.id} lies on ${under.id}`);
    });

    const here = CAN_WAIT.filter((id) => parts.some((one) => one.id === id));
    const wanted = CAN_WAIT.filter((id) => !$(id).hidden);
    const gone = wanted.filter((id) => !here.includes(id));
    if (wanted.slice(0, here.length).join() !== here.join()) found.push(`${gone} went before ${here.at(-1)}`);
    const gap = parseFloat(getComputedStyle(bar).columnGap);
    if (gone.length) {
      // Up to the end of the box, and what the gap of the bar still has. Each has a gap behind it.
      const from = here.length ? box($(here.at(-1))).right + gap : box(holder).left;
      const free = box(holder).right - from + box($('status-bar-gap')).width;
      if (free >= widths[gone[0]] + gap) found.push(`${gone[0]} is gone, with ${Math.round(free)} pixels free`);
    }
    if (here.length && box(bar).width > 640) for (const { el, id, text } of parts) if (text && !el.matches('.status-low, .status-note-text') && el.scrollWidth > el.clientWidth + 1) found.push(`the text \u201c${id.slice(0, 20)}\u201d is cut beside ${here.at(-1)}`);
    // All that may go is gone, no word of the line is left, and what has to stay is wider than the bar.
    const full = !here.length && !parts.some(({ el }) => el.matches('.bar-notice-text, .status-note-text, .start-set-line-text'));
    return { found, here, full };
  }

  const every = [];
  for (const line of Object.keys(LINES)) for (const waits of [0, 1, 12]) for (const quotas of [2, 4]) {
    for (let more = 0; more < 16; more++) every.push({ line, waits, quotas, stops: !!(more & 1), speaks: !!(more & 2), awake: !!(more & 4), low: !!(more & 8), reads: every.length % 5 < 2, mail: every.length % 7 < 2 });
  }
  const said = (how) => [how.line, how.waits && `${how.waits} waiting`, how.mail && 'messages that wait', how.stops && 'Stop', how.speaks && 'the voice', how.awake && 'Kept awake', how.low && 'low memory', how.reads && 'the list is read', `${how.quotas} limits`].filter(Boolean).join(', ');

  const some = (part, parts) => every.filter((_, i) => i % parts === part % parts);

  window.smokeRoom = {
    every, set, wrong,
    /** Each name at its own width: in a wide window with nothing else. */
    begin() {
      set({ line: 'no line', waits: 0, awake: true, quotas: 2 });
      for (const id of CAN_WAIT) widths[id] = box($(id)).width;
      return widths;
    },
    /** part of parts: only some of the ways, others for each part. */
    all(part = 0, parts = 1) {
      const found = [];
      for (const how of some(part, parts)) {
        set(how);
        const { found: now, full } = wrong();
        for (const what of now) found.push({ how: said(how), what, full });
      }
      return found;
    },
    /** What stands in the bar for good keeps its place when a line or a notice comes. */
    moved(part = 0, parts = 1) {
      const found = [];
      const places = () => new Map([...bar.querySelectorAll('button')].map((el) => [el, seen(el)]).filter(([el, at]) => el.checkVisibility() && at.bottom - at.top > 4).map(([el, at]) => [el, at.left]));
      for (const how of some(part, parts).filter((one) => one.line !== 'no line')) {
        set({ ...how, line: 'no line' });
        const before = places();
        set(how);
        const { full } = wrong();
        for (const [el, left] of places()) if (before.has(el) && Math.abs(before.get(el) - left) > 0.5) found.push({ how: said(how), what: `${el.id || el.textContent} moved from ${Math.round(before.get(el))} to ${Math.round(left)}`, full });
      }
      return found;
    },
    /** Those Tab reaches, and those that are seen. */
    async reached() {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 30))));
      const { here } = wrong();
      return { here: here.filter((id) => id !== 'session-memory'), tab: CAN_WAIT.filter((id) => id !== 'session-memory' && $(id).checkVisibility({ visibilityProperty: true })) };
    },
    end() { clear(); set({ line: 'no line', waits: 0, quotas: 2 }); $('session-memory').hidden = true; renderSpeechControl(); renderStopControl(); refreshQuotaGauge(); },
  };
  return window.smokeRoom.begin();
}

/** Up to 640 what the app has to say has a line of its own. */
const WIDTHS = [380, 440, 500, 560, 620, ...Array.from({ length: 41 }, (_, i) => 700 + i * 25)];
/** From here on what has to stay has room, whatever comes. Below it the buttons of a notice can be cut (as before). */
const ROOM_FOR_ALL = 1100;

/** In each width a third of the 480 ways, and others in the next one. All of them take a minute: PARTS 1. */
const PARTS = 3;

async function checkBarRoom({ page, picture }) {
  let list = 0;    // what the list beside it takes of the window
  const size = async (width, scale = 1) => {
    for (let i = 0; i < 3; i++) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: width + list, height: 700, deviceScaleFactor: scale, mobile: false });
      const more = width - await page.eval(`Math.round(document.getElementById('status-bar').getBoundingClientRect().width)`);
      if (!more) return;
      list += more;
    }
    throw new Error(`the bar does not get ${width} pixels`);
  };
  await size(1700);
  await page.eval(`(${room})()`);
  try {
    const wrong = [];
    for (const [i, width] of WIDTHS.entries()) {
      await size(width);
      const found = await page.eval(`[...smokeRoom.all(${i}, ${PARTS}), ...smokeRoom.moved(${i}, ${PARTS})]`);
      wrong.push(...found.filter((one) => !one.full || width >= ROOM_FOR_ALL).map((one) => `at ${width}, ${one.how}: ${one.what}`));
    }
    if (wrong.length) throw new Error(`${wrong.length} faults: ${wrong.slice(0, 5).join('; ')}`);

    // What is gone, Tab does not find, and it does when it is back. At the scales of this user the letters have other widths.
    const how = { line: 'a note with Undo', waits: 1, quotas: 2, awake: true };
    for (const [width, scale] of [[700, 2], [800, 1.25], [1024, 1], [1024, 1.5], [1300, 1.75], [1700, 2]]) {
      await size(width, scale);
      for (const line of [how.line, 'no line']) {
        await page.eval(`smokeRoom.set(${JSON.stringify({ ...how, line })})`);
        const { here, tab } = await page.eval('smokeRoom.reached()');
        if (here.join() !== tab.join()) throw new Error(`at ${width} and ${scale * 100} percent, ${line}: there are ${here}, and Tab finds ${tab}`);
        // Set once more: main can have sent the memory of the sessions meanwhile, which is another number.
        const { found } = await page.eval(`smokeRoom.set(${JSON.stringify({ ...how, line })}); smokeRoom.wrong()`);
        if (found.length) throw new Error(`at ${width} and ${scale * 100} percent, ${line}: ${found.join('; ')}`);
      }
    }
    // The one with the keyboard keeps it when it goes, and is not found once more.
    await size(650);
    await page.eval(`document.getElementById('process-view-btn').focus(); smokeRoom.set(${JSON.stringify(how)})`);
    const { here } = await page.eval('smokeRoom.reached()');
    if (here.includes('process-view-btn')) throw new Error('Processes has room at 650');
    if (await page.eval('document.activeElement.id') !== 'process-view-btn') throw new Error('the keyboard is nowhere');
    await page.eval(`document.getElementById('waiting-count-btn').focus()`);
    if ((await page.eval('smokeRoom.reached()')).tab.includes('process-view-btn')) throw new Error('Tab finds Processes, which is gone');
    await size(1024);
    await picture();
  } finally {
    await page.eval('smokeRoom.end()');
  }
}

module.exports = { checkBarRoom, room };

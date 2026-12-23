'use strict';
// Finding a setting: the list of names (public/settings-list.js) against the real form,
// what the filter and the quick switcher find, and which group the page is at.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { ROOT, cut, load } = require('../test-support/source-cut');
const { SETTINGS, settingMatches, settingsByLabel } = require('../public/settings-list');
const { settingsGroupAt, settingsKey } = require('../public/settings-find');
const { notifySettings } = require('../public/notify-settings');
const { anywhereSettings } = require('../public/from-anywhere');
const { findSwitcherExtras, SWITCHER_MAX_SETTINGS } = require('../public/switcher-actions');

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// What the page has around public/from-anywhere.js.
Object.assign(global, { isMac: false, escapeHtml: String, window: { api: { platform: 'win32' } } });

/** [{ id, label, group }] of the form, from its source. */
function inTheForm() {
  const source = read('public/settings-panel.js').replace('${notifySettings.html(notifyValues).trim()}', notifySettings.html({}))
    .replace('${anywhereSettings.html(anywhereValues).trim()}', anywhereSettings.html({}));
  return source.split('<div class="settings-section" data-group=').slice(1).flatMap((section) => {
    const group = /settings-section-title">([^<]+)</.exec(section)[1];
    return section.split(/<div class="settings-field(?: settings-field-wide)?">/).slice(1).flatMap((row) => {
      const label = /settings-label"[^>]*>([^<]+)</.exec(row)?.[1];
      const control = /settings-field-control">[^]*?\bid="([^"]+)"/.exec(row) || /settings-description" id="([^"]+)"/.exec(row); // a line that only says something
      return label ? [{ id: control[1], label, group }] : [];
    });
  });
}

test('every setting of the form is in the list, by the same name and in the same group', () => {
  const sorted = (list) => list.map(({ id, label, group }) => `${id}: ${label} (${group})`).sort();
  const form = inTheForm();
  assert.ok(form.length >= 30, `only ${form.length} were read`);
  assert.deepEqual(sorted(SETTINGS), sorted(form), 'add it to public/settings-list.js');
  assert.equal(new Set(SETTINGS.map((one) => one.id)).size, SETTINGS.length);
});

test('a setting is found by the beginning of its words, in any order', () => {
  assert.equal(settingMatches('Terminal font size', 'size term'), true);
  assert.equal(settingMatches('Terminal font size', 'size theme'), false);
  assert.equal(settingMatches('the message', 'age'), false, 'not in the middle of one');
  assert.equal(settingMatches('Terminal font', 'fonts'), true);
  assert.equal(settingMatches('Do it', 'its'), false);
  assert.equal(settingMatches('Pre-launch command', 'pre-launch'), true);
  assert.equal(settingMatches('anything', ' / '), true, 'no word says nothing');
});

test('what people call a setting finds it', () => {
  const find = (query) => SETTINGS.filter((one) => settingMatches(`${one.label} ${one.words}`, query)).map((one) => one.id);
  for (const [query, id] of [['zoom', 'sv-ui-scale'], ['dark', 'sv-terminal-theme'], ['badge', 'sv-taskbarCount'], ['sound', 'sv-speech-voice'],
    ['bash', 'sv-shell-profile'], ['yolo', 'sv-perm-mode'], ['restore', 'sv-restore-startup'], ['confirm exit', 'sv-ask-quit'], ['popup', 'sv-notifyNeedsYou'],
    ['themes', 'sv-look'], ['fonts', 'sv-terminal-font'], ['mute', 'sv-questionSound'], ['darkmode', 'sv-look'], ['shortcut', 'sv-keys'], ['keybinding', 'sv-keys'], ['autostart', 'sv-start-set'], ['minimize', 'sv-trayIcon']]) {
    assert.ok(find(query).includes(id), `${query} finds ${find(query)}`);
  }
});

test('the quick switcher finds global settings by their label, at most five, and "settings" alone finds none', () => {
  const labels = (query) => settingsByLabel(query).map((one) => one.label);
  assert.deepEqual(labels('terminal theme'), ['Terminal theme']);
  assert.deepEqual(labels('setting themes'), ['Terminal theme']);
  assert.deepEqual(labels('settings'), []);
  assert.deepEqual(labels('badge'), [], 'the other words are for the filter');
  assert.deepEqual(labels('handoff limit'), [], 'that one belongs to a project');
  const settings = (query) => settingsByLabel(query).map(({ id, label }) => ({ key: id, name: label }));
  const found = findSwitcherExtras('s', { projects: [], actions: [{ key: 'a', name: 'Open Stats' }], settings }, new Map());
  assert.equal(found.settings.length, SWITCHER_MAX_SETTINGS);
  assert.equal(found.left, labels('s').length - SWITCHER_MAX_SETTINGS);
  assert.equal(found.actions.length, 1);
});

test('the group the page is at: the first at the top, the last at the end, and none left out on the way', () => {
  const tops = [0, 500, 900, 1300, 1400, 1500];
  const page = { height: 700, full: 1650 };
  assert.equal(settingsGroupAt(tops, { ...page, top: 0 }), 0);
  assert.equal(settingsGroupAt(tops, { ...page, top: 950 }), 5);
  const seen = [];
  for (let top = 0; top <= 950; top += 5) seen.push(settingsGroupAt(tops, { ...page, top }));
  assert.deepEqual([...new Set(seen)], [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(seen, [...seen].sort());
  assert.equal(settingsGroupAt([0, 200], { height: 700, full: 500, top: 0 }), 0, 'nothing to scroll');
  assert.equal(settingsGroupAt([], { height: 700, full: 500, top: 0 }), 0);
});

test('Ctrl+F and "/" go to the filter, "/" not while something is typed', () => {
  const key = (e, more) => settingsKey({ code: '', ...e }, { mac: false, typing: false, ...more });
  assert.equal(key({ key: 'f', ctrlKey: true }, { typing: true }), 'filter');
  assert.equal(key({ key: 'F', ctrlKey: true }), 'filter', 'Caps Lock');
  assert.equal(key({ key: 'f', ctrlKey: true, shiftKey: true }), null);
  assert.equal(key({ key: 'f' }), null);
  assert.equal(key({ key: 'f', metaKey: true }, { mac: true }), 'filter');
  assert.equal(key({ key: '/', shiftKey: true }), 'filter', 'a keyboard with "/" on Shift+7');
  assert.equal(key({ key: '/' }, { typing: true }), null);
  assert.equal(key({ key: 'Escape' }, { typing: true }), 'escape');
  assert.equal(key({ key: 'Escape', isComposing: true }), null);
});

test('the gear opens the settings and closes them again, asks before typed text goes, and finds what was left', async () => {
  /** form: { project, edited, stays }, what is on the page; shown: whether it can be seen. */
  const press = async (form, shown) => {
    const did = [];
    const viewer = { style: { display: shown ? 'flex' : 'none' } };
    const told = form && { project: !!form.project, isEdited: () => !!form.edited, leave: async () => { did.push('leave'); if (!form.stays) viewer.style.display = 'none'; } };
    await load(cut('public/settings-find.js', '  async function press() {', '  window.SettingsFind = {'), {
      file: 'public/settings-find.js',
      globals: { form: told, viewer, returnToSettings: (scope) => { did.push(`back to ${scope}`); return true; }, openSettingsViewer: async (scope) => { did.push(`open ${scope}`); } },
    }).press();
    return did;
  };
  assert.deepEqual(await press(null, false), ['open global'], 'the first time');
  assert.deepEqual(await press({}, true), ['leave'], 'a second press closes them');
  assert.deepEqual(await press({ edited: true, stays: true }, true), ['leave']);
  assert.deepEqual(await press({ edited: true }, false), ['back to global'], 'typed, and left for a look at a session');
  assert.deepEqual(await press({}, false), ['open global'], 'nothing typed: read anew');
  assert.deepEqual(await press({ project: true }, true), ['leave', 'open global'], 'from the settings of a folder to the global ones');
  assert.deepEqual(await press({ project: true, edited: true, stays: true }, true), ['leave'], 'not over what the user wants to keep');
});

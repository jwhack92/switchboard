'use strict';
// public/tab-again.js: a click on the tab that is open already.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

/** over: which views are on screen. Answers what the click did. */
function click(tab, ...over) {
  const did = [];
  const view = (name) => ({ name, style: { display: over.includes(name) ? 'flex' : 'none' } });
  const globals = Object.fromEntries(['settingsViewer', 'terminalArea', 'statsViewer', 'jsonlViewer', 'planViewer', 'memoryViewer'].map((name) => [name, view(name)]));
  const page = load(cut('public/tab-again.js', 'function showTabAgain(', "if (typeof module !== 'undefined'"), {
    file: 'public/tab-again.js',
    globals: {
      ...globals, isViewShown: (el) => el.style.display !== 'none',
      closeSettingsViewer: ({ isKept }) => { did.push(isKept ? 'settings away, kept' : 'settings closed'); globals.settingsViewer.style.display = 'none'; },
      showSessionsArea: () => did.push('sessions'), uncoverPage: (el) => did.push(el.name), hideAllViewers: () => did.push('all away'), showProjectHome: () => did.push('project'),
    },
  });
  page.showTabAgain(tab);
  return did;
}

test('what lies over the page of the tab goes, and typed settings are kept', () => {
  assert.deepEqual(click('sessions', 'settingsViewer'), ['sessions']);
  assert.deepEqual(click('sessions', 'memoryViewer'), ['sessions']);
  assert.deepEqual(click('stats', 'settingsViewer'), ['settings away, kept', 'statsViewer']);
  assert.deepEqual(click('projects', 'settingsViewer'), ['settings away, kept']);
  assert.deepEqual(click('projects', 'jsonlViewer'), ['all away', 'project']);
  assert.deepEqual(click('plans', 'settingsViewer'), ['settings away, kept']);
});

test('with nothing over it the click changes nothing', () => {
  assert.deepEqual(click('sessions', 'terminalArea'), []);
  assert.deepEqual(click('stats', 'statsViewer'), []);
  assert.deepEqual(click('projects', 'terminalArea'), []);
  assert.deepEqual(click('memory', 'memoryViewer'), [], 'a note belongs to its list');
});

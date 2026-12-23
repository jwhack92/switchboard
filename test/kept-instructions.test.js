'use strict';
// The first message of a new session that was typed and not sent comes back with its dialog
// (public/dialogs.js, public/typed-drafts.js). The instructions of the folder stand in the same
// dialog. Only those the user changed there come back too: else a kept message would bring the ones
// the folder had when it was typed, and the session would start without those it has now.

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { cut } = require('../test-support/source-cut');
const { typedDrafts } = require('../test-support/typed-drafts');

const FIELD = '[data-config-field="appendSystemPrompt"] [data-config-input]';

/** Opens the dialog in a folder with these instructions. type(...) is what the user does in it. */
async function open(drafts, folderHas) {
  const instructions = { value: folderHas, dispatchEvent() {} };
  let text = '';
  const button = () => ({ focus() {} });
  const parts = { [FIELD]: instructions, '.sp-first-message': button(), '.new-session-cancel-btn': button(), '.new-session-start-btn': button() };
  const heard = [];
  const make = () => ({ appendChild() {}, remove() {}, querySelector: (selector) => parts[selector], addEventListener: (type, fn) => { if (type === 'input') heard.push(fn); } });
  const ctx = vm.createContext({
    Event: class {}, escapeHtml: String, shortProjectPath: String,
    document: { createElement: make, body: { appendChild() {} }, addEventListener() {}, removeEventListener() {} },
    holdDialogKeys: () => ({ release() {} }), isTopLayer: () => true,
    mountSessionConfig: () => ({ getOptions: () => ({ appendSystemPrompt: instructions.value }) }),
    window: {
      TypedDrafts: drafts, api: { getEffectiveSettings: async () => ({}) },
      SavedPrompts: { addFirstMessage: () => ({ text: () => text, setText: (value) => { text = value; } }) },
    },
    launchNewSession() {},
  });
  vm.runInContext(cut('public/dialogs.js', 'function holdFields(', 'async function showResumeSessionDialog('), ctx);
  await ctx.showNewSessionDialog({ projectPath: '/work/p' });
  return {
    message: () => text, instructions: () => instructions.value,
    type(message, added = null) { text = message; if (added !== null) instructions.value = added; for (const fn of heard) fn(); },
  };
}

test('a kept first message does not bring back what the folder had as instructions when it was typed', async () => {
  const drafts = typedDrafts();
  (await open(drafts, 'Answer in English.')).type('Mend the wall');
  const again = await open(drafts, 'Answer in German.');
  assert.equal(again.message(), 'Mend the wall');
  assert.equal(again.instructions(), 'Answer in German.');
});

test('instructions that were typed in the dialog come back', async () => {
  const drafts = typedDrafts();
  (await open(drafts, 'Answer in English.')).type('Mend the wall', 'Answer in English. Be short.');
  const again = await open(drafts, 'Answer in English.');
  assert.equal(again.instructions(), 'Answer in English. Be short.');
  again.type('Mend the wall and the gate');
  assert.equal((await open(drafts, 'Answer in English.')).instructions(), 'Answer in English. Be short.');
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildPtyEnv } = require('../pty-env');

// What a Claude session or an editor sets for its own children is not handed to a
// new session. What the user has set is, also when Switchboard was started from there.

const after = (env) => buildPtyEnv({ PATH: '/usr/bin', ...env }, 'linux');
const CLAUDE = { CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli' };
const VSCODE = '/usr/share/code/resources/app/extensions/git/dist/';

test('started from a Claude session: its editor that does nothing goes', () => {
  assert.deepEqual(after({ ...CLAUDE, GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: ':', VISUAL: '/usr/bin/true', EDITOR: '"C:\\Program Files\\Git\\usr\\bin\\true.exe"' }), { PATH: '/usr/bin' });
  assert.deepEqual(after({ CLAUDE_CODE_SESSION_ID: 'x', GIT_EDITOR: 'true' }), { PATH: '/usr/bin' });
});

test('started from a Claude session: the user\'s own editor stays', () => {
  const own = { GIT_EDITOR: 'code --wait', GIT_SEQUENCE_EDITOR: 'interactive-rebase-tool', VISUAL: 'nvim', EDITOR: 'vim' };
  assert.deepEqual(after({ ...CLAUDE, ...own }), { PATH: '/usr/bin', ...own });
  assert.equal(after({ ...CLAUDE, EDITOR: '/opt/truest/edit' }).EDITOR, '/opt/truest/edit');
});

test('without a Claude session around it, an editor that does nothing is the user\'s choice', () => {
  assert.equal(after({ GIT_EDITOR: 'true' }).GIT_EDITOR, 'true');
});

test('started from the terminal of VS Code: what leads to that window goes, "code --wait" stays', () => {
  assert.deepEqual(after({
    TERM_PROGRAM: 'vscode', VISUAL: 'code --wait',
    GIT_EDITOR: `"${VSCODE}git-editor.sh"`, GIT_ASKPASS: `${VSCODE}askpass.sh`,
    VSCODE_GIT_EDITOR_NODE: '/usr/share/code/code', VSCODE_GIT_EDITOR_MAIN: `${VSCODE}git-editor-main.js`, VSCODE_GIT_EDITOR_EXTRA_ARGS: '',
    VSCODE_GIT_ASKPASS_NODE: '/usr/share/code/code', VSCODE_GIT_ASKPASS_MAIN: `${VSCODE}askpass-main.js`, VSCODE_GIT_IPC_HANDLE: '/run/user/1/vscode-git-1.sock',
  }), { PATH: '/usr/bin', TERM_PROGRAM: 'vscode', VISUAL: 'code --wait' });
  const windows = 'c:\\Users\\me\\AppData\\Local\\Programs\\Microsoft VS Code\\resources\\app\\extensions\\git\\dist\\askpass.sh';
  assert.equal('GIT_ASKPASS' in after({ GIT_ASKPASS: windows }), false);
  assert.equal(after({ GIT_ASKPASS: '/usr/bin/ksshaskpass' }).GIT_ASKPASS, '/usr/bin/ksshaskpass');
});

test('started from the terminal of Neovim: an editor that names that Neovim goes, "nvim" stays', () => {
  const NVIM = '/run/user/1/nvim.42.0';
  const env = after({ NVIM, GIT_EDITOR: `nvim --server ${NVIM} --remote-wait`, VISUAL: 'nvim --server "$NVIM" --remote', EDITOR: 'nvim' });
  assert.deepEqual(env, { PATH: '/usr/bin', NVIM, EDITOR: 'nvim' });
});

test('on Windows the names count in any case', () => {
  assert.equal('Git_Editor' in buildPtyEnv({ claudecode: '1', Git_Editor: 'true' }, 'win32'), false);
});

test('the environment it was given is not changed', () => {
  const given = { ...CLAUDE, GIT_EDITOR: 'true' };
  buildPtyEnv(given, 'linux');
  assert.equal(given.GIT_EDITOR, 'true');
});

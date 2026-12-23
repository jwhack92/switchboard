'use strict';
// repo-web-url.js: the page of a repository in the browser, made from the
// address of its remote "origin".
//
// The remote is only read, never handed on: it can hold a user name, a password
// or a token. The address is put together anew from the host, which has to be one
// of three, and the path. Whatever else stood in the remote is not in it, and a
// remote of another form or host has no page here.

/** Host in the remote → host of the page. The second kind is for SSH over port 443. */
const HOSTS = {
  'github.com': 'github.com', 'www.github.com': 'github.com', 'ssh.github.com': 'github.com',
  'gitlab.com': 'gitlab.com', 'www.gitlab.com': 'gitlab.com', 'altssh.gitlab.com': 'gitlab.com',
  'bitbucket.org': 'bitbucket.org', 'www.bitbucket.org': 'bitbucket.org', 'altssh.bitbucket.org': 'bitbucket.org',
};
// git@github.com:owner/name.git. With "://" it is a URL, and C:\folder has no such host.
const SCP_FORM = /^(?:[^@/:\s]+@)?([\w.-]+):(?!\/\/)\/?(.+)$/;
/** What the three allow in the name of an owner, a group or a repository. */
const NAME = /^[\w.-]+$/;

/** { host, path } of a remote, or null. */
function partsOf(remote) {
  if (/^(?:https?|ssh|git|git\+ssh):\/\//i.test(remote)) {
    try {
      const url = new URL(remote.replace(/^[a-z+]+:/i, 'https:')); // only a known scheme has a host that is read alike
      return { host: url.hostname, path: url.pathname };
    } catch { return null; }
  }
  const scp = SCP_FORM.exec(remote);
  return scp && { host: scp[1], path: scp[2] };
}

/** "https://github.com/owner/name", or null. */
function repoWebUrl(remote) {
  if (typeof remote !== 'string' || remote.length > 2000) return null;
  const parts = partsOf(remote.trim());
  const host = parts && Object.hasOwn(HOSTS, parts.host.toLowerCase()) && HOSTS[parts.host.toLowerCase()];
  if (!host) return null;
  const names = parts.path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').split('/');
  // GitLab has groups in groups, the other two an owner and a name.
  if (names.length < 2 || (names.length > 2 && host !== 'gitlab.com')) return null;
  if (!names.every((name) => NAME.test(name) && !/^\.+$/.test(name))) return null;
  return `https://${host}/${names.join('/')}`;
}

/** The one call of the page: the address for a folder, or null, also when it is no repository. */
function registerRepoWebUrl({ ipcMain, originOf }) {
  ipcMain.handle('get-repo-web-url', async (_event, folder) => {
    if (typeof folder !== 'string' || !folder) return null;
    // Nothing is logged: git's message can have the remote in it.
    try { return repoWebUrl(await originOf(folder)); } catch { return null; }
  });
}

module.exports = { repoWebUrl, registerRepoWebUrl };

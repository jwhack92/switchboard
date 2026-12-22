'use strict';
// cloud-sessions.js: the cloud sessions of Claude Code (claude.ai/code) that this app
// knows, and how the claude program is started for one. The page is public/cloud-sessions.js.
//
// Claude Code documents no way to list them all, so the list has those that were started,
// attached to or added here, and those a transcript reports (public/cloud-link.js).
// Nothing here asks the network, and nobody's login is read: every step is the claude
// program in a terminal, or the browser.
//   claude --cloud "text"       starts one
//   claude --cloud <id>         attaches, where the account has that
//   claude --teleport <id>      goes on with a copy here
//   https://code.claude.com/docs/en/claude-code-on-the-web
//
// Ids come from programs. Only what CloudLink lets through is kept, passed on or opened,
// and none goes into the log: who has one of claude.ai can look for that session.
//
// main.js loads this file after its reloader line: a change here needs an app restart.

const CloudLink = require('./public/cloud-link');
const { nameOf } = CloudLink;

const KEY = 'cloudSessions';
const REMOVED_KEPT = 500;
const LISTED_KEPT = 300;
const TEXT_MAX = 20000;
const LOOKED_THROUGH = 64 * 1024; // of what a start prints; later it is the conversation
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isPath = (value) => typeof value === 'string' && value !== '';
const timeOf = (value) => (Number.isFinite(value) && value > 0 ? value : null);

/** What is stored, whatever it is: { list, removed }. */
function cleanStored(stored) {
  const seen = new Set();
  const list = (stored?.v === 1 && Array.isArray(stored.list) ? stored.list : [])
    .filter((one) => CloudLink.isId(one?.id) && !seen.has(one.id) && seen.add(one.id))
    .map((one) => ({ id: one.id, name: nameOf(one.name), folder: isPath(one.folder) ? one.folder : null, from: ['started', 'attached', 'linked'].includes(one.from) ? one.from : 'added', addedAt: timeOf(one.addedAt), lookedAt: timeOf(one.lookedAt) }));
  return { list, removed: Array.isArray(stored?.removed) ? stored.removed.filter(CloudLink.isId) : [] };
}

/**
 * What to start for sessionOptions.cloud: { args, plain, cloud } or { error }.
 *   { start: text } | { attach: id } | { takeOver: id }
 * plain: a terminal that is no session of this computer. The third one becomes such a session.
 */
function planCloud(cloud) {
  if (cloud?.start !== undefined) {
    const text = typeof cloud.start === 'string' ? cloud.start.replace(/\0/g, '').trim() : '';
    if (!text) return { error: 'Write what the cloud session is to do.' };
    if (text.length > TEXT_MAX) return { error: `The text is too long: ${TEXT_MAX} characters at most.` };
    // Claude Code would attach to it, or send it a message.
    if (/^(?:(?:https?:\/\/)?claude\.ai\/|session_|cse_)\S*$/i.test(text)) return { error: 'This is the link of a session. Add it to the list instead.' };
    // One that begins with "-" would be read as an option. A space before it changes nothing for Claude.
    return { args: ['--cloud', text.startsWith('-') ? ` ${text}` : text], plain: true, cloud: { start: text } };
  }
  const id = cloud?.attach ?? cloud?.takeOver;
  if (!CloudLink.isId(id)) return { error: 'This is not the ID of a cloud session.' };
  return cloud.attach !== undefined ? { args: ['--cloud', id], plain: true, cloud: { attach: id } } : { args: ['--teleport', id], plain: false, cloud: { takeOver: id } };
}

/**
 * db            { getSetting, setSetting, listCloudReports, getMeta }
 * openExternal(address)
 * changed()     the list is another one
 * terminalOf(id)   the terminal that is attached to it, in whichever window, or null
 * hasTranscript(id), follow(session, id, newId)   for a session that was taken over (session-transitions.js)
 */
function createCloudSessions({ db, openExternal, changed, terminalOf = () => null, hasTranscript = () => false, follow = () => {}, now = Date.now }) {
  const undo = new Map(); // id -> what was removed in this run of the app
  const read = () => cleanStored(db.getSetting(KEY));
  function save({ list, removed }) {
    db.setSetting(KEY, { v: 1, list: list.slice(0, LISTED_KEPT), removed: removed.slice(-REMOVED_KEPT) });
    changed();
  }

  /** Those the transcripts report, the newest session first. */
  function reported() {
    const found = new Map();
    const rows = db.listCloudReports().map((row) => ({ ...row, at: Date.parse(row.modified) || 0 })).sort((a, b) => b.at - a.at);
    for (const row of rows) {
      for (const id of CloudLink.idsOf(row.cloud)) {
        if (found.has(id)) continue;
        const name = nameOf(db.getMeta(row.sessionId)?.name || row.customTitle || row.aiTitle || row.summary);
        found.set(id, { id, name, folder: row.projectPath || null, from: 'linked', addedAt: row.at || null, lookedAt: null });
      }
    }
    return found;
  }

  function list() {
    const { list: own, removed } = read();
    const all = new Map([...reported()].filter(([id]) => !removed.includes(id)));
    for (const one of own) all.set(one.id, one);
    const last = (one) => Math.max(one.lookedAt || 0, one.addedAt || 0);
    return [...all.values()].sort((a, b) => last(b) - last(a)).map((one) => {
      const terminal = terminalOf(one.id);
      return { ...one, address: CloudLink.addressFor(one.id), ...(terminal && { terminal }) };
    });
  }

  /** Puts one into the list, or brings what it says up to date. */
  function note(id, { name = '', folder = null, from = 'added', looked = false } = {}) {
    const stored = read();
    const known = stored.list.find((one) => one.id === id) || reported().get(id);
    const one = {
      id, name: nameOf(name) || known?.name || '', folder: folder || known?.folder || null, from: known?.from || from,
      addedAt: known?.addedAt || now(), lookedAt: looked ? now() : known?.lookedAt || null,
    };
    save({ list: [one, ...stored.list.filter((other) => other.id !== id)], removed: stored.removed.filter((other) => other !== id) });
    undo.delete(id); // it is there again: an Undo would put the old one over it
  }

  function add(link, name, folder) {
    const id = CloudLink.idTyped(link);
    if (!id) return { error: 'This is not the link of a cloud session. It looks like https://claude.ai/code/session_…' };
    const there = list().some((one) => one.id === id);
    note(id, { name, folder: isPath(folder) ? folder : null });
    return { ok: true, id, there };
  }

  function remove(id) {
    const one = list().find((other) => other.id === id);
    if (!one) return false;
    const stored = read();
    undo.set(id, stored.list.find((other) => other.id === id) || null);
    save({ list: stored.list.filter((other) => other.id !== id), removed: [...stored.removed.filter((other) => other !== id), id] });
    return true;
  }

  function putBack(id) {
    if (!undo.has(id)) return false;
    const stored = read();
    const one = undo.get(id);
    undo.delete(id);
    save({ list: one ? [one, ...stored.list.filter((other) => other.id !== id)] : stored.list, removed: stored.removed.filter((other) => other !== id) });
    return true;
  }

  /** Only one of the list is opened. */
  async function open(id) {
    const one = list().find((other) => other.id === id);
    if (!one) return false;
    // The reason of a failure can have the address in it.
    try { await openExternal(one.address); } catch { return false; }
    if (list().some((other) => other.id === id)) note(id, { looked: true }); // removed meanwhile, it stays so
    return true;
  }

  // --- The terminals ---

  /** The terminal runs by then: a list that cannot be saved must not take it down. db.js tells of the disk. */
  function noteQuietly(...args) {
    try { note(...args); } catch {}
  }

  /** A terminal runs for it. session: its record in main, with cloud as planCloud gave it. */
  function began(session, id) {
    const { cloud, projectPath } = session;
    if (cloud.attach) {
      try { cloud.name = list().find((one) => one.id === cloud.attach)?.name; } catch {}
    }
    if (cloud.start) session.cloudPrinted = '';
    else noteQuietly(cloud.attach || cloud.takeOver, { folder: projectPath, from: 'attached', looked: true });
    if (cloud.takeOver) session.takesOver = id;
  }

  /** What the terminal prints, until the address of the new session is in it. */
  function printed(session, data) {
    if (typeof session.cloudPrinted !== 'string') return;
    session.cloudPrinted += data;
    const id = CloudLink.idPrinted(session.cloudPrinted, session.cloud.start);
    if (!id && session.cloudPrinted.length < LOOKED_THROUGH) return;
    session.cloudPrinted = null;
    if (id) noteQuietly(id, { name: session.cloud.start, folder: session.projectPath, from: 'started', looked: true });
  }

  /**
   * The program of a session that was taken over says which id it has here. Teleport
   * chooses it, so the terminal began under one of ours. Until there is a conversation
   * under it: a later change is a /clear, and session-transitions.js follows that.
   */
  function idSaid(id, session, said) {
    if (!session.takesOver || said === id || typeof said !== 'string' || !SESSION_ID.test(said)) return;
    if (id !== session.takesOver && hasTranscript(id)) { session.takesOver = null; return; }
    follow(session, id, said);
  }

  return { list, add, remove, putBack, open, began, printed, ended: (session) => printed(session, '\n'), idSaid };
}

function registerCloudSessions({ ipcMain, cloudSessions }) {
  ipcMain.handle('cloud-sessions', () => cloudSessions.list());
  ipcMain.handle('cloud-session-add', (_event, link, name, folder) => cloudSessions.add(link, name, folder));
  ipcMain.handle('cloud-session-remove', (_event, id) => cloudSessions.remove(id));
  ipcMain.handle('cloud-session-put-back', (_event, id) => cloudSessions.putBack(id));
  ipcMain.handle('cloud-session-open', (_event, id) => cloudSessions.open(id));
}

module.exports = { planCloud, createCloudSessions, registerCloudSessions };

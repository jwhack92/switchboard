'use strict';
// The one drag order of the sidebar's projects, keyed by folder path and kept
// in main so that every window shows the same one.

const ORDER_KEY = 'sidebarProjectOrder';

const isPath = (p) => typeof p === 'string' && p !== '';

/**
 * Adds the folders the order does not hold yet: at the front, except those in
 * lastPaths (Scratch), which join at the end. A folder that is not listed keeps
 * its place, since a window may list only some of them.
 */
function mergeFolders(order, folders, { lastPaths = [] } = {}) {
  const listed = [...new Set(Array.isArray(folders) ? folders.filter(isPath) : [])];
  const unknown = listed.filter((p) => !order.includes(p));
  if (!unknown.length) return { order, changed: false };
  if (!order.length) return { order: unknown, changed: true };
  const last = unknown.filter((p) => lastPaths.includes(p));
  const first = unknown.filter((p) => !lastPaths.includes(p));
  return { order: [...first, ...order, ...last], changed: true };
}

/**
 * The order with `path` moved in front of `beforePath`, or to the end when
 * there is none. A path or a target the order does not hold changes nothing: a
 * window that is behind must not move a project somewhere it was not dropped.
 */
function moveFolder(order, path, beforePath) {
  const toEnd = beforePath === null || beforePath === undefined;
  if (!order.includes(path) || path === beforePath || (!toEnd && !order.includes(beforePath))) return order;
  const rest = order.filter((p) => p !== path);
  rest.splice(toEnd ? rest.length : rest.indexOf(beforePath), 0, path);
  return rest;
}

function createProjectOrder({ getSetting, setSetting, broadcast }) {
  function get() {
    const stored = getSetting(ORDER_KEY);
    const ok = !!stored && stored.v === 1 && Array.isArray(stored.order) && stored.order.every(isPath);
    return ok ? [...stored.order] : [];
  }

  function save(order) {
    setSetting(ORDER_KEY, { v: 1, order });
    broadcast('project-order', order);
  }

  function sync(folders, options) {
    const merged = mergeFolders(get(), folders, options);
    if (merged.changed) save(merged.order);
    return merged.order;
  }

  function move(path, beforePath) {
    const before = get();
    const after = moveFolder(before, path, beforePath);
    if (after.some((p, i) => p !== before[i])) save(after);
    return after;
  }

  /** For folder-groups.js, which moves several at once: the order with these folders in it, not yet saved, and the saving. */
  const merge = (folders) => mergeFolders(get(), folders).order;
  function set(order) {
    if (order.join('\n') !== get().join('\n')) save(order);
  }

  return { get, sync, move, merge, set };
}

module.exports = { mergeFolders, moveFolder, createProjectOrder };

'use strict';
// Groups of folders with a name of their own, for the Sessions list, the Projects
// tab and the quick switcher. Kept in main, so that every window shows the same.
//
// A group has no place of its own: its folders stand next to each other in the
// one order of the folders (project-order.js), and it stands where they do.
// Every change here keeps them together. A worktree is not in a group itself, it
// goes with its repository (public/folder-groups.js).

const { randomUUID } = require('crypto');
const { samePathKey, repositoryOf } = require('./public/worktree-groups');

const GROUPS_KEY = 'folderGroups';
const NAME_MAX = 60;

const isPath = (p) => typeof p === 'string' && p !== '';
// Something in it has to be seen: not only spaces, marks for the direction or for joining.
const SEEN = /[^\s\p{Cc}\p{Cf}\p{DI}\p{M}]/u;
function tidyName(given) {
  const name = typeof given === 'string' ? given.normalize().replace(/[\s\p{Cc}]+/gu, ' ').trim() : '';
  if (!SEEN.test(name)) return '';
  if (name.length <= NAME_MAX) return name;
  // Never through the middle of a character: an emoji can be ten units long.
  const next = [...new Intl.Segmenter().segment(name.slice(0, NAME_MAX * 2))].find(({ index, segment }) => index + segment.length > NAME_MAX);
  return name.slice(0, next.index).trim();
}
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

/** What is stored, whatever it is, as groups: each with a folder, and each folder in one of them. */
function cleanGroups(stored) {
  const taken = new Set();
  const groups = [];
  for (const { id, name, folders, folded } of stored?.v === 1 && Array.isArray(stored.groups) ? stored.groups.filter(Boolean) : []) {
    if (typeof id !== 'string' || !/^[\w-]+$/.test(id) || groups.some((group) => group.id === id) || !tidyName(name) || !Array.isArray(folders)) continue;
    const own = folders.filter((path) => isPath(path) && !taken.has(samePathKey(path)) && taken.add(samePathKey(path)));
    if (own.length) groups.push({ id, name: tidyName(name), folders: own, folded: folded === true });
  }
  return groups;
}

/**
 * The order with the folders of each group together, where the first of them is. They can be
 * apart: an older version of the app moves each by itself, and so does every window while a
 * group is dissolved that Undo brings back.
 */
function together(order, groups) {
  const groupAt = new Map(groups.flatMap((group) => group.folders.map((path) => [samePathKey(path), group])));
  const members = new Map(groups.map((group) => [group, []]));
  const its = order.map((path) => members.get(groupAt.get(samePathKey(path))));
  order.forEach((path, i) => its[i]?.push(path));
  return order.flatMap((path, i) => (!its[i] ? [path] : its[i][0] === path ? its[i] : []));
}

/** The order with `moved`, in the sequence given, at the place that `at(rest)` answers. */
function moveTogether(order, moved, at) {
  const rest = order.filter((path) => !moved.includes(path));
  rest.splice(at(rest), 0, ...moved);
  return rest;
}

/**
 * projectOrder: { get, set, merge } of project-order.js.
 * change(action) answers { groups, order, before }, before being both as they were in that moment: a window can be behind. Or { taken: true, ... } for a name that another group has. The actions:
 *   { type: 'place', folders, group, next }   puts folders into a group: { id }, { name } for a new one or the
 *                                             one with that name, null for none. next: { path } or { group: id },
 *                                             and after: beside what they go. Without it at the end of the group
 *   { type: 'move', id, next }                the whole group beside something
 *   { type: 'order', path, before }           one folder in front of another one, or to the end with null, as project-order.js moves it
 *   { type: 'rename', id, name }
 *   { type: 'fold', ids, folded }              one or several
 *   { type: 'dissolve', id }                  its folders stay where they are
 *   { type: 'back', before, after }           a move undone: both { groups, order }, as they were before it and right after it.
 *                                             Answers stale: true, and changes nothing, when something was moved since
 *   { type: 'restore', group }                a dissolved one as it was, without folders that are in another by now.
 *                                             Into the one that has its name by now, if there is one
 */
function createFolderGroups({ getSetting, setSetting, broadcast, projectOrder, newId = () => randomUUID().slice(0, 8) }) {
  const get = () => cleanGroups(getSetting(GROUPS_KEY));

  function save(next) {
    const groups = next.filter((group) => group.folders.length);
    if (JSON.stringify(groups) !== JSON.stringify(get())) {
      setSetting(GROUPS_KEY, { v: 1, groups });
      broadcast('folder-groups', groups);
    }
    return groups;
  }

  const isIn = (group, path) => group.folders.some((own) => samePathKey(own) === samePathKey(path));
  const membersOf = (group, order) => order.filter((path) => isIn(group, path));

  /**
   * The place beside `next` in an order that what moves is not in; null when it is not there.
   * No group is torn: beside a folder of another group is beside that group, and with others of
   * `target` still in the order, only a place among those will do.
   */
  function besides(next, groups, rest, target) {
    const inOne = (path) => groups.find((group) => isIn(group, path));
    const group = next.group ? groups.find(({ id }) => id === next.group) : isPath(next.path) && inOne(next.path);
    if (target && group !== target && membersOf(target, rest).length) return null;
    const there = group && (next.group || group !== target) ? membersOf(group, rest) : rest.filter((path) => path === next.path);
    if (!there.length) return null;
    return next.after ? rest.indexOf(there.at(-1)) + 1 : rest.indexOf(there[0]);
  }

  function place({ folders, group: to, next }) {
    const groups = get();
    // A worktree that is drawn by itself has its own place in the order, and takes its repository along.
    const moved = [...new Set(Array.isArray(folders) ? folders.filter(isPath).flatMap((path) => [path, repositoryOf(path)]) : [])];
    const paths = [...new Set(moved.map(repositoryOf))];
    const name = tidyName(to?.name);
    if (!paths.length || (to && !to.id && !name)) return groups;
    let target = to ? groups.find((group) => (to.id ? group.id === to.id : sameName(group.name, name))) : null;
    if (to?.id && !target) return groups;    // dissolved in another window
    const isNew = !!to && !target;
    if (isNew) groups.push(target = { id: newId(), name, folders: [], folded: false });

    // One that no window has listed yet has no place in the order.
    const order = together(projectOrder.merge(moved), groups);
    const keys = new Set(paths.map(samePathKey));
    const left = groups.find((group) => group !== target && isIn(group, paths[0]));
    for (const group of groups) if (group !== target) group.folders = group.folders.filter((path) => !keys.has(samePathKey(path)));
    const had = new Set(target?.folders.map(samePathKey));
    target?.folders.push(...paths.filter((path) => !had.has(samePathKey(path))));

    projectOrder.set(moveTogether(order, moved, (rest) => {
      const beside = next && besides(next, groups, rest, target);
      if (Number.isInteger(beside)) return beside;
      // Never into the middle of the group it left.
      const nearby = membersOf((isNew ? left : target || left) || { folders: [] }, rest);
      if (nearby.length) return rest.indexOf(nearby.at(-1)) + 1;
      return order.slice(0, order.indexOf(moved[0])).filter((path) => !moved.includes(path)).length;
    }));
    return save(groups);
  }

  /** What came since, a new folder or a group that was folded, stays. */
  function putBack(groups, { before, after }) {
    const [was, then] = [before, after].map((state) => ({ groups: cleanGroups({ v: 1, groups: state?.groups }), order: Array.isArray(state?.order) ? state.order.filter(isPath) : [] }));
    const placesOf = (all) => JSON.stringify(all.map(({ id, name, folders }) => [id, name, folders]));
    const now = projectOrder.get();
    if (JSON.stringify(now.filter((path) => then.order.includes(path))) !== JSON.stringify(then.order) || placesOf(groups) !== placesOf(then.groups)) return { stale: true, groups };
    projectOrder.set([...now.filter((path) => !was.order.includes(path)), ...was.order]);
    const folded = new Map(groups.map((group) => [group.id, group.folded]));
    return { stale: false, groups: save(was.groups.map((group) => ({ ...group, folded: folded.get(group.id) ?? group.folded }))) };
  }

  function changed(action) {
    const groups = get();
    const group = groups.find(({ id }) => id === action.id);
    if (action.type === 'place') return { groups: place(action) };
    if (action.type === 'restore') {
      const [back] = cleanGroups({ v: 1, groups: [action.group] });
      if (!back || groups.some(({ id }) => id === back.id)) return { groups };
      const same = groups.find((group) => sameName(group.name, back.name));
      if (same) return { groups: place({ folders: back.folders.filter((path) => !groups.some((group) => isIn(group, path))), group: { id: same.id } }) };
      const all = cleanGroups({ v: 1, groups: [...groups, back] });
      projectOrder.set(together(projectOrder.get(), all));
      return { groups: save(all) };
    }
    if (action.type === 'back') return putBack(groups, action);
    if (action.type === 'order') { projectOrder.move(action.path, action.before); return { groups }; }
    if (action.type === 'fold') {
      for (const one of groups) if (Array.isArray(action.ids) && action.ids.includes(one.id)) one.folded = action.folded === true;
      return { groups: save(groups) };
    }
    if (!group) return { groups };
    if (action.type === 'move') return { groups: place({ folders: projectOrder.get().filter((path) => isIn(group, repositoryOf(path))), group: { id: group.id }, next: action.next }) };
    if (action.type === 'dissolve') return { groups: save(groups.filter((one) => one !== group)) };
    if (action.type === 'rename') {
      const name = tidyName(action.name);
      if (groups.some((one) => one !== group && sameName(one.name, name))) return { taken: true, groups };
      if (name) group.name = name;
    }
    return { groups: save(groups) };
  }

  function change(action) {
    const before = { groups: get(), order: projectOrder.get() };
    return { ...changed(action || {}), order: projectOrder.get(), before };
  }

  return { get, change };
}

module.exports = { createFolderGroups, cleanGroups, GROUPS_KEY, NAME_MAX };

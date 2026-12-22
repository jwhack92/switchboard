// project-slug.js: the folder name made out of a project's name.
//
// One file for both sides, like text-base.js: the page shows it while the name
// is typed (window.ProjectSlug), projects.js makes the folder with it. Only new
// projects ask for it; a project that exists keeps the folder it has.
// Pure: no DOM, no fs.

(function (root) {
  const SLUG_MAX = 60;
  // Windows keeps these names for devices. mkdir makes such a folder, but no
  // process starts in it. On every system, as a projects folder can be shared.
  const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

  /** Lowercase, runs of non [a-z0-9] become "-", trimmed, at most SLUG_MAX chars. '' when nothing is left. */
  function slugify(name) {
    let slug = String(name || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (slug.length > SLUG_MAX) slug = slug.slice(0, SLUG_MAX).replace(/-+$/g, '');
    return DEVICE.test(slug) ? `${slug}-project` : slug;
  }

  /** False when letters or digits of the name are missing in its slug: the user would not know it again. */
  function saysTheName(name) {
    const rest = String(name || '').replace(/[a-z0-9]/gi, '');
    return !!slugify(name) && !/[\p{L}\p{N}]/u.test(rest);
  }

  const api = { slugify, saysTheName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ProjectSlug = api;
})(typeof window !== 'undefined' ? window : globalThis);

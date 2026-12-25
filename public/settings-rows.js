// The form of the Settings page as HTML, made from the list of the settings (settings-list.js).
//
//   SettingsRows.formHtml(isProject, facts)     all groups, each with its usual settings and the rare ones behind "More"
//   SettingsRows.optionsHtml(entry, facts)      the options of one list, again when more of them are known
//   SettingsRows.parse(entry, text)             what was typed into a field: { value } or { error }
//
// facts: { valueOf(entry), openGroups, shells, voices, sets, mac, hasHide }. What comes late has its place
// from the start, so nothing moves when it is there. Everything here is pure.
// Reads when called: escapeHtml (utils.js), PERMISSION_MODES (utils.js), TERMINAL_THEMES (terminal-themes.js).
(function () {
  // The option --dangerously-skip-permissions of the permission mode: no mode, but a flag of its own.
  const DANGEROUS_SKIP = '__dangerous_skip__';

  const CHOICES = {
    permissionMode: () => [...PERMISSION_MODES.map(({ value, label }) => [value ?? '', label ?? 'Default']), [DANGEROUS_SKIP, 'Skip permissions (--dangerously-skip-permissions)']],
    look: () => [['dark', 'Dark'], ['light', 'Light'], ['system', 'As the system says']],
    uiScale: () => [['0.9', 'Small (90%)'], ['1', 'Default (100%)'], ['1.1', 'Large (110%)'], ['1.2', 'Larger (120%)'], ['1.35', 'Largest (135%)']],
    terminalTheme: () => Object.entries(TERMINAL_THEMES).map(([key, { label }]) => [key, label]),
    restoreOnStartup: () => [['ask', 'Ask'], ['auto', 'Automatically'], ['off', 'Off']],
    cardTextModel: () => [['claude-haiku-5-5', 'Haiku 5.5'], ['claude-sonnet-5-6', 'Sonnet 5.6']],
    startSetOnStartup: ({ sets = [] }) => [['', 'Off'], ...sets.map(({ id, name }) => [id, name])],
    speakReplies: () => [['off', 'Off'], ['focused', 'Session on screen']],
    speechVoice: ({ voices = [] }) => [['', 'System default'], ...voices.map(({ name }) => [name, name])],
    shellProfile: ({ shells = [] }) => {
      const picked = shells.find((shell) => shell.autoPick);
      return [['auto', picked ? `Auto (${picked.name})` : 'Auto (detect)'], ...shells.map(({ id, name }) => [id, name])];
    },
  };

  /** What is stored and not in the list, a shell that is gone for one, stays the choice, and can be seen. */
  function optionsHtml(entry, facts) {
    const now = String(facts.valueOf(entry) ?? '');
    const choices = CHOICES[entry.key](facts);
    if (!choices.some(([value]) => String(value) === now)) {
      choices.push([now, entry.key === 'uiScale' ? `${Math.round(Number(now) * 100)}%` : entry.key === 'startSetOnStartup' ? 'A set that is gone' : `${now} (not found)`]);
    }
    return choices.map(([value, label]) => `<option value="${escapeHtml(String(value))}"${String(value) === now ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
  }

  const helpIdOf = ({ id, helpId }) => helpId || `${id}-text`;

  function controlHtml(entry, facts) {
    const { id, kind, unit } = entry;
    const about = [entry.help && helpIdOf(entry), entry.late].filter(Boolean).join(' ');
    const names = `aria-labelledby="${id}-label${unit ? ` ${id}-unit` : ''}"${about ? ` aria-describedby="${about}"` : ''}`;
    const value = kind === 'button' || kind === 'list' || kind === 'info' ? '' : facts.valueOf(entry);
    const text = escapeHtml(String(value ?? ''));
    switch (kind) {
      case 'toggle': return `<label class="settings-toggle"><input type="checkbox" id="${id}" ${names}${value === true ? ' checked' : ''}><span class="settings-toggle-slider"></span></label>`;
      case 'select': return `<select class="settings-select" id="${id}" ${names}>${optionsHtml(entry, facts)}</select>`;
      case 'number': return `<input type="number" class="settings-input settings-input-compact" id="${id}" min="${entry.off ? 0 : entry.min}" max="${entry.max}" step="${entry.step}" ${names} value="${text}"><span class="settings-unit" id="${id}-unit">${unit}</span>`;
      case 'text': return `<input type="text" class="settings-input" id="${id}" ${names} placeholder="${escapeHtml(entry.placeholder)}" spellcheck="false" value="${text}">`;
      case 'key': return `<input type="text" class="settings-input anywhere-key" id="${id}" ${names} readonly placeholder="Off" value="${text}">`;
      case 'button': return `<button type="button" class="${id === 'sv-remove-btn' ? 'settings-remove-btn' : 'settings-check-updates-btn'}" id="${id}"${about ? ` aria-describedby="${about}"` : ''}>${entry.button}</button>`;
      case 'list': return id === 'sv-keys' ? '<input type="text" class="settings-input" id="sv-keys" placeholder="Find an action or a key" spellcheck="false">' : `<div id="${id}"></div>`;
      default: return '';
    }
  }

  function rowHtml(entry, facts) {
    const { id, label, late, wide } = entry;
    const help = (facts.mac && entry.helpMac) || entry.help;
    const version = id === 'sv-check-updates-btn' ? '<div class="settings-description settings-late"><span id="sv-current-version"></span> <span id="sv-update-status" role="status"></span></div>' : '';
    // "What it did" after an import stands where its help was, and is told.
    const said = id === 'sv-carry-import' ? '<div id="sv-carry-says" class="settings-answer" role="status"></div>' : '';
    const control = controlHtml(entry, facts);
    return `
        <div class="settings-field${wide ? ' settings-field-wide' : ''}">
          <div class="settings-field-info">
            <div class="settings-label-line"><span class="settings-label" id="${id}-label">${label}</span>${entry.key || entry.group === 'handoff' ? '<span class="settings-mark-text"></span><button type="button" class="settings-reset">Reset</button>' : ''}</div>
            ${help ? `<div class="settings-description" id="${helpIdOf(entry)}"${id === 'sv-notify-example' ? ' role="status"' : ''}>${help}</div>` : ''}${id === 'sv-data-folder' ? '<div class="settings-description settings-late" id="sv-data-folder"></div>' : ''}${version}${late ? `<div class="settings-description settings-late" id="${late}"></div>` : ''}${said}
          </div>
          ${control ? `<div class="settings-field-control">${control}</div>` : ''}
        </div>`;
  }

  function groupHtml(group, entries, facts) {
    const usual = entries.filter((entry) => !entry.more);
    const rare = entries.filter((entry) => entry.more);
    const isOpen = !!facts.openGroups?.has(group.id);
    return `
      <div class="settings-section" data-group="${group.id}">
        <div class="settings-section-title">${group.title}</div>
        ${group.note ? `<p class="settings-group-note">${group.note}</p>` : ''}
        <div class="settings-card">${usual.map((entry) => rowHtml(entry, facts)).join('')}
        ${rare.length ? `<button type="button" class="settings-more-btn" aria-expanded="${isOpen}" aria-controls="settings-more-${group.id}"><span class="settings-more-word">More</span><span class="settings-more-names">${rare.map(({ label }) => label).join(', ')}</span><span class="settings-more-changed"></span></button>
        <div class="settings-more" id="settings-more-${group.id}"${isOpen ? '' : ' hidden'}>${rare.map((entry) => rowHtml(entry, facts)).join('')}</div>` : ''}</div>
      </div>`;
  }

  function formHtml(isProject, facts) {
    const { GROUPS, settingsOf } = window.SettingsList;
    const all = settingsOf(isProject).filter(({ id }) => id !== 'sv-remove-btn' || facts.hasHide);
    const about = isProject ? '<p class="settings-about">What is not set here is as in Global settings.</p>'
      : '<p class="settings-about" id="settings-about">Some settings differ from their default. <button type="button" class="settings-show-changed" id="sv-show-changed">Show only those</button></p>';
    return `
    <div class="settings-form">
      ${about}${GROUPS.map((group) => [group, all.filter((entry) => entry.group === group.id)]).filter(([, entries]) => entries.length)
        .map(([group, entries]) => groupHtml(group, entries, facts)).join('')}
    </div>`;
  }

  /** What stands in a field, as it is stored. No value: the default. */
  function parse(entry, { type, checked, value, validity }) {
    if (type === 'checkbox') return { value: checked === true };
    const text = String(value ?? '').trim();
    if (entry.key === 'uiScale') return { value: parseFloat(text) || 1 };
    if (entry.kind !== 'number') return { value: text };
    if (!text && !validity?.badInput) return { value: undefined };
    const n = validity?.badInput ? NaN : Number(text);
    const { min, max, whole, off } = entry;
    if (!((n >= min && n <= max) || (off && n === 0)) || (whole && !Number.isInteger(n))) {
      return { error: `${entry.named || entry.label} must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}${off ? ', or 0 for none' : ''}.` };
    }
    return { value: n };
  }

  const api = { DANGEROUS_SKIP, formHtml, optionsHtml, parse };
  if (typeof window !== 'undefined') window.SettingsRows = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();

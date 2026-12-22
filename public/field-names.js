// The name of a field for a screen reader, in the forms that have their labels
// in one column and the fields in the other: Settings, the dialog of a
// scheduled task, the Settings tab of a project. To the eye the two belong
// together; the page never said so, and each field was "edit" or "check box".
//
//   nameFields(root)   after the form is written
//
// A field that has a name of its own keeps it.

let fieldNameId = 0;

function nameFields(root) {
  const idOf = (el) => el.id || (el.id = 'field-name-' + ++fieldNameId);
  for (const row of root.querySelectorAll('.settings-field, .ws-row')) {
    const label = row.querySelector('.settings-label, .ws-row-k b');
    if (!label) continue;
    const about = row.querySelector('.settings-description, .ws-row-k span');
    for (const el of row.querySelectorAll('input, select, textarea')) {
      if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) continue;
      const own = el.closest('label');
      // "Use global default" stands at every field: the label says of which.
      if (own && own.textContent.trim()) { if (el.classList.contains('use-global-cb')) el.setAttribute('aria-describedby', idOf(label)); continue; }
      el.setAttribute('aria-labelledby', idOf(label));
      if (about) el.setAttribute('aria-describedby', idOf(about));
    }
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = { nameFields };

// The mark beside a setting: that it differs from its default, with a button that puts
// it back, or, in the settings of a project, that it does not come from the global ones.
//
// The form decides what a mark says (settings-panel.js); this puts it on the page and
// keeps it right while the user types.
//
//   const marks = SettingsMarks.attach(form, list)
//     list: [{ id, say(), reset? }]
//       id     the control
//       say()  the text of the mark, or '' for none
//       reset  puts the default into the control. Without it there is no button
//   marks.update()   after the form was filled by a program
(function () {
  function attach(form, list) {
    const marks = list.map(({ id, say, reset }) => {
      const control = form.querySelector('#' + id);
      const row = control.closest('.settings-field');
      const label = row.querySelector('.settings-label');
      const el = document.createElement('span');
      el.className = 'settings-mark';
      const text = document.createElement('span');
      text.className = 'settings-mark-text';
      el.append(text);
      if (reset) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'settings-reset';
        button.textContent = 'Reset';
        button.setAttribute('aria-label', `Reset ${label.textContent} to its default`);
        button.addEventListener('click', () => {
          control.focus(); // the button is about to go
          reset();
          globalThis.SettingsSay?.wrong(control, ''); // the default is never wrong
          update();
        });
        el.append(button);
      }
      const header = row.querySelector('.settings-field-header');
      if (header) header.append(el); else label.after(el);
      return { el, text, row, say };
    });

    function update() {
      for (const { el, text, row, say } of marks) {
        const says = say();
        text.textContent = says;
        text.title = says; // a long command is cut
        el.hidden = !says;
        row.classList.toggle('is-marked', !!says);
      }
    }
    form.addEventListener('input', update);
    form.addEventListener('change', update);
    update();
    return { update };
  }

  if (typeof window !== 'undefined') window.SettingsMarks = { attach };
  if (typeof module !== 'undefined' && module.exports) module.exports = { attach };
})();

// The mark beside a setting: that it differs from its default, or, in the settings of a folder,
// from the global ones, with a button that puts it back. The room for both is there from the
// start (settings-rows.js), so a mark that comes or goes moves nothing.
//
//   const marks = SettingsMarks.attach(form, list)
//     list: [{ id, say(), reset() }]
//       id     the control
//       say()  the text of the mark, or '' for none
//       reset  puts it back
//   marks.update()   after a value changed
(function () {
  function attach(form, list) {
    const marks = list.map(({ id, say, reset }) => {
      const control = form.querySelector('#' + id);
      const row = control.closest('.settings-field');
      const name = row.querySelector('.settings-label').textContent;
      const text = row.querySelector('.settings-mark-text');
      const button = row.querySelector('.settings-reset');
      button.addEventListener('click', () => {
        control.focus({ preventScroll: true }); // the button is about to go
        globalThis.SettingsSay?.wrong(control, ''); // the default is never wrong
        reset();
      });
      return { text, row, say, button, name };
    });

    function update() {
      for (const { text, row, say, button, name } of marks) {
        const says = say();
        text.textContent = says;
        text.title = says; // a long command is cut
        button.title = says;
        button.setAttribute('aria-label', `Reset ${name}. ${says}`);
        row.classList.toggle('is-marked', !!says);
      }
      for (const group of form.querySelectorAll('.settings-more-btn')) {
        const n = group.nextElementSibling.querySelectorAll('.is-marked').length;
        group.querySelector('.settings-more-changed').textContent = n ? `${n} changed` : '';
      }
    }
    update();
    return { update };
  }

  if (typeof window !== 'undefined') window.SettingsMarks = { attach };
  if (typeof module !== 'undefined' && module.exports) module.exports = { attach };
})();

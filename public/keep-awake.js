// The word in the status bar while the app keeps the computer awake (keep-awake.js in
// main). A click on it goes to the setting. Loaded before the switcher and the
// settings, whose functions it calls only then.
(function () {
  const button = document.getElementById('keep-awake-btn');
  let told = false;
  const show = (on) => { button.hidden = !on; };
  button.addEventListener('click', () => viewHistory.during(() => {
    closeCoveringViews({ focus: false });
    return window.SettingsFind.show('sv-keep-awake');
  }));
  window.api.onKeepAwake((on) => { told = true; show(on); });
  // For a window that opens while it is on. After a change the answer is an old one.
  window.api.getKeepAwake().then((on) => { if (!told) show(on); }, () => {});
})();

'use strict';
// The button of window-down.html. Main loads the app again (recoverFromCrashes in main.js).
document.getElementById('reload').addEventListener('click', () => window.api.reloadAfterCrash());

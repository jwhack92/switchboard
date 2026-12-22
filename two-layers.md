# two-layers: every two things that can lie over the page, at the same time

Start from `origin/integ/features-next`, then merge `origin/integ/switch-candidate` (4184f0d5; in public/app.js keep the side of features-next).

The fault behind this: a message box (public/dialogs.js) waited for its answer, a dialog that opened after it (public/dialog-keys.js) took the keyboard, the box took it back, and so on until the window hung for good. 4184f0d5 repairs that one pair with `ALWAYS_ON_TOP` in `isTopLayer`. It was the second fault of this kind in a day (52fbeeff was the first).

1. List everything that can lie over the page and takes or gives back the keyboard: message and question boxes, all users of `holdDialogKeys`, menus (menu-keys.js), the quick switcher, recent files, the task list, history panel, quit question, popovers, notices with buttons, the small answer window. Read it from the code (`focusin`, `KEY_LAYERS`, `z-index`, `appendChild(overlay)`), not from this list.
2. In the REAL app (scripts/smoke has the tools), open every ordered pair that can happen: the second one by a key, by a button, by an event from main (a session ends, a question comes, an error message, a quit), or because a slow answer arrives later. For each pair check: the page answers within a second; the keyboard is in the one the eye sees on top; what is typed does not reach a terminal behind; Escape closes the upper one only, then the lower one; afterwards the keyboard is where it was before.
3. Where the order on the page and the order for the eye differ (`z-index` against the order in the document), make one rule for both, in one place, instead of a repair per pair. No window may hang even when two layers disagree: a layer that takes the keyboard back gives up after a few times in one turn.
4. Leave a check in the smoke set that walks the pairs in under a minute, and unit tests for the rule.

Say in the report how many pairs there are, which were wrong before, and which cannot happen.
